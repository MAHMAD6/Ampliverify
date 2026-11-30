-- CreateEnum
CREATE TYPE "suppression_scope" AS ENUM ('MARKETING', 'ALL');

-- CreateEnum
CREATE TYPE "template_purpose" AS ENUM ('TRANSACTIONAL', 'MARKETING');

-- CreateEnum
CREATE TYPE "comms_approval_status" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'RETIRED');

-- CreateEnum
CREATE TYPE "campaign_status" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SENDING', 'SENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "recipient_status" AS ENUM ('PENDING', 'SENT', 'SUPPRESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "announcement_status" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "chat_status" AS ENUM ('OPEN', 'CLOSED');

-- CreateTable
CREATE TABLE "email_suppressions" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "scope" "suppression_scope" NOT NULL,
    "reason" TEXT NOT NULL,
    "source" TEXT,
    "note" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "email_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_templates" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" "template_purpose" NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "comms_approval_status" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "requested_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "decision_note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_campaigns" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "template_id" UUID NOT NULL,
    "audience" TEXT NOT NULL,
    "audience_count" INTEGER NOT NULL,
    "audience_proof" JSONB NOT NULL,
    "status" "campaign_status" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "requested_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "decision_note" TEXT,
    "started_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "suppressed_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_recipients" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "status" "recipient_status" NOT NULL DEFAULT 'PENDING',
    "provider_message_id" TEXT,
    "error" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" TEXT NOT NULL DEFAULT 'ALL',
    "tone" TEXT NOT NULL DEFAULT 'INFO',
    "starts_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(6),
    "status" "announcement_status" NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID NOT NULL,
    "published_by" UUID,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_conversations" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "status" "chat_status" NOT NULL DEFAULT 'OPEN',
    "assigned_to" UUID,
    "last_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "is_staff" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_suppressions_email_key" ON "email_suppressions"("email");

-- CreateIndex
CREATE INDEX "message_templates_status_created_at_idx" ON "message_templates"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "message_templates_key_version_key" ON "message_templates"("key", "version");

-- CreateIndex
CREATE INDEX "email_campaigns_status_created_at_idx" ON "email_campaigns"("status", "created_at");

-- CreateIndex
CREATE INDEX "campaign_recipients_campaign_id_status_idx" ON "campaign_recipients"("campaign_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_recipients_campaign_id_email_key" ON "campaign_recipients"("campaign_id", "email");

-- CreateIndex
CREATE INDEX "announcements_status_starts_at_idx" ON "announcements"("status", "starts_at");

-- CreateIndex
CREATE INDEX "chat_conversations_customer_id_last_at_idx" ON "chat_conversations"("customer_id", "last_at" DESC);

-- CreateIndex
CREATE INDEX "chat_conversations_status_last_at_idx" ON "chat_conversations"("status", "last_at" DESC);

-- CreateIndex
CREATE INDEX "chat_conversations_assigned_to_status_idx" ON "chat_conversations"("assigned_to", "status");

-- CreateIndex
CREATE INDEX "chat_messages_conversation_id_created_at_idx" ON "chat_messages"("conversation_id", "created_at");

-- AddForeignKey
ALTER TABLE "email_campaigns" ADD CONSTRAINT "email_campaigns_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "email_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "chat_conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Chat transcripts, campaign deliveries, templates and campaigns are evidence: never deleted.
CREATE TRIGGER trg_chat_messages_no_delete BEFORE DELETE ON "chat_messages" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_campaign_recipients_no_delete BEFORE DELETE ON "campaign_recipients" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_message_templates_no_delete BEFORE DELETE ON "message_templates" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
CREATE TRIGGER trg_email_campaigns_no_delete BEFORE DELETE ON "email_campaigns" FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();

-- One approved version per template key.
CREATE UNIQUE INDEX "message_templates_one_approved" ON "message_templates"("key") WHERE "status" = 'APPROVED';

INSERT INTO "permissions" ("id", "key", "description") VALUES
  (gen_random_uuid(), 'comms.manage', 'Manage email templates, campaigns, announcements and the suppression list'),
  (gen_random_uuid(), 'comms.approve', 'Approve email templates and campaigns requested by another administrator'),
  (gen_random_uuid(), 'support.chat', 'Read and answer customer live chats')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r JOIN "permissions" p ON p."key" IN ('comms.manage', 'comms.approve', 'support.chat')
 WHERE r."key" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;
