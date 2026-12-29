-- Written by hand (Prisma models neither checks nor triggers), after the generated 202701020601_mail_with_sums_schema.
--
--   EmailOutbound        textWithSums, the mail's own words where they say more than its message: only on a mail that has a message (what
--                        the conversation shows of it), never empty, and like all a mail sends it never changes. A trigger of its own:
--                        `factory_email_outbound_guard` stays as it is.

ALTER TABLE "EmailOutbound" ADD CONSTRAINT "EmailOutbound_with_sums_check" CHECK (
  "textWithSums" IS NULL OR ("messageId" IS NOT NULL AND btrim("textWithSums") <> '')
);

CREATE FUNCTION "factory_email_outbound_with_sums_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'email: what mail % sends never changes; only its delivery state moves', OLD."id"
    USING ERRCODE = 'restrict_violation';
END
$$;
CREATE TRIGGER "EmailOutbound_with_sums_check" BEFORE UPDATE ON "EmailOutbound"
  FOR EACH ROW WHEN (NEW."textWithSums" IS DISTINCT FROM OLD."textWithSums") EXECUTE FUNCTION "factory_email_outbound_with_sums_check"();
