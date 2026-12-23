-- Only a row in the customer's own words can be ours: one that names what was sold to them is credited, repaired, replaced or sent back.
-- (A free row is never credited: factory_return_line_guard.)
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_ours_check" CHECK ("disposition"::text IS DISTINCT FROM 'OURS' OR "kind" = 'FREE');
