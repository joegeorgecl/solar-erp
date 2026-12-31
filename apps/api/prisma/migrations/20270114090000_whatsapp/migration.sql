-- CreateTable
CREATE TABLE "wa_accounts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "live" BOOLEAN NOT NULL DEFAULT false,
    "phone_number_id" TEXT,
    "waba_id" TEXT,
    "access_token" TEXT,
    "app_secret" TEXT,
    "verify_token" TEXT NOT NULL,
    "display_phone" TEXT,
    "verified_name" TEXT,
    "auto_create_leads" BOOLEAN NOT NULL DEFAULT true,
    "last_error" TEXT,
    "last_webhook_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wa_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_conversations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "lead_id" UUID,
    "assigned_to_id" UUID,
    "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_inbound_at" TIMESTAMP(3),
    "last_preview" TEXT,
    "unread" INTEGER NOT NULL DEFAULT 0,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_messages" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "outgoing" BOOLEAN NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT NOT NULL,
    "template_name" TEXT,
    "params" JSONB,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "meta_id" TEXT,
    "auto" TEXT,
    "sent_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_templates" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "category" TEXT NOT NULL DEFAULT 'UTILITY',
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "reason" TEXT,
    "meta_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wa_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_automations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "template_id" UUID,
    "enabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "wa_automations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wa_accounts_company_id_key" ON "wa_accounts"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "wa_accounts_phone_number_id_key" ON "wa_accounts"("phone_number_id");

-- CreateIndex
CREATE INDEX "wa_conversations_company_id_last_message_at_idx" ON "wa_conversations"("company_id", "last_message_at");

-- CreateIndex
CREATE INDEX "wa_conversations_company_id_lead_id_idx" ON "wa_conversations"("company_id", "lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "wa_conversations_company_id_phone_key" ON "wa_conversations"("company_id", "phone");

-- CreateIndex
CREATE INDEX "wa_messages_conversation_id_created_at_idx" ON "wa_messages"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "wa_messages_meta_id_idx" ON "wa_messages"("meta_id");

-- CreateIndex
CREATE INDEX "wa_messages_status_idx" ON "wa_messages"("status");

-- CreateIndex
CREATE UNIQUE INDEX "wa_templates_company_id_name_language_key" ON "wa_templates"("company_id", "name", "language");

-- CreateIndex
CREATE UNIQUE INDEX "wa_automations_company_id_event_key" ON "wa_automations"("company_id", "event");

-- AddForeignKey
ALTER TABLE "wa_accounts" ADD CONSTRAINT "wa_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_conversations" ADD CONSTRAINT "wa_conversations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_conversations" ADD CONSTRAINT "wa_conversations_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_conversations" ADD CONSTRAINT "wa_conversations_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_messages" ADD CONSTRAINT "wa_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_messages" ADD CONSTRAINT "wa_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "wa_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_messages" ADD CONSTRAINT "wa_messages_sent_by_id_fkey" FOREIGN KEY ("sent_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_templates" ADD CONSTRAINT "wa_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_automations" ADD CONSTRAINT "wa_automations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wa_automations" ADD CONSTRAINT "wa_automations_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "wa_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-level security: each company sees only its own WhatsApp data.
GRANT SELECT, INSERT, UPDATE, DELETE ON wa_accounts, wa_conversations, wa_messages, wa_templates, wa_automations TO crm_app;
ALTER TABLE wa_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_automations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON wa_accounts TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
CREATE POLICY tenant_isolation ON wa_conversations TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
CREATE POLICY tenant_isolation ON wa_messages TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
CREATE POLICY tenant_isolation ON wa_templates TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
CREATE POLICY tenant_isolation ON wa_automations TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
