-- Written by hand (Prisma does not model triggers). No generated part: no table, column, index, grant or policy changes. When the
-- migrations are renumbered, keep this file as it is under its new timestamp, after …_portal_identity_w2b_guards.

-- A customer's own password, and "keep me signed in" on their own device. This file REPLACES two functions of
-- 202610318903_portal_identity_w2b_guards and nothing else of it: their triggers stay as they are, every rule not named here is
-- carried over word for word. Both changes are for a CUSTOMER's people only. A supplier's, a workshop's (SUBCONTRACTOR) and an adviser's
-- (GUEST) people stand as before: an e-mail code or a link, never a password; a session of 12 hours at most.
-- Every refusal is a check_violation (SQLSTATE 23514).

-- ---------------------------------------------------------------------------------------------------------------------
-- User: PARTNER, changed from "never a password" to
--   a CUSTOMER's person may have one: the hash and the day it was set come together, both or neither (so "has a password" can be read
--   without the hash); every other partner kind never; nobody of a partner is asked for a forced change (a lost password is replaced
--   with a link or a code, never by a flag of the office).
--   A person who becomes another kind loses the password first (the check reads the kind the row will have).
CREATE OR REPLACE FUNCTION "factory_user_audience_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  party_roles text[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW."audience" IS DISTINCT FROM OLD."audience" THEN
      RAISE EXCEPTION 'portal: the audience of person % never changes (an office person and a partner person are two accounts)', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."partyId" IS NOT NULL AND NEW."partyId" IS DISTINCT FROM OLD."partyId" THEN
      RAISE EXCEPTION 'portal: partner person % stays with party %; a person of another organisation is another account', OLD."id", OLD."partyId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."audience" = 'OFFICE' THEN
    IF NEW."partyId" IS NOT NULL OR NEW."partnerKind" IS NOT NULL OR NEW."accessUntil" IS NOT NULL THEN
      RAISE EXCEPTION 'portal: office person % has no party, partner kind or end of access (an office person''s access ends with their role assignments)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."partyId" IS NULL OR NEW."partnerKind" IS NULL THEN
    RAISE EXCEPTION 'portal: partner person % names their party and their partner kind', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."mustChangePassword" THEN
    RAISE EXCEPTION 'portal: partner person % is never asked for a forced change of password (a link or a code replaces a lost one)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."partnerKind" <> 'CUSTOMER' AND (NEW."passwordHash" IS NOT NULL OR NEW."passwordChangedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'portal: % person % signs in with an e-mail code or a link only, never a password (only the people of a customer may have one)', NEW."partnerKind", NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."passwordHash" IS NULL) <> (NEW."passwordChangedAt" IS NULL) THEN
    RAISE EXCEPTION 'portal: the password of partner person % and the day it was set come together, both or neither', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."partnerKind" = 'GUEST' AND NEW."accessUntil" IS NULL THEN
    RAISE EXCEPTION 'portal: guest % has an end of access (a guest login ends on a date, PLT-022)', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."partnerKind" IS DISTINCT FROM OLD."partnerKind" THEN
    SELECT p."roles"::text[] INTO party_roles FROM "Party" p WHERE p."tenantId" = NEW."tenantId" AND p."id" = NEW."partyId";
    IF FOUND AND NOT (
         (NEW."partnerKind" = 'CUSTOMER' AND party_roles && ARRAY['CUSTOMER', 'BRAND']::text[])
      OR (NEW."partnerKind" = 'SUPPLIER' AND 'SUPPLIER' = ANY (party_roles))
      OR (NEW."partnerKind" = 'SUBCONTRACTOR' AND 'SUBCONTRACTOR' = ANY (party_roles))
      OR (NEW."partnerKind" = 'GUEST' AND 'CONSULTANT' = ANY (party_roles))) THEN
      RAISE EXCEPTION 'portal: partner person % cannot use the % portal of party % (roles %): a customer portal needs a customer or a brand, a supplier portal a supplier, a workshop portal a subcontractor, a guest login a consultant', NEW."id", NEW."partnerKind", NEW."partyId", party_roles
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Session: PARTNER, "30 minutes after its last use, 12 hours after sign-in" stays the rule; beside it a KEPT session (its end is
-- more than 12 hours after its start: that alone says it is kept)
--   at most 30 days after sign-in, however it is used, and never past its absolute end;
--   only of a CUSTOMER's own person (checked when it is made), never an office preview;
--   an ordinary session never becomes a kept one later: whoever wants 30 days signs in and says so.
CREATE OR REPLACE FUNCTION "factory_session_audience_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  person record;
  kept boolean := NEW."audience" = 'PARTNER' AND NEW."absoluteExpiresAt" > NEW."createdAt" + interval '12 hours';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF (NEW."id", NEW."userId", NEW."audience", NEW."partyId", NEW."previewOfPartyId", NEW."previewById") IS DISTINCT FROM (OLD."id", OLD."userId", OLD."audience", OLD."partyId", OLD."previewOfPartyId", OLD."previewById") THEN
      RAISE EXCEPTION 'portal: the person, audience, party and preview of session % never change', OLD."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."audience" = 'OFFICE' THEN
    IF NEW."partyId" IS NOT NULL OR NEW."previewOfPartyId" IS NOT NULL OR NEW."previewById" IS NOT NULL THEN
      RAISE EXCEPTION 'portal: office session % has no party and previews nothing', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."partyId" IS NULL THEN
      RAISE EXCEPTION 'portal: partner session % is bound to one party', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW."previewOfPartyId" IS NULL) <> (NEW."previewById" IS NULL)
       OR (NEW."previewOfPartyId" IS NOT NULL AND (NEW."previewOfPartyId" <> NEW."partyId" OR NEW."previewById" <> NEW."userId")) THEN
      RAISE EXCEPTION 'portal: an office preview session % names the party it shows (its own party) and the office person previewing (its own person), both or neither', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
    IF kept THEN
      IF NEW."previewById" IS NOT NULL THEN
        RAISE EXCEPTION 'portal: an office preview (session %) is never kept: it ends 12 hours after it was opened at the latest', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF TG_OP = 'UPDATE' AND NOT (OLD."absoluteExpiresAt" > OLD."createdAt" + interval '12 hours') THEN
        RAISE EXCEPTION 'portal: partner session % never becomes a kept one: the person signs in again and says so', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW."absoluteExpiresAt" > NEW."createdAt" + interval '30 days'
         OR NEW."idleExpiresAt" > NEW."absoluteExpiresAt" THEN
        RAISE EXCEPTION 'portal: kept partner session % ends 30 days after sign-in at the latest', NEW."id"
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF NEW."idleExpiresAt" > NEW."lastSeenAt" + interval '30 minutes'
       OR NEW."idleExpiresAt" > NEW."absoluteExpiresAt" THEN
      RAISE EXCEPTION 'portal: partner session % ends 30 minutes after its last use and 12 hours after sign-in at the latest (A1 §3.10)', NEW."id"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- The person and their audience never change, so they are checked when the session is made.
  IF TG_OP = 'INSERT' THEN
    SELECT u."audience"::text AS audience, u."partyId" AS party, u."partnerKind"::text AS kind INTO person FROM "User" u WHERE u."tenantId" = NEW."tenantId" AND u."id" = NEW."userId";
    IF FOUND THEN
      IF NEW."audience" = 'OFFICE' AND person.audience <> 'OFFICE' THEN
        RAISE EXCEPTION 'portal: partner person % signs in to the portal of their party, never to the Office (session %)', NEW."userId", NEW."id"
          USING ERRCODE = 'check_violation';
      ELSIF NEW."audience" = 'PARTNER' AND NEW."previewById" IS NULL AND (person.audience <> 'PARTNER' OR person.party IS DISTINCT FROM NEW."partyId") THEN
        RAISE EXCEPTION 'portal: partner session % is bound to the party of its person (%)', NEW."id", NEW."userId"
          USING ERRCODE = 'check_violation';
      ELSIF NEW."previewById" IS NOT NULL AND person.audience <> 'OFFICE' THEN
        RAISE EXCEPTION 'portal: only an office person previews a partner''s portal (session %)', NEW."id"
          USING ERRCODE = 'check_violation';
      ELSIF kept AND person.kind IS DISTINCT FROM 'CUSTOMER' THEN
        RAISE EXCEPTION 'portal: only a customer''s person stays signed in longer than 12 hours (session % of a % person)', NEW."id", person.kind
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF kept THEN
      -- The other rules leave a person they cannot see to the foreign key; 30 days are never given on trust.
      RAISE EXCEPTION 'portal: kept partner session % is of nobody this tenant knows (%)', NEW."id", NEW."userId"
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
