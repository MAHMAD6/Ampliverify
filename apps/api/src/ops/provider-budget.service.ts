import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ProviderBudget } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

const CACHE_MS = 60_000;

export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
export const monthKey = (now = new Date()) => now.toISOString().slice(0, 7);

/**
 * Monthly provider spending caps (AT-066). Before an external call, the
 * provider's month-to-date usage is compared with its cap: cost caps use the
 * cost the provider reports (provider_usage.cost_minor), unit caps use tokens
 * for OpenAI and calls for every other provider. In BLOCK mode an exceeded
 * cap refuses further calls until the next month or a higher cap; in ALERT
 * mode calls continue. Either way the first breach in a month is audited.
 */
@Injectable()
export class ProviderBudgetService {
  private readonly log = new Logger(ProviderBudgetService.name);
  private cache = new Map<string, { at: number; budget: ProviderBudget | null; used: bigint }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  invalidate(provider?: string) {
    if (provider) this.cache.delete(provider);
    else this.cache.clear();
  }

  /** Month-to-date usage in the budget's unit. */
  async usage(budget: Pick<ProviderBudget, 'provider' | 'capMinor' | 'currency'>, now = new Date()): Promise<bigint> {
    const since = monthStart(now);
    if (budget.capMinor !== null) {
      const r = await this.prisma.providerUsage.aggregate({ where: { provider: budget.provider, currency: budget.currency, createdAt: { gte: since } }, _sum: { costMinor: true } });
      return r._sum.costMinor ?? 0n;
    }
    if (budget.provider === 'openai') {
      const r = await this.prisma.providerUsage.aggregate({ where: { provider: 'openai', createdAt: { gte: since } }, _sum: { inputUnits: true, outputUnits: true } });
      return BigInt(Math.round(Number(r._sum.inputUnits ?? 0) + Number(r._sum.outputUnits ?? 0)));
    }
    return BigInt(await this.prisma.providerEvent.count({ where: { provider: budget.provider, createdAt: { gte: since } } }));
  }

  private async state(provider: string) {
    const hit = this.cache.get(provider);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit;
    const budget = await this.prisma.providerBudget.findUnique({ where: { provider } });
    const used = budget ? await this.usage(budget) : 0n;
    const s = { at: Date.now(), budget, used };
    this.cache.set(provider, s);
    return s;
  }

  /** Throws PROVIDER_BUDGET_EXCEEDED when a BLOCK cap is reached. */
  async assertWithin(provider: string) {
    const { budget, used } = await this.state(provider);
    if (!budget) return;
    const cap = budget.capMinor ?? budget.capUnits ?? null;
    if (cap === null || used < cap) return;
    await this.alertOnce(budget, used, cap);
    if (budget.mode === 'BLOCK') {
      throw new ServiceUnavailableException({ code: 'PROVIDER_BUDGET_EXCEEDED', message: 'This feature is paused for the rest of the month because its provider budget has been reached. Please try again later.' });
    }
  }

  private async alertOnce(budget: ProviderBudget, used: bigint, cap: bigint) {
    const month = monthKey();
    if (budget.alertedFor === month) return;
    const moved = await this.prisma.providerBudget.updateMany({ where: { id: budget.id, OR: [{ alertedFor: null }, { alertedFor: { not: month } }] }, data: { alertedFor: month } });
    this.invalidate(budget.provider);
    if (moved.count !== 1) return;
    this.log.warn(`Provider budget reached: ${budget.provider} used ${used} of ${cap} (${budget.mode}).`);
    await this.audit
      .record({ actorUserId: null, actorRole: 'system', action: 'ops.budget.exceeded', targetType: 'provider_budget', targetId: budget.id, afterState: { provider: budget.provider, used: used.toString(), cap: cap.toString(), mode: budget.mode, month } })
      .catch(() => undefined);
  }
}
