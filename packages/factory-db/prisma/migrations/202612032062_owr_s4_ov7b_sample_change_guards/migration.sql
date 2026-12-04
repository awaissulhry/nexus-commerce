-- Written by hand (Prisma does not model functions). No table, no column, no policy changes.
--
-- owr-s4-ov7b — samples "Change decision" (design/finish-audit-2026-12-03 BLOCKS A53, S2's row handed over by lead d3; the plan
-- build/notes/owr-s4-ov6-ov7-plan.md; the Owner 2026-12-04: "in manufacturing, everything should be able to be overridden").
-- A decision the OFFICE recorded (decidedVia OFFICE) goes back as B-PR-40's reversal puts it back — the round UNDER_REVIEW,
-- the swatch undecided, the decision cleared and nothing else — when the command passed SAMPLE_DECISION_CHANGE with a reason
-- ("factory_override_allows", the override kit 202612031600_platform_overrides_guards); a gate the round passed waits again
-- the same way, before work starts on its order. A decision the customer or the brand gave keeps its own door (the reversal
-- of its approval request). Three functions redefined whole from their latest body (202611180002_production_wave5_samples_guards;
-- their triggers unchanged):
--
--   factory_sample_round_guard       DECIDED → UNDER_REVIEW, the decision cleared: also by the office's Change decision
--   factory_sample_swatch_guard      a decided swatch undecided: also by the office's Change decision
--   factory_order_gate_waits_again   a gate passed by its round waits again: also after the office's Change decision

-- SampleRound: REDEFINED from 202611180002_production_wave5_samples_guards.
CREATE OR REPLACE FUNCTION "factory_sample_round_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- What a DECIDED or CANCELLED round may still be given: a certification sample's result and certificate (each once).
  after_end CONSTANT text[] := ARRAY['tenantId', 'testResult', 'certificateId', 'version', 'updatedAt'];
  -- B-PR-40: what putting back the answer that decided a round changes: back UNDER_REVIEW, its decision cleared.
  reopened CONSTANT text[] := ARRAY['tenantId', 'stage', 'decision', 'decisionComments', 'decidedAt', 'decidedVia', 'decidedById', 'version', 'updatedAt'];
  problem text;
  style_company uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'samples: sample round % is cancelled, never deleted', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."companyId", NEW."styleId", NEW."kind", NEW."partyId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."styleId", OLD."kind", OLD."partyId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'samples: the company, style, kind, party and creation of sample round % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."revisionId" <> OLD."revisionId" AND OLD."stage" <> 'REQUESTED' THEN
      RAISE EXCEPTION 'samples: sample round % is made from its pinned revision; it changes only while REQUESTED (it is %)', OLD."id", OLD."stage"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."stage" IN ('DECIDED', 'CANCELLED') AND (to_jsonb(NEW) - after_end) IS DISTINCT FROM (to_jsonb(OLD) - after_end)
       -- B-PR-40: but a DECIDED round goes back UNDER_REVIEW, its decision cleared and nothing else, by the reversal of the
       -- approval request whose answer decided it (B-PR-30b; the API puts the gate it passed back to waiting after it).
       AND NOT (OLD."stage" = 'DECIDED' AND NEW."stage" = 'UNDER_REVIEW'
                AND (to_jsonb(NEW) - reopened) IS NOT DISTINCT FROM (to_jsonb(OLD) - reopened)
                AND ("factory_sample_decision_reversed"(OLD."tenantId", 'SampleRound', OLD."id", OLD."approvalRequestId", OLD."decidedAt")
                     -- owr-s4-ov7b (BLOCKS A53): or the office's "Change decision" of its own decision, with a reason (the kit).
                     OR (OLD."decidedVia" = 'OFFICE' AND "factory_override_allows"('SAMPLE_DECISION_CHANGE')))) THEN
      RAISE EXCEPTION 'samples: sample round % is %; only a certification result and certificate may still come (a decided round goes back under review only by the reversal of the approval request that decided it)', OLD."id", OLD."stage"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (OLD."testResult" IS NOT NULL AND NEW."testResult" IS DISTINCT FROM OLD."testResult")
       OR (OLD."certificateId" IS NOT NULL AND NEW."certificateId" IS DISTINCT FROM OLD."certificateId") THEN
      RAISE EXCEPTION 'samples: the certification result and certificate of sample round % are written once', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW."stage" IN ('DECIDED', 'CANCELLED') THEN
    RAISE EXCEPTION 'samples: a new sample round is neither decided nor cancelled (round %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."roundNo" < 1
     OR NOT "factory_changes_words_ok"(NEW."instructions", 4000, true) OR NOT "factory_changes_words_ok"(NEW."decisionComments", 4000, true)
     OR NOT "factory_changes_words_ok"(NEW."testZones", 1000, true) OR NOT "factory_changes_words_ok"(NEW."cancelReason", 1000, true) THEN
    RAISE EXCEPTION 'samples: sample round % has a round number from 1, instructions and decision comments up to 4000 characters, test zones and a cancel reason up to 1000', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."chargeAmountMinor" IS NULL) <> (NEW."chargeCurrency" IS NULL) OR NEW."chargeAmountMinor" < 0 OR NEW."chargeCurrency" !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'samples: the charge of sample round % is 0 or more in a currency (ISO 4217), both or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."stage" = 'DECIDED') <> (NEW."decision" IS NOT NULL) THEN
    RAISE EXCEPTION 'samples: sample round % is DECIDED exactly with its decision (it is %)', NEW."id", NEW."stage"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."stage" = 'CANCELLED') <> (NEW."cancelledAt" IS NOT NULL) OR (NEW."stage" = 'CANCELLED') <> (NEW."cancelReason" IS NOT NULL) THEN
    RAISE EXCEPTION 'samples: sample round % is cancelled with when and why, exactly when CANCELLED', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" <> 'CERTIFICATION' AND (NEW."testZones" IS NOT NULL OR NEW."testResult" IS NOT NULL OR NEW."certificateId" IS NOT NULL) THEN
    RAISE EXCEPTION 'samples: only a CERTIFICATION round has test zones, a result and a certificate (round %)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."approvalRequestId" IS NOT NULL AND NEW."partyId" IS NULL THEN
    RAISE EXCEPTION 'samples: sample round % asks its brand: an internal round has no approval request', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."cells" IS DISTINCT FROM OLD."cells" THEN
    problem := "factory_sample_cells_problem"(NEW."tenantId", NEW."styleId", NEW."cells");
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION 'samples: the cells of sample round % are %', NEW."id", problem
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT'
     OR (NEW."approvalRequestId", NEW."decision", NEW."decisionComments", NEW."decidedAt", NEW."decidedVia", NEW."decidedById")
        IS DISTINCT FROM (OLD."approvalRequestId", OLD."decision", OLD."decisionComments", OLD."decidedAt", OLD."decidedVia", OLD."decidedById") THEN
    problem := "factory_sample_decision_problem"(NEW."tenantId", 'SampleRound', NEW."id", 'SAMPLE', NEW."approvalRequestId", NEW."decision"::text,
      NEW."decisionComments", NEW."decidedAt", NEW."decidedVia"::text, NEW."decidedById");
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION 'samples: sample round % is wrong in its decision: %', NEW."id", problem
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT s."companyId" INTO style_company FROM "Style" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."styleId";
    IF FOUND AND style_company IS NOT NULL AND style_company <> NEW."companyId" THEN
      RAISE EXCEPTION 'samples: sample round % is of a style of its company or a tenant-wide one', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- SampleSwatch: REDEFINED from 202611180002_production_wave5_samples_guards.
CREATE OR REPLACE FUNCTION "factory_sample_swatch_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  after_decision CONSTANT text[] := ARRAY['tenantId', 'note', 'version', 'updatedAt'];
  -- B-PR-40: what putting back the answer that decided a swatch changes: its decision cleared.
  undecided CONSTANT text[] := ARRAY['tenantId', 'decision', 'decisionComments', 'decidedAt', 'decidedVia', 'decidedById', 'version', 'updatedAt'];
  problem text;
  material_kind text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."sentAt" IS NOT NULL THEN
      RAISE EXCEPTION 'samples: swatch % was sent; it is kept', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF (NEW."id", NEW."styleId", NEW."roundId", NEW."partyId", NEW."kind", NEW."itemId", NEW."createdAt", NEW."createdById")
       IS DISTINCT FROM (OLD."id", OLD."styleId", OLD."roundId", OLD."partyId", OLD."kind", OLD."itemId", OLD."createdAt", OLD."createdById") THEN
      RAISE EXCEPTION 'samples: the style, round, brand, kind, material and creation of swatch % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."sentAt" IS NOT NULL AND (NEW."sentAt", NEW."itemColourId", NEW."lotSiteId", NEW."lotId") IS DISTINCT FROM (OLD."sentAt", OLD."itemColourId", OLD."lotSiteId", OLD."lotId") THEN
      RAISE EXCEPTION 'samples: swatch % was sent; what was sent and when never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."decision" IS NOT NULL AND (to_jsonb(NEW) - after_decision) IS DISTINCT FROM (to_jsonb(OLD) - after_decision)
       -- B-PR-40: but a decided swatch is undecided again, its decision cleared and nothing else, by the reversal of the approval
       -- request whose answer decided it (B-PR-30b).
       AND NOT (NEW."decision" IS NULL
                AND (to_jsonb(NEW) - undecided) IS NOT DISTINCT FROM (to_jsonb(OLD) - undecided)
                AND ("factory_sample_decision_reversed"(OLD."tenantId", 'SampleSwatch', OLD."id", OLD."approvalRequestId", OLD."decidedAt")
                     -- owr-s4-ov7b (BLOCKS A53): or the office's "Change decision" of its own decision, with a reason (the kit).
                     OR (OLD."decidedVia" = 'OFFICE' AND "factory_override_allows"('SAMPLE_DECISION_CHANGE')))) THEN
      RAISE EXCEPTION 'samples: swatch % is decided; only its note changes (it is undecided again only by the reversal of the approval request that decided it)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF (NEW."itemColourId" IS NULL AND NEW."lotId" IS NULL) OR (NEW."lotSiteId" IS NULL) <> (NEW."lotId" IS NULL)
     OR NOT "factory_changes_words_ok"(NEW."note", 500, true) THEN
    RAISE EXCEPTION 'samples: swatch % is of a colour and/or a lot (with its site) of its material, with a note up to 500 characters', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sentAt" IS NULL AND (NEW."approvalRequestId" IS NOT NULL OR NEW."decision" IS NOT NULL) THEN
    RAISE EXCEPTION 'samples: swatch % is asked and decided once it is sent', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- B-PR-23: FABRIC and TRIM read their material's kind too.
  IF TG_OP = 'INSERT' AND NEW."kind" IN ('LEATHER', 'FABRIC', 'TRIM') THEN
    SELECT i."kind"::text INTO material_kind FROM "Item" i WHERE i."tenantId" = NEW."tenantId" AND i."id" = NEW."itemId";
    IF FOUND AND NEW."kind" = 'LEATHER' AND material_kind <> 'LEATHER' THEN
      RAISE EXCEPTION 'samples: a LEATHER swatch (%) is of a leather material, not of a %', NEW."id", material_kind
        USING ERRCODE = 'check_violation';
    END IF;
    -- B-PR-23: a FABRIC swatch of a textile, lining, membrane or padding; a TRIM swatch of a trim, hardware, thread or label.
    IF FOUND AND NEW."kind" = 'FABRIC' AND material_kind NOT IN ('TEXTILE', 'LINING', 'MEMBRANE', 'PADDING') THEN
      RAISE EXCEPTION 'samples: a FABRIC swatch (%) is of a textile, lining, membrane or padding, not of a %', NEW."id", material_kind
        USING ERRCODE = 'check_violation';
    END IF;
    IF FOUND AND NEW."kind" = 'TRIM' AND material_kind NOT IN ('TRIM', 'HARDWARE', 'THREAD', 'LABEL') THEN
      RAISE EXCEPTION 'samples: a TRIM swatch (%) is of a trim, hardware, thread or label, not of a %', NEW."id", material_kind
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT'
     OR (NEW."approvalRequestId", NEW."decision", NEW."decisionComments", NEW."decidedAt", NEW."decidedVia", NEW."decidedById")
        IS DISTINCT FROM (OLD."approvalRequestId", OLD."decision", OLD."decisionComments", OLD."decidedAt", OLD."decidedVia", OLD."decidedById") THEN
    problem := "factory_sample_decision_problem"(NEW."tenantId", 'SampleSwatch', NEW."id", NEW."kind"::text, NEW."approvalRequestId", NEW."decision"::text,
      NEW."decisionComments", NEW."decidedAt", NEW."decidedVia"::text, NEW."decidedById");
    IF problem IS NOT NULL THEN
      RAISE EXCEPTION 'samples: swatch % is wrong in its decision: %', NEW."id", problem
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NULL;
END
$$;

-- OrderGate's helper: REDEFINED from 202611180002_production_wave5_samples_guards.
CREATE OR REPLACE FUNCTION "factory_order_gate_waits_again"(p_tenant uuid, p_round uuid, p_order uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT p_round IS NOT NULL
     AND EXISTS (SELECT 1 FROM "SampleRound" r
                   LEFT JOIN "ApprovalRequest" a ON a."tenantId" = r."tenantId" AND a."id" = r."approvalRequestId"
                  WHERE r."tenantId" = p_tenant AND r."id" = p_round AND r."decision" IS NULL
                    AND ((a."recordType" = 'SampleRound' AND a."recordId" = r."id" AND a."reversedAt" IS NOT NULL)
                         -- owr-s4-ov7b (BLOCKS A53): or the office's "Change decision" of the round, with a reason (the kit).
                         OR "factory_override_allows"('SAMPLE_DECISION_CHANGE')))
     AND NOT "factory_sales_order_work_started"(p_tenant, p_order)
$$;
