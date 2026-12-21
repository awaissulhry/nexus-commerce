import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { bySubjectIn, defineIndexer, idWhere, partyName } from '../indexer'
import { entryWallOf } from '../../../modules/sales/service/store' // FR-1e

/**
 * Customer complaints (modules/quality/complaints; quality.complaints.view; opens in Quality › Problems › Complaints): by
 * number, the customer's name and code, the customer's reference, the garment's serial and batch number as reported. Scope
 * as the complaints list: company and customer (no site). Never the customer's words of what happened, never an amount.
 * A customer renamed re-indexes its complaints. FR-1e (review S2): a batch of ours (filled from the garment) is a word only when
 * the complaint's customer reaches that garment wholly (modules/sales/service/store.ts entryWallOf); the serial as reported always is.
 */
export default defineIndexer({
  recordType: 'Complaint',
  area: 'quality',
  viewPermission: 'quality.complaints.view',
  on: {
    'complaint.received': 'subject',
    'complaint.changed': 'subject',
    'complaint.triaged': 'subject',
    'complaint.status_changed': 'subject',
    'party.updated': bySubjectIn((tx, partyId, take) => tx.complaint.findMany({ where: { partyId }, select: { id: true }, orderBy: { id: 'asc' }, take })),
  },
  async read(tx, filter, take) {
    const rows = await tx.complaint.findMany({
      where: idWhere(filter),
      orderBy: { id: 'asc' },
      take,
      select: { id: true, companyId: true, partyId: true, number: true, customerSeq: true, customerRef: true, serial: true, batchNumber: true, status: true, party: { select: { code: true, legalName: true, tradeName: true } } },
    })
    const wallOf = await entryWallOf(tx, rows.map((row) => ({ batchNumber: row.batchNumber }))) // FR-1e (the serial as reported stays)
    return rows.map((row) => {
      const hidden = wallOf({ batchNumber: row.batchNumber }, { companyId: row.companyId, partyId: row.partyId, everyParty: false })
      return {
        recordId: row.id,
        companyId: row.companyId,
        siteId: null,
        partyId: row.partyId,
        number: row.number,
        title: partyName(row.party) ?? row.number,
        subtitle: row.customerRef ?? row.serial,
        status: row.status,
        // The number the customer reads and says ("#7"): the office finds it with their name.
        words: [customerRefOf('COMPLAINT', row.customerSeq), row.party.code, row.party.legalName, row.serial, row.batchNumber && hidden.batches.has(row.batchNumber) ? null : row.batchNumber],
      }
    })
  },
})
