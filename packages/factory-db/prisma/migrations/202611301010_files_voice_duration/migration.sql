-- owr-s5-9 (lane owr- "the order workflow, the rest", S5 small wave, ADDITIVE; lead 14's yes of 2026-11-30, option A "follow the
-- design": prototype chat.js:90 hitRow says a voice hit's length, "Voice · 0:06"). PROVISIONAL folder number: the lead renumbers it
-- (and regenerates the policy folder after it) under the schema token, after the RELEASED line before it.
--
-- StoredFile.durationSeconds   NEW nullable column, no default: a voice note's length in whole seconds, as the floor's device said it
--                              at the upload (the floor chat, help call and handover voice uploads write it once, right after the
--                              announce, as the tenant's system caller). NULL for every row before it and for every other file.
-- StoredFile_durationSeconds_voice   its own CHECK, on this column only: NULL, or an AUDIO file's length of 1 to 120 seconds (the floor's
--                              two minutes: CALL_FILE_LIMITS.voiceSeconds = FLOOR_CHAT_LIMITS.voiceSeconds = SUGGESTION_LIMITS.voiceSeconds).
--                              `kind` never changes (a content column of factory_stored_file_guard), so the check holds for good.
-- Nothing earlier is redefined: factory_stored_file_guard (…_customer_page_guards, its newest) does not name the column (not content:
-- the write after the announce passes it; a superseded version keeps it, superseded_moves), and factory_stored_file_floor_guard
-- (…_changes_samples_w2b_guards) refuses a floor UPDATE of it (not in floor_allowed). The partner role reads no new column
-- (ownership/files.json hiddenColumns: its column grants stay as they are); the floor role's column grants gain it (the policy folder
-- after this one); the office role's table grant covers it.
-- Every existing row passes (the column is new and null).

-- AlterTable
ALTER TABLE "StoredFile" ADD COLUMN     "durationSeconds" INTEGER;

-- A voice note's length only, 1 to 120 seconds (the floor's longest voice note), or none.
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_durationSeconds_voice"
  CHECK ("durationSeconds" IS NULL OR ("kind" = 'AUDIO' AND "durationSeconds" BETWEEN 1 AND 120));
