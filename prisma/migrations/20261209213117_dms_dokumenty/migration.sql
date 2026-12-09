-- CreateTable
CREATE TABLE "org_attachment_type" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(255),
    "sort_order" INTEGER,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "org_attachment_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_attachment_type_field" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "sort_order" INTEGER,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'text',
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "org_attachment_type_field_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dms_folder_level" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "dms_folder_level_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dms_folder" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "parent_id" UUID,
    "code" VARCHAR(20) NOT NULL,
    "path" VARCHAR(200),
    "name" VARCHAR(120) NOT NULL,
    "level" INTEGER,
    "level_name" VARCHAR(120),
    "type_id" UUID,
    "sort_order" INTEGER,
    "description" VARCHAR(255),
    "source_object" VARCHAR(40),
    "source_condition" VARCHAR(500),
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "dms_folder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dms_document" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "doc_num" VARCHAR(20),
    "name" VARCHAR(120) NOT NULL,
    "folder_id" UUID,
    "type_id" UUID,
    "doc_date" DATE,
    "description" TEXT,
    "file_id" VARCHAR(36),
    "source_file_id" VARCHAR(36),
    "linked" BOOLEAN NOT NULL DEFAULT false,
    "file_name" VARCHAR(255),
    "mime" VARCHAR(120),
    "size" INTEGER,
    "added_at" TIMESTAMP(3),
    "added_by" VARCHAR(36),
    "source_object" VARCHAR(40),
    "source_id" VARCHAR(36),
    "source_title" VARCHAR(200),
    "meta_text" VARCHAR(2000),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "dms_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dms_document_value" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "type_id" UUID,
    "field_id" UUID NOT NULL,
    "value" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "dms_document_value_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "org_attachment_type_tenant_id_company_id_idx" ON "org_attachment_type"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "org_attachment_type_tenant_id_company_id_code_key" ON "org_attachment_type"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "org_attachment_type_field_tenant_id_company_id_idx" ON "org_attachment_type_field"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "org_attachment_type_field_type_id_idx" ON "org_attachment_type_field"("type_id");

-- CreateIndex
CREATE UNIQUE INDEX "org_attachment_type_field_tenant_id_company_id_type_id_code_key" ON "org_attachment_type_field"("tenant_id", "company_id", "type_id", "code");

-- CreateIndex
CREATE INDEX "dms_folder_level_tenant_id_company_id_idx" ON "dms_folder_level"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "dms_folder_level_tenant_id_company_id_position_key" ON "dms_folder_level"("tenant_id", "company_id", "position");

-- CreateIndex
CREATE INDEX "dms_folder_tenant_id_company_id_idx" ON "dms_folder"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "dms_folder_parent_id_idx" ON "dms_folder"("parent_id");

-- CreateIndex
CREATE INDEX "dms_folder_type_id_idx" ON "dms_folder"("type_id");

-- CreateIndex
CREATE INDEX "dms_folder_tenant_id_company_id_parent_id_idx" ON "dms_folder"("tenant_id", "company_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "dms_folder_tenant_id_company_id_path_key" ON "dms_folder"("tenant_id", "company_id", "path");

-- CreateIndex
CREATE INDEX "dms_document_tenant_id_company_id_idx" ON "dms_document"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "dms_document_folder_id_idx" ON "dms_document"("folder_id");

-- CreateIndex
CREATE INDEX "dms_document_type_id_idx" ON "dms_document"("type_id");

-- CreateIndex
CREATE INDEX "dms_document_tenant_id_company_id_folder_id_idx" ON "dms_document"("tenant_id", "company_id", "folder_id");

-- CreateIndex
CREATE INDEX "dms_document_tenant_id_company_id_source_file_id_idx" ON "dms_document"("tenant_id", "company_id", "source_file_id");

-- CreateIndex
CREATE INDEX "dms_document_tenant_id_company_id_source_object_source_id_idx" ON "dms_document"("tenant_id", "company_id", "source_object", "source_id");

-- CreateIndex
CREATE INDEX "dms_document_tenant_id_company_id_added_at_idx" ON "dms_document"("tenant_id", "company_id", "added_at");

-- CreateIndex
CREATE INDEX "dms_document_value_tenant_id_company_id_idx" ON "dms_document_value"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "dms_document_value_document_id_idx" ON "dms_document_value"("document_id");

-- CreateIndex
CREATE INDEX "dms_document_value_type_id_idx" ON "dms_document_value"("type_id");

-- CreateIndex
CREATE INDEX "dms_document_value_field_id_idx" ON "dms_document_value"("field_id");

-- CreateIndex
CREATE INDEX "dms_document_value_tenant_id_company_id_field_id_value_idx" ON "dms_document_value"("tenant_id", "company_id", "field_id", "value");

-- CreateIndex
CREATE UNIQUE INDEX "dms_document_value_tenant_id_company_id_document_id_field_i_key" ON "dms_document_value"("tenant_id", "company_id", "document_id", "field_id");

-- AddForeignKey
ALTER TABLE "org_attachment_type" ADD CONSTRAINT "org_attachment_type_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_attachment_type_field" ADD CONSTRAINT "org_attachment_type_field_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_attachment_type_field" ADD CONSTRAINT "org_attachment_type_field_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "org_attachment_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_folder_level" ADD CONSTRAINT "dms_folder_level_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_folder" ADD CONSTRAINT "dms_folder_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_folder" ADD CONSTRAINT "dms_folder_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "dms_folder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_folder" ADD CONSTRAINT "dms_folder_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "org_attachment_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_document" ADD CONSTRAINT "dms_document_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_document" ADD CONSTRAINT "dms_document_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "dms_folder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_document" ADD CONSTRAINT "dms_document_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "org_attachment_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_document_value" ADD CONSTRAINT "dms_document_value_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_document_value" ADD CONSTRAINT "dms_document_value_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "dms_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_document_value" ADD CONSTRAINT "dms_document_value_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "org_attachment_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dms_document_value" ADD CONSTRAINT "dms_document_value_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "org_attachment_type_field"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
