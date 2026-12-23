import { describe, expect, it } from 'vitest'
import type { FactoryClient } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { EVERY_PARTY_MARKER } from '../../modules/quality/wall'
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import { entryPartyOf, mayOnThread, mayShare, resolveRecord, THREAD_RECORDS, throughPartiesOf, wallScopesOf } from '../threads/records'
import { EVERY_CUSTOMER_RECORDS, EVERY_CUSTOMER_WITHOUT_PARTY, NO_CUSTOMER_RECORDS, READ_WITH_OWN_CUSTOMER, readsThrough } from './history-scope'

/**
 * PR-1c (next round 2026-12-18, the thread and PDF wall; P2 hard review claim 1): EVERY record type a thread can hang on (records.ts
 * THREAD_RECORDS) and how an office person limited to some customers reaches its messages, files and timeline — beside PR-1's list of
 * audited types (./history-scope.vitest.test.ts): the same rule (./history-scope.ts threadWallOf). A new thread type fails here until
 * it is put in one list, and its answer is code, never only this file.
 */

/** Never shared with a customer: their own wall (B-PR-08a's wall party; a chat group's people). */
const OWN_WALL = ['WorkOrder', 'QualityHold', 'Nonconformance', 'FloorRoom', 'TeamRoom', CHAT_GROUP_RECORD]
/** Every customer's: read only by a person who reaches every customer, whatever party the record names. */
const EVERY_CUSTOMER = ['PriceList', 'PpeRegisterEntry']
/** Every customer's when no brand holds it (our own certificate, a protector supplier's: its model and the styles it covers). */
const EVERY_CUSTOMER_WITHOUT_A_BRAND = ['Certificate']
/** Its own party when it names one; else read through the record(s) it is about (HISTORY_THROUGH, HISTORY_THROUGH_EACH). */
const READ_THROUGH = ['User', 'ApprovalTask', 'SampleRound', 'ServiceCase', 'ProductSafetyReport', 'ChangeOrder', 'ChangeRequest', 'Capa', 'RepairOrder']
/** PR-1d: of READ_THROUGH, those read through what they are about even when they name their own customer (cross-brand records). */
const READ_WITH_OWN = ['ServiceCase', 'ProductSafetyReport', 'RepairOrder', 'Capa']
/**
 * Its own party decides: the column is required, or a row without one names no customer by design (our own style and its technical
 * file, a prospect's inquiry, an office project, a material lot of no supplier).
 */
const OWN_PARTY = [
  'Party', 'Style', 'Invoice', 'PaymentReminder', 'Quote', 'PurchaseOrder', 'SubcontractOrder', 'SupplierClaim', 'SupplierInvoice', 'SalesOrder',
  'OrderChangeRequest', 'Shipment', 'DistributorNotice', 'Lot', 'GoodsReceipt', 'ReturnAuthorisation', 'Complaint', 'Ddt',
  'ApprovalRequest', 'Inquiry', 'MeasurementProfile', 'PortalOrderRequest', 'TechnicalFile', 'Project',
]
/** Names no customer, by design (NO_CUSTOMER_RECORDS): its company decides. */
const NO_CUSTOMER = ['Company', 'Site', 'Role', 'Device', 'Worker', 'IntegrationAccount', 'Colour', 'Machine', 'MaintenanceRequest', 'MaintenanceJob', 'StockCount', 'Team']

describe('every record type a thread hangs on has one answer for a person limited to some customers', () => {
  it('the lists name exactly the thread record types, each once', () => {
    const listed = [...OWN_WALL, ...EVERY_CUSTOMER, ...EVERY_CUSTOMER_WITHOUT_A_BRAND, ...READ_THROUGH, ...OWN_PARTY, ...NO_CUSTOMER]
    expect(new Set(listed).size).toBe(listed.length)
    expect(Object.keys(THREAD_RECORDS).filter((type) => !listed.includes(type)).sort(), 'a thread type in no list here').toEqual([])
    expect(listed.filter((type) => !Object.hasOwn(THREAD_RECORDS, type)).sort(), 'listed here, no thread type').toEqual([])
  })

  it('each answer is the code’s', () => {
    expect(OWN_WALL.filter((type) => mayShare(type) && type !== CHAT_GROUP_RECORD)).toEqual([])
    expect(EVERY_CUSTOMER.filter((type) => !EVERY_CUSTOMER_RECORDS.has(type) || !mayShare(type))).toEqual([])
    expect(EVERY_CUSTOMER_WITHOUT_A_BRAND.filter((type) => !EVERY_CUSTOMER_WITHOUT_PARTY.has(type))).toEqual([])
    expect(READ_THROUGH.filter((type) => !readsThrough(type) || EVERY_CUSTOMER_RECORDS.has(type))).toEqual([])
    expect(OWN_PARTY.filter((type) => readsThrough(type) || EVERY_CUSTOMER_RECORDS.has(type) || EVERY_CUSTOMER_WITHOUT_PARTY.has(type) || NO_CUSTOMER_RECORDS.has(type))).toEqual([])
    expect(NO_CUSTOMER.filter((type) => !NO_CUSTOMER_RECORDS.has(type) || readsThrough(type))).toEqual([])
    expect([...READ_WITH_OWN_CUSTOMER].sort(), 'PR-1d').toEqual([...READ_WITH_OWN].sort())
    expect(READ_WITH_OWN.filter((type) => !READ_THROUGH.includes(type))).toEqual([])
  })
})

// ── The rule on made-up records (no database: a client that answers from rows in memory) ──────────────────────────────────────
const tenantId = newId()
const company = newId()
const brandA = newId()
const brandB = newId()
const supplier = newId()
const id = {
  brandStyle: newId(), ownStyle: newId(), woA: newId(), woB: newId(), woNone: newId(),
  order: newId(), ownOrderOfA: newId(), ownOrderOfBoth: newId(), ownOrderOfNone: newId(), ownOrderOfStock: newId(),
  internalRound: newId(), roundOfA: newId(), serviceCase: newId(), safetyReport: newId(), approval: newId(), floorRequest: newId(),
  internalCapa: newId(), complaintOfA: newId(), portalPerson: newId(), officePerson: newId(), ownCertificate: newId(), brandCertificate: newId(),
  supplierCertificate: newId(), priceList: newId(), entry: newId(), entryOfA: newId(), machine: newId(),
  // PR-1d: records of their own customer about another's (a garment of brand A's style, brand A's complaint)
  caseOfB: newId(), caseOfA: newId(), caseOfBOwnStyle: newId(), reportOfB: newId(), repairOfB: newId(), repairOfA: newId(), repairOfBNoStyle: newId(),
  capaOfB: newId(), capaOfA: newId(),
}

const tables: Record<string, Record<string, object>> = {
  style: { [id.brandStyle]: { companyId: company, brandPartyId: brandA }, [id.ownStyle]: { companyId: company, brandPartyId: null } },
  workOrder: { [id.woA]: { companyId: company, siteId: null, partyId: brandA }, [id.woB]: { companyId: company, siteId: null, partyId: brandB }, [id.woNone]: { companyId: company, siteId: null, partyId: null } },
  // A change order's items, as the read asks them (the ones that name a work order).
  changeOrder: {
    [id.order]: { companyId: company, styleId: id.brandStyle, items: [] },
    [id.ownOrderOfA]: { companyId: company, styleId: id.ownStyle, items: [{ workOrderId: id.woA }, { workOrderId: id.woA }] },
    [id.ownOrderOfBoth]: { companyId: company, styleId: id.ownStyle, items: [{ workOrderId: id.woA }, { workOrderId: id.woB }] },
    [id.ownOrderOfNone]: { companyId: company, styleId: id.ownStyle, items: [] },
    [id.ownOrderOfStock]: { companyId: company, styleId: id.ownStyle, items: [{ workOrderId: id.woNone }] },
  },
  sampleRound: { [id.internalRound]: { companyId: company, partyId: null, styleId: id.brandStyle }, [id.roundOfA]: { companyId: company, partyId: brandA, styleId: id.brandStyle } },
  serviceCase: {
    [id.serviceCase]: { companyId: company, partyId: null, styleId: id.brandStyle },
    [id.caseOfB]: { companyId: company, partyId: brandB, styleId: id.brandStyle },
    [id.caseOfA]: { companyId: company, partyId: brandA, styleId: id.brandStyle },
    [id.caseOfBOwnStyle]: { companyId: company, partyId: brandB, styleId: id.ownStyle },
  },
  productSafetyReport: { [id.safetyReport]: { companyId: company, partyId: null, styleId: id.brandStyle }, [id.reportOfB]: { companyId: company, partyId: brandB, styleId: id.brandStyle } },
  repairOrder: {
    [id.repairOfB]: { companyId: company, siteId: null, partyId: brandB, styleId: id.brandStyle },
    [id.repairOfA]: { companyId: company, siteId: null, partyId: brandA, styleId: id.brandStyle },
    [id.repairOfBNoStyle]: { companyId: company, siteId: null, partyId: brandB, styleId: null },
  },
  approvalTask: { [id.approval]: { companyId: company, siteId: null, recordType: 'ChangeOrder', recordId: id.order } },
  changeRequest: { [id.floorRequest]: { companyId: company, siteId: null, partyId: null, workOrderId: null, styleId: id.brandStyle } },
  capa: {
    [id.internalCapa]: { companyId: company, customerId: null, sources: [{ recordType: 'Complaint', recordId: id.complaintOfA }, { recordType: 'Audit', recordId: newId() }] },
    [id.capaOfB]: { companyId: company, customerId: brandB, sources: [{ recordType: 'Complaint', recordId: id.complaintOfA }] },
    [id.capaOfA]: { companyId: company, customerId: brandA, sources: [{ recordType: 'Complaint', recordId: id.complaintOfA }] },
  },
  complaint: { [id.complaintOfA]: { companyId: company, partyId: brandA } },
  user: { [id.portalPerson]: { id: id.portalPerson, partyId: brandA }, [id.officePerson]: { id: id.officePerson, partyId: null } },
  party: { [brandA]: { companyId: null, roles: ['BRAND'] } },
  certificate: {
    [id.ownCertificate]: { companyId: company, holderPartyId: null, holderParty: null },
    [id.brandCertificate]: { companyId: null, holderPartyId: brandA, holderParty: { roles: ['CUSTOMER', 'BRAND'] } },
    [id.supplierCertificate]: { companyId: null, holderPartyId: supplier, holderParty: { roles: ['SUPPLIER'] } },
  },
  priceList: { [id.priceList]: { companyId: company } },
  ppeRegisterEntry: { [id.entry]: { companyId: company, partyId: null }, [id.entryOfA]: { companyId: company, partyId: brandA } },
  machine: { [id.machine]: { companyId: company, siteId: null } },
}

/** A client of the office's transaction (`outside`: a portal, link or floor one); `reads` counts the rows it was asked for. */
function clientOf(outside = false): { client: FactoryClient; reads: string[] } {
  const reads: string[] = []
  const client = new Proxy({} as Record<string, unknown>, {
    get: (_target, model: string) =>
      model === '$queryRaw'
        ? async () => [{ tenant: tenantId, outside, known: false, party: null, carries: false }]
        : {
            findUnique: async ({ where }: { where: { id: string } }) => {
              reads.push(model)
              return tables[model]?.[where.id] ?? null
            },
            findFirst: async () => null,
            findMany: async () => [],
          },
  }) as unknown as FactoryClient
  return { client, reads }
}

const office = (parties: 'all' | string[]): Actor => ({ audience: 'office', tenantId, grants: [{ permissions: ['threads.read', 'files.read', 'users.view'], companies: 'all', sites: 'all', parties }] })
const everyCustomer = office('all')
const onlyA = office([brandA])
const onlyB = office([brandB])
const partnerA = { audience: 'partner', tenantId, partyId: brandA, grants: [{ permissions: ['threads.read'], companies: 'all', sites: 'all', parties: [brandA] }] } as Actor

/** Who reads the thread of this record, as the routes ask it (the record's scope from its resolver). */
async function readers(type: string, recordId: string): Promise<{ onlyA: boolean; onlyB: boolean; every: boolean }> {
  const scope = await resolveRecord(clientOf().client, type, recordId)
  expect(scope, `${type} found`).not.toBeNull()
  return { onlyA: mayOnThread(onlyA, 'threads.read', type, scope!), onlyB: mayOnThread(onlyB, 'threads.read', type, scope!), every: mayOnThread(everyCustomer, 'threads.read', type, scope!) }
}
const BRAND_A = { onlyA: true, onlyB: false, every: true }
const EVERY_ONLY = { onlyA: false, onlyB: false, every: true }
const COMPANY = { onlyA: true, onlyB: true, every: true }
const BRAND_B = { onlyA: false, onlyB: true, every: true }

describe("a thread whose record names no customer is read through its customer (resolveRecord → mayOnThread)", () => {
  it("brand A's change order, our own sample round, service case and safety report about its style, an approval task on it, a floor change request: brand A and every customer, never brand B", async () => {
    for (const [type, recordId] of [
      ['ChangeOrder', id.order],
      ['SampleRound', id.internalRound],
      ['ServiceCase', id.serviceCase],
      ['ProductSafetyReport', id.safetyReport],
      ['ApprovalTask', id.approval],
      ['ChangeRequest', id.floorRequest],
    ] as const) {
      expect(await readers(type, recordId), type).toEqual(BRAND_A)
    }
  })

  it('a change order of our own style is read through the work orders it touches: one customer → it; two, or one of no customer → every customer only; none → its company', async () => {
    expect(await readers('ChangeOrder', id.ownOrderOfA)).toEqual(BRAND_A)
    expect(await readers('ChangeOrder', id.ownOrderOfBoth)).toEqual(EVERY_ONLY)
    expect(await readers('ChangeOrder', id.ownOrderOfStock)).toEqual(EVERY_ONLY)
    expect(await readers('ChangeOrder', id.ownOrderOfNone)).toEqual(COMPANY)
  })

  it("an internal CAPA answering brand A's complaint, and brand A's portal person: brand A only; an office person: the company", async () => {
    expect(await readers('Capa', id.internalCapa)).toEqual(BRAND_A)
    expect(await readers('User', id.portalPerson)).toEqual(BRAND_A)
    expect(await readers('User', id.officePerson)).toEqual(COMPANY)
  })

  it('a certificate no brand holds (its PDF prints the model), a price list and the PPE register: every customer only; a brand’s certificate: that brand', async () => {
    for (const [type, recordId] of [
      ['Certificate', id.ownCertificate],
      ['Certificate', id.supplierCertificate],
      ['PriceList', id.priceList],
      ['PpeRegisterEntry', id.entry],
      ['PpeRegisterEntry', id.entryOfA],
    ] as const) {
      expect(await readers(type, recordId), `${type} ${recordId}`).toEqual(EVERY_ONLY)
    }
    expect(await readers('Certificate', id.brandCertificate)).toEqual(BRAND_A)
  })

  it('a record that names its customer, and one of no customer by design, read as before', async () => {
    expect(await readers('SampleRound', id.roundOfA)).toEqual(BRAND_A)
    expect(await readers('Style', id.ownStyle)).toEqual(COMPANY)
    expect(await readers('Machine', id.machine)).toEqual(COMPANY)
  })

  // PR-1d (cross-brand records): a record of its own customer about another customer's record is read through EVERY customer it names.
  it("customer B's service case, safety report and repair about a garment of brand A's style, and B's CAPA answering brand A's complaint: every customer only", async () => {
    for (const [type, recordId] of [
      ['ServiceCase', id.caseOfB],
      ['ProductSafetyReport', id.reportOfB],
      ['RepairOrder', id.repairOfB],
      ['Capa', id.capaOfB],
    ] as const) {
      expect(await readers(type, recordId), type).toEqual(EVERY_ONLY)
    }
  })

  it("brand A's own case, repair and CAPA about its own style or complaint, and B's records of our own style or of no style: their own customer, as before", async () => {
    expect(await readers('ServiceCase', id.caseOfA)).toEqual(BRAND_A)
    expect(await readers('RepairOrder', id.repairOfA)).toEqual(BRAND_A)
    expect(await readers('Capa', id.capaOfA)).toEqual(BRAND_A)
    expect(await readers('ServiceCase', id.caseOfBOwnStyle)).toEqual(BRAND_B)
    expect(await readers('RepairOrder', id.repairOfBNoStyle)).toEqual(BRAND_B)
  })

  it('the share party stays the record’s own: nothing is shared with the customer it is read through', async () => {
    const scope = await resolveRecord(clientOf().client, 'ChangeOrder', id.order)
    expect(scope).toMatchObject({ companyId: company, siteId: null, partyId: null, throughPartyId: brandA })
    expect(await resolveRecord(clientOf().client, 'ChangeOrder', id.order, false)).toEqual({ companyId: company, siteId: null, partyId: null })
  })
})

describe('thread rows (wallScopesOf, the message search entries)', () => {
  const row = (recordType: string, recordId: string, partyId: string | null = null) => ({ recordType, recordId, companyId: company, siteId: null, partyId })

  it("a party-less thread on brand A's change order or our own certificate: brand A / every customer, as its record", async () => {
    const threads = [row('ChangeOrder', id.order), row('Certificate', id.ownCertificate), row('SampleRound', id.roundOfA, brandA), row('Machine', id.machine)]
    const scopeOf = await wallScopesOf(clientOf().client, threads)
    expect(mayOnThread(onlyB, 'threads.read', 'ChangeOrder', scopeOf(threads[0]!))).toBe(false)
    expect(mayOnThread(onlyA, 'threads.read', 'ChangeOrder', scopeOf(threads[0]!))).toBe(true)
    expect(mayOnThread(onlyA, 'threads.read', 'Certificate', scopeOf(threads[1]!))).toBe(false)
    expect(mayOnThread(everyCustomer, 'threads.read', 'Certificate', scopeOf(threads[1]!))).toBe(true)
    expect(mayOnThread(onlyA, 'threads.read', 'SampleRound', scopeOf(threads[2]!))).toBe(true)
    expect(mayOnThread(onlyB, 'threads.read', 'Machine', scopeOf(threads[3]!))).toBe(true)
    expect(await throughPartiesOf(clientOf().client, threads)).toEqual(new Map([[`ChangeOrder:${id.order}`, brandA], [`Certificate:${id.ownCertificate}`, EVERY_PARTY_MARKER]]))
  })

  it("PR-1d: a thread on B's case about brand A's style — and its search entry — is every customer's; a thread opened before the case named its customer is read as the case is now", async () => {
    const threads = [row('ServiceCase', id.caseOfB, brandB), row('RepairOrder', id.repairOfA, brandA), row('ServiceCase', id.caseOfBOwnStyle), row('Capa', id.capaOfB, brandB)]
    const through = await throughPartiesOf(clientOf().client, threads)
    expect(through).toEqual(new Map([[`ServiceCase:${id.caseOfB}`, EVERY_PARTY_MARKER], [`ServiceCase:${id.caseOfBOwnStyle}`, brandB], [`Capa:${id.capaOfB}`, EVERY_PARTY_MARKER]]))
    const scopeOf = await wallScopesOf(clientOf().client, threads)
    expect(mayOnThread(onlyB, 'threads.read', 'ServiceCase', scopeOf(threads[0]!))).toBe(false)
    expect(mayOnThread(onlyA, 'threads.read', 'ServiceCase', scopeOf(threads[0]!))).toBe(false)
    expect(mayOnThread(everyCustomer, 'threads.read', 'ServiceCase', scopeOf(threads[0]!))).toBe(true)
    expect(mayOnThread(onlyA, 'threads.read', 'ServiceCase', scopeOf(threads[2]!))).toBe(false)
    expect(mayOnThread(onlyB, 'threads.read', 'ServiceCase', scopeOf(threads[2]!))).toBe(true)
    // The search entries of the records themselves (indexers/service-case.ts …): the same answer.
    expect(entryPartyOf(through.get(`ServiceCase:${id.caseOfB}`), brandB)).toEqual({ partyId: null, everyParty: true })
    expect(entryPartyOf(through.get(`RepairOrder:${id.repairOfA}`), brandA)).toEqual({ partyId: brandA, everyParty: false })
    expect(entryPartyOf(undefined, null)).toEqual({ partyId: null, everyParty: false })
  })

  it('a portal transaction reads nothing more, and a portal person keeps its own walls', async () => {
    const { client, reads } = clientOf(true)
    const threads = [row('ChangeOrder', id.order), row('SampleRound', id.internalRound), row('ServiceCase', id.caseOfB, brandB)]
    expect(await throughPartiesOf(client, threads)).toEqual(new Map())
    expect(reads).toEqual([])
    // The office's scope of brand A's own sample round: a portal person of brand A reads it by its party, the through party is not asked.
    const scope = await resolveRecord(clientOf().client, 'SampleRound', id.roundOfA)
    expect(mayOnThread(partnerA, 'threads.read', 'SampleRound', scope!)).toBe(true)
    const listed = await resolveRecord(clientOf().client, 'PpeRegisterEntry', id.entryOfA)
    expect(listed).toMatchObject({ partyId: brandA, throughPartyId: EVERY_PARTY_MARKER })
    expect(mayOnThread(partnerA, 'threads.read', 'PpeRegisterEntry', listed!)).toBe(true)
  })
})
