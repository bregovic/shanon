-- CreateTable
CREATE TABLE "hr_parameters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL DEFAULT 'HR',
    "approver" VARCHAR(36),
    "sick_days" INTEGER DEFAULT 0,
    "sick_day_auto" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employment_num" VARCHAR(20) NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'full',
    "signed_date" DATE,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "probation_end" DATE,
    "position" VARCHAR(255),
    "workplace" VARCHAR(255),
    "manager" VARCHAR(36),
    "vacation_year" INTEGER,
    "vacation_entitled" DECIMAL(7,2),
    "vacation_carried" DECIMAL(7,2),
    "vacation_used" DECIMAL(7,2),
    "vacation_left" DECIMAL(7,2),
    "sick_days_used" INTEGER,
    "note" TEXT,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_employment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_employment_terms" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "weekly_hours" DECIMAL(7,2) NOT NULL DEFAULT 40,
    "work_days" VARCHAR(7) NOT NULL DEFAULT '12345',
    "day_start" VARCHAR(5) DEFAULT '08:00',
    "break_minutes" INTEGER DEFAULT 30,
    "vacation_weeks" DECIMAL(5,2) DEFAULT 4,
    "note" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_employment_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_attendance" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employment_id" UUID NOT NULL,
    "employee_id" UUID,
    "date" DATE NOT NULL,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'work',
    "hours" DECIMAL(7,2) NOT NULL,
    "start" VARCHAR(5),
    "end" VARCHAR(5),
    "source" VARCHAR(40) NOT NULL DEFAULT 'manual',
    "request_id" UUID,
    "note" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "request_num" VARCHAR(20) NOT NULL,
    "employee_id" UUID NOT NULL,
    "employment_id" UUID,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'vacation',
    "date_from" DATE NOT NULL,
    "date_to" DATE,
    "hours" DECIMAL(7,2),
    "note" VARCHAR(255),
    "status" VARCHAR(40) NOT NULL DEFAULT 'submitted',
    "approver" VARCHAR(36),
    "decided_by" VARCHAR(36),
    "decision" VARCHAR(255),
    "total_hours" DECIMAL(7,2),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_attendance_period" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "status" VARCHAR(40) NOT NULL DEFAULT 'open',
    "closed_by" VARCHAR(36),
    "closed_at" TIMESTAMP(3),
    "pending" INTEGER,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_attendance_period_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hr_parameters_tenant_id_company_id_idx" ON "hr_parameters"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_parameters_tenant_id_company_id_code_key" ON "hr_parameters"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "hr_employment_tenant_id_company_id_idx" ON "hr_employment"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "hr_employment_employee_id_idx" ON "hr_employment"("employee_id");

-- CreateIndex
CREATE INDEX "hr_employment_tenant_id_company_id_employee_id_idx" ON "hr_employment"("tenant_id", "company_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_employment_tenant_id_company_id_employment_num_key" ON "hr_employment"("tenant_id", "company_id", "employment_num");

-- CreateIndex
CREATE INDEX "hr_employment_terms_tenant_id_company_id_idx" ON "hr_employment_terms"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "hr_employment_terms_employment_id_idx" ON "hr_employment_terms"("employment_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_employment_terms_tenant_id_company_id_employment_id_vali_key" ON "hr_employment_terms"("tenant_id", "company_id", "employment_id", "valid_from");

-- CreateIndex
CREATE INDEX "hr_attendance_tenant_id_company_id_idx" ON "hr_attendance"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "hr_attendance_employment_id_idx" ON "hr_attendance"("employment_id");

-- CreateIndex
CREATE INDEX "hr_attendance_employee_id_idx" ON "hr_attendance"("employee_id");

-- CreateIndex
CREATE INDEX "hr_attendance_request_id_idx" ON "hr_attendance"("request_id");

-- CreateIndex
CREATE INDEX "hr_attendance_tenant_id_company_id_employment_id_date_idx" ON "hr_attendance"("tenant_id", "company_id", "employment_id", "date");

-- CreateIndex
CREATE INDEX "hr_attendance_tenant_id_company_id_employee_id_date_idx" ON "hr_attendance"("tenant_id", "company_id", "employee_id", "date");

-- CreateIndex
CREATE INDEX "hr_attendance_tenant_id_company_id_request_id_idx" ON "hr_attendance"("tenant_id", "company_id", "request_id");

-- CreateIndex
CREATE INDEX "hr_request_tenant_id_company_id_idx" ON "hr_request"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "hr_request_employee_id_idx" ON "hr_request"("employee_id");

-- CreateIndex
CREATE INDEX "hr_request_employment_id_idx" ON "hr_request"("employment_id");

-- CreateIndex
CREATE INDEX "hr_request_tenant_id_company_id_employee_id_date_from_idx" ON "hr_request"("tenant_id", "company_id", "employee_id", "date_from");

-- CreateIndex
CREATE INDEX "hr_request_tenant_id_company_id_status_idx" ON "hr_request"("tenant_id", "company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "hr_request_tenant_id_company_id_request_num_key" ON "hr_request"("tenant_id", "company_id", "request_num");

-- CreateIndex
CREATE INDEX "hr_attendance_period_tenant_id_company_id_idx" ON "hr_attendance_period"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_attendance_period_tenant_id_company_id_period_key" ON "hr_attendance_period"("tenant_id", "company_id", "period");

-- AddForeignKey
ALTER TABLE "hr_parameters" ADD CONSTRAINT "hr_parameters_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment" ADD CONSTRAINT "hr_employment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment" ADD CONSTRAINT "hr_employment_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_terms" ADD CONSTRAINT "hr_employment_terms_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_terms" ADD CONSTRAINT "hr_employment_terms_employment_id_fkey" FOREIGN KEY ("employment_id") REFERENCES "hr_employment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_employment_id_fkey" FOREIGN KEY ("employment_id") REFERENCES "hr_employment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "hr_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request" ADD CONSTRAINT "hr_request_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request" ADD CONSTRAINT "hr_request_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_request" ADD CONSTRAINT "hr_request_employment_id_fkey" FOREIGN KEY ("employment_id") REFERENCES "hr_employment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attendance_period" ADD CONSTRAINT "hr_attendance_period_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
