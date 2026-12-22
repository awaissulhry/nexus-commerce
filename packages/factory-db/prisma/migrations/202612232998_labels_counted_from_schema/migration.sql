-- From when the garments of a cell are owed a label that is printed or accounted for here. The cells there are get the moment of this
-- migration: what was released before it is never "still to print" (its labels were put on as it was done then), only what is released from now
-- on. A new cell has none: every garment of it counts. The default is there only while the column is added: PostgreSQL reads now() once for
-- the rows there are, without writing them again; then it goes.
ALTER TABLE "WorkOrderSize" ADD COLUMN "labelsCountedFrom" TIMESTAMPTZ(3) DEFAULT now();
ALTER TABLE "WorkOrderSize" ALTER COLUMN "labelsCountedFrom" DROP DEFAULT;
