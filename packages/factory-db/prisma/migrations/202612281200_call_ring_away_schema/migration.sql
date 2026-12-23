-- A phone that rings for a person who is hurt after the end of its person's shift: they said that they are not in the factory. This call rings no
-- more on this phone; its alarm stays on, and every other phone goes on. Null: nobody said so.
ALTER TABLE "CallRing" ADD COLUMN "awayAt" TIMESTAMPTZ(3);
