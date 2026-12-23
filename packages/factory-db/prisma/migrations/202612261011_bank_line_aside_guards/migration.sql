-- A line of the bank put away, and its way back (hand-written). Its own functions only; the line's own guard is untouched: what the bank said never
-- changes.
--
--   factory_bank_line_aside_guard  one that stands per line; never of a line that is matched; a cost of the bank is money that went out; it never
--                                  changes but for being taken back once, with when and by whom together
--   factory_bank_match_aside_guard nothing is matched with a line that is put away
--   Never deleted, never truncated.

CREATE UNIQUE INDEX "BankLineAside_one_stands_per_line" ON "BankLineAside" ("tenantId", "bankLineId") WHERE "backAt" IS NULL;

CREATE FUNCTION "factory_bank_line_aside_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF OLD."backAt" IS NOT NULL OR to_jsonb(NEW) - 'backAt' - 'backById' IS DISTINCT FROM to_jsonb(OLD) - 'backAt' - 'backById'
       OR NEW."backAt" IS NULL OR NEW."backById" IS NULL THEN
      RAISE EXCEPTION 'bank: putting a line away (%) never changes; it is taken back once, with when and by whom', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."backAt" IS NOT NULL OR NEW."backById" IS NOT NULL THEN
    RAISE EXCEPTION 'bank: line % is put away first and taken back later', NEW."bankLineId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'BANK_COST' AND EXISTS (SELECT 1 FROM "BankLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."bankLineId" AND l."amount" > 0) THEN
    RAISE EXCEPTION 'bank: line % is money that came in: it is no cost of the bank', NEW."bankLineId"
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "BankMatch" m WHERE m."tenantId" = NEW."tenantId" AND m."bankLineId" = NEW."bankLineId" AND m."acceptedAt" IS NOT NULL AND m."reversedAt" IS NULL) THEN
    RAISE EXCEPTION 'bank: line % is matched: take that back before it is put away', NEW."bankLineId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "BankLineAside_guard" AFTER INSERT OR UPDATE ON "BankLineAside"
  FOR EACH ROW EXECUTE FUNCTION "factory_bank_line_aside_guard"();
CREATE TRIGGER "BankLineAside_never_deleted" BEFORE DELETE ON "BankLineAside"
  FOR EACH ROW EXECUTE FUNCTION "factory_bank_never_deleted"();
CREATE TRIGGER "BankLineAside_no_truncate" BEFORE TRUNCATE ON "BankLineAside"
  FOR EACH STATEMENT EXECUTE FUNCTION "factory_bank_refuse_truncate"();

CREATE FUNCTION "factory_bank_match_aside_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."acceptedAt" IS NOT NULL AND NEW."reversedAt" IS NULL
     AND EXISTS (SELECT 1 FROM "BankLineAside" a WHERE a."tenantId" = NEW."tenantId" AND a."bankLineId" = NEW."bankLineId" AND a."backAt" IS NULL) THEN
    RAISE EXCEPTION 'bank: line % is put away: take that back before it is matched', NEW."bankLineId"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "BankMatch_aside_guard" AFTER INSERT OR UPDATE ON "BankMatch"
  FOR EACH ROW EXECUTE FUNCTION "factory_bank_match_aside_guard"();
