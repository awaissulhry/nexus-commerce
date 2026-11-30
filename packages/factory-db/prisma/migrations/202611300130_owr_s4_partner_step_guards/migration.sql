-- owr-s4-9 (lane owr- "the order workflow, the rest", S4 small grant wave, ADDITIVE, under the schema token; design walk 17,
-- prototype core.js plAddTier: "The CUSTOMER never changes a price: it ASKS ... Both can add a product and a quantity step.").
-- Written by hand, after 202611300122 and before the regenerated policy folder 202611300131_owr_s4_policies. No schema change:
-- ownership/agreed-prices.json gives the partner role INSERT on "AgreedPriceStep" (select + insert; still no update, no delete;
-- createdById stays hidden, so the customer never writes it and never reads the office person who typed a step).
--
-- factory_agreed_price_step_partner_check + trigger AgreedPriceStep_partner_insert (BEFORE INSERT): a NEW guard that acts only
--                        for a portal session (current_user factory_partner_runtime, as the book guard's partner flag); every
--                        other login passes at once. A customer's step:
--                          - from 1 piece or more, at place 0 or more (the office's range, said in the guard's words before the
--                            range check speaks);
--                          - after every step of the customer's year (plAddTier adds a step at the end, never between two; a
--                            year never started stores its three first steps in order, 1 · 51 · 101, in one statement: a BEFORE
--                            row trigger sees the rows the same statement wrote before). The same quantity twice is refused
--                            here too, and by the generated unique key (tenantId, partyId, year, fromQty);
--                          - its person none (the column is not granted to the portal; the audit row of the command names who
--                            added it) or a PARTNER user of the customer (factory_brand_book_portal_person).
--                        Its own customer only: row-level security (WITH CHECK on partyId) refuses another customer's step after
--                        this trigger; the guard reads only the session's own steps and users. No year rule: the book guards
--                        hold none (years 2000 to 2999, AgreedPriceStep_range_check).
-- USED, NOT REDEFINED: "factory_brand_book_portal_person" (…_owr_book_prices_guards). "factory_agreed_price_step_guard" (version 1
-- at birth; customer, year, creation and author never change) stays as it is and still runs (AFTER INSERT OR UPDATE).
-- A step carries no price and no state: the customer's step gets its asks as AgreedPriceAsk rows (OPEN, no wish), which the
-- portal already inserts under factory_agreed_price_ask_guard; the portal still holds no INSERT on "AgreedPrice".
-- Every existing row passes (a BEFORE INSERT trigger; no row is read again).

CREATE FUNCTION "factory_agreed_price_step_partner_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user <> 'factory_partner_runtime' THEN
    RETURN NEW;
  END IF;
  IF NEW."fromQty" IS NULL OR NEW."fromQty" < 1 OR NEW."seq" IS NULL OR NEW."seq" < 0 THEN
    RAISE EXCEPTION 'agreed prices: a quantity step starts at 1 piece or more'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "AgreedPriceStep" s
              WHERE s."tenantId" = NEW."tenantId" AND s."partyId" = NEW."partyId" AND s."year" = NEW."year"
                AND s."fromQty" >= NEW."fromQty") THEN
    RAISE EXCEPTION 'agreed prices: the customer adds a quantity step after the last one'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."createdById" IS NOT NULL AND NOT "factory_brand_book_portal_person"(NEW."tenantId", NEW."partyId", NEW."createdById") THEN
    RAISE EXCEPTION 'agreed prices: a quantity step of the customer names no person, or a portal person of its customer'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "AgreedPriceStep_partner_insert" BEFORE INSERT ON "AgreedPriceStep"
  FOR EACH ROW EXECUTE FUNCTION "factory_agreed_price_step_partner_check"();
