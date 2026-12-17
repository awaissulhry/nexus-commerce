import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

/**
 * A record's label as a chip shows it (`ORD-2026-0042`, `JK-210`, a company's code), for the records that have a thread
 * (records.ts THREAD_RECORDS): a task keeps its record's label when it is made, a notification its record's when it is
 * made (B-W2a-20). Read in the caller's scope; null when the record is not there for it. A floor worker's record is
 * labelled without the worker's name (names only inside the record itself; Owner answer W1), a person by their name.
 * A module that adds a record type to THREAD_RECORDS adds its label here, one line.
 */

type Client = FactoryClient | CommandTx
type Labeller = (client: Client, id: string) => Promise<string | null>

const LABELS: Readonly<Record<string, Labeller>> = Object.freeze({
  Company: async (client, id) => (await client.company.findUnique({ where: { id }, select: { code: true } }))?.code ?? null,
  Site: async (client, id) => (await client.site.findUnique({ where: { id }, select: { code: true } }))?.code ?? null,
  Party: async (client, id) => {
    const party = await client.party.findUnique({ where: { id }, select: { code: true, legalName: true } })
    return party ? `${party.code} ${party.legalName}` : null
  },
  User: async (client, id) => (await client.user.findUnique({ where: { id }, select: { displayName: true } }))?.displayName ?? null,
  Role: async (client, id) => (await client.role.findUnique({ where: { id }, select: { name: true } }))?.name ?? null,
  Device: async (client, id) => (await client.device.findUnique({ where: { id }, select: { name: true } }))?.name ?? null,
  Worker: async (client, id) => ((await client.worker.findUnique({ where: { id }, select: { id: true } })) ? `Worker ${id.slice(-6)}` : null),
  IntegrationAccount: async (client, id) => (await client.integrationAccount.findUnique({ where: { id }, select: { label: true } }))?.label ?? null,
  Certificate: async (client, id) => (await client.certificate.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  Style: async (client, id) => (await client.style.findUnique({ where: { id }, select: { code: true } }))?.code ?? null,
  // gh-c (glitch hunt C14): a library colour by its reference ("BLK").
  Colour: async (client, id) => (await client.colour.findUnique({ where: { id }, select: { code: true } }))?.code ?? null,
  // modules/receivables (B-W2a-55): a payment reminder by its level and its customer's code.
  PaymentReminder: async (client, id) => {
    const reminder = await client.paymentReminder.findUnique({ where: { id }, select: { level: true, party: { select: { code: true } } } })
    return reminder ? `Reminder ${reminder.level} · ${reminder.party.code}` : null
  },
  Invoice: async (client, id) => {
    const invoice = await client.invoice.findUnique({ where: { id }, select: { number: true } })
    return invoice ? (invoice.number ?? 'Draft invoice') : null
  },
  Quote: async (client, id) => (await client.quote.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  PurchaseOrder: async (client, id) => (await client.purchaseOrder.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2a-49 (modules/sales/pricelists): a price list by its code.
  PriceList: async (client, id) => (await client.priceList.findUnique({ where: { id }, select: { code: true } }))?.code ?? null,
  SalesOrder: async (client, id) => (await client.salesOrder.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-183: a change or cancel request by its order's number.
  OrderChangeRequest: async (client, id) => {
    const request = await client.orderChangeRequest.findUnique({ where: { id }, select: { kind: true, order: { select: { number: true } } } })
    return request ? `${request.order.number} ${request.kind === 'CANCEL' ? 'cancel' : 'change'} request` : null
  },
  WorkOrder: async (client, id) => (await client.workOrder.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  Shipment: async (client, id) => (await client.shipment.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  PpeRegisterEntry: async (client, id) => ((await client.ppeRegisterEntry.findUnique({ where: { id }, select: { id: true } })) ? `PPE register entry ${id.slice(-6)}` : null),
  // modules/compliance/recall (B-W2b-260): a notice to a distributor by its recipient's code.
  DistributorNotice: async (client, id) => {
    const notice = await client.distributorNotice.findUnique({ where: { id }, select: { party: { select: { code: true } } } })
    return notice ? `Distributor notice ${notice.party.code}` : null
  },
  Lot: async (client, id) => (await client.lot.findUnique({ where: { id }, select: { code: true } }))?.code ?? null,
  GoodsReceipt: async (client, id) => (await client.goodsReceipt.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2a-44 (modules/purchasing/claims): a claim by its number.
  SupplierClaim: async (client, id) => (await client.supplierClaim.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2a-47 (modules/quality/ncr): an NCR by its number.
  Nonconformance: async (client, id) => (await client.nonconformance.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2a-35 (modules/plant): a machine by its asset number, a request by its machine's, a job by its number.
  Machine: async (client, id) => (await client.machine.findUnique({ where: { id }, select: { assetNumber: true } }))?.assetNumber ?? null,
  MaintenanceRequest: async (client, id) => {
    const request = await client.maintenanceRequest.findUnique({ where: { id }, select: { machine: { select: { assetNumber: true } } } })
    return request ? `${request.machine.assetNumber} request` : null
  },
  MaintenanceJob: async (client, id) => (await client.maintenanceJob.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2a-65 (modules/quality/complaints): a complaint by its number.
  Complaint: async (client, id) => (await client.complaint.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-15 (modules/inventory/counts): a stock count by its number.
  StockCount: async (client, id) => (await client.stockCount.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-23: a DDT by its number.
  Ddt: async (client, id) => (await client.ddt.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-108 (modules/quality/capa): a CAPA or an 8D by its number.
  Capa: async (client, id) => (await client.capa.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-226 (modules/product/changes): a change request by its number (a floor one not taken up yet: "Floor request"), a change order by its number.
  ChangeRequest: async (client, id) => {
    const request = await client.changeRequest.findUnique({ where: { id }, select: { number: true } })
    return request ? (request.number ?? 'Floor request') : null
  },
  ChangeOrder: async (client, id) => (await client.changeOrder.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-246 (modules/sales/samples): a sample round by its number.
  SampleRound: async (client, id) => (await client.sampleRound.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-282 (platform/approvals): a request for a yes by its summary (no money in it).
  ApprovalTask: async (client, id) => (await client.approvalTask.findUnique({ where: { id }, select: { summary: true } }))?.summary ?? null,
  // B-W2b-295 (modules/sales/inquiries): an inquiry by its number.
  Inquiry: async (client, id) => (await client.inquiry.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-345 (modules/sales/service): a service case by its number.
  ServiceCase: async (client, id) => (await client.serviceCase.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-W2b-351: a product-safety report by its number.
  ProductSafetyReport: async (client, id) => (await client.productSafetyReport.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // B-TH-040: a catalogue order by its number (a draft has none: it has no thread either).
  PortalOrderRequest: async (client, id) => (await client.portalOrderRequest.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // ---- B-TH-075 (threads plan TH-6, thread-G01, N14): every thread type has its words — the bell, Today and the tasks never show
  // "SubcontractOrder 3f2a1b" again. A subcontract by its number; a supplier's invoice by the supplier's own number and its code (two
  // suppliers may print the same number); a hold by its number (one placed before holds were numbered: "Quality hold" and the id's end);
  // a return and a repair by their numbers; a team by its code and name (a group, never a person); a request to approve by what it is
  // about (that record's own label); a rider's measurements by the garment type only — never the rider's name (body data: the label
  // travels to the bell and the tasks, where the measurement gate does not reach the words); a technical file by its number.
  SubcontractOrder: async (client, id) => (await client.subcontractOrder.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  SupplierInvoice: async (client, id) => {
    const invoice = await client.supplierInvoice.findUnique({ where: { id }, select: { number: true, party: { select: { code: true } } } })
    return invoice ? `${invoice.number} · ${invoice.party.code}` : null
  },
  QualityHold: async (client, id) => {
    const hold = await client.qualityHold.findUnique({ where: { id }, select: { number: true } })
    return hold ? (hold.number ?? `Quality hold ${id.slice(-6)}`) : null
  },
  ReturnAuthorisation: async (client, id) => (await client.returnAuthorisation.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  RepairOrder: async (client, id) => (await client.repairOrder.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  Team: async (client, id) => {
    const team = await client.team.findUnique({ where: { id }, select: { code: true, name: true } })
    return team ? `${team.code} ${team.name}` : null
  },
  ApprovalRequest: async (client, id) => {
    const request = await client.approvalRequest.findUnique({ where: { id }, select: { recordType: true, recordId: true } })
    if (!request) return null
    const about = request.recordType === 'ApprovalRequest' ? null : await recordLabelOf(client, request.recordType, request.recordId)
    return about ? `Approval request · ${about}` : 'Approval request'
  },
  MeasurementProfile: async (client, id) => {
    const profile = await client.measurementProfile.findUnique({ where: { id }, select: { garmentType: true } })
    return profile ? `Measurements ${profile.garmentType}` : null
  },
  TechnicalFile: async (client, id) => (await client.technicalFile.findUnique({ where: { id }, select: { number: true } }))?.number ?? null,
  // ---- end B-TH-075
  // ---- B-TH-066: a project by its number and name ("PRJ-26-012 FW27 airbag line": the chip, the bell, My tasks).
  Project: async (client, id) => {
    const project = await client.project.findUnique({ where: { id }, select: { number: true, name: true } })
    return project ? `${project.number} ${project.name}` : null
  },
  // ---- end B-TH-066
  // ---- owr-s1-1 (S1 THE CHAT): a chat group by its own name ("Sizes and fit": the chip, the bell, My tasks).
  ChatGroup: async (client, id) => (await client.chatGroup.findUnique({ where: { id }, select: { name: true } }))?.name ?? null,
  // ---- end owr-s1-1
  // ---- owr-s5-1 (the floor chat): "Floor · everybody" of a site, by the site's code.
  FloorRoom: async (client, id) => {
    const room = await client.floorRoom.findUnique({ where: { id }, select: { site: { select: { code: true } } } })
    return room ? `Floor · everybody · ${room.site.code}` : null
  },
  // ---- end owr-s5-1
  // ---- session 5 N24: a team's room, by its team's name and its site's code ("Team · Molding · S1").
  TeamRoom: async (client, id) => {
    const room = await client.teamRoom.findUnique({ where: { id }, select: { team: { select: { name: true } }, site: { select: { code: true } } } })
    return room ? `Team · ${room.team.name} · ${room.site.code}` : null
  },
  // ---- end session 5
})

/** B-TH-075: the record types with a label of their own (every thread type: labels-complete.pg.vitest.test.ts holds it). */
export const LABELLED_TYPES: ReadonlySet<string> = new Set(Object.keys(LABELS))

/** The record's label, or null when it is not there for this caller. A type without its own labeller: its type and id end. */
export async function recordLabelOf(client: Client, recordType: string, recordId: string): Promise<string | null> {
  const labeller = Object.hasOwn(LABELS, recordType) ? LABELS[recordType] : undefined
  if (!labeller) return `${recordType} ${recordId.slice(-6)}`
  return labeller(client, recordId)
}
