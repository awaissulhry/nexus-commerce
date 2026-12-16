-- Written by hand (Prisma does not model triggers); no schema folder of its own. When the migrations are renumbered, keep this file
-- as it is under its new timestamp, before its policy folder.

-- The brand wall (Owner rule 2026-11-16: "one brand must not be able to see anything related to any other brand"): a garment's
-- serial is on the brand's own label and papers. While every GARMENT_SERIAL block started above the highest one, two serials told
-- how many garments were made for everybody in between. A block of GARMENT_SERIAL now starts at a random free place (apps/factory-api
-- platform/numbering/scan-ids drawFreeRange) and overlaps no block of its kind; every other kind still starts above its highest.
-- No row changes: the blocks handed out before stay as they are.
--
-- factory_number_block_guard: whole, from 202610317101_leather_stock_w2b_guards; only the GARMENT_SERIAL branch of the overlap
-- check is new.
CREATE OR REPLACE FUNCTION "factory_number_block_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  session_tenant uuid := NULLIF(current_setting('factory.tenant_id', true), '')::uuid;
  device_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'number block %: a block is closed, never deleted (its numbers stay handed out)', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."kind"::text NOT IN ('BUNDLE', 'HIDE', 'GARMENT_SERIAL', 'COUPON', 'ROLL', 'REMNANT') THEN
    RAISE EXCEPTION 'number block %: % is a document kind; its numbers come from a number series', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (NEW."kind", NEW."purpose", NEW."fromRef", NEW."toRef", NEW."deviceId", NEW."requestId", NEW."createdAt")
       IS DISTINCT FROM (OLD."kind", OLD."purpose", OLD."fromRef", OLD."toRef", OLD."deviceId", OLD."requestId", OLD."createdAt") THEN
      RAISE EXCEPTION 'number block %: its kind, purpose, range, tablet and origin never change; close it instead', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."status" = 'CLOSED' AND (NEW."status", NEW."closedAt", NEW."closedReason") IS DISTINCT FROM (OLD."status", OLD."closedAt", OLD."closedReason") THEN
      RAISE EXCEPTION 'number block %: a closed block stays closed', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."status" = 'CLOSED' AND OLD."status" = 'ACTIVE' THEN
      -- The same lock as a use of its numbers: a use in flight lands before the closing, or sees the block closed.
      PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.number-block', OLD."tenantId"::text, OLD."id"::text), 0));
    END IF;
  ELSE
    IF NEW."fromRef" < 1 OR NEW."toRef" < NEW."fromRef" OR NEW."toRef" - NEW."fromRef" + 1 > 1000 THEN
      RAISE EXCEPTION 'number block %: a block holds 1 to 1000 references from 1 up (% to %)', NEW."id", NEW."fromRef", NEW."toRef"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> 'ACTIVE' THEN
      RAISE EXCEPTION 'number block %: a block starts open', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."purpose" = 'DEVICE') <> (NEW."deviceId" IS NOT NULL) THEN
      RAISE EXCEPTION 'number block %: a DEVICE block names its tablet and an ONLINE block none', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."status" = 'CLOSED' AND (NEW."closedAt" IS NULL OR NEW."closedReason" IS NULL OR btrim(NEW."closedReason") = '') THEN
    RAISE EXCEPTION 'number block %: a closed block says when and why it was closed', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."status" = 'ACTIVE' AND (NEW."closedAt" IS NOT NULL OR NEW."closedReason" IS NOT NULL) THEN
    RAISE EXCEPTION 'number block %: an open block has no closing time or reason', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RETURN NEW;
  END IF;

  -- INSERT, in the session's own tenant (another tenant's row is left to row-level security).
  IF NEW."tenantId" IS NULL OR (session_tenant IS NOT NULL AND NEW."tenantId" IS DISTINCT FROM session_tenant) THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.scan-ids', NEW."tenantId"::text, NEW."kind"::text), 0));
  IF NEW."kind"::text = 'GARMENT_SERIAL' THEN
    -- A random free place (factory-domain numbering/blocks scatteredRange): it overlaps no block of its kind.
    IF EXISTS (SELECT 1 FROM "NumberBlock" b WHERE b."tenantId" = NEW."tenantId" AND b."kind" = NEW."kind" AND b."fromRef" <= NEW."toRef" AND b."toRef" >= NEW."fromRef") THEN
      RAISE EXCEPTION 'number block %: some of the % references % to % were handed out already; a block overlaps no block of its kind', NEW."id", NEW."kind", NEW."fromRef", NEW."toRef"
        USING ERRCODE = 'unique_violation';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM "NumberBlock" b WHERE b."tenantId" = NEW."tenantId" AND b."kind" = NEW."kind" AND b."toRef" >= NEW."fromRef") THEN
    RAISE EXCEPTION 'number block %: % references from % were handed out already; a block starts above every block of its kind', NEW."id", NEW."kind", NEW."fromRef"
      USING ERRCODE = 'unique_violation';
  END IF;
  IF NEW."purpose" = 'DEVICE' THEN
    SELECT d."status"::text INTO device_status FROM "Device" d WHERE d."tenantId" = NEW."tenantId" AND d."id" = NEW."deviceId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'number block %: tablet % is not one this session may reserve numbers for (unknown, or at another site)', NEW."id", NEW."deviceId"
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF device_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'number block %: tablet % is %; only an enrolled, active tablet gets numbers', NEW."id", NEW."deviceId", device_status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
