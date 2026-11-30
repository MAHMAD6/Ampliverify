-- CreateEnum
CREATE TYPE "credit_batch_status" AS ENUM ('PENDING_REVIEW', 'REJECTED', 'APPLYING', 'COMPLETED', 'PARTIAL');

-- CreateEnum
CREATE TYPE "reconciliation_run_status" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "reconciliation_case_status" AS ENUM ('OPEN', 'INVESTIGATING', 'RESOLVED');

-- AlterEnum
ALTER TYPE "adjustment_status" ADD VALUE 'FAILED';

-- AlterTable
ALTER TABLE "credit_adjustments" ADD COLUMN     "batch_id" UUID,
ADD COLUMN     "expires_at" TIMESTAMPTZ(6),
ADD COLUMN     "failure_reason" TEXT;

-- CreateTable
CREATE TABLE "credit_adjustment_batches" (
    "id" UUID NOT NULL,
    "type" "adjustment_type" NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "reason_code" TEXT NOT NULL,
    "internal_note" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6),
    "status" "credit_batch_status" NOT NULL DEFAULT 'PENDING_REVIEW',
    "total" INTEGER NOT NULL,
    "applied" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "idempotency_key" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_adjustment_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" UUID NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "status" "reconciliation_run_status" NOT NULL DEFAULT 'QUEUED',
    "summary" JSONB,
    "error" TEXT,
    "started_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_cases" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "stream" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider_ref" TEXT,
    "internal_ref" TEXT,
    "currency" CHAR(3),
    "provider_amount_minor" BIGINT,
    "internal_amount_minor" BIGINT,
    "detail" TEXT NOT NULL,
    "status" "reconciliation_case_status" NOT NULL DEFAULT 'OPEN',
    "resolution_note" TEXT,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_cases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "credit_adjustment_batches_idempotency_key_key" ON "credit_adjustment_batches"("idempotency_key");

-- CreateIndex
CREATE INDEX "credit_adjustment_batches_status_created_at_idx" ON "credit_adjustment_batches"("status", "created_at");

-- CreateIndex
CREATE INDEX "reconciliation_runs_created_at_idx" ON "reconciliation_runs"("created_at");

-- CreateIndex
CREATE INDEX "reconciliation_cases_status_created_at_idx" ON "reconciliation_cases"("status", "created_at");

-- CreateIndex
CREATE INDEX "reconciliation_cases_run_id_idx" ON "reconciliation_cases"("run_id");

-- AddForeignKey
ALTER TABLE "reconciliation_cases" ADD CONSTRAINT "reconciliation_cases_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "reconciliation_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Reconciliation cases and bulk credit batches are financial evidence: never deleted.
CREATE TRIGGER trg_reconciliation_cases_no_delete BEFORE DELETE ON "reconciliation_cases" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_reconciliation_runs_no_delete BEFORE DELETE ON "reconciliation_runs" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_credit_adjustment_batches_no_delete BEFORE DELETE ON "credit_adjustment_batches" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();

CREATE INDEX "credit_adjustments_batch_id_idx" ON "credit_adjustments"("batch_id");

-- Finance permissions. SUPER_ADMIN holds every permission.
INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'finance.export',    'Export financial reports (CSV)'),
  (gen_random_uuid(), 'finance.reconcile', 'Run payment reconciliation and resolve reconciliation cases')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r
  JOIN "permissions" p ON p."key" IN ('finance.export', 'finance.reconcile')
 WHERE r."key" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;
