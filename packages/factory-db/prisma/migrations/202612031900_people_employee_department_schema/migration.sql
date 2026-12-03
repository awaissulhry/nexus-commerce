-- CreateTable
CREATE TABLE "EmployeeDepartment" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "employeeId" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "since" TIMESTAMPTZ(3) NOT NULL,
    "createdById" UUID,
    "until" TIMESTAMPTZ(3),
    "endedById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeDepartment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeDepartment_tenantId_employeeId_idx" ON "EmployeeDepartment"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "EmployeeDepartment_tenantId_departmentId_idx" ON "EmployeeDepartment"("tenantId", "departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeDepartment_tenantId_employeeId_departmentId_since_key" ON "EmployeeDepartment"("tenantId", "employeeId", "departmentId", "since");

-- AddForeignKey
ALTER TABLE "EmployeeDepartment" ADD CONSTRAINT "EmployeeDepartment_tenantId_employeeId_fkey" FOREIGN KEY ("tenantId", "employeeId") REFERENCES "Employee"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "EmployeeDepartment" ADD CONSTRAINT "EmployeeDepartment_tenantId_departmentId_fkey" FOREIGN KEY ("tenantId", "departmentId") REFERENCES "Department"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

