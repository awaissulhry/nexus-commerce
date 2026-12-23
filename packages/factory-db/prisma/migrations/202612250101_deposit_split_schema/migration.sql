-- What is taken off a deposit is placed again in more than one part: on each invoice it pays, and the rest on the deposit.
DROP INDEX "PaymentAllocation_tenantId_carriedFromId_key";
CREATE INDEX "PaymentAllocation_tenantId_carriedFromId_idx" ON "PaymentAllocation"("tenantId", "carriedFromId");

-- What a customer paid before comes off the first invoice at once: on for a company that says nothing else. What is set stays as it is.
ALTER TABLE "ReceivablesSettings" ALTER COLUMN "depositAutoCarryOn" SET DEFAULT true;
