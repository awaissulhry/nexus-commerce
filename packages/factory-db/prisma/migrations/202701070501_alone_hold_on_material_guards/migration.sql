-- One person alone (after …_alone_made_guards): a hold on a lot or a hide also waits for a second person while its material goes into something that
-- protects its rider: it stands among the materials of a product, or may be used there instead of one, and that product protects, nobody said yet that
-- it does not, or a part that protects stands in that version. The same function, asked by the guard of the holds and by their page.
CREATE OR REPLACE FUNCTION "factory_held_protects"(tenant uuid, subject_type text, subjects uuid[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(NULLIF(current_setting('factory.tenant_id', true), '')::uuid <> tenant, false) OR subject_type NOT IN ('Lot', 'Hide')
      OR (SELECT count(DISTINCT asked) FROM unnest(subjects) asked) > (SELECT count(*) FROM (
            SELECT l."id" FROM public."Lot" l WHERE subject_type = 'Lot' AND l."tenantId" = tenant AND l."id" = ANY (subjects)
            UNION ALL SELECT h."id" FROM public."Hide" h WHERE subject_type = 'Hide' AND h."tenantId" = tenant AND h."id" = ANY (subjects)) found)
      OR coalesce((
    SELECT bool_or(i."isPpeComponent" OR i."kind" = 'PROTECTOR' OR EXISTS (
             SELECT 1 FROM (SELECT b."styleId", b."revisionId" FROM public."BomLine" b WHERE b."tenantId" = tenant AND b."itemId" = i."id"
                            UNION SELECT b."styleId", b."revisionId" FROM public."BomLineAlternate" a
                                    JOIN public."BomLine" b ON b."tenantId" = a."tenantId" AND b."revisionId" = a."revisionId" AND b."id" = a."bomLineId"
                                   WHERE a."tenantId" = tenant AND a."itemId" = i."id") used
               JOIN public."Style" s ON s."tenantId" = tenant AND s."id" = used."styleId"
              WHERE NOT s."protectionSaid" OR s."ppeCategory" <> 'NOT_PPE' OR public."factory_version_protects"(tenant, used."revisionId")))
      FROM public."Lot" l JOIN public."Item" i ON i."tenantId" = l."tenantId" AND i."id" = l."itemId"
     WHERE l."tenantId" = tenant AND l."id" IN (
       SELECT unnest(subjects) WHERE subject_type = 'Lot'
       UNION SELECT h."lotId" FROM public."Hide" h WHERE subject_type = 'Hide' AND h."tenantId" = tenant AND h."id" = ANY (subjects))), true)
$$;
