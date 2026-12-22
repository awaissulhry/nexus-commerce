-- Written by hand (Prisma does not model partial indexes). When the migrations are renumbered, keep this file as it is under its new timestamp.
--
-- "Does this company sew for the measures of a person?" (the parts a company uses, read with every page): the order lines with a measurement
-- profile are few or none, so without this index the answer "none" reads every order line of the company. It holds only those few lines.
CREATE INDEX "SalesOrderLine_with_profile_idx" ON "SalesOrderLine" ("tenantId", "companyId") WHERE "measurementProfileId" IS NOT NULL;
