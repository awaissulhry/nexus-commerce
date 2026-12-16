-- Written by hand (Prisma does not model triggers), after the generated 202612161500_returns_customer_numbers_schema and before
-- the policy migration. When the migrations are renumbered, keep this file as it is under its new timestamp (between the two).

-- The brand wall (Owner rule 2026-11-16: "one brand must not be able to see anything related to any other brand"), the last two
-- gaps. ADDITIVE: three nullable columns; no earlier function is redefined.
--
--   ReturnAuthorisation, Complaint   customerSeq, "Your return 7", "Your complaint 3": each customer's own running number, given by
--                                    the database as Inquiry's and Quote's are (factory_customer_seq_give of
--                                    202611170111_sales_customer_numbers_th_guards, unchanged: 1, 2, 3 … per tenant, company and
--                                    customer, whoever makes the row — portal, claim link or office; never changed). So no customer
--                                    reads from the shared RETURN and COMPLAINT series how many returns and complaints the others
--                                    have. The rows made before are numbered here once, per customer in the order they were made
--                                    (createdAt, then id), with the tables' own guards off for that one statement each.
--   User.askedEmail                  the address a brand's admin asked to invite while somebody else holds it (the office or another
--                                    organisation). The row is a person who can never sign in: a partner person, INVITED or
--                                    DEACTIVATED, whose e-mail is a placeholder under "held.invalid" (a name that never resolves).
--                                    Held here for every login: such a row never becomes ACTIVE or SUSPENDED.
--
-- As every guard: a refusal is a check_violation (SQLSTATE 23514) in words, naming no other customer.

ALTER TABLE "ReturnAuthorisation" DISABLE TRIGGER USER;
UPDATE "ReturnAuthorisation" t SET "customerSeq" = n.seq
  FROM (SELECT "id", row_number() OVER (PARTITION BY "tenantId", "companyId", "partyId" ORDER BY "createdAt", "id") AS seq FROM "ReturnAuthorisation") n
 WHERE t."id" = n."id";
ALTER TABLE "ReturnAuthorisation" ENABLE TRIGGER USER;

ALTER TABLE "Complaint" DISABLE TRIGGER USER;
UPDATE "Complaint" t SET "customerSeq" = n.seq
  FROM (SELECT "id", row_number() OVER (PARTITION BY "tenantId", "companyId", "partyId" ORDER BY "createdAt", "id") AS seq FROM "Complaint") n
 WHERE t."id" = n."id";
ALTER TABLE "Complaint" ENABLE TRIGGER USER;

CREATE TRIGGER "ReturnAuthorisation_customer_seq" BEFORE INSERT OR UPDATE OF "partyId", "customerSeq" ON "ReturnAuthorisation"
  FOR EACH ROW EXECUTE FUNCTION "factory_customer_seq_give"();
CREATE TRIGGER "Complaint_customer_seq" BEFORE INSERT OR UPDATE OF "partyId", "customerSeq" ON "Complaint"
  FOR EACH ROW EXECUTE FUNCTION "factory_customer_seq_give"();

CREATE FUNCTION "factory_user_asked_email_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."askedEmail" IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW."audience" <> 'PARTNER' OR NEW."status"::text NOT IN ('INVITED', 'DEACTIVATED') OR NEW."email" NOT LIKE '%@held.invalid' THEN
    RAISE EXCEPTION 'portal: person % was asked for at an address that is not free: they wait (INVITED or DEACTIVATED, with no address of their own) and never sign in', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER "User_asked_email_guard" BEFORE INSERT OR UPDATE OF "askedEmail", "email", "status", "audience" ON "User"
  FOR EACH ROW EXECUTE FUNCTION "factory_user_asked_email_guard"();
