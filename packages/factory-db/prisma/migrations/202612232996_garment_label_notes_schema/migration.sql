-- Two more kinds of entries of the garment label log (GarmentLabelPrint), additive: the rows there are stay as they are.
--   ELSEWHERE   garments that carry a label which was not printed here (sewn in before, printed by the customer), with the reason
--   MISSING     labels of the log that are on no garment after all (the printer did not print them, an ELSEWHERE taken back), with the reason
-- A folder of its own: PostgreSQL uses a new value of an enum only after the transaction that added it. The rules of the two are in
-- 202612232997_garment_label_notes_guards. No new table, no new grant: the table's policies stand.
ALTER TYPE "GarmentLabelPrintKind" ADD VALUE 'ELSEWHERE';
ALTER TYPE "GarmentLabelPrintKind" ADD VALUE 'MISSING';
