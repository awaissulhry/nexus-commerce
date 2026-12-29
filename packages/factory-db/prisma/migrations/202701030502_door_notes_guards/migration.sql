-- "Written at the door" (prisma/schema/door-notes.prisma): the rules Prisma does not model.
--
--   DoorNote   starts WAITING; what was written, by whom and when never changes; WAITING → USED | SENT_BACK | TAKEN_BACK, and USED → WAITING
--              (the goods taken out of stock again); how it ended is written once. USED exactly with its receipt; not waiting exactly with when it ended. Never deleted.
CREATE FUNCTION "factory_door_note_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inventory: note % at the door is used, sent back or taken back, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'WAITING' THEN
      RAISE EXCEPTION 'inventory: note % at the door starts WAITING', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF (NEW."id", NEW."tenantId", NEW."companyId", NEW."siteId", NEW."supplierName", NEW."supplierId", NEW."lines", NEW."paper", NEW."word", NEW."writtenAt", NEW."writtenById", NEW."onFloor", NEW."createdAt")
       IS DISTINCT FROM
       (OLD."id", OLD."tenantId", OLD."companyId", OLD."siteId", OLD."supplierName", OLD."supplierId", OLD."lines", OLD."paper", OLD."word", OLD."writtenAt", OLD."writtenById", OLD."onFloor", OLD."createdAt") THEN
      RAISE EXCEPTION 'inventory: what was written at the door (note %) never changes', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" = OLD."status" AND (NEW."receiptId", NEW."endedAt", NEW."endedById", NEW."endedWord") IS DISTINCT FROM (OLD."receiptId", OLD."endedAt", OLD."endedById", OLD."endedWord") THEN
      RAISE EXCEPTION 'inventory: how note % at the door ended is written once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (OLD."status" = 'WAITING' OR (OLD."status" = 'USED' AND NEW."status" = 'WAITING')) THEN
      RAISE EXCEPTION 'inventory: note % at the door cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW."status" = 'USED') <> (NEW."receiptId" IS NOT NULL) OR (NEW."status" = 'WAITING') <> (NEW."endedAt" IS NULL)
     OR btrim(NEW."supplierName") = '' OR jsonb_typeof(NEW."lines") <> 'array' OR jsonb_array_length(NEW."lines") = 0 THEN
    RAISE EXCEPTION 'inventory: note % at the door names who came and what, its receipt exactly when it was used, and when it ended exactly when it waits no more', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "DoorNote_guard" BEFORE INSERT OR UPDATE OR DELETE ON "DoorNote"
  FOR EACH ROW EXECUTE FUNCTION "factory_door_note_guard"();
