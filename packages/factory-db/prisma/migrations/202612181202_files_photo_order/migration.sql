-- AlterTable
ALTER TABLE "StoredFile" ADD COLUMN     "seq" INTEGER;


-- Written by hand, appended to the generated line above (Prisma does not model CHECK constraints; one folder, as
-- …_files_voice_duration's column and CHECK; review #25). Session 4 of the Owner round 2026-12-17 (N30: a record's photos in
-- the order the office puts them, the first the main one). ADDITIVE: every old row keeps NULL (not placed). When this folder is
-- regenerated, append these lines again.
--   StoredFile.seq   null (not placed: after the placed ones, oldest first) or 0 and more (0 = the main photo). Gaps and equal
--                    numbers are allowed: the API writes 0, 1, 2 … in one transaction and orders by (seq, createdAt, id).
--                    "factory_stored_file_guard" is NOT redefined: seq is a tag of a live file, not among what never changes (a
--                    superseded version keeps it, as every column outside its moves); the floor's guard and its column grants
--                    keep the floor from writing it, and it is hidden from the floor and the partner (ownership/files.json).
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_seq_placed" CHECK ("seq" IS NULL OR "seq" >= 0);
