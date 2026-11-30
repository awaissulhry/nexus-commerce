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
--                                                 UPDATE that changes ONLY the customer's own price ("brandUnitPrice", with its
--                                                 version and "updatedAt") passes; every other column of the line stays frozen
--                                                 after Send, no line is added or removed, and the price is frozen again once the
--                                                 request is ACCEPTED, REFUSED or WITHDRAWN. What is owed never moves: the price
--                                                 shown, the pieces and the order are not touched (the factory's price is the
--                                                 order's, made at Confirm). Every shape check still runs (its own price at least
--                                                 0, the version up by one). Both roles that write a draft line keep their grants
--                                                 (ownership/portal-sales.json: factory_runtime and factory_partner_runtime hold
--                                                 update on the whole row), so no grant opens; the API writes the column from the
--                                                 portal only (S4 PUT /portal/pricing/prices/own). Its trigger stays as it is.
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
