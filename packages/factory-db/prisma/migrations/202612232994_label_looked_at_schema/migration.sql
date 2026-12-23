-- One more kind of entry of the garment label log (GarmentLabelPrint), additive: LOOKED, "the label is on the garment and good". A garment may be
-- released before its label is on it, and then nobody looked at the label; once it is there, somebody does, and says so for the whole release.
-- An entry is found by its release, and the one that takes it back by that entry. It counts no label.
-- A folder of its own: PostgreSQL uses a new value of an enum only after the transaction that added it.
ALTER TYPE "GarmentLabelPrintKind" ADD VALUE 'LOOKED' AFTER 'REPRINT';
