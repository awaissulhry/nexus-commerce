-- The people of an accident: the two columns of 202612250800_incident_days_answer_schema (the answer "INAIL needs no report by days for them"):
-- somebody's answer at a time (both or none), for a hurt person only, and never while the person is written down (a tablet writes people, and
-- does not answer for them). That the two may change at all says the table's own guard, whole in 202612250990_people_rules_guards.
CREATE FUNCTION "factory_incident_days_answer_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."noDaysReportAt" IS NOT NULL THEN
    RAISE EXCEPTION 'incidents: person % is written down first; if INAIL needs a report by days is answered after, in the office', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW."noDaysReportAt" IS NULL) <> (NEW."noDaysReportById" IS NULL) OR (NEW."noDaysReportAt" IS NOT NULL AND NEW."involvement" <> 'INJURED') THEN
    RAISE EXCEPTION 'incidents: "no report by days" for person % is the answer of somebody at a time, for a hurt person only', NEW."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "IncidentPerson_factory_days_answer_guard" BEFORE INSERT OR UPDATE ON "IncidentPerson" FOR EACH ROW EXECUTE FUNCTION "factory_incident_days_answer_guard"();
