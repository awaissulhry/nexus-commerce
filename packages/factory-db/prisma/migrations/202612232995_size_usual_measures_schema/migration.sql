-- The usual size lists come with the usual body measures: a start value. The list remembers that nobody of the maker has looked at them yet.
ALTER TABLE "SizeScale" ADD COLUMN "usualMeasures" BOOLEAN NOT NULL DEFAULT false;
