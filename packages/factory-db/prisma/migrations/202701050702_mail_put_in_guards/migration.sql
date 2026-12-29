-- Written by hand (Prisma models no checks), after the generated 202701050701_mail_put_in_schema.
--
--   Message              broughtById, the office person who put a mail of the customer in by hand: only on a mail (EMAIL) that came in
--                        (INBOUND), shared with the thread's party (PARTNER), whose author is a contact of it (PARTY, named). So nobody
--                        of ours stands as the author, and nothing else says "from a mail". The rest of the message's guards stay as
--                        they are; a message stays append-only (Message_append_only). Every existing row passes (new and null).

ALTER TABLE "Message" ADD CONSTRAINT "Message_brought_mail_check" CHECK (
  "broughtById" IS NULL
  OR ("direction" = 'INBOUND' AND "channel" = 'EMAIL' AND "audience" = 'PARTNER' AND "authorKind" = 'PARTY' AND "authorId" IS NOT NULL)
);
