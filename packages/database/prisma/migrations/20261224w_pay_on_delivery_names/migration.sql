-- Settings › Company › "Pay on delivery is called": the names that this business gives its own way to pay on delivery. Such an
-- order is not paid at the shop and is sent all the same; every other order the shop calls not paid stands apart in the ship queue.
-- Empty: only the names that Nexus knows count ("Cash on delivery", "Contrassegno", "Nachnahme" and the like).
--
-- Additive, with a default that is no function: the table is not written again. AccountSettings has one row for a business.
ALTER TABLE "AccountSettings" ADD COLUMN IF NOT EXISTS "payOnDeliveryNames" TEXT[] NOT NULL DEFAULT '{}';
