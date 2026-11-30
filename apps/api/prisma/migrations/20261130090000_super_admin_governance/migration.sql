-- CreateEnum
CREATE TYPE "restriction_scope" AS ENUM ('SYSTEM', 'MARKETPLACE');

-- CreateEnum
CREATE TYPE "restriction_action" AS ENUM ('WARN', 'SUSPEND', 'BAN');

-- CreateEnum
CREATE TYPE "restriction_state" AS ENUM ('ACTIVE', 'LIFTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "appeal_status" AS ENUM ('OPEN', 'UPHELD', 'OVERTURNED');

-- CreateEnum
CREATE TYPE "access_request_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "user_restrictions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "scope" "restriction_scope" NOT NULL,
    "action" "restriction_action" NOT NULL,
    "state" "restriction_state" NOT NULL DEFAULT 'ACTIVE',
    "severity" TEXT NOT NULL DEFAULT 'MEDIUM',
    "reason" TEXT NOT NULL,
    "case_id" TEXT,
    "evidence_ref" TEXT,
    "expires_at" TIMESTAMPTZ(6),
    "created_by_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "lifted_by_id" UUID,
    "lifted_at" TIMESTAMPTZ(6),
    "lift_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_restrictions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_appeals" (
    "id" UUID NOT NULL,
    "restriction_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "message" TEXT NOT NULL,
    "status" "appeal_status" NOT NULL DEFAULT 'OPEN',
    "decided_by_id" UUID,
    "decision_note" TEXT,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "moderation_appeals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_access_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role_key" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "access_request_status" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decision_note" TEXT,
    "decided_at" TIMESTAMPTZ(6),
    "assignment_id" UUID,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_access_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_restrictions_idempotency_key_key" ON "user_restrictions"("idempotency_key");

-- CreateIndex
CREATE INDEX "user_restrictions_user_id_state_idx" ON "user_restrictions"("user_id", "state");

-- CreateIndex
CREATE INDEX "user_restrictions_state_expires_at_idx" ON "user_restrictions"("state", "expires_at");

-- CreateIndex
CREATE INDEX "moderation_appeals_status_created_at_idx" ON "moderation_appeals"("status", "created_at");

-- CreateIndex
CREATE INDEX "moderation_appeals_user_id_idx" ON "moderation_appeals"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "admin_access_requests_assignment_id_key" ON "admin_access_requests"("assignment_id");

-- CreateIndex
CREATE INDEX "admin_access_requests_status_created_at_idx" ON "admin_access_requests"("status", "created_at");

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_restriction_id_fkey" FOREIGN KEY ("restriction_id") REFERENCES "user_restrictions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Restrictions and appeals are evidence: never deleted (V4 guide §8, Business Rules §11).
CREATE OR REPLACE FUNCTION av_forbid_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are retained as evidence and cannot be deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_user_restrictions_no_delete BEFORE DELETE ON "user_restrictions" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_moderation_appeals_no_delete BEFORE DELETE ON "moderation_appeals" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_admin_access_requests_no_delete BEFORE DELETE ON "admin_access_requests" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();

-- Scoped moderation permissions. SUPER_ADMIN holds every permission.
INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'user.moderate',        'Warn, suspend and restore customer accounts (system and marketplace scope)'),
  (gen_random_uuid(), 'user.system_ban',      'Ban customer accounts system-wide and restrict administrators'),
  (gen_random_uuid(), 'marketplace.moderate', 'Warn, suspend, ban and restore marketplace access only')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r
  JOIN "permissions" p ON p."key" IN ('user.moderate', 'user.system_ban', 'marketplace.moderate')
 WHERE r."key" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;
