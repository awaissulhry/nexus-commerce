-- Messages: the switches stand on the page, and an automatic message may go by itself after an owner's yes (29 December 2026).
--
-- "MessageSettings"."ways"             "Answers from Nexus go out", one word per channel. Empty = nobody pressed = Off.
-- "MessageSettings"."automationSetAt"  when a person last chose Off, Drafts first or Sends by itself. Empty = a choice from before this
--                                      change: it never ran without a line on the server, so it sleeps until somebody chooses again.
-- "MessageSettings"."sendDailyMax"     how many messages may go by themselves in one day.
-- "MessageSettings"."pausedWhy"        why Nexus paused itself.
-- "MessageRule"."sendYesAt"            when an owner said that this one message may go by itself. Empty = drafts.
--
-- Five empty columns, no default: no row is rewritten, and every row that stands reads as "Off" and "drafts". The code before this change does
-- not know the columns and never reads them. It can run twice.

ALTER TABLE "MessageSettings" ADD COLUMN IF NOT EXISTS "pausedWhy" TEXT;
ALTER TABLE "MessageSettings" ADD COLUMN IF NOT EXISTS "automationSetAt" TIMESTAMP(3);
ALTER TABLE "MessageSettings" ADD COLUMN IF NOT EXISTS "sendDailyMax" INTEGER;
ALTER TABLE "MessageSettings" ADD COLUMN IF NOT EXISTS "ways" JSONB;
ALTER TABLE "MessageRule" ADD COLUMN IF NOT EXISTS "sendYesAt" TIMESTAMP(3);
