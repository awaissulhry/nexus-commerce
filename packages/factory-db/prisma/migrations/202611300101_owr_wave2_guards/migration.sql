-- Written by hand (Prisma does not model checks, partial unique indexes or triggers). No Prisma model or index changes in this
-- wave, so no generated schema folder comes before it; the regenerated policy migration (202611300102_owr_wave2_policies) comes
-- after it (check-policy-parity: the newest migration is a policy migration). When the migrations are renumbered, keep this file
-- as it is under its new timestamp.

-- Lane owr- "the order workflow, the rest", BASE schema wave 2, NOT ADDITIVE (owr-b-8; LF2 plan.md § 3 D5, D6, D9 and the
-- Owner's yes of 2026-11-29 ~23:00 in LF2/OWNER-YES.md, with its addendum of 2026-11-30 00:20 for the Tech pack pins; S4's exact
-- lines in LF2/shared-asks.md of 2026-11-30 00:21). Each change below is one item the Owner said yes to, by name; no other
-- existing rule changes. apps/factory-api checks all of this first and answers in words (S5 the help calls per basket, S4 the
-- departments, the Prices page and the pins); these rules are the last word, for every login, the owner included. The refusals
-- keep their codes (check_violation, SQLSTATE 23514; a frozen picture's restrict_violation; a duplicate open call a
-- unique_violation that names its index); their words name no customer and no person.
--
-- NOT ADDITIVE, item by item:
--   D5  HelpCall_one_open_per_station_type        dropped and made again, narrower: one open call per station and type among the
--       (…_floor_work_w2b_guards)                 calls about NO basket ("bundleId" IS NULL: the same name, the same columns, as
--                                                 today), and NEW HelpCall_one_open_per_station_type_basket: one open call per
--                                                 station, type and basket among the calls about a basket. Two partial uniques,
--                                                 not a COALESCE: no made-up uuid stands for "no basket". Two damaged baskets in
--                                                 one department are two calls; a call about no basket stays one per station and
--                                                 type. The new name starts with the old one, so the API's clash test (the index
--                                                 name in the error, apps/factory-api production/calls/station.ts and
--                                                 baskets/team-day.ts) knows both.
--   D9  factory_department_guard                  REDEFINED from its only body (…_order_workflow_guards, 202611280101), word for
--                                                 word but for the lines marked owr-b-8: the department tones are the thirteen
--                                                 grid tones (+ indigo, brown, lime: the design system's new department tones,
--                                                 owr-b-7 D8, --nds-grid-tone-<tone>-*). Its triggers stay as they are.
--   D6  factory_portal_order_request_line_guard   REDEFINED from its newest body (…_order_start_guards, 202611250101; the later
--                                                 …_owr_book_prices_guards adds its own trigger and leaves this one unchanged),
--                                                 word for word but for the lines marked owr-b-8: while the request is SENT, an
--                                                 UPDATE by the customer's portal (the partner role, factory_partner_runtime: the
--                                                 role test of the other portal guards, current_user) that changes ONLY her own
--                                                 price ("brandUnitPrice", with its version and "updatedAt") passes; the office
--                                                 (factory_runtime) stays refused after Send, as before; every other column of
--                                                 the line stays frozen
--                                                 after Send, no line is added or removed, and the price is frozen again once the
--                                                 request is ACCEPTED, REFUSED or WITHDRAWN. What is owed never moves: the price
--                                                 shown, the pieces and the order are not touched (the factory's price is the
--                                                 order's, made at Confirm). Every shape check still runs (its own price at least
--                                                 0, the version up by one). No grant opens: the partner role already holds
--                                                 update on the whole row (ownership/portal-sales.json); the API writes the
--                                                 column from the portal (S4 PUT /portal/pricing/prices/own). Its trigger stays
--                                                 as it is.
--   Pins factory_style_image_guard               REDEFINED from its newest body (…_owr_chat_rest_guards, 202611290111, wave 1:
--                                                 + 'view'), word for word but for the line marked owr-b-8: 'callouts' joins the
--                                                 columns that still change on a picture of a revision that is not DRAFT (its
--                                                 place, the main mark, the side it shows and now its pins); the callouts' shape
--                                                 check still runs on every row; a new or removed picture, its file, caption,
--                                                 kind, revision and colourway stay frozen. The words add "and their pins". Its
--                                                 trigger stays as it is.
--   Pins factory_style_callouts_problem          REDEFINED from its only body (…_styles_libraries_w2b_guards, 202611010003), word
--                                                 for word but for the lines marked owr-b-8: a callout may carry "out" and
--                                                 "outAt" (a pin taken out is kept in the list: "Taken out, and kept · Put
--                                                 back", R72 a); "out" is absent or JSON true; "outAt" is there exactly when out
--                                                 is true, an ISO 8601 time with its zone that casts to timestamptz; the object's
--                                                 words become { n, x, y, text, out?, outAt? }. STABLE, no longer IMMUTABLE: the
--                                                 cast to timestamptz is a stable function (no index or constraint calls it; the
--                                                 picture guard is its only caller).
-- NOT here (the Owner kept the refusal): LineLoan.toLineId (D3). StyleArtwork needs nothing: wave 1 never froze it.
-- USED FROM EARLIER WAVES, as they are: "factory_styles_revision_state", "factory_styles_text_ok" (…_styles_libraries_w2b_guards),
-- "factory_portal_draft_choices_ok" (…_order_start_guards).

-- =====================================================================================================================
-- D5 — HelpCall (andon.prisma): one open call per station, type and basket.
--   a call about no basket       one open per station and type (as before: HelpCall_one_open_per_station_type, now only where
--                                "bundleId" IS NULL).
--   a call about a basket        one open per station, type and basket (HelpCall_one_open_per_station_type_basket); the bundle
--                                is named with its work order (factory_help_call_guard, unchanged).
-- owr-b-8: NOT ADDITIVE — the …_floor_work_w2b_guards index is dropped and made again (narrower: it no longer counts a call
-- about a basket, which has its own index).
DROP INDEX "HelpCall_one_open_per_station_type";
CREATE UNIQUE INDEX "HelpCall_one_open_per_station_type" ON "HelpCall" ("tenantId", "stationId", "typeId") WHERE "status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "bundleId" IS NULL;
CREATE UNIQUE INDEX "HelpCall_one_open_per_station_type_basket" ON "HelpCall" ("tenantId", "stationId", "typeId", "bundleId") WHERE "status" IN ('SENT', 'SEEN', 'ON_THE_WAY') AND "bundleId" IS NOT NULL;

-- =====================================================================================================================
-- D9 — Department (product.prisma): REDEFINES factory_department_guard (…_order_workflow_guards, 202611280101, its only body),
-- word for word but for the lines marked owr-b-8: one of the thirteen grid tones (the ten + indigo, brown, lime).
--   INSERT     ACTIVE, at version 1.
--   UPDATE     the number, the company and the creation never change (a number is given once, for ever: no DELETE, so no
--              number is given again — the unique key holds every number ever given); the version goes up by one; a
--              department ready on the floor stays so, keeps its name and never closes (the floor learnt it by that name).
--   every row  a number of 1 or more; one of the thirteen grid tones of the design system (packages/ui tokens.css,
--              --nds-grid-tone-<tone>-*); an icon id (a lucide name: lower-case words joined by "-", up to 60; the web chip
--              shows a plain dot for one it does not know); a name and a short name of 1 to 60 trimmed characters.
--   DELETE     refused (CLOSED instead). TRUNCATE refused.
CREATE OR REPLACE FUNCTION "factory_department_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  tones CONSTANT text[] := ARRAY['slate', 'purple', 'emerald', 'pink', 'orange', 'blue', 'yellow', 'red', 'violet', 'cyan', 'indigo', 'brown', 'lime']; -- owr-b-8 D9: + indigo, brown, lime
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'product: department % is closed, never deleted (its number is never given again)', OLD."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status"::text <> 'ACTIVE' OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'product: a new department is ACTIVE, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."number", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."number", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'product: the number, company and creation of department % never change (a number is given once, for ever)', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'product: the version of department % goes up by one', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."floorReady" AND (NOT NEW."floorReady" OR NEW."name" IS DISTINCT FROM OLD."name") THEN
      RAISE EXCEPTION 'product: department % is ready on the floor: it stays so and keeps its name', OLD."number"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."number" < 1 THEN
    RAISE EXCEPTION 'product: department % has a number of 1 or more', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."floorReady" AND NEW."status"::text = 'CLOSED' THEN
    RAISE EXCEPTION 'product: department % is ready on the floor: it never closes', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT coalesce(NEW."tone"::text = ANY (tones), false)
     OR NEW."icon" IS NULL OR NEW."icon" !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(NEW."icon") > 60
     OR btrim(NEW."name") <> NEW."name" OR NEW."name" = '' OR length(NEW."name") > 60
     OR btrim(NEW."shortName") <> NEW."shortName" OR NEW."shortName" = '' OR length(NEW."shortName") > 60 THEN
    -- owr-b-8 D9: the thirteen tones in the words
    RAISE EXCEPTION 'product: department % has one of the thirteen grid tones (slate, purple, emerald, pink, orange, blue, yellow, red, violet, cyan, indigo, brown, lime), an icon id (lower-case words joined by -, up to 60), a name and a short name of 1 to 60 trimmed characters', NEW."number"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- D6 — PortalOrderRequestLine (portal-sales.prisma): REDEFINES factory_portal_order_request_line_guard (…_order_start_guards,
-- 202611250101: its newest), word for word but for the lines marked owr-b-8: while the request is SENT, the customer's own
-- price ("brandUnitPrice") alone still changes, by the customer's portal only (the partner role) — an UPDATE of that column, with
-- its version and "updatedAt", and nothing else. The office (factory_runtime) changes nothing on the line after Send, as before.
-- A line is not added or removed after Send, no other column changes, and once the request is ACCEPTED, REFUSED or WITHDRAWN
-- the price is frozen too. The checks below still run on the changed row (its own price at least 0, the version up by one).
CREATE OR REPLACE FUNCTION "factory_portal_order_request_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  request_id uuid;
  request_status text;
  own_price_columns CONSTANT text[] := ARRAY['brandUnitPrice', 'version', 'updatedAt']; -- owr-b-8 D6
  partner CONSTANT boolean := current_user = 'factory_partner_runtime'; -- owr-b-8 D6: the customer's portal
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    request_id := OLD."requestId";
    SELECT r."status"::text INTO request_status FROM "PortalOrderRequest" r WHERE r."tenantId" = OLD."tenantId" AND r."id" = request_id FOR SHARE;
  ELSE
    request_id := NEW."requestId";
    SELECT r."status"::text INTO request_status FROM "PortalOrderRequest" r WHERE r."tenantId" = NEW."tenantId" AND r."id" = request_id FOR SHARE;
  END IF;
  IF request_status IS NOT NULL AND request_status <> 'DRAFT'
     -- owr-b-8 D6: on a SENT request the customer's own price alone may change (with its version and time), by her portal only.
     AND NOT (TG_OP = 'UPDATE' AND request_status = 'SENT' AND partner
              AND (to_jsonb(NEW) - own_price_columns) = (to_jsonb(OLD) - own_price_columns)) THEN
    -- owr-b-8 D6: the words say what still changes while it is SENT
    RAISE EXCEPTION 'portal: the lines of order request % change only while it is a DRAFT (it is %); while it is SENT only the customer changes her own price, in her portal', request_id, request_status
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."partyId", NEW."requestId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."partyId", OLD."requestId", OLD."createdAt", OLD."createdById")
       OR NEW."version" < OLD."version" OR NEW."version" > OLD."version" + 1 THEN
      RAISE EXCEPTION 'portal: line % stays on its request; its version goes up by one', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."version" <> 1 THEN
    RAISE EXCEPTION 'portal: a new request line is at version 1'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."seq" < 1 OR NEW."unitPriceShown" < 0
     OR (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 1000)) THEN
    RAISE EXCEPTION 'portal: request line % has its place (1 or more), a price shown of at least 0, a note of up to 1000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-CP-005: the kinds and their shapes, the customer's own price, the people of a by-person line.
  -- OD s.1 (2): a CATALOGUE line names its style, its colourway may wait (was: both). OD s.1 (3): a DESCRIBED line may have no
  -- words yet (was: required). OD s.1 (4): a MADE_TO_MEASURE line may have no garment type yet (was: required); still by person.
  IF (NEW."kind" = 'CATALOGUE' AND NEW."styleId" IS NULL)
     OR (NEW."kind" = 'MADE_TO_MEASURE' AND NOT NEW."byPerson")
     OR (NEW."colourwayId" IS NOT NULL AND NEW."styleId" IS NULL) THEN
    RAISE EXCEPTION 'portal: request line % (%) names its style when from the catalogue (its colourway may wait), its people when made to measure; a colourway only with its style', NEW."id", NEW."kind"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end OD s.1 (2)-(4)
  -- OD s.1 (5): made to measure exactly when its sizing says so (null sizing: not decided yet, never made to measure).
  IF (NEW."kind" = 'MADE_TO_MEASURE') <> (NEW."sizing" IS NOT DISTINCT FROM 'MADE_TO_MEASURE') THEN
    RAISE EXCEPTION 'portal: request line % is made to measure exactly when its sizing is MADE_TO_MEASURE (it is %, sized %)', NEW."id", NEW."kind", coalesce(NEW."sizing"::text, 'not yet')
      USING ERRCODE = 'check_violation';
  END IF;
  -- end OD s.1 (5)
  IF (NEW."description" IS NOT NULL AND (btrim(NEW."description") = '' OR length(NEW."description") > 2000))
     OR (NEW."colourText" IS NOT NULL AND (btrim(NEW."colourText") = '' OR length(NEW."colourText") > 200))
     OR (NEW."garmentType" IS NOT NULL AND (btrim(NEW."garmentType") <> NEW."garmentType" OR NEW."garmentType" = '' OR length(NEW."garmentType") > 40))
     OR (NEW."quantity" IS NOT NULL AND (NEW."kind" <> 'DESCRIBED' OR NEW."quantity" < 1 OR NEW."quantity" > 100000))
     OR NEW."brandUnitPrice" < 0 THEN
    RAISE EXCEPTION 'portal: request line % has words of up to 2000, colours in words of up to 200, a garment type of 1 to 40 trimmed characters, a total of 1 to 100000 pieces only when described, its own price of at least 0', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."byPerson" AND NOT NEW."byPerson"
     AND EXISTS (SELECT 1 FROM "PortalOrderRequestPerson" p WHERE p."tenantId" = NEW."tenantId" AND p."lineId" = NEW."id") THEN
    RAISE EXCEPTION 'portal: request line % has its people; remove them before it is no longer by person', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end B-CP-005
  -- OD s.1 (1): the line's open choices, names only: none (null), or 1 to 10 {topic, options, picked} (factory_portal_draft_choices_ok).
  IF NEW."choices" IS NOT NULL AND NOT "factory_portal_draft_choices_ok"(NEW."choices") THEN
    RAISE EXCEPTION 'portal: request line % has its open choices as 1 to 10 entries, each a topic of 1 to 60 trimmed characters, 2 to 6 distinct options of 1 to 60 trimmed characters, and the one picked (one of them) or none yet; no choice at all is null', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- end OD s.1 (1)
  RETURN NULL;
END
$$;

-- =====================================================================================================================
-- Tech pack pins — StyleImage (styles-depth.prisma).
--   the callouts' shape   REDEFINES factory_style_callouts_problem (…_styles_libraries_w2b_guards, 202611010003, its only body),
--                         word for word but for the lines marked owr-b-8: + "out" and "outAt" (a pin taken out, kept in the
--                         list). "out" absent or JSON true; "outAt" there exactly when out is true, an ISO 8601 time with its
--                         zone ("2026-11-30T09:15:00.000Z") that casts to timestamptz. STABLE (the cast is stable).
--   a released picture    REDEFINES factory_style_image_guard (…_owr_chat_rest_guards, 202611290111, wave 1: its newest body),
--                         word for word but for the line marked owr-b-8 and its words: on a picture of a revision that is not
--                         DRAFT ONLY its place, the main mark, the side it shows (wave 1) and its callouts change; never added
--                         or removed; the callouts' shape check runs on every row.
CREATE OR REPLACE FUNCTION "factory_style_callouts_problem"(callouts jsonb) RETURNS text LANGUAGE plpgsql STABLE AS $$ -- owr-b-8: STABLE (was IMMUTABLE)
DECLARE
  c jsonb;
  k text;
  n int;
  seen int[] := '{}';
BEGIN
  IF callouts IS NULL THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(callouts) <> 'array' OR jsonb_array_length(callouts) > 60 THEN
    RETURN 'are a list of at most 60 callouts';
  END IF;
  FOR c IN SELECT e.value FROM jsonb_array_elements(callouts) AS e LOOP
    IF jsonb_typeof(c) <> 'object' THEN
      RETURN 'are objects { n, x, y, text, out?, outAt? }'; -- owr-b-8: + out?, outAt?
    END IF;
    FOR k IN SELECT jsonb_object_keys(c) LOOP
      IF k NOT IN ('n', 'x', 'y', 'text', 'out', 'outAt') THEN -- owr-b-8: + 'out', 'outAt'
        RETURN format('have no "%s"', k);
      END IF;
    END LOOP;
    IF jsonb_typeof(c -> 'n') IS DISTINCT FROM 'number' OR (c ->> 'n') !~ '^[1-9][0-9]{0,2}$' THEN
      RETURN 'are numbered with whole numbers from 1';
    END IF;
    n := (c ->> 'n')::int;
    IF n = ANY (seen) THEN
      RETURN format('number callout %s once', n);
    END IF;
    seen := seen || n;
    IF jsonb_typeof(c -> 'x') IS DISTINCT FROM 'string' OR jsonb_typeof(c -> 'y') IS DISTINCT FROM 'string'
       OR (c ->> 'x') !~ '^(0(\.[0-9]{1,4})?|1(\.0{1,4})?)$' OR (c ->> 'y') !~ '^(0(\.[0-9]{1,4})?|1(\.0{1,4})?)$' THEN
      RETURN format('place callout %s with x and y from "0" to "1" (decimal strings)', n);
    END IF;
    IF jsonb_typeof(c -> 'text') IS DISTINCT FROM 'string' OR NOT "factory_styles_text_ok"(c ->> 'text', 500) THEN
      RETURN format('give callout %s a text of 1 to 500 characters', n);
    END IF;
    -- owr-b-8 (Tech pack pins, R72 a): a taken-out pin says out: true and gives its time; a pin in place carries neither.
    IF c -> 'out' IS NOT NULL AND c -> 'out' <> 'true'::jsonb THEN
      RETURN format('say out: true on taken-out pin %s (a pin in place has no out)', n);
    END IF;
    IF (c -> 'outAt' IS NULL) <> (c -> 'out' IS NULL)
       OR (c -> 'outAt' IS NOT NULL AND (jsonb_typeof(c -> 'outAt') <> 'string'
           OR (c ->> 'outAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$')) THEN
      RETURN format('give taken-out pin %s its time', n);
    END IF;
    IF c -> 'outAt' IS NOT NULL THEN
      BEGIN
        PERFORM (c ->> 'outAt')::timestamptz;
      EXCEPTION WHEN others THEN
        RETURN format('give taken-out pin %s its time', n);
      END;
    END IF;
    -- end owr-b-8
  END LOOP;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION "factory_style_image_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rev uuid;
  state text;
  problem text;
  f record;
  frozen_columns text[] := ARRAY['seq', 'isMain', 'view', 'version', 'updatedAt', 'callouts']; -- owr-b-1: + 'view'; owr-b-8: + 'callouts' (the pins)
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."revisionId" IS NOT NULL THEN
      state := "factory_styles_revision_state"(OLD."tenantId", OLD."revisionId");
      IF state IS NOT NULL AND state <> 'DRAFT' THEN
        RAISE EXCEPTION 'product: revision % is %; its pictures are kept with it', OLD."revisionId", state
          USING ERRCODE = 'restrict_violation';
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."styleId", NEW."createdAt", NEW."createdById") IS DISTINCT FROM (OLD."styleId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'product: picture % never moves to another style', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  FOREACH rev IN ARRAY ARRAY[CASE WHEN TG_OP = 'UPDATE' THEN OLD."revisionId" END, NEW."revisionId"] LOOP
    CONTINUE WHEN rev IS NULL;
    state := "factory_styles_revision_state"(NEW."tenantId", rev);
    IF state IS NOT NULL AND state <> 'DRAFT'
       AND (TG_OP = 'INSERT' OR (to_jsonb(NEW) - frozen_columns) IS DISTINCT FROM (to_jsonb(OLD) - frozen_columns)) THEN
      -- owr-b-8: the words add "and their pins"
      RAISE EXCEPTION 'product: revision % is %; its pictures change no more (only their place, the main mark and their pins), a change is a new revision', rev, state
        USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;

  IF NEW."seq" < 0 OR NOT "factory_styles_text_ok"(NEW."caption", 200) THEN
    RAISE EXCEPTION 'product: picture % has a place from 0 and a caption of 1 to 200 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  problem := "factory_style_callouts_problem"(NEW."callouts");
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION 'product: the callouts of picture % %', NEW."id", problem
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' OR NEW."fileId" IS DISTINCT FROM OLD."fileId" THEN
    SELECT s."recordType", s."recordId", s."kind"::text AS kind INTO f FROM "StoredFile" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."fileId";
    IF FOUND THEN
      IF f.kind NOT IN ('PHOTO', 'DOCUMENT', 'ATTACHMENT') THEN
        RAISE EXCEPTION 'product: picture % is a picture or a drawing (PHOTO, DOCUMENT or ATTACHMENT), not a % file', NEW."id", f.kind
          USING ERRCODE = 'check_violation';
      END IF;
      IF NOT ((f."recordType" = 'Style' AND f."recordId" = NEW."styleId")
              OR (f."recordType" = 'Colourway' AND EXISTS (SELECT 1 FROM "Colourway" c WHERE c."tenantId" = NEW."tenantId" AND c."styleId" = NEW."styleId" AND c."id" = f."recordId"))
              OR (f."recordType" = 'StyleRevision' AND EXISTS (SELECT 1 FROM "StyleRevision" r WHERE r."tenantId" = NEW."tenantId" AND r."styleId" = NEW."styleId" AND r."id" = f."recordId"))) THEN
        RAISE EXCEPTION 'product: picture % shows a file of its style, of one of its colourways or of one of its revisions', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$$;
