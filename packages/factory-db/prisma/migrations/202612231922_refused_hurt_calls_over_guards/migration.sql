-- Written by hand. When the migrations are renumbered, keep this file as it is under its new timestamp; it stays after ..._hurt_call_people_guards.
--
-- When a refused call for a hurt person is over, and its term begins: a call when somebody closed it, a day after it came if nobody did; an
-- answer when the call it answers was closed, whatever its own state says. REPLACED: factory_refused_hurt_call_over; who asks it stays
-- (the guard of a delete and factory_refused_hurt_calls_away).

CREATE OR REPLACE FUNCTION "factory_refused_hurt_call_over"(refused uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."FloorRefusedAction" r
      CROSS JOIN LATERAL (
        SELECT coalesce(r."discardedAt", r."resolvedAt", r."serverTime" + interval '1 day') AS "at"
         WHERE r."kind" = 'andon.call.send'
           AND (r."payload" ->> 'code' = 'SAFETY'
                OR EXISTS (SELECT 1 FROM public."HelpCallType" t WHERE t."tenantId" = r."tenantId" AND t."id"::text = r."payload" ->> 'typeId' AND t."code" = 'SAFETY'))
        UNION ALL
        SELECT coalesce(c."solvedAt", c."cancelledAt")
          FROM public."HelpCall" c JOIN public."HelpCallType" t ON t."tenantId" = c."tenantId" AND t."siteId" = c."siteId" AND t."id" = c."typeId" AND t."code" = 'SAFETY'
         WHERE r."kind" = 'andon.call.answer' AND c."tenantId" = r."tenantId" AND c."id"::text = r."payload" ->> 'callId') ended
     WHERE r."id" = refused AND ended."at" IS NOT NULL
       -- As the calls themselves: a day and a half covers every time zone.
       AND EXISTS (SELECT 1 FROM public."RetentionRule" q
                    WHERE q."tenantId" = r."tenantId" AND q."recordType" = 'HelpCall' AND q."active" AND q."thenAction"::text = 'ANONYMISE'
                      AND (q."companyId" IS NULL OR q."companyId" = r."companyId")
                      AND ended."at" + make_interval(months => q."keepMonths") < now() + interval '36 hours'))
$$;
