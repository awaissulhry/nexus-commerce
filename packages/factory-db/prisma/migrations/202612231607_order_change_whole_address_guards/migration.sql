-- Written by hand (Prisma does not model checks and triggers). One new column; no policy changes here.
--
-- A customer's change may carry an address TYPED for the whole order ("OrderChangeRequest"."shipToTyped"), in place of one of its own
-- addresses. Accepting it writes it on the order ("SalesOrder"."shipTo"); it joins no address book.
--
-- NEW:
--   OrderChangeRequest_ship_to_typed_check    only a CHANGE says one, never beside a picked address, in the shape the order keeps
--                                             ("factory_line_ship_to_ok": line1, postalCode, city, a two-letter country; the rest optional).
-- UNCHANGED: "factory_order_change_request_guard" compares the whole row, so the address stays as it was written.

ALTER TABLE "OrderChangeRequest" ADD COLUMN "shipToTyped" JSONB;

ALTER TABLE "OrderChangeRequest" ADD CONSTRAINT "OrderChangeRequest_ship_to_typed_check"
  CHECK ("shipToTyped" IS NULL OR ("kind" = 'CHANGE' AND "shipToAddressId" IS NULL AND "factory_line_ship_to_ok"("shipToTyped")));
