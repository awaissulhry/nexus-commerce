import type { FactoryClient } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { isPartnerMessageKey, type PartnerMessageKey } from '@nexus/factory-domain/portal/notifications/messages'
import { PORTAL_HOME_VIEW } from '@nexus/factory-domain/portal/tasks/permissions'
import { isTaskFor } from '@nexus/factory-domain/portal/tasks/rules'
import { PORTAL_PROJECTS_VIEW } from '@nexus/factory-domain/projects/permissions'
import { readsPortalClaims } from '@nexus/factory-domain/purchasing/claims/portal'
import { PORTAL_JOBS_VIEW } from '@nexus/factory-domain/purchasing/portal-jobs/permissions'
import { PORTAL_ADDRESSES_VIEW, PORTAL_ORDER_REQUESTS_MANAGE } from '@nexus/factory-domain/sales/portal-ordering/permissions'
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions'
import { PORTAL_RETURNS_REQUEST, PORTAL_RETURNS_VIEW } from '@nexus/factory-domain/sales/portal-returns/permissions'
import type { CommandTx } from '../../../core/command'
import { opensTheRoom } from '../../../modules/accounting/guest/readers'
import { mayAnswerPriced } from '../../approvals-out/ask-colleague'
import type { PartnerReader } from '../tasks/people'
import { TASK_COLUMNS } from '../tasks/store'
import { conversationReaders, projectMembers } from './rules/conversation'
import { productionReader } from './rules/production'

/**
 * Is a notice still for this person? A rule asks its readers when it makes a notice (rules/*.ts `forReader`); a mail goes a moment later and a summary
 * up to 8 days later, and meanwhile a role may have been taken away. So each sentence says here once more what it needs, and whoever may no longer read
 * the record gets no mail that tells of it. (The row stays in the bell; what only decides whom to tell — never who asked, only who added it — is not
 * asked again: the notice was made for this person.)
 *
 * A new sentence has no way round it: without its line here the types are red.
 */

type Place = { readonly companyId: string; readonly partyId: string }
type Asks = (reader: PartnerReader, place: Place) => boolean

const may =
  (...permissions: readonly Permission[]): Asks =>
  (reader, place) =>
    ([PORTAL_HOME_VIEW, ...permissions] as const satisfies readonly Permission[]).every((permission) => can(reader.actor, permission, place))
const andPrices =
  (asks: Asks): Asks =>
  (reader, place) =>
    asks(reader, place) && heldGrains(reader.actor).has('price')

const home = may()
const orders = may(PORTAL_SALES_ORDERS_VIEW)
const requests = may(PORTAL_ORDER_REQUESTS_MANAGE)
const production: Asks = (reader, place) => productionReader(place)(reader)
const answersPriced: Asks = (reader, place) => mayAnswerPriced(reader.actor, place)
const accountant: Asks = (reader, place) => opensTheRoom(reader, place.companyId)
/** A return's news names no home right (rules/returns.ts): what to do is for who asks for returns, how it went for who sees them. */
const sendsBack: Asks = (reader, place) => can(reader.actor, PORTAL_RETURNS_REQUEST, place)
const seesReturns: Asks = (reader, place) => can(reader.actor, PORTAL_RETURNS_VIEW, place)

/** TASK: its request asks (isTaskFor). CONVERSATION: the conversation's own walls. PROJECT: only a member. */
const ASKS: Readonly<Record<PartnerMessageKey, Asks | 'TASK' | 'CONVERSATION' | 'PROJECT'>> = Object.freeze({
  'portal.task.opened': 'TASK',
  'portal.task.reminded': 'TASK',
  'portal.message.not_sent': 'CONVERSATION',
  'portal.message.posted': 'CONVERSATION',
  'portal.project.added': 'PROJECT',
  'portal.order.sent': home,
  'portal.order.confirmed': home,
  'portal.order.received': home,
  'portal.order.goes_on': home,
  'portal.order.waiting_again': home,
  'portal.order.dates_changed': home,
  'portal.shipment.shipped': home,
  'portal.shipment.not_left': home,
  'portal.shipment.part_sent': home,
  'portal.shipment.part_not_sent': home,
  'portal.invoice.issued': andPrices(home),
  'portal.credit_note.issued': andPrices(home),
  'portal.claim.sent': (reader, place) => home(reader, place) && readsPortalClaims(reader.actor, place),
  'portal.order_request.ask_to_send': requests,
  'portal.order_request.open_again': requests,
  'portal.order_request.refused': requests,
  'portal.order.change_accepted': orders,
  'portal.order.change_refused': orders,
  'portal.order.cancel_accepted': orders,
  'portal.order.cancel_refused': orders,
  'portal.order.design_received': orders,
  'portal.order.design_accepted': orders,
  'portal.order.design_refused': orders,
  'portal.order.countered': orders,
  'portal.request.received': orders,
  'portal.request.need_info': orders,
  'portal.request.declined': orders,
  'portal.production.cutting': production,
  'portal.production.sewing': production,
  'portal.production.quality': production,
  'portal.production.ready': production,
  'portal.production.corrected_preparing': production,
  'portal.production.corrected_cutting': production,
  'portal.production.corrected_sewing': production,
  'portal.production.corrected_quality': production,
  'portal.production.at_risk': production,
  'portal.production.late': production,
  'portal.production.on_hold': production,
  'portal.production.hold_lifted': production,
  'portal.production.set_regular': production,
  'portal.production.locked': production,
  'portal.production.unlocked': production,
  'portal.production.problem_answered': production,
  'portal.production.problem_answered_in': production,
  'portal.production.rush_accepted': production,
  'portal.production.rush_refused': production,
  'portal.production.hold_accepted': production,
  'portal.production.hold_refused': production,
  'portal.production.resume_accepted': production,
  'portal.production.resume_refused': production,
  'portal.production.split_accepted': production,
  'portal.production.split_refused': production,
  'portal.production.sample_accepted': production,
  'portal.production.sample_refused': production,
  'portal.production.countered': production,
  'portal.production.gate_passed': production,
  'portal.production.gate_started_before': production,
  'portal.production.qc_passed': production,
  'portal.production.qc_failed': production,
  'portal.package.yes': orders,
  'portal.package.yes_part': orders,
  'portal.package.changed': orders,
  'portal.package.told': orders,
  'portal.package.as_agreed': orders,
  'portal.package.reminded': orders,
  'portal.package.no': orders,
  'portal.package.looks_again': orders,
  'portal.package.stopped': orders,
  'portal.package.left': orders,
  'portal.package.box_left': orders,
  'portal.package.not_left': orders,
  'portal.package.box_not_left': orders,
  'portal.package.arrived': orders,
  'portal.repair.sent_back': seesReturns,
  'portal.repair.not_sent': seesReturns,
  'portal.return.authorised': sendsBack,
  'portal.return.nothing_back': sendsBack,
  'portal.return.new_day': sendsBack,
  'portal.return.now_send': sendsBack,
  'portal.return.now_nothing': sendsBack,
  'portal.return.refused': sendsBack,
  'portal.return.cancelled': sendsBack,
  'portal.return.called_off': sendsBack,
  'portal.return.keep_it': seesReturns,
  'portal.return.here': seesReturns,
  'portal.return.answered': seesReturns,
  'portal.accounting.ready': accountant,
  'portal.accounting.changed': accountant,
  'portal.accounting.more': accountant,
  'portal.address.approved': may(PORTAL_ADDRESSES_VIEW),
  'portal.address.refused': may(PORTAL_ADDRESSES_VIEW),
  'portal.job.order_changed': may(PORTAL_JOBS_VIEW),
  'portal.payment.recorded': andPrices(orders),
  'portal.payment.not_found': andPrices(orders),
  'portal.file.sent': may(PORTAL_SALES_ORDERS_VIEW, PORTAL_UPLOAD),
  // An answer of theirs that waited: to who gave it (the rule knows them), and to the admins when a right is missing.
  'portal.answer.withdrawn': home,
  'portal.answer.changed': home,
  'portal.answer.answered': home,
  'portal.answer.no_right': home,
  'portal.answer.asked': answersPriced,
  'portal.prices.yes_not_taken': andPrices(home),
  'portal.prices.yes_price_changed': andPrices(home),
})

export interface TheirNotice {
  readonly companyId: string | null
  readonly recordType: string
  readonly recordId: string
  readonly messageKey: string
  readonly params: unknown
}

/** Of these notices of one person (all of the company their reader was read for), those they may still read. In the tenant's office or system scope. */
export async function stillTheirs<Notice extends TheirNotice>(client: FactoryClient | CommandTx, reader: PartnerReader, companyId: string, notices: readonly Notice[]): Promise<Notice[]> {
  const place = { companyId, partyId: reader.partyId }
  const taskOf = (notice: Notice): string | null => {
    const id = (notice.params as { readonly taskId?: unknown } | null)?.taskId
    return typeof id === 'string' ? id : null
  }
  const taskIds = notices.flatMap((notice) => (isPartnerMessageKey(notice.messageKey) && ASKS[notice.messageKey] === 'TASK' ? (taskOf(notice) ?? []) : []))
  const tasks = new Map((taskIds.length ? await client.partnerTask.findMany({ where: { id: { in: taskIds } }, select: TASK_COLUMNS }) : []).map((task) => [task.id, task]))
  const conversations = new Map<string, Awaited<ReturnType<typeof conversationReaders>>>()
  const readsConversation = async (notice: Notice): Promise<boolean> => {
    const key = `${notice.recordType}:${notice.recordId}`
    if (!conversations.has(key)) {
      const thread = await client.thread.findFirst({ where: { recordType: notice.recordType, recordId: notice.recordId, partyId: reader.partyId }, select: { companyId: true, recordType: true, recordId: true } })
      conversations.set(key, thread ? await conversationReaders(client, thread, reader.partyId) : null)
    }
    return conversations.get(key)?.(reader, companyId) ?? false
  }
  const theirs: Notice[] = []
  for (const notice of notices) {
    if (notice.companyId !== companyId || !isPartnerMessageKey(notice.messageKey)) continue
    const asks = ASKS[notice.messageKey]
    if (asks === 'TASK') {
      const task = tasks.get(taskOf(notice) ?? '')
      if (task && isTaskFor(reader.actor, task)) theirs.push(notice)
    } else if (asks === 'CONVERSATION') {
      if (await readsConversation(notice)) theirs.push(notice)
    } else if (asks === 'PROJECT') {
      if (may(PORTAL_PROJECTS_VIEW)(reader, place) && (await projectMembers(client, notice.recordId, reader.partyId)).has(reader.personId)) theirs.push(notice)
    } else if (asks(reader, place)) theirs.push(notice)
  }
  return theirs
}
