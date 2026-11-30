-- owr-s5-1 (lane owr- "the order workflow, the rest", S5 small wave, ADDITIVE; lead 68's slot; the floor chat, D13; design
-- walk 29: Tilde, "Floor · everybody" → @ → Designer → Send). The folder number is lead 68's, under the schema token.
--
-- Message.floorMention   NEW nullable column: the role a floor chat message calls on, DESIGNER or TEAM_LEADER (the floor's
--                        "@ Designer" · "@ Team leader"; never a person). Its own CHECK on this column only.
-- factory_message_floor_mention_check + trigger Message_floor_mention (AFTER INSERT, WHEN the column is set): a NEW guard. The
--                        role only on an office internal note (audience OFFICE, direction INTERNAL_NOTE) of a work order's
--                        thread that the floor reads (forFloor: a basket's chat) or of a floor room's thread ("Floor ·
--                        everybody", chat.prisma FloorRoom). Never on a message shared with a customer.
-- Nothing earlier is redefined: the threads guards (…_threads_guards, 202610282801) stay as they are; a message stays
-- append-only (Message_append_only). The partner role reads no new column (ownership/threads.json hiddenColumns: its column
-- grants stay as they are); the office role's table grant covers it; the floor role reads no message.
-- Every existing row passes (the column is new and null).

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "floorMention" TEXT;

-- The two roles of the floor's @ (factory-domain production/baskets/signals ASK_TO_KINDS), or none.
ALTER TABLE "Message" ADD CONSTRAINT "Message_floorMention_role"
  CHECK ("floorMention" IS NULL OR "floorMention" IN ('DESIGNER', 'TEAM_LEADER'));

-- =====================================================================================================================
-- Message (threads.prisma; owr-s5-1): the floor's @ only in the floor chat.
--   INSERT    with floorMention: an office internal note (audience OFFICE, direction INTERNAL_NOTE); its thread a floor room's
--             (recordType 'FloorRoom'), or a work order's (recordType 'WorkOrder') with the message for the floor (forFloor).
CREATE FUNCTION "factory_message_floor_mention_check"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  thread_type text;
BEGIN
  IF NEW."audience" <> 'OFFICE' OR NEW."direction" <> 'INTERNAL_NOTE' THEN
    RAISE EXCEPTION 'threads: message % calls on a floor role; only an office note of the floor chat does (never a message shared with a customer)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT t."recordType" INTO thread_type
    FROM "Thread" t WHERE t."tenantId" = NEW."tenantId" AND t."id" = NEW."threadId";
  IF NOT FOUND OR NOT (thread_type = 'FloorRoom' OR (thread_type = 'WorkOrder' AND NEW."forFloor")) THEN
    RAISE EXCEPTION 'threads: message % calls on a floor role; only a message of a floor room, or a work order''s message for the floor, does', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER "Message_floor_mention" AFTER INSERT ON "Message"
  FOR EACH ROW WHEN (NEW."floorMention" IS NOT NULL)
  EXECUTE FUNCTION "factory_message_floor_mention_check"();
