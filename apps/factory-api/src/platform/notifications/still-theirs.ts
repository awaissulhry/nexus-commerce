import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { holds, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { isAlwaysTold } from '@nexus/factory-domain/notifications/preferences/preferences'
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import { historyRecordScope } from '../audit/history-scope'
import { rolesOverTime, rolesTakenSince } from '../auth/roles/access'
import { contactsInForce } from '../threads/designer/contacts'
import { reachesFileRecord } from '../files/record-scope'
import type { Client } from './store'

/**
 * Is a notice of the office still for this person? A rule asks its reader when it makes a notice (./rules); the mail or the push goes later (./preferences/deliver),
 * the approvals' mail and the daily summary up to a week later, and meanwhile a role may have been taken away, or given again for some customers, a
 * site or a company only. Whoever may not see the record any more gets no mail that names it. The row stays in the bell, as a customer's does
 * (portal/notifications/still-theirs).
 *
 * It asks what a person LOST, not what a notice needs: some tell of what somebody asked for or was given, and they never could open the record. So the
 * record is asked twice, with the roles of the moment the notice was made and with those of now; one that the first opens and the second does not is
 * left out. A new sentence needs no line here. A chat group is asked for now alone: its notices are its people's, and who left it hears no more.
 *
 * Never held back: the news nobody can switch off (else who takes an Owner's role away also stops the warning), and a call for help.
 */

export interface OfficeNotice {
  readonly userId: string
  readonly messageKey: string
  readonly recordType: string
  readonly recordId: string
  readonly companyId: string | null
  readonly createdAt: Date
}

const CALLS: ReadonlySet<string> = new Set(['HelpCall'])

/** The right that opens a record of this kind, as the search asks it (still-theirs.pg.vitest.test.ts holds the two together); any other kind: the bell's own right, over the record's company and customer. */
export const RECORD_RIGHTS: Readonly<Record<string, Permission>> = Object.freeze({
  BrandingSet: 'product.styles.view',
  Capa: 'quality.capa.view',
  Certificate: 'compliance.certificates.view',
  ChangeOrder: 'product.changes.view',
  ChangeRequest: 'product.changes.view',
  Colour: 'product.styles.view',
  Complaint: 'quality.complaints.view',
  CutOrder: 'production.cutting.view',
  Ddt: 'shipping.view',
  GoodsReceipt: 'inventory.stock.view',
  GradeRule: 'product.styles.view',
  Hide: 'inventory.stock.view',
  Incident: 'safety.incidents.view',
  Inquiry: 'sales.inquiries.view',
  Inspection: 'quality.inspections.view',
  InspectionPlan: 'quality.plans.view',
  Invoice: 'invoices.view',
  Item: 'product.materials.view',
  LabelTemplate: 'compliance.certificates.view',
  Location: 'inventory.locations.view',
  Lot: 'inventory.stock.view',
  Machine: 'plant.view',
  MaintenanceJob: 'plant.view',
  Nonconformance: 'quality.ncr.view',
  Operation: 'product.routing.view',
  Party: 'parties.view',
  Payment: 'payments.view',
  PointOfMeasure: 'product.styles.view',
  PortalOrderRequest: 'orders.view',
  PpeRegisterEntry: 'compliance.register.view',
  ProductSafetyReport: 'sales.safety.view',
  Project: 'threads.read',
  PurchaseOrder: 'purchasing.view',
  QualityHold: 'quality.holds.view',
  Quote: 'quotes.view',
  RepairOrder: 'sales.repairs.view',
  ReturnAuthorisation: 'sales.returns.view',
  SalesOrder: 'orders.view',
  SampleRound: 'sales.samples.view',
  ServiceCase: 'sales.service.view',
  Shipment: 'shipping.view',
  SizeScale: 'product.styles.view',
  StockCount: 'inventory.counts.view',
  Style: 'product.styles.view',
  SubcontractOrder: 'purchasing.view',
  SupplierClaim: 'purchasing.view',
  SupplierInvoice: 'payables.view',
  TransferOrder: 'inventory.stock.view',
  WorkOrder: 'workorders.view',
})

/** Of these notices, those their people may still hear of. In the tenant's system scope. */
export async function stillTheirs<Notice extends OfficeNotice>(client: Client, tenantId: string, notices: readonly Notice[], now: Date): Promise<Notice[]> {
  if (notices.length === 0) return []
  const since = new Date(Math.min(...notices.map((notice) => notice.createdAt.getTime())))
  const taken = await rolesTakenSince(client, notices.map((notice) => notice.userId), since, now)
  const scopes = new Map<string, Awaited<ReturnType<typeof historyRecordScope>>>()
  const people = new Map<string, (moment: Date) => Promise<Actor>>()
  const personOf = async (userId: string): Promise<(moment: Date) => Promise<Actor>> => {
    if (!people.has(userId)) {
      const roles = await rolesOverTime(client, userId, since, now)
      people.set(userId, async (moment) => {
        const grants = sessionGrants({ requireMfa: false }, roles(moment), true)
        return { audience: 'office', tenantId, userId, grants, ...(await contactsInForce(client, userId, grants, now)) }
      })
    }
    return people.get(userId)!
  }
  const theirs: Notice[] = []
  for (const notice of notices) {
    const isGroup = notice.recordType === CHAT_GROUP_RECORD
    if (isAlwaysTold(notice.messageKey) || CALLS.has(notice.recordType) || !(isGroup || taken.has(notice.userId))) {
      theirs.push(notice)
      continue
    }
    const key = `${notice.recordType}:${notice.recordId}`
    if (!scopes.has(key)) scopes.set(key, await historyRecordScope(client, tenantId, notice))
    const right = isGroup ? THREADS_READ : (RECORD_RIGHTS[notice.recordType] ?? HOME_VIEW)
    const sees = (actor: Actor): boolean => holds(actor, HOME_VIEW) && reachesFileRecord(actor, right, scopes.get(key)!, notice.companyId)
    const at = await personOf(notice.userId)
    if (sees(await at(now)) || (!isGroup && !sees(await at(notice.createdAt)))) theirs.push(notice)
  }
  return theirs
}
