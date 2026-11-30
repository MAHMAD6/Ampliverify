-- CreateEnum
CREATE TYPE "partner_kind" AS ENUM ('AFFILIATE', 'REFERRAL');

-- CreateEnum
CREATE TYPE "partner_status" AS ENUM ('APPLIED', 'APPROVED', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "referral_program_status" AS ENUM ('PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'RETIRED');

-- CreateEnum
CREATE TYPE "partner_ledger_type" AS ENUM ('EARNING', 'REVERSAL', 'PAYOUT', 'PAYOUT_REVERSAL', 'ADJUSTMENT');

-- CreateTable
CREATE TABLE "partner_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "partner_kind" NOT NULL,
    "status" "partner_status" NOT NULL DEFAULT 'APPLIED',
    "display_name" TEXT NOT NULL,
    "website" TEXT,
    "country" CHAR(2) NOT NULL,
    "code" TEXT NOT NULL,
    "application_note" TEXT,
    "agreement_ref" TEXT,
    "agreement_version" TEXT,
    "agreement_signed_at" TIMESTAMPTZ(6),
    "decision_note" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "partner_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_programs" (
    "id" UUID NOT NULL,
    "kind" "partner_kind" NOT NULL,
    "name" TEXT NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "duration_months" INTEGER,
    "hold_days" INTEGER NOT NULL,
    "payout_threshold_minor" BIGINT,
    "currency" CHAR(3) NOT NULL,
    "status" "referral_program_status" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "version" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "decision_note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referral_programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_referrals" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "referred_user_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "attributed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_ledger" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "type" "partner_ledger_type" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "program_id" UUID,
    "source_type" TEXT,
    "source_id" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "memo" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "partner_accounts_user_id_key" ON "partner_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "partner_accounts_code_key" ON "partner_accounts"("code");

-- CreateIndex
CREATE INDEX "partner_accounts_status_created_at_idx" ON "partner_accounts"("status", "created_at");

-- CreateIndex
CREATE INDEX "referral_programs_kind_status_idx" ON "referral_programs"("kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "partner_referrals_referred_user_id_key" ON "partner_referrals"("referred_user_id");

-- CreateIndex
CREATE INDEX "partner_referrals_partner_id_attributed_at_idx" ON "partner_referrals"("partner_id", "attributed_at");

-- CreateIndex
CREATE UNIQUE INDEX "partner_ledger_idempotency_key_key" ON "partner_ledger"("idempotency_key");

-- CreateIndex
CREATE INDEX "partner_ledger_partner_id_created_at_idx" ON "partner_ledger"("partner_id", "created_at");

-- CreateIndex
CREATE INDEX "partner_ledger_source_type_source_id_idx" ON "partner_ledger"("source_type", "source_id");

-- AddForeignKey
ALTER TABLE "partner_referrals" ADD CONSTRAINT "partner_referrals_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partner_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_ledger" ADD CONSTRAINT "partner_ledger_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partner_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Partner earnings, programs and attributions are financial evidence: never deleted (reversed or retired instead).
CREATE TRIGGER trg_partner_ledger_no_delete BEFORE DELETE ON "partner_ledger" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_referral_programs_no_delete BEFORE DELETE ON "referral_programs" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_partner_referrals_no_delete BEFORE DELETE ON "partner_referrals" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();

-- One ACTIVE program per partner kind.
CREATE UNIQUE INDEX "referral_programs_one_active" ON "referral_programs"("kind") WHERE "status" = 'ACTIVE';

ALTER TABLE "referral_programs" ADD CONSTRAINT "referral_programs_rate_bps_check" CHECK ("rate_bps" BETWEEN 0 AND 5000);
ALTER TABLE "referral_programs" ADD CONSTRAINT "referral_programs_hold_days_check" CHECK ("hold_days" BETWEEN 0 AND 180);

INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'partner.manage', 'Approve partners and referral programs, reverse partner earnings (two-person for programs)')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r JOIN "permissions" p ON p."key" = 'partner.manage'
 WHERE r."key" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;
