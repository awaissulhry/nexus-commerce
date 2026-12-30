import { accountWallOf } from '@nexus/factory-domain/threads/chat/account'
import type { FactoryClient } from '@nexus/factory-db'
import { inWords, DomainError } from '@nexus/factory-domain/core/errors' // B-PR-08a
import { BY_MAIL_ONLY_REFUSAL } from '@nexus/factory-domain/threads/by-mail-only'
import { grainPermission, type Grain } from '@nexus/factory-domain/auth/grains/grains' // session 6 (N22)
import { can, type Actor, type Permission, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import type { CommandTx } from '../../core/command'
// ---- B-PR-08a part 2: the customers a hold or an NCR names, and the one marker of several (the quality wall, B-PR-06).
import { isUuid } from '@nexus/factory-domain/core/ids'
import { EVERY_PARTY_MARKER, holdCustomersOf, NCR_FACTS, ncrCustomersOf, NO_CUSTOMER, partyOfCustomers } from '../../modules/quality/wall'
// ---- end B-PR-08a
// ---- owr-s1-1 (S1 THE CHAT, D2 a): the group wall inside mayOnThread (factory-domain threads/chat/group-wall).
import { CHAT_GROUP_RECORD, groupMayOn, type GroupFacts } from '@nexus/factory-domain/threads/chat/group-wall'
// ---- end owr-s1-1
import { closedToDesigner, contactStepFor, isContactRecord, isFactoryDesigner, readsCustomerWords as readsWords, type ContactStep } from '@nexus/factory-domain/threads/designer/contact' // the designer's wall
import { officeTenantOf, READ_WITH_OWN_CUSTOMER, threadWallOf } from '../audit/history-scope' // PR-1c: the customer a shareable record's thread is read through; PR-1d
import { certificateBrandOf } from '../files/record-parents' // PR-1d

/**
 * Which records have a thread, and whose they are (plan A1 §2.3; COL-001). A thread takes its company, site and party
 * from its RECORD, never from the caller: nobody can file a record's conversation under another company (where its
 * staff would not see it) or share it with another party. Each record type that has a thread names a resolver here,
 * which reads the record in the caller's office scope and answers its scope, or null when there is no such record.
 *
 * A module adds its records in the same change that gives them a thread panel, one line each:
 *   Quote: async (tx, id) => scopeOf(await tx.quote.findUnique({ where: { id }, select: { companyId: true, partyId: true } })),
 * W0 knows the tenancy core's own records. Tests add made-up types with `useThreadRecords`.
 */

export interface RecordScope {
  /** The record's company; null for a tenant-wide record. */
  readonly companyId: string | null
  /** The record's site, when it sits on one. */
  readonly siteId: string | null
  /** The record's customer, supplier or subcontractor: the only party its shared messages may reach. */
  readonly partyId: string | null
  // ---- B-PR-08a part 2: a NOT_SHAREABLE record's customer (a work order's, a hold's, an NCR's; the every-party marker for several or
  // none): who in the OFFICE reaches its thread (mayOnThread), never a party anything is shared with (partyId stays null).
  readonly wallPartyId?: string | null
  // ---- end B-PR-08a
  // ---- owr-s1-1 (D2 a): a chat group's people (open member rows) and its deleted mark — the group wall in mayOnThread reads them;
  // only the ChatGroup resolver and wallScopesOf fill it (absent or null: the roles only, fails closed).
  readonly group?: GroupFacts | null
  // ---- end owr-s1-1
  // ---- PR-1c: a SHAREABLE record's customer for the office's read when its own scope names none, or its type is every customer's
  // (resolveRecord's and wallScopesOf's, below; the every-party marker: every customer only). Read only by mayOnThread, for an office
  // person: never a party anything is shared with, and wallPartyOf (the content wall, Use on, the live wall) does not read it.
  readonly throughPartyId?: string
  // ---- end PR-1c
  /** The order or sent order this scope is of (a record a designer may have a contact on), for the designer's wall alone. */
  readonly wallOrderId?: string
  /** What this conversation asks beside the right to read conversations: an adviser's, the right to the accounting (threads/chat/account). */
  readonly asks?: Permission
}

/** What an organisation's own conversation asks, as a scope carries it. */
const asksOf = (roles: readonly string[]): { readonly asks?: Permission } => {
  const asks = accountWallOf(roles)
  return asks ? { asks } : {}
}

/** The order a scope names for the designer's wall; nothing for any other record. */
const wallOrderOf = (recordType: string, recordId: string): { readonly wallOrderId?: string } => (isContactRecord(recordType) ? { wallOrderId: recordId } : {})

export type RecordResolver = (client: FactoryClient | CommandTx, recordId: string) => Promise<RecordScope | null>

export const THREAD_RECORDS: Readonly<Record<string, RecordResolver>> = Object.freeze({
  Company: async (client, id) => ((await client.company.findUnique({ where: { id }, select: { id: true } })) ? { companyId: id, siteId: null, partyId: null } : null),
  Site: async (client, id) => {
    const site = await client.site.findUnique({ where: { id }, select: { companyId: true } })
    return site ? { companyId: site.companyId, siteId: id, partyId: null } : null
  },
  // modules/parties (SCR-033, SCR-057 Activity and Documents; B-W1-07): the party's company (none: tenant-wide) and the
  // party itself, so its shared messages reach its own contacts only; a known contact's mail without a thread joins it
  // (platform/email-in/match.ts PARTY_RECORD).
  Party: async (client, id) => {
    const party = await client.party.findUnique({ where: { id }, select: { companyId: true, roles: true } })
    return party ? { companyId: party.companyId, siteId: null, partyId: id, ...asksOf(party.roles) } : null
  },
  // platform/auth (SCR-011, SCR-012, SCR-013; B-W0-27): an office person and a role are tenant-wide; a floor device and a
  // floor worker sit on their site. Admin records take internal notes only (no party).
  User: async (client, id) => ((await client.user.findUnique({ where: { id }, select: { id: true } })) ? { companyId: null, siteId: null, partyId: null } : null),
  Role: async (client, id) => ((await client.role.findUnique({ where: { id }, select: { id: true } })) ? { companyId: null, siteId: null, partyId: null } : null),
  Device: async (client, id) => {
    const device = await client.device.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return device ? { companyId: device.companyId, siteId: device.siteId, partyId: null } : null
  },
  Worker: async (client, id) => {
    const worker = await client.worker.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return worker ? { companyId: worker.companyId, siteId: worker.siteId, partyId: null } : null
  },
  // platform/admin/connections (B-W0-28, SCR-087): an outside service's account, of a company or tenant-wide.
  IntegrationAccount: async (client, id) => {
    const account = await client.integrationAccount.findUnique({ where: { id }, select: { companyId: true } })
    return account ? { companyId: account.companyId, siteId: null, partyId: null } : null
  },
  // modules/compliance/certificates (SCR-051): the holder company (none: brand-held); the party only when a brand holds
  // it (the brand is the legal maker), not a supplier holding a protector's certificate.
  Certificate: async (client, id) => {
    const certificate = await client.certificate.findUnique({ where: { id }, select: { companyId: true, holderPartyId: true, holderParty: { select: { roles: true } } } })
    if (!certificate) return null
    return { companyId: certificate.companyId, siteId: null, partyId: certificateBrandOf(certificate) } // PR-1d: the one rule, also an evidence pack's
  },
  // modules/product/styles (SCR-041): the style's company (none: tenant-wide); the party is the brand a private-label
  // style is made for, so its tech-pack questions can be shared with that brand only.
  Style: async (client, id) => {
    const style = await client.style.findUnique({ where: { id }, select: { companyId: true, brandPartyId: true } })
    return style ? { companyId: style.companyId, siteId: null, partyId: style.brandPartyId } : null
  },
  // gh-c (glitch hunt C14; BASE's sweep): a library colour opens in its record panels (web lib/records/record-links.ts:40-41) —
  // its company (none: tenant-wide), no site, no party: internal notes only, nothing is shared from it.
  Colour: async (client, id) => {
    const colour = await client.colour.findUnique({ where: { id }, select: { companyId: true } })
    return colour ? { companyId: colour.companyId, siteId: null, partyId: null } : null
  },
  // modules/invoicing (SCR-081; B-W1-50 the courtesy copy of an invoice SDI could not deliver): the seller company and
  // the customer (its buyer), so the copy and its replies stay with that customer.
  Invoice: async (client, id) => {
    const invoice = await client.invoice.findUnique({ where: { id }, select: { companyId: true, buyerPartyId: true } })
    return invoice ? { companyId: invoice.companyId, siteId: null, partyId: invoice.buyerPartyId } : null
  },
  // modules/sales/quotes (SCR-034; B-W1-24 the quote mail with its PDF and the acceptance confirmation): the selling
  // company and the customer.
  // modules/receivables (B-W2a-55): a payment reminder's e-mail goes out on its own thread, the company owed and the
  // customer (email out's EmailOutbound of recordType "PaymentReminder").
  PaymentReminder: async (client, id) => {
    const reminder = await client.paymentReminder.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return reminder ? { companyId: reminder.companyId, siteId: null, partyId: reminder.partyId } : null
  },
  Quote: async (client, id) => {
    const quote = await client.quote.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return quote ? { companyId: quote.companyId, siteId: null, partyId: quote.partyId } : null
  },
  // modules/sales/pricelists (SCR-106 the price list's Activity tab; B-W2a-49): the list's company (none: every company's
  // list); notes only (a list prices many customers, so its thread stays internal).
  PriceList: async (client, id) => {
    const list = await client.priceList.findUnique({ where: { id }, select: { companyId: true } })
    return list ? { companyId: list.companyId, siteId: null, partyId: null } : null
  },
  // modules/purchasing (SCR-059; B-W1-30 the order mail with its PDF and confirm link, the cancellation): the buying company,
  // the delivery site and the supplier, so the order's mail and the supplier's replies stay with that supplier.
  PurchaseOrder: async (client, id) => {
    const order = await client.purchaseOrder.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return order ? { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId } : null
  },
  // modules/purchasing/subcontracting (SCR-129 Activity; B-W2a-25): the company, the work order's site and the workshop.
  SubcontractOrder: async (client, id) => {
    const order = await client.subcontractOrder.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return order ? { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId } : null
  },
  // modules/purchasing/claims (SCR-131 the claim's Activity tab; B-W2a-44 the claim mailed to the supplier): the company,
  // the site the goods are at and the supplier, so the claim's mail and the supplier's replies stay with that supplier.
  SupplierClaim: async (client, id) => {
    const claim = await client.supplierClaim.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return claim ? { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId } : null
  },
  // modules/payables (SCR-153 the supplier invoice's Activity; B-W2a-62 the differences sent to the buyer): the company it
  // is addressed to and the supplier or subcontractor that sent it.
  SupplierInvoice: async (client, id) => {
    const invoice = await client.supplierInvoice.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return invoice ? { companyId: invoice.companyId, siteId: null, partyId: invoice.partyId } : null
  },
  // modules/sales/orders (SCR-039 Activity; B-W1-25): the selling company and the customer.
  SalesOrder: async (client, id) => {
    const order = await client.salesOrder.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return order ? { companyId: order.companyId, siteId: null, partyId: order.partyId } : null
  },
  // modules/sales/change-requests (B-W2b-183): a customer's change or cancel request of an order, the order's company and
  // customer (the office's notes on it; the answer itself reaches the customer through the portal and its mail).
  OrderChangeRequest: async (client, id) => {
    const request = await client.orderChangeRequest.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return request ? { companyId: request.companyId, siteId: null, partyId: request.partyId } : null
  },
  // modules/production/work-orders (SCR-070 Activity; B-W1-38 part 2): the work order's company and site; no party (a work
  // order may make the lines of several customers' orders, so its thread stays internal).
  // ---- B-PR-08a part 2: its customer (WorkOrder.partyId, B-PR-01) is its WALL party; a work order of none (mixed before the rule,
  // our own range) reaches only who reaches every customer (B-PR-03 reachesWorkOrder).
  WorkOrder: async (client, id) => {
    const workOrder = await client.workOrder.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return workOrder ? { companyId: workOrder.companyId, siteId: workOrder.siteId, partyId: null, wallPartyId: workOrder.partyId ?? EVERY_PARTY_MARKER } : null
  },
  // ---- end B-PR-08a
  // modules/shipping (SCR-067; B-W1-49 the documents link mail): the shipment's company, site and party (its customer),
  // so its mail and the customer's replies stay with that customer.
  Shipment: async (client, id) => {
    const shipment = await client.shipment.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return shipment ? { companyId: shipment.companyId, siteId: shipment.siteId, partyId: shipment.partyId } : null
  },
  // modules/compliance/register (SCR-113 Actions; B-W1-43 the corrective actions and the distributor/authority log): the
  // register's company and the party that reported the entry (none: internal).
  PpeRegisterEntry: async (client, id) => {
    const entry = await client.ppeRegisterEntry.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return entry ? { companyId: entry.companyId, siteId: null, partyId: entry.partyId } : null
  },
  // modules/compliance/recall (B-W2b-260; RG1:02): a notice to a distributor, its mail and the distributor's reply: the
  // notice's company and its recipient (the party), so the reply comes back to this notice and is recorded as its answer.
  DistributorNotice: async (client, id) => {
    const notice = await client.distributorNotice.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return notice ? { companyId: notice.companyId, siteId: null, partyId: notice.partyId } : null
  },
  // modules/quality/lab (SCR-075; B-W1-34 the lot's quality status timeline): the lot's company, site and supplier.
  Lot: async (client, id) => {
    const lot = await client.lot.findUnique({ where: { id }, select: { companyId: true, siteId: true, supplierId: true } })
    return lot ? { companyId: lot.companyId, siteId: lot.siteId, partyId: lot.supplierId } : null
  },
  // modules/inventory/receipts (SCR-063 the receipt's Activity tab; B-W1-32 part 2): the receiving company and site and the
  // supplier, so its notes and the supplier's mail about the delivery stay with that supplier.
  GoodsReceipt: async (client, id) => {
    const receipt = await client.goodsReceipt.findUnique({ where: { id }, select: { companyId: true, siteId: true, supplierId: true } })
    return receipt ? { companyId: receipt.companyId, siteId: receipt.siteId, partyId: receipt.supplierId } : null
  },
  // modules/quality/holds (SCR-078 the Hold record's Activity tab; B-W2a-26): the hold's company and site; notes only.
  // ---- B-PR-08a part 2: the WALL party of a hold is the customer of what it holds, of an NCR the customer of everything it names
  // (modules/quality/wall.ts): one → it; several, or customer work of none → every customer only; our own lot or hide → none (FR-1g: a customer's own lot → that customer).
  QualityHold: async (client, id) => {
    const hold = await client.qualityHold.findUnique({ where: { id }, select: { id: true, companyId: true, siteId: true, subjectType: true, subjectIds: true } })
    if (!hold) return null
    return { companyId: hold.companyId, siteId: hold.siteId, partyId: null, wallPartyId: partyOfCustomers((await holdCustomersOf(client, [hold])).get(hold.id) ?? NO_CUSTOMER) }
  },
  // B-W2a-47: an NCR's thread is internal (its supplier hears through the supplier claim, not here).
  Nonconformance: async (client, id) => {
    const ncr = await client.nonconformance.findUnique({ where: { id }, select: NCR_FACTS })
    if (!ncr) return null
    return { companyId: ncr.companyId, siteId: ncr.siteId, partyId: null, wallPartyId: partyOfCustomers((await ncrCustomersOf(client, [ncr])).get(ncr.id) ?? NO_CUSTOMER) }
  },
  // ---- end B-PR-08a
  // modules/plant (SCR-148, SCR-149, SCR-150 the records' Activity tab; B-W2a-35): the machine's company and site; notes
  // only (a machine's supplier is no party of its maintenance).
  Machine: async (client, id) => {
    const machine = await client.machine.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return machine ? { companyId: machine.companyId, siteId: machine.siteId, partyId: null } : null
  },
  MaintenanceRequest: async (client, id) => {
    const request = await client.maintenanceRequest.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return request ? { companyId: request.companyId, siteId: request.siteId, partyId: null } : null
  },
  MaintenanceJob: async (client, id) => {
    const job = await client.maintenanceJob.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return job ? { companyId: job.companyId, siteId: job.siteId, partyId: null } : null
  },
  // modules/sales/returns (SCR-112 the Return's Activity tab; B-W2a-43): the selling company, the site the goods come back
  // to and the customer, so the return's notes and the customer's mail about it stay with that customer.
  ReturnAuthorisation: async (client, id) => {
    const rma = await client.returnAuthorisation.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return rma ? { companyId: rma.companyId, siteId: rma.siteId, partyId: rma.partyId } : null
  },
  // modules/sales/repairs (SCR-112 the Repair order's Activity tab; B-W2a-57): the company, the repairing site and the
  // customer, so the repair's notes and the customer's mail about it stay with that customer.
  RepairOrder: async (client, id) => {
    const repair = await client.repairOrder.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return repair ? { companyId: repair.companyId, siteId: repair.siteId, partyId: repair.partyId } : null
  },
  // modules/quality/complaints (SCR-113 the Complaint's Activity tab; B-W2a-65): the company the complaint is made to and the
  // customer, so its notes and the mail with the customer about it stay with that customer; no site (none is named).
  Complaint: async (client, id) => {
    const complaint = await client.complaint.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return complaint ? { companyId: complaint.companyId, siteId: null, partyId: complaint.partyId } : null
  },
  // B-W2b-15 (modules/inventory/counts, follow-up Z2:05): a stock count's thread, of its company and site; internal notes
  // only (no party).
  StockCount: async (client, id) => {
    const count = await client.stockCount.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return count ? { companyId: count.companyId, siteId: count.siteId, partyId: null } : null
  },
  // B-W2b-23 (search finds a DDT; it has no page of its own and opens its record panels): a DDT's thread, of its company,
  // site and recipient, as its shipment's.
  Ddt: async (client, id) => {
    const ddt = await client.ddt.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return ddt ? { companyId: ddt.companyId, siteId: ddt.siteId, partyId: ddt.partyId } : null
  },
  // modules/people (B-W2b-26; PLT-020: a team as a group, with its own notes): the team's company and site; internal notes
  // only (no party). NOT the employee record yet: a thread is read with threads.read over its company and site, so every
  // role that reads threads there would read notes about a person; it waits for a per-record read permission here.
  Team: async (client, id) => {
    const team = await client.team.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return team ? { companyId: team.companyId, siteId: team.siteId, partyId: null } : null
  },
  // B-W2b-108 (modules/quality/capa; the CAPA's Activity tab, its reminder and escalation tasks): the company it belongs
  // to, no site (one CAPA takes NCRs of several sites), and the customer an 8D is written for; internal CAPAs no party.
  Capa: async (client, id) => {
    const capa = await client.capa.findUnique({ where: { id }, select: { companyId: true, customerId: true } })
    return capa ? { companyId: capa.companyId, siteId: null, partyId: capa.customerId } : null
  },
  // B-W2b-184 (platform/approvals-out): an approval request's own conversation (an outside signer's answer, the questions
  // about a request whose record has no thread of its partner): its company and the partner asked.
  ApprovalRequest: async (client, id) => {
    const request = await client.approvalRequest.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return request ? { companyId: request.companyId, siteId: null, partyId: request.partyId } : null
  },
  // B-W2b-226 (modules/product/changes; design products.changes Activity): a change request's company and site (a floor one's,
  // or its work order's) and the customer or supplier who asked; a change order's company, internal notes only (no party).
  ChangeRequest: async (client, id) => {
    const request = await client.changeRequest.findUnique({ where: { id }, select: { companyId: true, siteId: true, partyId: true } })
    return request ? { companyId: request.companyId, siteId: request.siteId, partyId: request.partyId } : null
  },
  ChangeOrder: async (client, id) => {
    const order = await client.changeOrder.findUnique({ where: { id }, select: { companyId: true } })
    return order ? { companyId: order.companyId, siteId: null, partyId: null } : null
  },
  // B-W2b-246 (modules/sales/samples; design products.samples Activity): a sample round's company, no site, and the brand or
  // customer it is for (its shared messages reach that party only); an internal round takes internal notes only.
  SampleRound: async (client, id) => {
    const round = await client.sampleRound.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return round ? { companyId: round.companyId, siteId: null, partyId: round.partyId } : null
  },
  // B-W2b-282 (platform/approvals; design home.approvals review "Conversation"): a request for a yes, between its approver and
  // the person who asked, internal notes only (no party), in the request's company and site.
  ApprovalTask: async (client, id) => {
    const task = await client.approvalTask.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return task ? { companyId: task.companyId, siteId: task.siteId, partyId: null } : null
  },
  // B-W2b-295 (modules/sales/inquiries; design sales.inquiries Activity): an inquiry's company, no site, and the customer it is
  // from (its mail and the replies reach that customer only); a prospect's inquiry takes internal notes until it is matched.
  Inquiry: async (client, id) => {
    const inquiry = await client.inquiry.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return inquiry ? { companyId: inquiry.companyId, siteId: null, partyId: inquiry.partyId } : null
  },
  // B-W2b-345 (modules/sales/service; design "Service case" Activity, SAL-436 the status mails): a service case's company, no
  // site, and the customer it names (its status mails and the replies reach that customer only); a rider's case without a
  // customer takes internal notes only.
  ServiceCase: async (client, id) => {
    const serviceCase = await client.serviceCase.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return serviceCase ? { companyId: serviceCase.companyId, siteId: null, partyId: serviceCase.partyId } : null
  },
  // B-W2b-351 (modules/sales/safety-reports; SAL-414): a product-safety report's company, no site, and the customer it names (a
  // report from the public DoC page names none: internal notes only). Never anything of an injury (ProductSafetyInjury has no thread).
  ProductSafetyReport: async (client, id) => {
    const report = await client.productSafetyReport.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return report ? { companyId: report.companyId, siteId: null, partyId: report.partyId } : null
  },
  // B-W2b-371 (XF2:02; design rider.activity): ONE thread per rider and garment type, on the chain's first revision (a later
  // revision has none: the conversation does not split per revision); no company (a profile has none) and the customer. Body data:
  // THREAD_GATES below asks sales.measurements.view beside threads.read / threads.post.
  MeasurementProfile: async (client, id) => {
    const profile = await client.measurementProfile.findUnique({ where: { id }, select: { partyId: true, supersedesId: true } })
    return profile && profile.supersedesId === null ? { companyId: null, siteId: null, partyId: profile.partyId } : null
  },
  // ---- B-TH-040 (threads plan TH-3, G16, L2-G04; modules/sales/portal-ordering): a catalogue order has its thread — the selling
  // company and the customer, so the office and the customer discuss it there (the customer through its partner view,
  // search/partner/views/portal-order-request.ts). B-CP-071 (customer page plan D10, K9 reversed): a DRAFT too, from its first save —
  // its party (those who keep its drafts, the partner view's rule) and the office (orders.view over it, the type's gate) only.
  PortalOrderRequest: async (client, id) => {
    const request = await client.portalOrderRequest.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return request ? { companyId: request.companyId, siteId: null, partyId: request.partyId } : null
  },
  // ---- end B-TH-040
  // ---- B-TH-075 (N14): a technical file's thread (its page mounted one the API did not have) — the file's company and, like its style's,
  // the brand a private-label style is made for (who in the office reaches it, and the only party a message may be shared with).
  TechnicalFile: async (client, id) => {
    const file = await client.technicalFile.findUnique({ where: { id }, select: { companyId: true, style: { select: { brandPartyId: true } } } })
    return file ? { companyId: file.companyId, siteId: null, partyId: file.style.brandPartyId } : null
  },
  // ---- end B-TH-075
  // ---- B-TH-066 (threads plan TH-5, PROJ-G02; modules/product/projects): a project's company and its ONE outside company (none:
  // an office-only project, internal notes only), so its shared messages reach that company only (the database's
  // Thread_project_party holds the same).
  Project: async (client, id) => {
    const project = await client.project.findUnique({ where: { id }, select: { companyId: true, partyId: true } })
    return project ? { companyId: project.companyId, siteId: null, partyId: project.partyId } : null
  },
  // ---- end B-TH-066
  // ---- owr-s1-1 (S1 THE CHAT; LF2 plan.md § 1 group 2, D2 a; BASE-LANDED chat.prisma): a chat group's conversation — the group's
  // company (its customer's, or none: the Thread_chat_record trigger pins it to the group's own) and its customer, no site, and the
  // group's facts for the group wall (its open members and whether it was deleted: groupFactsOf, one read each). A deleted group
  // still resolves (its own history: audit.read), but the wall answers no to everything else (owr-s1-l48: gone for everyone).
  ChatGroup: async (client, id) => (await groupFactsOf(client, [id])).get(id) ?? null,
  // ---- end owr-s1-1
  // ---- owr-s5-1 (lane owr-, S5; the floor chat, D13; chat.prisma FloorRoom): "Floor · everybody" of one site — the room's company and
  // site, never a party (the customer never reads the floor chat; the database's Thread_chat_record holds the same). Its thread is
  // made and written by platform/threads/floor (the floor's checks, then the tenant's system caller); NOT_SHAREABLE below. No wall party:
  // workers may type any customer's code there, so in the office only a person who reaches every customer reads it (mayOnThread).
  FloorRoom: async (client, id) => {
    const room = await client.floorRoom.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return room ? { companyId: room.companyId, siteId: room.siteId, partyId: null } : null
  },
  // ---- end owr-s5-1
  // ---- session 5 (Owner round 2026-12-17, N24; chat.prisma TeamRoom): the room of one team — the team's company and site, never a party
  // (the database's Thread_chat_record holds the same); NOT_SHAREABLE below. As "Floor · everybody": no wall party (the team may type any
  // customer's code), so in the office only a person who reaches every customer reads it (mayOnThread). Written by the floor through
  // platform/threads/floor, by the office through the notes route (the hard floor price hold: threads.ts postNote).
  TeamRoom: async (client, id) => {
    const room = await client.teamRoom.findUnique({ where: { id }, select: { companyId: true, siteId: true } })
    return room ? { companyId: room.companyId, siteId: room.siteId, partyId: null } : null
  },
  // ---- end session 5
})

/**
 * Session 6 (Owner round 2026-12-17, N22): the customer's papers. In the office the thread of a quote, an invoice, a return, a
 * complaint or a shipment is read, written, followed, mentioned on and notified with the view right of the record's own page (the
 * values of factory-domain threads/view-gates THREAD_VIEW_GATES), and the files of that record are read with it too
 * (platform/files/record-scope.ts reachesFileRecord). Their messages stay in the office search for whoever holds the right
 * (platform/search: each hit is read again against its thread). Outside the office the record's partner view and
 * `portalReadsThread` decide: a customer holds no office right.
 */
export const PAPER_THREAD_GATES = Object.freeze({
  Quote: 'quotes.view',
  Invoice: 'invoices.view',
  ReturnAuthorisation: 'sales.returns.view',
  Complaint: 'quality.complaints.view',
  Shipment: 'shipping.view',
} as const satisfies Readonly<Record<string, Permission>>)

/** Session 6 (N22): the money a portal person sees on top of threads.read, per record type of the thread: its own quotes, invoices and reminders name sums. */
export const PORTAL_THREAD_GRAINS: Readonly<Record<string, Grain>> = Object.freeze({ Quote: 'price', Invoice: 'price', PaymentReminder: 'price' })

/**
 * Session 6 (N22): whether a portal person holds the money its party's thread on this record type asks (a Buyer, Finance, the Admin on a
 * quote, an invoice or a reminder; every reader on any other record). Asked wherever the portal opens, lists, counts or tells of a thread: the
 * portal search keeps its own rule (platform/search/partner, a view's `grain`). Any other audience: yes, its own rules decide.
 */
export function portalReadsThread(actor: Actor, recordType: string | null | undefined, scope: ScopedRecord): boolean {
  if (actor.audience !== 'partner' || !recordType || !Object.hasOwn(PORTAL_THREAD_GRAINS, recordType)) return true
  return can(actor, grainPermission(PORTAL_THREAD_GRAINS[recordType]!), scope)
}

/**
 * B-W2b-371: record types whose thread asks one more permission over its scope beside threads.read, threads.post and
 * threads.manage (Team's note above: a thread is read with threads.read over its company and site). A rider's measurement profile
 * is body data: a role that reads threads but not measurements (finance, the warehouse, read only …) neither reads, writes,
 * follows, is mentioned in nor is notified of its thread.
 */
export const THREAD_GATES: Readonly<Record<string, Permission>> = Object.freeze({
  MeasurementProfile: 'sales.measurements.view',
  // ---- B-TH-005 (threads plan TH-0, thread-G02; GDPR art. 4 inside the office): notes about a PERSON — a colleague, a role's
  // holders, a floor device and who uses it, a worker, a team, an outside service's account — are read, written, followed,
  // mentioned on and notified only to whoever may view that record itself, beside threads.read: a role that reads threads (the
  // sales office, the warehouse …) no longer reads what HR or the administrator wrote about a person.
  User: 'users.view',
  Role: 'roles.view',
  Device: 'devices.view',
  Worker: 'workers.view',
  Team: 'people.view',
  IntegrationAccount: 'integrations.view',
  // ---- end B-TH-005
  ...PAPER_THREAD_GATES, // session 6 (Owner round 2026-12-17, N22)
})

/** Where a person's rights on a record's thread are asked: its own scope, its wall party's (a work order, a hold …) or the customer it is read through (PR-1c). */
function placeFor(actor: Actor, recordType: string | null | undefined, scope: WallScope): ScopedRecord {
  if (recordType && !mayShare(recordType)) return { ...scope, partyId: scope.wallPartyId !== undefined ? scope.wallPartyId : EVERY_PARTY_MARKER }
  const through = recordType && actor.audience === 'office' ? scope.throughPartyId : undefined
  return through !== undefined ? { ...scope, partyId: through } : scope
}

/**
 * The designer's wall (factory-domain threads/designer/contact, THE one rule): whether this reader reads the words the customer and the
 * office share on this record — and so whether what they send reaches the customer by itself. Yes for everybody but a factory designer;
 * for one, only on an order where the office lets them write. A record that is never shared (a work order, a floor room) has no such
 * words. mayOnThread says who opens a conversation; this says which of its messages: every read of messages asks both (designer-wall.ts).
 */
export function readsCustomerWords(actor: Actor, recordType: string | null | undefined, scope: WallScope): boolean {
  if (recordType && !mayShare(recordType)) return true
  return readsWords(actor, recordType, placeFor(actor, recordType, scope), contactStepOf(actor, scope))
}

/** The contact a factory designer has with this record's customer here; null: no designer, or a record that is never shared. */
export function designerStepOf(actor: Actor, recordType: string, scope: WallScope): ContactStep | null {
  if (!mayShare(recordType) || !isFactoryDesigner(actor, placeFor(actor, recordType, scope))) return null
  return isContactRecord(recordType) ? contactStepOf(actor, scope) : 'NONE'
}

/** The step the office gave this person here (threads/designer/contacts.ts loads them with the session). */
const contactStepOf = (actor: Actor, scope: WallScope): ContactStep => contactStepFor(actor, scope.partyId, scope.wallOrderId)

/** The permission on the record's thread AND the record type's gate (when it has one), over the thread's scope. */
export function mayOnThread(actor: Actor, permission: Permission, recordType: string | null | undefined, /* B-PR-08a */ scope: WallScope): boolean {
  // ---- B-PR-08a part 2: a work order's, hold's or NCR's thread is reached through its WALL party (the resolver's, officeRecord's,
  // wallScopeOf's); a scope that does not carry it (a party-less thread row read as it is) reaches it only with every customer.
  // ---- PR-1c: any other record's thread is reached, by an office person, through the customer its history is read through (records
  // whose own scope names none: a change order, our own sample round, an approval task, a certificate no brand holds …; a price list or
  // the PPE register: every customer only). A portal or link person keeps its own walls (row-level security, its party's threads).
  const at = placeFor(actor, recordType, scope)
  // ---- end B-PR-08a, PR-1c
  if (!can(actor, permission, at)) return false
  // The designer's wall: a factory designer has no general conversation with a customer (threads/designer/contact).
  if (closedToDesigner(actor, permission, recordType, at)) return false
  const gate = recordType && Object.hasOwn(THREAD_GATES, recordType) ? THREAD_GATES[recordType] : undefined
  // Session 6 (N22): a customer's paper asks the office right of an office person, and the price of a portal person (a link: its one record).
  const outside = (actor.audience === 'partner' || actor.audience === 'link') && recordType !== null && recordType !== undefined && Object.hasOwn(PAPER_THREAD_GATES, recordType)
  if (gate !== undefined && !outside && !can(actor, gate, at)) return false
  // An adviser's own conversation is of who sees the accounting (the partner's side has its party's wall).
  if (scope.asks && actor.audience === 'office' && !can(actor, scope.asks, at)) return false
  if (!portalReadsThread(actor, recordType, at)) return false
  // ---- owr-s1-1 (D2 a): a chat group's thread also asks the group wall — its people, the customer's buyer, sales and the owner; a
  // deleted group answers no but to its own history (owr-s1-l48). Without the group's facts in the scope (a thread row read as it is): the roles only.
  return recordType !== CHAT_GROUP_RECORD || groupMayOn(actor, permission, at, scope.group)
  // ---- end owr-s1-1
}

// ---- B-PR-08a (production plan R-02, §2 "work order, hold and NCR threads stay internal"; threads lead T2, 2026-11-17): a work
// order, a quality hold and a nonconformance are NEVER shared with a customer or supplier. Their resolvers may name a party (the
// brand a work order is made for: B-PR-08a part 2): that is a WALL party — who in the office may read the thread — never the
// thread's share party. threads.ts never sets it as the thread's party (ensureThread), refuses a shared message on them
// (writeMessage: 409 refusal/NOT_SHAREABLE in words) and gives a portal or a link reader nothing (readThread: empty).
// owr-s5-1: + 'FloorRoom' (the floor chat "Floor · everybody" is never shared with a customer). Session 5 N24: + 'TeamRoom' (a team's room).
export const NOT_SHAREABLE: ReadonlySet<string> = new Set(['WorkOrder', 'QualityHold', 'Nonconformance', 'FloorRoom', 'TeamRoom'])

/** Whether a record type's thread may take a party and carry shared messages (every type but NOT_SHAREABLE's). */
export const mayShare = (recordType: string): boolean => !NOT_SHAREABLE.has(recordType)

/** Why a shared message on such a record is refused, for the office (it names no customer). */
export const NOT_SHAREABLE_REFUSAL = Object.freeze({
  it: 'La conversazione di un ordine di lavoro, di un blocco qualità o di una non conformità resta interna alla fabbrica: non si condivide mai con un cliente o un fornitore. Scrivi una nota interna.',
  en: 'The thread of a work order, a quality hold or a nonconformance stays inside the factory: it is never shared with a customer or supplier. Write an internal note instead.',
})

/** The 409 of a shared message on such a record: the words at `refusal/NOT_SHAREABLE`. */
export const notShareableRefusal = (): DomainError =>
  new DomainError('conflict', NOT_SHAREABLE_REFUSAL.en, [{ path: 'refusal/NOT_SHAREABLE', ...inWords(NOT_SHAREABLE_REFUSAL.en, NOT_SHAREABLE_REFUSAL.it) }], { en: NOT_SHAREABLE_REFUSAL.en, it: NOT_SHAREABLE_REFUSAL.it })

/** The 409 of a chat message to the customer on a record about one person (factory-domain threads/by-mail-only): an e-mail to them goes. */
export const byMailOnlyRefusal = (): DomainError =>
  new DomainError('conflict', BY_MAIL_ONLY_REFUSAL.en, [{ path: 'refusal/BY_MAIL_ONLY', message: BY_MAIL_ONLY_REFUSAL.en, words: BY_MAIL_ONLY_REFUSAL }], { en: BY_MAIL_ONLY_REFUSAL.en, it: BY_MAIL_ONLY_REFUSAL.it })

// B-PR-08a part 2 (production plan §2 "office people limited to some brands get the same wall … in threads"; threads lead T2): an
// office person limited to some customers reads, writes on, is mentioned on and is told of a work order's, hold's or NCR's thread
// only when they reach its customer (every customer: several, or customer work of none). The customer is a WALL party, carried
// beside the scope (`wallPartyId`) — never in `partyId`, the party a record's messages, files, links and portal tasks are SHARED
// with: so every other reader of resolveRecord (files, shares, portal tasks, email in and out, notifications) still finds no party
// on these three types, as before, and can share nothing by mistake. The thread row stays party-less.

/** A scope as the office's thread checks read it: the record's (or its thread's), and a NOT_SHAREABLE record's wall party. */
export type WallScope = ScopedRecord & { readonly wallPartyId?: string | null; /* owr-s1-1 */ readonly group?: GroupFacts | null; /* PR-1c */ readonly throughPartyId?: string; /* the designer's wall */ readonly wallOrderId?: string; /* an adviser's own conversation */ readonly asks?: Permission }

/** Where a thread sits, as its row (or a message's thread) holds it. */
export interface ThreadPlace {
  readonly recordType: string
  readonly recordId: string
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
}

/** The customer a scope's record belongs to for the wall: its wall party when it has one, else its party. */
export const wallPartyOf = (scope: WallScope | null | undefined): string | null => (scope ? (scope.wallPartyId !== undefined ? scope.wallPartyId : (scope.partyId ?? null)) : null)

/** The wall party of each work order, hold and NCR asked, by `type:id` (one read per type); other types and unknown ids are left out. */
export async function wallPartiesOf(client: FactoryClient | CommandTx, refs: readonly { readonly type: string; readonly id: string }[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>()
  const idsOf = (type: string) => [...new Set(refs.filter((ref) => ref.type === type && isUuid(ref.id)).map((ref) => ref.id))]
  const workOrders = idsOf('WorkOrder')
  if (workOrders.length > 0) {
    for (const row of await client.workOrder.findMany({ where: { id: { in: workOrders } }, select: { id: true, partyId: true } })) out.set(`WorkOrder:${row.id}`, row.partyId ?? EVERY_PARTY_MARKER)
  }
  const holds = idsOf('QualityHold')
  if (holds.length > 0) {
    const rows = await client.qualityHold.findMany({ where: { id: { in: holds } }, select: { id: true, subjectType: true, subjectIds: true } })
    const customers = await holdCustomersOf(client, rows)
    for (const row of rows) out.set(`QualityHold:${row.id}`, partyOfCustomers(customers.get(row.id) ?? NO_CUSTOMER))
  }
  const ncrs = idsOf('Nonconformance')
  if (ncrs.length > 0) {
    const rows = await client.nonconformance.findMany({ where: { id: { in: ncrs } }, select: NCR_FACTS })
    const customers = await ncrCustomersOf(client, rows)
    for (const row of rows) out.set(`Nonconformance:${row.id}`, partyOfCustomers(customers.get(row.id) ?? NO_CUSTOMER))
  }
  return out
}

/**
 * The office's scope of each thread: its own, and for a NOT_SHAREABLE record its wall party (a record gone: every customer only).
 * Reads only for these three types, so a partner or link caller (which never reaches them) reads nothing more.
 */
// owr-s1-1: and for a chat group's thread its group's facts (one read of the groups named; the partner role reads its party's own).
// PR-1c: and for any other record's thread the customer it is read through (throughPartiesOf: reads only in the office's or the system's
// transaction, and only for a thread with no party whose record is read through another one).
export async function wallScopesOf(client: FactoryClient | CommandTx, threads: readonly ThreadPlace[]): Promise<(thread: ThreadPlace) => WallScope> {
  const walls = await wallPartiesOf(client, threads.filter((thread) => !mayShare(thread.recordType)).map((thread) => ({ type: thread.recordType, id: thread.recordId })))
  const groupIds = threads.filter((thread) => thread.recordType === CHAT_GROUP_RECORD).map((thread) => thread.recordId)
  const groups: ReadonlyMap<string, RecordScope> = groupIds.length === 0 ? new Map<string, RecordScope>() : await groupFactsOf(client, groupIds) // owr-s1-1
  const through = await throughPartiesOf(client, threads) // PR-1c
  const partyIds = [...new Set(threads.filter((thread) => thread.recordType === 'Party').map((thread) => thread.recordId))]
  const rolesOf = new Map(partyIds.length === 0 ? [] : (await client.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, roles: true } })).map((party) => [party.id, party.roles as string[]]))
  return (thread) => {
    const own: WallScope = { companyId: thread.companyId, siteId: thread.siteId, partyId: thread.partyId, ...wallOrderOf(thread.recordType, thread.recordId), ...(thread.recordType === 'Party' ? asksOf(rolesOf.get(thread.recordId) ?? []) : {}) }
    if (thread.recordType === CHAT_GROUP_RECORD) return { ...own, group: groups.get(thread.recordId)?.group ?? null } // owr-s1-1
    if (mayShare(thread.recordType)) {
      const party = through.get(`${thread.recordType}:${thread.recordId}`) // PR-1c
      return party === undefined ? own : { ...own, throughPartyId: party }
    }
    const wall = walls.get(`${thread.recordType}:${thread.recordId}`)
    return { ...own, partyId: null, wallPartyId: wall === undefined ? EVERY_PARTY_MARKER : wall }
  }
}

/** One thread's office scope (wallScopesOf). */
export async function wallScopeOf(client: FactoryClient | CommandTx, thread: ThreadPlace): Promise<WallScope> {
  return (await wallScopesOf(client, [thread]))(thread)
}
// ---- end B-PR-08a

// ---- PR-1c (next round 2026-12-18, the thread and PDF wall; P2 hard review claim 1) ---------------------------------------------
// An office person limited to some customers read the messages, files and timeline of a thread whose record names no customer — a
// change order of brand A's style, our own sample round or service case about it, an approval task on it, a register entry, a
// certificate no brand holds (its PDF prints the model the certificate page hides) — because `can` lets a party-less scope pass any
// customer limit. Such a record is now read as its audit HISTORY is read (platform/audit/history-scope.ts threadWallOf: PR-1's rule,
// not a second one): through the customer of the record(s) it is about; every customer only when that is several, unknown, or its type
// is every customer's. Carried as `throughPartyId`, read only by mayOnThread for an office person.

/** Whether a record type's thread may be read through another record (every shareable type but a chat group, which has its group wall). */
const readsThroughWall = (recordType: string): boolean => mayShare(recordType) && recordType !== CHAT_GROUP_RECORD

/** The customer each thread is read through, by `type:id`, when it is not its own party (wallScopesOf; the message search entries). */
export async function throughPartiesOf(client: FactoryClient | CommandTx, threads: readonly ThreadPlace[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const seen = new Set<string>()
  let tenant: Promise<string | null> | undefined
  const tenantOnce = (): Promise<string | null> => (tenant ??= officeTenantOf(client))
  for (const thread of threads) {
    const key = `${thread.recordType}:${thread.recordId}`
    if (!readsThroughWall(thread.recordType) || seen.has(key)) continue
    seen.add(key)
    // PR-1d: a record read with its own customer (history-scope.ts READ_WITH_OWN_CUSTOMER) is read as it is now — a case's thread opened
    // before the case named its customer keeps no party (a thread's party never changes), the case has one.
    const fresh = READ_WITH_OWN_CUSTOMER.has(thread.recordType) && (await tenantOnce()) !== null ? ((await THREAD_RECORDS[thread.recordType]!(client, thread.recordId))?.partyId ?? null) : thread.partyId
    const party = await threadWallOf(client, { recordType: thread.recordType, recordId: thread.recordId }, { partyId: fresh }, tenantOnce)
    if (party !== undefined) out.set(key, party)
    else if (fresh !== null && fresh !== thread.partyId) out.set(key, fresh) // PR-1d
  }
  return out
}

/**
 * PR-1d: the customer a search entry of such a record carries (platform/search/indexers: a service case, a safety report, a repair, a
 * CAPA): the customer it is read through (throughPartiesOf's answer for it), else its own; the marker: every customer only.
 */
export function entryPartyOf(through: string | undefined, own: string | null): { readonly partyId: string | null; readonly everyParty: boolean } {
  if (through === undefined) return { partyId: own, everyParty: false }
  return through === EVERY_PARTY_MARKER ? { partyId: null, everyParty: true } : { partyId: through, everyParty: false }
}
// ---- end PR-1c

// ---- owr-s1-1 (S1 THE CHAT, D2 a) -----------------------------------------------------------------------------------------------
/**
 * The scope of each chat group named, by its id, with the group's facts (its open members' people and its deleted mark) — two reads
 * for any number of groups, in the caller's own scope (the office: every group of the tenant; a portal session: its own party's
 * groups only, row-level security). A group not found is absent. The ChatGroup resolver, wallScopesOf, the conversation list and
 * the group's partner view all read the facts here: one rule.
 */
export async function groupFactsOf(client: FactoryClient | CommandTx, groupIds: readonly string[]): Promise<Map<string, RecordScope & { readonly group: GroupFacts }>> {
  const ids = [...new Set(groupIds.filter((groupId) => isUuid(groupId)))]
  const out = new Map<string, RecordScope & { readonly group: GroupFacts }>()
  if (ids.length === 0) return out
  const groups = await client.chatGroup.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, partyId: true, deletedAt: true } })
  if (groups.length === 0) return out
  const members = await client.chatGroupMember.findMany({ where: { groupId: { in: groups.map((group) => group.id) }, endedAt: null }, select: { groupId: true, userId: true } })
  for (const group of groups) {
    const memberIds = members.filter((member) => member.groupId === group.id).map((member) => member.userId)
    out.set(group.id, { companyId: group.companyId, siteId: null, partyId: group.partyId, group: { memberIds, deleted: group.deletedAt !== null } })
  }
  return out
}
// ---- end owr-s1-1

// ---- B-SA-002 (Sales page plan P17'): the customer a live message about a record's thread, followers or files names
/**
 * The party a live event about this scope's record names (events/live.ts reachesParties): its wall party (a work order's, hold's
 * or NCR's customer) or its party; none for the every-party marker (several customers, or customer work of none) and for a record
 * of no customer — then only people who reach every customer receive the message (fails closed). Always the record's own, read
 * on the server (a thread row, a resolver, wallScopeOf), never a caller's value.
 */
export function livePartyOf(scope: WallScope | null | undefined): string | null {
  const party = wallPartyOf(scope)
  return party === EVERY_PARTY_MARKER ? null : party
}
// ---- end B-SA-002

let extra: Readonly<Record<string, RecordResolver>> = {}

/**
 * Test only: more record types, or another resolver for a known one (a made-up `Quote` with a party: these win over the
 * module's own). `undefined` removes them again.
 */
export function useThreadRecords(resolvers: Readonly<Record<string, RecordResolver>> | undefined): void {
  extra = resolvers ?? {}
}

// ---- B-SA-048 (sales page plan P21; review F-6 "one place to talk"): a record whose conversation is ANOTHER record's thread. A
// customer's change request has no conversation of its own any more: its ask is the customer's message in its order's thread, and
// the office reads and writes there. Read as the caller (a record it cannot see keeps its own type: "none", as before).
export const THREAD_PLACES: Readonly<Record<string, (client: FactoryClient | CommandTx, recordId: string) => Promise<{ readonly type: string; readonly id: string } | null>>> = Object.freeze({
  OrderChangeRequest: async (client, id) => {
    const request = isUuid(id) ? await client.orderChangeRequest.findUnique({ where: { id }, select: { orderId: true } }) : null
    return request ? { type: 'SalesOrder', id: request.orderId } : null
  },
})

/** Where a record's conversation is: its own thread, or the one THREAD_PLACES names (null: its own). */
export async function threadPlaceOf(client: FactoryClient | CommandTx, record: { readonly type: string; readonly id: string }): Promise<{ readonly type: string; readonly id: string } | null> {
  const place = Object.hasOwn(THREAD_PLACES, record.type) ? THREAD_PLACES[record.type] : undefined
  return place ? place(client, record.id) : null
}

/** The order that a sent order became, or null: any other record, or none yet. */
export async function orderMadeOf(client: FactoryClient | CommandTx, record: { readonly type: string; readonly id: string }): Promise<{ readonly type: 'SalesOrder'; readonly id: string } | null> {
  if (record.type !== 'PortalOrderRequest' || !isUuid(record.id)) return null
  const request = await client.portalOrderRequest.findUnique({ where: { id: record.id }, select: { salesOrderId: true } })
  return request?.salesOrderId ? { type: 'SalesOrder', id: request.salesOrderId } : null
}

/**
 * Where a NEW word about a record goes (null: into its own conversation): as threadPlaceOf, and the talk about a sent order ends when the order is
 * made. From then on it is there to read (./talk-before.ts), and whatever is written about it goes into the order's conversation: one place to talk.
 */
export const writePlaceOf = async (client: FactoryClient | CommandTx, record: { readonly type: string; readonly id: string }): Promise<{ readonly type: string; readonly id: string } | null> => (await orderMadeOf(client, record)) ?? threadPlaceOf(client, record)
// ---- end B-SA-048

/**
 * The record's scope, or null when its type has no thread or the record does not exist (for this caller). PR-1c: with the customer a
 * shareable record is read through (`throughPartyId`, threadWallOf); `through` false: the resolver's own scope only (the audit history
 * reads it, and works that customer out from it).
 */
export async function resolveRecord(client: FactoryClient | CommandTx, recordType: string, recordId: string, /* PR-1c */ through = true): Promise<RecordScope | null> {
  const resolver = Object.hasOwn(extra, recordType) ? extra[recordType] : Object.hasOwn(THREAD_RECORDS, recordType) ? THREAD_RECORDS[recordType] : undefined
  const found = resolver ? await resolver(client, recordId) : null
  const own = found && isContactRecord(recordType) ? { ...found, wallOrderId: recordId } : found
  if (!own || !through || !readsThroughWall(recordType)) return own
  const party = await threadWallOf(client, { recordType, recordId }, own) // PR-1c
  return party === undefined ? own : { ...own, throughPartyId: party }
}
