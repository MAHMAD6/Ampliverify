-- CreateEnum
CREATE TYPE "content_revision_state" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'REJECTED', 'SUPERSEDED');

-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "scan_result" TEXT;

-- CreateTable
CREATE TABLE "content_revisions" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "content_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "state" "content_revision_state" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL,
    "body_ref" TEXT NOT NULL,
    "fields" JSONB NOT NULL DEFAULT '{}',
    "created_by" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(6),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,
    "scheduled_for" TIMESTAMPTZ(6),
    "published_at" TIMESTAMPTZ(6),
    "published_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "content_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_trash" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "content_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "previous_status" TEXT NOT NULL,
    "reason" TEXT,
    "trashed_by" UUID NOT NULL,
    "trashed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "legal_hold" BOOLEAN NOT NULL DEFAULT false,
    "legal_hold_reason" TEXT,
    "legal_hold_by" UUID,
    "purge_requested_by" UUID,
    "purge_requested_at" TIMESTAMPTZ(6),
    "purge_reason" TEXT,
    "restored_by" UUID,
    "restored_at" TIMESTAMPTZ(6),
    "purged_by" UUID,
    "purged_at" TIMESTAMPTZ(6),

    CONSTRAINT "content_trash_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_media_refs" (
    "media_id" UUID NOT NULL,
    "owner_kind" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_media_refs_pkey" PRIMARY KEY ("media_id","owner_kind","owner_id")
);

-- CreateIndex
CREATE INDEX "content_revisions_state_scheduled_for_idx" ON "content_revisions"("state", "scheduled_for");

-- CreateIndex
CREATE INDEX "content_revisions_kind_content_id_state_idx" ON "content_revisions"("kind", "content_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "content_revisions_kind_content_id_version_key" ON "content_revisions"("kind", "content_id", "version");

-- CreateIndex
CREATE INDEX "content_trash_kind_content_id_idx" ON "content_trash"("kind", "content_id");

-- CreateIndex
CREATE INDEX "content_trash_trashed_at_idx" ON "content_trash"("trashed_at");

-- CreateIndex
CREATE INDEX "content_media_refs_owner_kind_owner_id_idx" ON "content_media_refs"("owner_kind", "owner_id");


-- Trash records are evidence of who removed, restored or purged content: never deleted.
CREATE TRIGGER trg_content_trash_no_delete BEFORE DELETE ON "content_trash" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();

-- One open trash record per item.
CREATE UNIQUE INDEX "content_trash_one_active" ON "content_trash"("kind", "content_id") WHERE "restored_at" IS NULL AND "purged_at" IS NULL;

-- At most one open (unpublished) revision per article.
CREATE UNIQUE INDEX "content_revisions_one_open" ON "content_revisions"("kind", "content_id") WHERE "state" IN ('DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'REJECTED');

INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'cms.publish', 'Approve content revisions and publish or schedule them'),
  (gen_random_uuid(), 'cms.purge', 'Set legal holds and permanently purge trashed content (second administrator, step-up MFA)')
ON CONFLICT ("key") DO NOTHING;

-- Super Admin gets both; roles that already manage content keep publishing.
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r JOIN "permissions" p ON p."key" IN ('cms.publish', 'cms.purge')
 WHERE r."key" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT rp."role_id", p."id" FROM "role_permissions" rp
  JOIN "permissions" m ON m."id" = rp."permission_id" AND m."key" = 'cms.manage'
  JOIN "permissions" p ON p."key" = 'cms.publish'
ON CONFLICT DO NOTHING;
