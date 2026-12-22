-- Written by hand (Prisma does not model CHECK constraints), after 202612231810_company_parts_schema. When the migrations are
-- renumbered, keep this file as it is under its new timestamp.
--
--   CompanyPart.part   one of the parts of the app (factory-domain org/parts PARTS). A new part adds its name here in a migration of its own.

ALTER TABLE "CompanyPart" ADD CONSTRAINT "CompanyPart_part_check"
  CHECK ("part" IN ('chains', 'cuttingRoom', 'outsideWork', 'piecePay', 'clock', 'workPapers', 'bookkeeper', 'fullQuality', 'planAhead', 'riders', 'giveOut', 'samples'));
