import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { CreditsService } from '../commerce/credits.service';
import { RequestMeta } from '../common/types/request-meta.type';
import { AuthenticatedActor } from '../common/types/actor.type';
import { assertStepUp } from '../common/utils/step-up';

export const CREDIT_BATCH_QUEUE = 'credits.batch.apply';
export const MAX_BATCH_TARGETS = 5000;
const MAX_BATCH_AMOUNT = 1_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BatchInput = {
  type: 'CREDIT' | 'PROMOTIONAL_CREDIT';
  amount: number;
  reasonCode: string;
  internalNote: string;
  expiresAt?: string | null;
  /** Workspace IDs or account emails (an email resolves to that person's first active workspace). */
  targets: string[];
  idempotencyKey: string;
};

/**
 * Individual & Bulk Credit Assignment (Business Rules §5; AT-018). A batch is
 * one request with one adjustment per workspace. A different administrator
 * reviews it (with a recent MFA sign-in); a job then applies each row in its
 * own transaction with a durable idempotency key, recording APPLIED or
 * FAILED with the reason. A partly failed batch is shown as PARTIAL, never as
 * complete, and only its failed rows can be retried.
 */
@Injectable()
export class CreditBatchService implements OnModuleInit {
  private readonly log = new Logger(CreditBatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly credits: CreditsService,
  ) {}

  onModuleInit() {
    this.jobs.register(CREDIT_BATCH_QUEUE, async (p) => this.apply(String(p.batchId)));
  }

  /** Resolves targets to unique workspaces. Any unresolved target rejects the whole request (no silent partial issuance). */
  async resolveTargets(targets: string[]) {
    const cleaned = [...new Set(targets.map((t) => t.trim()).filter(Boolean))];
    if (!cleaned.length) throw new BadRequestException({ code: 'TARGETS_REQUIRED', message: 'Add at least one workspace ID or account email.' });
    if (cleaned.length > MAX_BATCH_TARGETS) throw new BadRequestException({ code: 'TOO_MANY_TARGETS', message: `A batch can include at most ${MAX_BATCH_TARGETS} recipients.` });
    const ids = cleaned.filter((t) => UUID.test(t));
    const emails = cleaned.filter((t) => !UUID.test(t)).map((e) => e.toLowerCase());
    const [workspaces, users] = await Promise.all([
      this.prisma.workspace.findMany({ where: { id: { in: ids } }, select: { id: true } }),
      emails.length
        ? this.prisma.user.findMany({ where: { email: { in: emails, mode: 'insensitive' } }, select: { email: true, memberships: { where: { status: 'ACTIVE' }, orderBy: { joinedAt: 'asc' }, take: 1, select: { workspaceId: true } } } })
        : Promise.resolve([] as { email: string; memberships: { workspaceId: string }[] }[]),
    ]);
    const found = new Set(workspaces.map((w) => w.id));
    const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.memberships[0]?.workspaceId]));
    const unresolved = [...ids.filter((i) => !found.has(i)), ...emails.filter((e) => !byEmail.get(e))];
    if (unresolved.length) {
      throw new BadRequestException({ code: 'TARGETS_UNRESOLVED', message: `${unresolved.length} recipient(s) could not be matched to a workspace: ${unresolved.slice(0, 10).join(', ')}${unresolved.length > 10 ? ', …' : ''}` });
    }
    return [...new Set([...found, ...emails.map((e) => byEmail.get(e)!)])];
  }

  async create(userId: string, input: BatchInput, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(userId, 'credit.adjust');
    const replay = await this.prisma.creditAdjustmentBatch.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (replay) {
      if (replay.requestedBy !== userId) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'This request key was already used.' });
      return replay;
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0 || input.amount > MAX_BATCH_AMOUNT) throw new BadRequestException({ code: 'AMOUNT_INVALID', message: 'Enter a positive number of credits per recipient.' });
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date())) throw new BadRequestException({ code: 'EXPIRY_INVALID', message: 'The expiry must be in the future.' });
    if (input.type === 'PROMOTIONAL_CREDIT' && !expiresAt) throw new BadRequestException({ code: 'EXPIRY_REQUIRED', message: 'Promotional credits need an expiry date.' });
    const workspaceIds = await this.resolveTargets(input.targets);
    const amount = new Prisma.Decimal(input.amount);
    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.creditAdjustmentBatch.create({
        data: { type: input.type, amount, reasonCode: input.reasonCode.trim(), internalNote: input.internalNote.trim(), expiresAt, total: workspaceIds.length, idempotencyKey: input.idempotencyKey, requestedBy: userId },
      });
      await tx.creditAdjustment.createMany({
        data: workspaceIds.map((workspaceId) => ({ workspaceId, type: input.type, amount, reasonCode: batch.reasonCode, internalNote: batch.internalNote, requestedBy: userId, expiresAt, batchId: batch.id })),
      });
      await this.audit.record({ actorUserId: userId, actorRole: 'admin', action: 'credit.batch.request', targetType: 'credit_adjustment_batch', targetId: batch.id, afterState: { type: input.type, amountPerRecipient: amount.toString(), recipients: workspaceIds.length, expiresAt: expiresAt?.toISOString() ?? null, reasonCode: batch.reasonCode }, reason: batch.internalNote, requestMeta: meta }, tx);
      return batch;
    });
  }

  async list(userId: string) {
    await this.rbac.assertGlobalPermission(userId, 'billing.read');
    const rows = await this.prisma.creditAdjustmentBatch.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    const people = await this.people([...rows.flatMap((r) => [r.requestedBy, r.reviewedBy])]);
    return rows.map((r) => ({ ...r, amount: r.amount.toString(), requester: people.get(r.requestedBy) ?? null, reviewer: r.reviewedBy ? (people.get(r.reviewedBy) ?? null) : null }));
  }

  async get(userId: string, id: string) {
    await this.rbac.assertGlobalPermission(userId, 'billing.read');
    const batch = await this.prisma.creditAdjustmentBatch.findUnique({ where: { id } });
    if (!batch) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Batch not found.' });
    const rows = await this.prisma.creditAdjustment.findMany({ where: { batchId: id }, orderBy: [{ status: 'asc' }, { createdAt: 'asc' }], take: MAX_BATCH_TARGETS, select: { id: true, status: true, failureReason: true, balanceBefore: true, balanceAfter: true, approvedAt: true, workspace: { select: { id: true, name: true } } } });
    const people = await this.people([batch.requestedBy, batch.reviewedBy]);
    return {
      ...batch,
      amount: batch.amount.toString(),
      requester: people.get(batch.requestedBy) ?? null,
      reviewer: batch.reviewedBy ? (people.get(batch.reviewedBy) ?? null) : null,
      rows: rows.map((r) => ({ ...r, balanceBefore: r.balanceBefore?.toString() ?? null, balanceAfter: r.balanceAfter?.toString() ?? null })),
    };
  }

  private async people(ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    const users = list.length ? await this.prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, email: true, displayName: true } }) : [];
    return new Map(users.map((u) => [u.id, u]));
  }

  /** Review by a different administrator with a recent MFA sign-in. Approval queues the apply job. */
  async review(actor: AuthenticatedActor, id: string, approve: boolean, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, 'credit.adjust');
    const batch = await this.prisma.creditAdjustmentBatch.findUnique({ where: { id } });
    if (!batch) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Batch not found.' });
    if (batch.requestedBy === actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'A different administrator must review this batch.' });
    if (approve) assertStepUp(actor);
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.creditAdjustmentBatch.updateMany({ where: { id, status: 'PENDING_REVIEW' }, data: { status: approve ? 'APPLYING' : 'REJECTED', reviewedBy: actor.userId, reviewedAt: new Date() } });
      if (moved.count !== 1) throw new ConflictException({ code: 'BATCH_NOT_PENDING', message: 'This batch has already been reviewed.' });
      if (approve) await this.jobs.enqueue(CREDIT_BATCH_QUEUE, { batchId: id }, { jobKey: `credit-batch:${id}:1` }, tx);
      else await tx.creditAdjustment.updateMany({ where: { batchId: id, status: 'PENDING_REVIEW' }, data: { status: 'REJECTED', approvedBy: actor.userId, approvedAt: new Date() } });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: approve ? 'credit.batch.approve' : 'credit.batch.reject', targetType: 'credit_adjustment_batch', targetId: id, beforeState: { status: 'PENDING_REVIEW' }, afterState: { status: approve ? 'APPLYING' : 'REJECTED' }, requestMeta: meta }, tx);
      return tx.creditAdjustmentBatch.findUniqueOrThrow({ where: { id } });
    });
  }

  /** Re-queues only the FAILED rows of a PARTIAL batch; the reviewer rule still applies. */
  async retry(actor: AuthenticatedActor, id: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, 'credit.adjust');
    const batch = await this.prisma.creditAdjustmentBatch.findUnique({ where: { id } });
    if (!batch) throw new NotFoundException({ code: 'BATCH_NOT_FOUND', message: 'Batch not found.' });
    if (batch.requestedBy === actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'A different administrator must retry this batch.' });
    assertStepUp(actor);
    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.creditAdjustmentBatch.updateMany({ where: { id, status: 'PARTIAL' }, data: { status: 'APPLYING' } });
      if (moved.count !== 1) throw new ConflictException({ code: 'BATCH_NOT_RETRYABLE', message: 'Only a partly applied batch can be retried.' });
      const reset = await tx.creditAdjustment.updateMany({ where: { batchId: id, status: 'FAILED' }, data: { status: 'APPROVED', failureReason: null } });
      await this.jobs.enqueue(CREDIT_BATCH_QUEUE, { batchId: id }, { jobKey: `credit-batch:${id}:${Date.now()}` }, tx);
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'credit.batch.retry', targetType: 'credit_adjustment_batch', targetId: id, afterState: { rows: reset.count }, requestMeta: meta }, tx);
      return tx.creditAdjustmentBatch.findUniqueOrThrow({ where: { id } });
    });
  }

  /** Job body: each row in its own transaction, idempotent by `adjustment:<id>`. */
  async apply(batchId: string) {
    const batch = await this.prisma.creditAdjustmentBatch.findUnique({ where: { id: batchId } });
    if (!batch || batch.status !== 'APPLYING' || !batch.reviewedBy) return;
    const reviewer = batch.reviewedBy;
    for (;;) {
      const rows = await this.prisma.creditAdjustment.findMany({ where: { batchId, status: { in: ['PENDING_REVIEW', 'APPROVED'] } }, take: 100, orderBy: { createdAt: 'asc' } });
      if (!rows.length) break;
      for (const adj of rows) {
        try {
          await this.prisma.$transaction(async (tx) => {
            const before = (await tx.creditWallet.findUnique({ where: { workspaceId: adj.workspaceId } }))?.balanceCache ?? new Prisma.Decimal(0);
            const entry = await this.credits.applyEntry(tx, {
              workspaceId: adj.workspaceId,
              delta: adj.amount,
              reason: 'ADJUSTMENT_CREDIT',
              referenceType: 'credit_adjustment',
              referenceId: adj.id,
              idempotencyKey: `adjustment:${adj.id}`,
              createdBy: reviewer,
              grant: { source: adj.type === 'PROMOTIONAL_CREDIT' ? 'PROMOTIONAL' : 'ADJUSTMENT', expiresAt: adj.expiresAt },
            });
            await tx.creditAdjustment.update({ where: { id: adj.id }, data: { status: 'APPLIED', approvedBy: reviewer, approvedAt: new Date(), ledgerEntryId: entry.id, balanceBefore: before, balanceAfter: new Prisma.Decimal(before).add(adj.amount), failureReason: null } });
          });
        } catch (e) {
          const reason = e instanceof Error ? e.message : String(e);
          this.log.warn(`Credit batch ${batchId} row ${adj.id} failed: ${reason}`);
          await this.prisma.creditAdjustment.update({ where: { id: adj.id }, data: { status: 'FAILED', failureReason: reason.slice(0, 500) } });
        }
      }
    }
    const [applied, failed] = await Promise.all([this.prisma.creditAdjustment.count({ where: { batchId, status: 'APPLIED' } }), this.prisma.creditAdjustment.count({ where: { batchId, status: 'FAILED' } })]);
    const status = failed > 0 ? 'PARTIAL' : 'COMPLETED';
    await this.prisma.$transaction(async (tx) => {
      await tx.creditAdjustmentBatch.update({ where: { id: batchId }, data: { status, applied, failed, completedAt: new Date() } });
      await this.audit.record({ actorUserId: reviewer, actorRole: 'system', action: 'credit.batch.complete', targetType: 'credit_adjustment_batch', targetId: batchId, afterState: { status, applied, failed, total: batch.total } }, tx);
    });
  }
}
