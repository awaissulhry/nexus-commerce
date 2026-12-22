import { bySubjectIn, defineIndexer, idWhere, partyName } from '../indexer'
import { entryPartyOf, throughPartiesOf } from '../../threads/records' // PR-1d
import { entryWallOf, wallLinks } from '../../../modules/sales/service/store' // FR-1e

/**
 * Product-safety reports (modules/sales/safety-reports, B-W2b-351; sales.safety.view): by number, the serial and batch as
 * reported and the serial and batch of ours, the style's code, the customer's name and code. Scope as the reports list: company
 * and customer (a report from the public DoC page names none: every customer grant of the company). Never what happened (the
 * reporter's words), never the reporter, never anything of an injury (the database refuses a ProductSafetyInjury entry:
 * SearchEntry_not_injury). A customer renamed re-indexes its reports. (The web's RECORD_PAGES and search words for
 * ProductSafetyReport come with the screens, B-W2b-357.) B-W2b-383 (B-W2b-382's gap): its area is Compliance, where its page
 * is (Compliance › PPE register & recalls › Accidents), no longer Sales. PR-1d (the brand wall): found through every customer it names —
 * its own and its style's brand (platform/audit/history-scope.ts READ_WITH_OWN_CUSTOMER, as its page and thread): a report of no
 * customer about brand A's style (its title is the style's code) is brand A's; a report of customer C about it every customer's only.
 * FR-1e (review S2): our serial and batch it links (also a public page's QR batch) are words only when every reader of the entry
 * reaches that garment (modules/sales/service/store.ts entryWallOf); the serial as reported always is.
 */
export default defineIndexer({
  recordType: 'ProductSafetyReport',
  area: 'compliance',
  viewPermission: 'sales.safety.view',
  on: {
    'safety_report.received': 'subject',
    'safety_report.changed': 'subject',
    'safety_report.status_changed': 'subject',
    'party.updated': bySubjectIn((tx, partyId, take) => tx.productSafetyReport.findMany({ where: { partyId }, select: { id: true }, orderBy: { id: 'asc' }, take })),
  },
  async read(tx, filter, take) {
    const rows = await tx.productSafetyReport.findMany({
      where: idWhere(filter),
      orderBy: { id: 'asc' },
      take,
      select: { id: true, companyId: true, partyId: true, number: true, source: true, serial: true, garmentSerial: true, batchNumber: true, garmentBatch: true, status: true, style: { select: { code: true } }, party: { select: { code: true, legalName: true, tradeName: true } } },
    })
    const through = await throughPartiesOf(tx, rows.map((row) => ({ recordType: 'ProductSafetyReport', recordId: row.id, companyId: row.companyId, siteId: null, partyId: row.partyId }))) // PR-1d
    const wallOf = await entryWallOf(tx, rows) // FR-1e
    return rows.map((row) => {
      const readers = entryPartyOf(through.get(`ProductSafetyReport:${row.id}`), row.partyId) // PR-1d
      const links = wallLinks(row, wallOf(row, { companyId: row.companyId, ...readers })) // FR-1e
      return {
        recordId: row.id,
        companyId: row.companyId,
        siteId: null,
        ...readers,
        number: row.number,
        title: partyName(row.party) ?? row.style?.code ?? row.number,
        subtitle: links.garmentSerial ?? row.serial ?? links.garmentBatch ?? links.batchNumber,
        status: row.status,
        words: [row.party?.code, row.party?.legalName, row.style?.code, row.serial, links.garmentSerial, links.batchNumber, links.garmentBatch],
      }
    })
  },
})
