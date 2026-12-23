-- Written by hand (Prisma does not model functions and partial indexes), after 202612231206_first_piece_version_schema. When the migrations are
-- renumbered, keep this file as it is under its new timestamp, after that step.
--
--   FirstPiece      REDEFINED `factory_first_piece_guard` (202612231202_one_first_guards, word for word) with three more rules:
--                   MAKING | SAID_YES | CHANGE -> REPLACED (another first piece of the line is made in its place): final, with the answer it had
--                   a yes may name the version the piece was changed to, of the product of its line; no other state does
--                   ONE open piece for each LINE, no longer for each order: another line may have its own (FirstPiece_one_open)
--   StyleRevision   REDEFINED `factory_style_revision_guard` (202611010303_changes_samples_w2b_guards, word for word) with one more rule: a draft
--                   that is thrown away (DRAFT -> OBSOLETE) keeps no time and no person of a release. It was never in use, and the print of an
--                   order that keeps a version from before (OLD_VERSION) reads exactly that
CREATE OR REPLACE FUNCTION "factory_first_piece_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  answered boolean;
  pieces bigint;
  others bigint;
  line_order uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'production: a first piece (%) is taken back, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- A piece that another one took the place of keeps the answer it had.
  answered := NEW."state"::text IN ('SAID_YES', 'CHANGE') OR (NEW."state"::text = 'REPLACED' AND TG_OP = 'UPDATE' AND OLD."answeredAt" IS NOT NULL);
  IF (NEW."answeredAt" IS NOT NULL) <> answered OR (NEW."answeredById" IS NOT NULL) <> answered THEN
    RAISE EXCEPTION 'production: first piece % names when and by whom its answer was written exactly when it has one', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."note" IS NOT NULL AND (btrim(NEW."note") = '' OR length(NEW."note") > 500 OR NOT answered))
     OR (NEW."state"::text = 'CHANGE' AND NEW."note" IS NULL) THEN
    RAISE EXCEPTION 'production: first piece % has the customer''s words (1 to 500 characters) with an answer only, and a change says what', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- The version they said yes to, when the piece itself was changed: with a yes only.
  IF (NEW."styleId" IS NULL) <> (NEW."styleRevisionId" IS NULL)
     OR (NEW."styleRevisionId" IS NOT NULL AND NOT (NEW."state"::text = 'SAID_YES' OR (NEW."state"::text = 'REPLACED' AND TG_OP = 'UPDATE' AND NEW."styleRevisionId" IS NOT DISTINCT FROM OLD."styleRevisionId"))) THEN
    RAISE EXCEPTION 'production: first piece % names the version of its yes with its product, and only with a yes', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."styleId" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId" AND l."styleId" IS DISTINCT FROM NEW."styleId") THEN
    RAISE EXCEPTION 'production: the version of the yes of first piece % is one of the product of its line', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."state"::text <> 'MAKING' OR NEW."version" <> 1 THEN
      RAISE EXCEPTION 'production: a new first piece is MAKING, at version 1'
        USING ERRCODE = 'check_violation';
    END IF;
    -- Only what this login sees is judged: a line or a work order that is not there is the foreign keys' to refuse, another tenant's the
    -- row-level security's.
    SELECT l."orderId" INTO line_order FROM "SalesOrderLine" l WHERE l."tenantId" = NEW."tenantId" AND l."id" = NEW."salesOrderLineId";
    IF FOUND AND line_order <> NEW."salesOrderId" THEN
      RAISE EXCEPTION 'production: first piece % is of a line of its order', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(s."quantity"), 0), count(*) FILTER (WHERE s."salesOrderLineId" IS DISTINCT FROM NEW."salesOrderLineId" OR s."size" <> NEW."size")
      INTO pieces, others
      FROM "WorkOrderSize" s WHERE s."tenantId" = NEW."tenantId" AND s."workOrderId" = NEW."workOrderId";
    IF (pieces <> 1 OR others <> 0) AND EXISTS (SELECT 1 FROM "WorkOrder" w WHERE w."tenantId" = NEW."tenantId" AND w."id" = NEW."workOrderId") THEN
      RAISE EXCEPTION 'production: the work order of first piece % makes exactly one piece, of its line and size', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- The tenant is not named here: the row-level security refuses a row that leaves its tenant.
  IF (NEW."companyId", NEW."partyId", NEW."salesOrderId", NEW."salesOrderLineId", NEW."size", NEW."siteId", NEW."workOrderId", NEW."createdAt", NEW."createdById")
     IS DISTINCT FROM
     (OLD."companyId", OLD."partyId", OLD."salesOrderId", OLD."salesOrderLineId", OLD."size", OLD."siteId", OLD."workOrderId", OLD."createdAt", OLD."createdById") THEN
    RAISE EXCEPTION 'production: what first piece % is of never changes', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."state"::text IN ('TAKEN_BACK', 'REPLACED') THEN
    RAISE EXCEPTION 'production: first piece % was taken back or another one is in its place; it is final', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."state"::text = 'REPLACED' AND (NEW."note", NEW."answeredAt", NEW."answeredById") IS DISTINCT FROM (OLD."note", OLD."answeredAt", OLD."answeredById") THEN
    RAISE EXCEPTION 'production: first piece % keeps its answer when another one takes its place', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."state"::text = 'TAKEN_BACK' AND OLD."state"::text <> 'MAKING' THEN
    RAISE EXCEPTION 'production: first piece % has an answer: take the answer back first', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

DROP INDEX "FirstPiece_one_open";
CREATE UNIQUE INDEX "FirstPiece_one_open" ON "FirstPiece" ("tenantId", "salesOrderLineId") WHERE "state" NOT IN ('TAKEN_BACK', 'REPLACED');

CREATE OR REPLACE FUNCTION "factory_style_revision_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- What a released or obsolete revision may still change: its status (RELEASED → OBSOLETE), its effectiveTo (by
  -- "StyleRevision_w2b4_effectivity"), the row's version and time; the tenant is the policies'.
  -- W2b-4 wave 29/33 (B-W2b-212): and its release scope and completeness score (by "StyleRevision_w2b4_release_scope").
  moves CONSTANT text[] := ARRAY['tenantId', 'status', 'effectiveTo', 'releasedColourwayIds', 'releasedSizes', 'completenessPct', 'version', 'updatedAt'];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'product: TRUNCATE on "%" is refused', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'product: revision % is %; it is kept, never deleted', OLD."id", OLD."status"
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."styleId", NEW."revision", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM
       (OLD."id", OLD."styleId", OLD."revision", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'product: the style, number and creation of revision % never change', OLD."id"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."status" <> OLD."status"
       AND NOT ((OLD."status" = 'DRAFT' AND NEW."status" IN ('RELEASED', 'OBSOLETE'))
                OR (OLD."status" = 'RELEASED' AND NEW."status" = 'OBSOLETE')) THEN
      RAISE EXCEPTION 'product: revision % cannot move from % to %', OLD."id", OLD."status", NEW."status"
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD."status" <> 'DRAFT' AND (to_jsonb(NEW) - moves) IS DISTINCT FROM (to_jsonb(OLD) - moves) THEN
      RAISE EXCEPTION 'product: revision % is %; it never changes, a change is a new revision', OLD."id", OLD."status"
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  IF (NEW."status" = 'RELEASED' AND NEW."releasedAt" IS NULL)
     OR (NEW."status" = 'DRAFT' AND (NEW."releasedAt" IS NOT NULL OR NEW."releasedById" IS NOT NULL))
     -- A draft that is thrown away was never in use, so it never says when.
     OR (TG_OP = 'UPDATE' AND OLD."status" = 'DRAFT' AND NEW."status" = 'OBSOLETE' AND (NEW."releasedAt" IS NOT NULL OR NEW."releasedById" IS NOT NULL)) THEN
    RAISE EXCEPTION 'product: revision % is % with the wrong release time', NEW."id", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
