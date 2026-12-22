-- How many boxes a box's printed label says there are ("3 of 3"): kept on the parcel, so a further box leaves the label of a box that says
-- only its own number ("1") true, and only a label that says another count prints again. Empty: the label says no count, or none was printed.
--
-- Labels printed before today said the count of their moment, also those of boxes that left long ago: their rows are shut
-- ("factory_parcel_guard"), so the guards rest for this one line.
ALTER TABLE "Parcel" DISABLE TRIGGER USER;
UPDATE "Parcel" SET "marksCount" = "cartonCount" WHERE "marksPrintedAt" IS NOT NULL AND "cartonCount" IS NOT NULL;
ALTER TABLE "Parcel" ENABLE TRIGGER USER;

ALTER TABLE "Parcel" ADD CONSTRAINT "Parcel_marksCount_check" CHECK ("marksCount" IS NULL OR "marksCount" BETWEEN 1 AND 9999);
