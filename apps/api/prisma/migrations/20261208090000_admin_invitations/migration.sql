-- CreateEnum
CREATE TYPE "admin_invitation_status" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');

-- CreateTable
CREATE TABLE "admin_invitations" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "role_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "status" "admin_invitation_status" NOT NULL DEFAULT 'PENDING',
    "invited_by" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_by" UUID,
    "accepted_at" TIMESTAMPTZ(6),
    "assignment_id" UUID,
    "revoked_by" UUID,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admin_invitations_token_hash_key" ON "admin_invitations"("token_hash");

-- CreateIndex
CREATE INDEX "admin_invitations_status_created_at_idx" ON "admin_invitations"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "admin_invitations_email_idx" ON "admin_invitations"("email");


-- One open invitation per email address; invitations are evidence: never deleted.
CREATE UNIQUE INDEX "admin_invitations_one_pending" ON "admin_invitations"("email") WHERE "status" = 'PENDING';
CREATE TRIGGER trg_admin_invitations_no_delete BEFORE DELETE ON "admin_invitations" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
