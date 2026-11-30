-- CreateEnum
CREATE TYPE "backup_status" AS ENUM ('SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "drill_outcome" AS ENUM ('PASSED', 'FAILED');

-- CreateEnum
CREATE TYPE "budget_mode" AS ENUM ('BLOCK', 'ALERT');

-- CreateTable
CREATE TABLE "backup_runs" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "backup_status" NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6) NOT NULL,
    "size_bytes" BIGINT,
    "checksum" TEXT,
    "location" TEXT,
    "error" TEXT,
    "host" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recovery_drills" (
    "id" UUID NOT NULL,
    "backup_run_id" UUID,
    "environment" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "restored_at" TIMESTAMPTZ(6) NOT NULL,
    "rpo_minutes" INTEGER NOT NULL,
    "rto_minutes" INTEGER NOT NULL,
    "outcome" "drill_outcome" NOT NULL,
    "checks" TEXT NOT NULL,
    "evidence_url" TEXT,
    "recorded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recovery_drills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_budgets" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "cap_minor" BIGINT,
    "currency" CHAR(3),
    "cap_units" BIGINT,
    "mode" "budget_mode" NOT NULL DEFAULT 'BLOCK',
    "note" TEXT NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "alerted_for" TEXT,

    CONSTRAINT "provider_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "backup_runs_kind_finished_at_idx" ON "backup_runs"("kind", "finished_at" DESC);

-- CreateIndex
CREATE INDEX "recovery_drills_created_at_idx" ON "recovery_drills"("created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "provider_budgets_provider_key" ON "provider_budgets"("provider");


-- Backup and drill records are evidence: never deleted.
CREATE TRIGGER trg_backup_runs_no_delete BEFORE DELETE ON "backup_runs" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_recovery_drills_no_delete BEFORE DELETE ON "recovery_drills" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
ALTER TABLE "recovery_drills" ADD CONSTRAINT "recovery_drills_times" CHECK ("rpo_minutes" >= 0 AND "rto_minutes" >= 0 AND "restored_at" >= "started_at");
ALTER TABLE "provider_budgets" ADD CONSTRAINT "provider_budgets_cap" CHECK (
  ("cap_minor" IS NOT NULL AND "cap_minor" >= 0 AND "currency" IS NOT NULL AND "cap_units" IS NULL)
  OR ("cap_units" IS NOT NULL AND "cap_units" >= 0 AND "cap_minor" IS NULL)
);

INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'ops.manage', 'Record recovery drills and set provider spending caps')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r JOIN "permissions" p ON p."key" = 'ops.manage'
 WHERE r."key" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;
