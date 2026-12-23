-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "addedByMistakeAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "EmployeePastStay" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "employeeId" UUID NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "returnedOn" DATE NOT NULL,
    "returnedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "takenBackAt" TIMESTAMPTZ(3),
    "takenBackById" UUID,

    CONSTRAINT "EmployeePastStay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeePastStay_tenantId_employeeId_idx" ON "EmployeePastStay"("tenantId", "employeeId");

-- AddForeignKey
ALTER TABLE "EmployeePastStay" ADD CONSTRAINT "EmployeePastStay_tenantId_employeeId_fkey" FOREIGN KEY ("tenantId", "employeeId") REFERENCES "Employee"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

