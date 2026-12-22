-- Written by hand (Prisma does not model checks), after the generated 202612231300_floor_own_phone_schema and before the policy migration.
-- When the migrations are renumbered, keep this file as it is under its new timestamp.
--
--   Device_stay_signed_in        only a person's own phone can switch "stay signed in" off: on every other device the site's idle minutes
--                                count, whatever stands here, so a shared tablet never carries a switch that says something else.
--   FloorSettings_emergency      the number to call when someone is badly hurt is one a phone can dial (digits, spaces, "-", a "+" in front;
--                                2 to 20 characters), and "this number is right" names when and who together.
-- ADDITIVE: every row of today passes (staySignedIn is true, the emergency columns are empty).

ALTER TABLE "Device" ADD CONSTRAINT "Device_stay_signed_in" CHECK ("staySignedIn" OR "mode" = 'PHONE');

ALTER TABLE "FloorSettings" ADD CONSTRAINT "FloorSettings_emergency_number"
  CHECK ("emergencyNumber" ~ '^\+?[0-9]([0-9 -]{0,17}[0-9])$');
ALTER TABLE "FloorSettings" ADD CONSTRAINT "FloorSettings_emergency_confirmed"
  CHECK (("emergencyConfirmedAt" IS NULL) = ("emergencyConfirmedById" IS NULL));
