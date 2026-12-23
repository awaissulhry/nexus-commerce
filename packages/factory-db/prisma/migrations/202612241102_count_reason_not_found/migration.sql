-- Written by hand. Data only, no schema change, ADDITIVE: no row is updated, no guard is touched. When the migrations are renumbered, keep this
-- file as it is under its new timestamp.
--
-- Something that is on paper and not on the shelf had no reason of its own: "Not found" joins the reasons of a stock correction, for every
-- factory whose list exists already (a new factory gets it with the standard list, factory-domain reasons/standard.ts), after its last one. A
-- code of the same name that a factory made itself stays as it is. Running this file again changes nothing.
INSERT INTO "ReasonCode" ("id", "tenantId", "list", "code", "labelIt", "labelEn", "labelI18n", "icon", "colour", "needsDetail", "sortOrder", "active", "version", "createdAt", "updatedAt", "createdById")
SELECT gen_random_uuid(), t."tenantId", 'ADJUSTMENT'::"ReasonList", 'NOT_FOUND', 'Non trovato', 'Not found', '{}'::jsonb, NULL, '#b87503', false,
       t.last + 10, true, 1, now(), now(), NULL
  FROM (SELECT r."tenantId", max(r."sortOrder") AS last FROM "ReasonCode" r WHERE r."list" = 'ADJUSTMENT' GROUP BY r."tenantId") t
ON CONFLICT ("tenantId", "list", "code") DO NOTHING;
