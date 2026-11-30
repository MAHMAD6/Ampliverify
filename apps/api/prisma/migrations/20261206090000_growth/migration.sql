-- CreateEnum
CREATE TYPE "promo_status" AS ENUM ('PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "promo_duration" AS ENUM ('ONCE', 'REPEATING', 'FOREVER');

-- CreateTable
CREATE TABLE "promo_offers" (
    "id" UUID NOT NULL,
    "code" CITEXT NOT NULL,
    "name" TEXT NOT NULL,
    "percent_off_bps" INTEGER,
    "amount_off_minor" BIGINT,
    "currency" CHAR(3),
    "duration" "promo_duration" NOT NULL,
    "duration_months" INTEGER,
    "max_redemptions" INTEGER,
    "expires_at" TIMESTAMPTZ(6),
    "first_time_only" BOOLEAN NOT NULL DEFAULT false,
    "status" "promo_status" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "note" TEXT NOT NULL,
    "requested_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "decision_note" TEXT,
    "provider_coupon_id" TEXT,
    "provider_promotion_code_id" TEXT,
    "times_redeemed" INTEGER NOT NULL DEFAULT 0,
    "synced_at" TIMESTAMPTZ(6),
    "deactivated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "promo_offers_code_key" ON "promo_offers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "promo_offers_provider_promotion_code_id_key" ON "promo_offers"("provider_promotion_code_id");

-- CreateIndex
CREATE INDEX "promo_offers_status_created_at_idx" ON "promo_offers"("status", "created_at" DESC);


-- Exactly one discount type; sane bounds. Promo offers are evidence: never deleted.
ALTER TABLE "promo_offers" ADD CONSTRAINT "promo_offers_one_discount" CHECK (
  ("percent_off_bps" IS NOT NULL AND "amount_off_minor" IS NULL AND "percent_off_bps" BETWEEN 1 AND 10000)
  OR ("percent_off_bps" IS NULL AND "amount_off_minor" IS NOT NULL AND "amount_off_minor" > 0 AND "currency" IS NOT NULL)
);
ALTER TABLE "promo_offers" ADD CONSTRAINT "promo_offers_duration_months" CHECK (("duration" = 'REPEATING') = ("duration_months" IS NOT NULL));
CREATE TRIGGER trg_promo_offers_no_delete BEFORE DELETE ON "promo_offers" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();

INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'growth.manage', 'Request and deactivate promo codes; view marketing and conversion analytics'),
  (gen_random_uuid(), 'growth.approve', 'Approve promo codes requested by another administrator')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r JOIN "permissions" p ON p."key" IN ('growth.manage', 'growth.approve')
 WHERE r."key" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;
