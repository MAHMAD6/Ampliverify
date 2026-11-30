-- CreateEnum
CREATE TYPE "commission_rule_scope" AS ENUM ('GLOBAL', 'CATEGORY', 'PRODUCT', 'SELLER');

-- CreateEnum
CREATE TYPE "commission_rule_status" AS ENUM ('PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'RETIRED');

-- AlterTable
ALTER TABLE "marketplace_orders" ADD COLUMN     "commission_bps" INTEGER,
ADD COLUMN     "commission_rule_id" UUID,
ADD COLUMN     "commission_snapshot" JSONB,
ADD COLUMN     "commission_source" TEXT;

-- CreateTable
CREATE TABLE "commission_rules" (
    "id" UUID NOT NULL,
    "scope" "commission_rule_scope" NOT NULL,
    "target_key" TEXT,
    "rate_bps" INTEGER NOT NULL,
    "min_affiliate_bps" INTEGER,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,
    "agreement_ref" TEXT,
    "note" TEXT NOT NULL,
    "status" "commission_rule_status" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "requested_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "decision_note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "commission_rules_scope_target_key_status_effective_from_idx" ON "commission_rules"("scope", "target_key", "status", "effective_from");

-- CreateIndex
CREATE INDEX "commission_rules_status_created_at_idx" ON "commission_rules"("status", "created_at");


-- Commission rule versions are policy evidence: never deleted (retired or closed instead).
CREATE TRIGGER trg_commission_rules_no_delete BEFORE DELETE ON "commission_rules" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();

-- At most one ACTIVE open-ended rule per target.
CREATE UNIQUE INDEX "commission_rules_one_open_active" ON "commission_rules"("scope", COALESCE("target_key", '')) WHERE "status" = 'ACTIVE' AND "effective_to" IS NULL;

ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_rate_bps_check" CHECK ("rate_bps" BETWEEN 0 AND 5000);

INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'marketplace.commission', 'Propose and approve marketplace commission rates (two-person, step-up MFA)')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r JOIN "permissions" p ON p."key" = 'marketplace.commission'
 WHERE r."key" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;
