-- Written by hand (Prisma does not model checks). When the migrations are renumbered, keep this file as it is under its new timestamp; it
-- stays after ..._production_help_call_place_guards, whose check it replaces.
--
-- A person hurt called at a station's tablet and calls again from a phone whose department was picked BEFORE that: nobody can know whether they
-- are still at the station. The call stays at its station, and "place" says where they may be; everybody who comes reads both
-- (factory-domain production/calls/place stationShown). Only for a person hurt: every other call at a station still has no place of its own.
--
-- REPLACED: HelpCall_place_elsewhere, now also true for a call for a person hurt ("perPerson", which the insert trigger sets).

ALTER TABLE "HelpCall" DROP CONSTRAINT "HelpCall_place_elsewhere";
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_place_elsewhere" CHECK ("place" IS NULL OR "standsElsewhere" OR "perPerson");
