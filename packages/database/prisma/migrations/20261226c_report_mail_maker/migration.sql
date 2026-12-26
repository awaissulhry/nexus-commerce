-- Who made a report mail. A mail goes out without a reader whose rights could be asked, so at each sending its maker is
-- asked: it shows only what this person may see on that day.
--
-- Additive and nullable: every existing row keeps NULL = "nobody wrote it down". The running release neither reads nor
-- writes the column. No new table: ownership, grants and row-level security of ReportSchedule are unchanged.

-- AlterTable
ALTER TABLE "ReportSchedule" ADD COLUMN IF NOT EXISTS "createdBy" TEXT;
