-- Written by hand (owr-s5-15, order workflow the rest, S5 the floor; data only, no schema change, ADDITIVE), after the policy
-- migration of the latest schema step and before a regenerated policy migration (check-policy-parity wants a policy migration
-- last: the lead regenerates it at the land). When the migrations are renumbered, keep this file as it is under its new timestamp.

-- "Ask the team leader" on a locked (restricted) basket is ONE tap (design P/core.js:388 ASKS_F `access` "Let me work on this
-- basket", hidden from the Ask window; P/floor.js:53 the yellow "Asked" chip; P/core.js:659 faskDone `gb.worker = a.by`): the ask
-- is a help call of its own type, code ASK_ACCESS (factory-domain production/baskets/signals ACCESS_ASK_CODE), which the team
-- leader answers; Answered gives the basket to the one who asked (apps/factory-api production/calls/answer.ts). This file gives
-- the type to every site there is, and its words to every tenant whose HELP_CALL reason list exists:
--
--   ReasonCode    one row per tenant that has any HELP_CALL reason: ASK_ACCESS, its words in Italian and English (the office's
--                 Help-call routing names the type by them), the shield tag in the team leader's purple, after the list's last
--                 reason. A tenant with no HELP_CALL reason yet gets the standard list later (factory-domain reasons/standard.ts)
--   HelpCallType  one row per site: ASK_ACCESS, kind OTHER, active, no responder team (the site's team leaders), never escalated
--                 and no waiting booked (a basket asked for stops no station), after the site's last type. The office may switch
--                 it off (Floor rules & codes › Help-call routing); then the locked basket opens the Ask window as before
--
-- Nothing else changes: no row is updated, no guard is touched. Re-running this file changes nothing (ON CONFLICT DO NOTHING on
-- each table's natural key). The file is one script, so one transaction: a failure leaves every table as it was.

-- 1. The words: one HELP_CALL reason per tenant that has the list (unique: tenantId, list, code).
INSERT INTO "ReasonCode" ("id", "tenantId", "list", "code", "labelIt", "labelEn", "labelI18n", "icon", "colour", "needsDetail", "sortOrder", "active", "version", "createdAt", "updatedAt", "createdById")
SELECT gen_random_uuid(), t."tenantId", 'HELP_CALL'::"ReasonList", 'ASK_ACCESS', 'Domanda: fammi lavorare su questo cesto', 'Ask: let me work on this basket', '{}'::jsonb, 'shield', '#7400bc', false,
       t.last + 10, true, 1, now(), now(), NULL
  FROM (SELECT r."tenantId", max(r."sortOrder") AS last FROM "ReasonCode" r WHERE r."list" = 'HELP_CALL' GROUP BY r."tenantId") t
ON CONFLICT ("tenantId", "list", "code") DO NOTHING;

-- 2. The type: one per site (unique: tenantId, siteId, code).
INSERT INTO "HelpCallType" ("id", "tenantId", "companyId", "siteId", "code", "kind", "responderTeamId", "escalateAfterMinutes", "offStandardCodeId", "sortOrder", "active", "version", "createdAt", "updatedAt", "createdById")
SELECT gen_random_uuid(), s."tenantId", s."companyId", s."id", 'ASK_ACCESS', 'OTHER'::"HelpCallKind", NULL, NULL, NULL,
       COALESCE((SELECT max(h."sortOrder") FROM "HelpCallType" h WHERE h."tenantId" = s."tenantId" AND h."siteId" = s."id"), 0) + 10,
       true, 1, now(), now(), NULL
  FROM "Site" s
ON CONFLICT ("tenantId", "siteId", "code") DO NOTHING;
