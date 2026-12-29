import { bySubjectIn, defineIndexer, idWhere, partyName } from '../indexer'
import { entryPartyOf, throughPartiesOf } from '../../threads/records' // PR-1d
import { repairRefsOf } from '../../../modules/sales/repairs-depth/their-number'
import { entryWallOf } from '../../../modules/sales/service/store' // FR-1e

/**
 * Repairs and alterations (modules/sales/repairs; sales.repairs.view; opens in Sales › Returns & repairs): by number, by the number its
 * customer reads, the customer's name and code, the garment's serial as read from its label, the customer's DDT number. Scope as the repairs
 * list: company, site and customer. Never an amount, never the technician. A customer renamed re-indexes its repairs.
 * B-W2b-383 (XF8:06, B-W2b-342's gap): also by the serial of our garment (`garmentSerial`, the repair history of a garment),
 * set by a request from the portal or a claim link (`repair.created`) or the office's change (`repair.changed`).
 * PR-1d (the brand wall): a repair of customer C about a garment of brand A's private-label style is found by every-customer readers
 * only (platform/audit/history-scope.ts READ_WITH_OWN_CUSTOMER, as its page and thread). FR-1e (review S2): the serial of our garment
 * is a word only when every reader of the entry reaches that garment (modules/sales/service/store.ts entryWallOf).
 */
export default defineIndexer({
  recordType: 'RepairOrder',
  area: 'sales',
  viewPermission: 'sales.repairs.view',
  on: {
    'repair.created': 'subject',
    'repair.changed': 'subject',
    'repair.stage_changed': 'subject',
    'party.updated': bySubjectIn((tx, partyId, take) => tx.repairOrder.findMany({ where: { partyId }, select: { id: true }, orderBy: { id: 'asc' }, take })),
  },
  async read(tx, filter, take) {
    const rows = await tx.repairOrder.findMany({
      where: idWhere(filter),
      orderBy: { id: 'asc' },
      take,
      select: { id: true, companyId: true, siteId: true, partyId: true, number: true, serial: true, garmentSerial: true, inboundDdtNumber: true, stage: true, party: { select: { code: true, legalName: true, tradeName: true } } },
    })
    const through = await throughPartiesOf(tx, rows.map((row) => ({ recordType: 'RepairOrder', recordId: row.id, companyId: row.companyId, siteId: row.siteId, partyId: row.partyId }))) // PR-1d
    const wallOf = await entryWallOf(tx, rows.map((row) => ({ garmentSerial: row.garmentSerial }))) // FR-1e
    const refOf = await repairRefsOf(tx, rows)
    return rows.map((row) => {
      const readers = entryPartyOf(through.get(`RepairOrder:${row.id}`), row.partyId) // PR-1d
      const hidden = wallOf({ garmentSerial: row.garmentSerial }, { companyId: row.companyId, ...readers })
      const garmentSerial = row.garmentSerial && hidden.serials.has(row.garmentSerial) ? null : row.garmentSerial // FR-1e
      return {
        recordId: row.id,
        companyId: row.companyId,
        siteId: row.siteId,
        ...readers,
        number: row.number,
        title: partyName(row.party) ?? row.number,
        subtitle: row.serial ?? garmentSerial,
        status: row.stage,
        words: [refOf(row.id), row.party.code, row.party.legalName, row.inboundDdtNumber, garmentSerial],
      }
    })
  },
})
