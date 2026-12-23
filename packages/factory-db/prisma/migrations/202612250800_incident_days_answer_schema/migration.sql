-- One truthful answer for one hurt person: INAIL needs no report by days of absence for them (no day was lost; after a fatal accident: no
-- normal report either). A filing of 0 days is no filing, so the answer stands on the person, with who gave it and when. It is health: it goes
-- with the injury when that is erased. Additive: nobody has answered yet. The rule of the two columns: 202612250890_frame_rules_guards.
-- AlterTable
ALTER TABLE "IncidentPerson" ADD COLUMN     "noDaysReportAt" TIMESTAMPTZ(3),
ADD COLUMN     "noDaysReportById" UUID;
