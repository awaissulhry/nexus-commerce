-- owr-s2-9b (owr- "orders, both doors", S2 server; LF2 shared-asks 2026-11-30 06:46 → lead 14's answer 07:13): the customer's
-- answer to the factory's file for its own ask (prototype files.js:28 "Accept" / "Ask again…" with a why, 101-104 fileAccept /
-- fileAgain). Hand-written, between this wave's generated schema folder (CustomerFileAsk.acceptedAt, acceptedById, askedAgainAt,
-- askedAgainWhy, rounds; SalesFeeKind CHARGE) and its policy folder. ADDITIVE: no row of before changes meaning (every earlier ask is
-- round 1, neither accepted nor asked again).
--
-- REDEFINES `factory_customer_file_ask_guard` of …_owr_chat_rest_guards (owr-b-1, never redefined since) word for word, but the lines
-- marked owr-s2-9b. The triggers CustomerFileAsk_guard and CustomerFileAsk_no_truncate stay as they are.
--
--   One ask = one ROUND. An ARRIVED ask (answered with a file) ends in one of two ways, by the customer (a portal session, an active
--   portal person of the ask's party), once:
--     accepted      acceptedAt + acceptedById (both or none): the file that came is right; the ask is done.
--     asked again   askedAgainAt + askedAgainWhy (both or none; the why 1 to 200 characters, trimmed): the file is not right. The ask
--                   KEEPS its answer (the file, when, who: nothing is erased); the next round is a NEW ask of the same order and words,
--                   born open at `rounds` = this round + 1 (lead 14: "ask-again KEEPS the earlier answer rows: a new round").
--   A round n > 1 is born only while the order holds an asked-again round n − 1 of the same words that no other round n follows
--   (the count of asked-again rounds n − 1 of the order and words is at least the count of rounds n).
--   The office never writes the customer's answer (accept / ask again): a factory_runtime update that changes one of those four
--   columns is refused. A portal session changes only withdrawnAt, the four answer columns, the version and updatedAt.
CREATE OR REPLACE FUNCTION "factory_customer_file_ask_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  partner CONSTANT boolean := current_user = 'factory_partner_runtime';
  -- owr-s2-9b: + the customer's answer (accept / ask again).
  partner_columns CONSTANT text[] := ARRAY['withdrawnAt', 'acceptedAt', 'acceptedById', 'askedAgainAt', 'askedAgainWhy', 'version', 'updatedAt'];
  order_party uuid;
  order_company uuid;
  person record;
  -- owr-s2-9b: the rounds before and of this one, of the ask's order and words.
  earlier integer;
  same_round integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'orders: a customer''s ask for a file is answered or withdrawn, never removed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."version" <> 1 OR NEW."answeredFileId" IS NOT NULL OR NEW."answeredAt" IS NOT NULL OR NEW."answeredById" IS NOT NULL OR NEW."withdrawnAt" IS NOT NULL THEN
      RAISE EXCEPTION 'orders: a new ask for a file is open (not answered, not withdrawn), at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-s2-9b: born neither accepted nor asked again.
    IF NEW."acceptedAt" IS NOT NULL OR NEW."acceptedById" IS NOT NULL OR NEW."askedAgainAt" IS NOT NULL OR NEW."askedAgainWhy" IS NOT NULL THEN
      RAISE EXCEPTION 'orders: a new ask for a file is neither accepted nor asked again'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."recordType" = 'SalesOrder' THEN
      SELECT o."partyId", o."companyId" INTO order_party, order_company FROM "SalesOrder" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
    ELSIF NEW."recordType" = 'PortalOrderRequest' THEN
      SELECT o."partyId", o."companyId" INTO order_party, order_company FROM "PortalOrderRequest" o WHERE o."tenantId" = NEW."tenantId" AND o."id" = NEW."recordId";
    ELSE
      RAISE EXCEPTION 'orders: a customer asks for a file on a SalesOrder or a PortalOrderRequest, not a %', NEW."recordType"
        USING ERRCODE = 'check_violation';
    END IF;
    IF order_party IS NULL OR order_party <> NEW."partyId" OR NEW."companyId" IS DISTINCT FROM order_company THEN
      RAISE EXCEPTION 'orders: a customer asks for a file on one of its own orders (its customer and company)'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."askedById", NEW."partyId") p;
    IF person.kind IS DISTINCT FROM 'PORTAL' OR NOT person.active THEN
      RAISE EXCEPTION 'orders: a file is asked for by an active person of the order''s own customer'
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-s2-9b: a later round follows an asked-again round of the same order and words, one round for each.
    IF NEW."rounds" > 1 THEN
      SELECT count(*) FILTER (WHERE a."rounds" = NEW."rounds" - 1 AND a."askedAgainAt" IS NOT NULL),
             count(*) FILTER (WHERE a."rounds" = NEW."rounds")
        INTO earlier, same_round
        FROM "CustomerFileAsk" a
       WHERE a."tenantId" = NEW."tenantId" AND a."recordType" = NEW."recordType" AND a."recordId" = NEW."recordId"
         AND a."partyId" = NEW."partyId" AND a."what" = NEW."what";
      IF earlier < same_round THEN
        RAISE EXCEPTION 'orders: round % of an ask for a file follows an ask of the same order and words that was asked again', NEW."rounds"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    -- owr-s2-9b: + the round never changes.
    IF (NEW."id", NEW."companyId", NEW."partyId", NEW."recordType", NEW."recordId", NEW."what", NEW."dueOn", NEW."askedById", NEW."createdAt", NEW."rounds")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."partyId", OLD."recordType", OLD."recordId", OLD."what", OLD."dueOn", OLD."askedById", OLD."createdAt", OLD."rounds") THEN
      RAISE EXCEPTION 'orders: the order, words, day, asker and round of ask % never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'orders: the version of ask % goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."answeredAt" IS NOT NULL AND (NEW."answeredFileId", NEW."answeredAt", NEW."answeredById") IS DISTINCT FROM (OLD."answeredFileId", OLD."answeredAt", OLD."answeredById") THEN
      RAISE EXCEPTION 'orders: ask % is answered; its answer never changes', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."withdrawnAt" IS NOT NULL AND NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt" THEN
      RAISE EXCEPTION 'orders: ask % is withdrawn once; it stays withdrawn', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."withdrawnAt" IS NOT NULL AND OLD."answeredAt" IS NULL AND NEW."answeredAt" IS NOT NULL THEN
      RAISE EXCEPTION 'orders: ask % is withdrawn; it is not answered any more', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    -- owr-s2-9b: the customer's answer once — accepted stays accepted, asked again stays asked again.
    IF OLD."acceptedAt" IS NOT NULL AND (NEW."acceptedAt", NEW."acceptedById") IS DISTINCT FROM (OLD."acceptedAt", OLD."acceptedById") THEN
      RAISE EXCEPTION 'orders: the file of ask % is accepted once; it stays accepted', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."askedAgainAt" IS NOT NULL AND (NEW."askedAgainAt", NEW."askedAgainWhy") IS DISTINCT FROM (OLD."askedAgainAt", OLD."askedAgainWhy") THEN
      RAISE EXCEPTION 'orders: ask % is asked again once; its next round is a new ask', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    -- owr-s2-9b: the office never writes the customer's answer.
    IF current_user = 'factory_runtime'
       AND (NEW."acceptedAt", NEW."acceptedById", NEW."askedAgainAt", NEW."askedAgainWhy") IS DISTINCT FROM (OLD."acceptedAt", OLD."acceptedById", OLD."askedAgainAt", OLD."askedAgainWhy") THEN
      RAISE EXCEPTION 'orders: only the customer accepts the file of ask %, or asks again', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF partner AND (to_jsonb(NEW) - partner_columns) IS DISTINCT FROM (to_jsonb(OLD) - partner_columns) THEN
      RAISE EXCEPTION 'orders: a portal session only withdraws its ask %, accepts its file or asks again', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW."what" IS NULL OR btrim(NEW."what") <> NEW."what" OR NEW."what" = '' OR length(NEW."what") > 200 THEN
    RAISE EXCEPTION 'orders: which file is asked for is said in 1 to 200 characters, with no space at either end'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."answeredFileId" IS NULL) <> (NEW."answeredAt" IS NULL) OR (NEW."answeredAt" IS NULL) <> (NEW."answeredById" IS NULL) THEN
    RAISE EXCEPTION 'orders: an ask for a file is answered with the file, when and who, all three or none'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."answeredAt" IS NOT NULL AND NEW."withdrawnAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."withdrawnAt" IS NULL) THEN
    RAISE EXCEPTION 'orders: an answered ask for a file is not withdrawn'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."answeredAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."answeredAt" IS NULL) THEN
    IF NEW."answeredAt" < NEW."createdAt" THEN
      RAISE EXCEPTION 'orders: an ask for a file is answered after it was asked'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."answeredById", NULL) p;
    IF person.kind IS DISTINCT FROM 'OFFICE' OR NOT person.active THEN
      RAISE EXCEPTION 'orders: an ask for a file is answered by an active office person'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "StoredFile" f
                    WHERE f."tenantId" = NEW."tenantId" AND f."id" = NEW."answeredFileId" AND f."recordType" = NEW."recordType"
                      AND f."recordId" = NEW."recordId" AND f."partyId" = NEW."partyId" AND f."status"::text = 'AVAILABLE') THEN
      RAISE EXCEPTION 'orders: an ask for a file is answered with an available file of its order, shared with its customer'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- owr-s2-9b: the round, and the customer's answer (accept / ask again) on every row.
  IF NEW."rounds" IS NULL OR NEW."rounds" < 1 THEN
    RAISE EXCEPTION 'orders: an ask for a file is round 1 or later'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."acceptedAt" IS NULL) <> (NEW."acceptedById" IS NULL) THEN
    RAISE EXCEPTION 'orders: the file of an ask is accepted with when and who, both or neither'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."askedAgainAt" IS NULL) <> (NEW."askedAgainWhy" IS NULL) THEN
    RAISE EXCEPTION 'orders: an ask is asked again with when and why, both or neither'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."askedAgainWhy" IS NOT NULL AND (btrim(NEW."askedAgainWhy") <> NEW."askedAgainWhy" OR NEW."askedAgainWhy" = '' OR length(NEW."askedAgainWhy") > 200) THEN
    RAISE EXCEPTION 'orders: why an ask is asked again is said in 1 to 200 characters, with no space at either end'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."acceptedAt" IS NOT NULL AND NEW."askedAgainAt" IS NOT NULL THEN
    RAISE EXCEPTION 'orders: the file of an ask is accepted, or the ask is asked again — never both'
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."acceptedAt" IS NOT NULL OR NEW."askedAgainAt" IS NOT NULL) AND (NEW."answeredAt" IS NULL OR NEW."withdrawnAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'orders: only a file that came for an ask is accepted or asked again'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."acceptedAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."acceptedAt" IS NULL) THEN
    IF NEW."acceptedAt" < NEW."answeredAt" THEN
      RAISE EXCEPTION 'orders: the file of an ask is accepted after it came'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT p.kind, p.active INTO person FROM "factory_chat_person"(NEW."tenantId", NEW."acceptedById", NEW."partyId") p;
    IF person.kind IS DISTINCT FROM 'PORTAL' OR NOT person.active THEN
      RAISE EXCEPTION 'orders: the file of an ask is accepted by an active person of the order''s own customer'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."askedAgainAt" IS NOT NULL AND (TG_OP = 'INSERT' OR OLD."askedAgainAt" IS NULL) THEN
    IF NEW."askedAgainAt" < NEW."answeredAt" THEN
      RAISE EXCEPTION 'orders: an ask is asked again after its file came'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
