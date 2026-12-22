import type { Prisma } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { ALERTS_VIEW } from '@nexus/factory-domain/alerts/permissions'
import { COSTING_VIEW } from '@nexus/factory-domain/costing/permissions'
import { HOME_KPIS_VIEW } from '@nexus/factory-domain/insights/kpis/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { PRODUCTION_REPORTS_VIEW } from '@nexus/factory-domain/production/reports/permissions'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { ALERT_FILTERS, LEAD_RECORD_FILTERS, LEATHER_RECORD_FILTERS, MARGIN_RECORD_FILTERS, NOTIFICATION_FILTERS, OTIF_RECORD_FILTERS, REMINDER_FILTERS, SUPPLY_RECORD_FILTERS, TASK_FILTERS, WIP_RECORD_FILTERS } from '@nexus/factory-domain/views/filters/lists/home'
import { sitesFor } from '../../../modules/insights/kpis/drills/access'
import { officeContextOf } from '../../../modules/insights/viewer'
import { everyPartySites, workOrderWhere } from '../../../modules/production/work-orders/scope'
import { officeOf as alertsDoor, visibleWhere as alertsWall } from '../../alerts/store'
import { officeOf as notificationsDoor } from '../../notifications/notifications'
import { officeOf as tasksDoor } from '../../tasks/tasks'
import { filterSource, lineChoices, lotChoices, partyChoices, peopleOf, plainChoices, rowChoices, siteChoices, styleChoices, withWords, type ChoicesCaller, type ChoicesRead, type FilterSource } from '../source'

/** The kinds of record the rows are on; the bar says their names in the reader's words (`says`). */
const recordTypes = (typesOf: (caller: ChoicesCaller) => Promise<readonly (string | null)[]>): ChoicesRead => rowChoices(async (caller) => (await typesOf(caller)).flatMap((type) => (type ? [{ value: type, label: type }] : [])))

/** The customers the rows are about, as far as this person reaches customers (their name with parties.view, else their code). */
const customersOf =
  (idsOf: (caller: ChoicesCaller) => Promise<readonly (string | null)[]>): ChoicesRead =>
  async (caller, ask) => {
    const ids = (await idsOf(caller)).filter((id): id is string => id !== null)
    return partyChoices((actor) => ({ AND: [{ id: { in: ids } }, scopeWhere(actor, THREADS_READ, { party: 'id' }) as Prisma.PartyWhereInput] }))(caller, ask)
  }

/** My tasks: the ones assigned to me and the ones I made (the page's two scopes), nobody else's. */
const myTasks = (actor: Actor): Prisma.TaskWhereInput => (actor.userId ? { OR: [{ assigneeId: actor.userId }, { createdById: actor.userId }] } : { id: { in: [] } })

// ---- the records behind a KPI: the wall of each drill (kpis/drills/*) ------------------------------------------------------
/** The customers' order lines of the order drills (orders.view) and of the margins (costing.view). */
const orderLines = (permission: Permission) => (actor: Actor) => scopeWhere(actor, permission, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderLineWhereInput
const ordersOf = (permission: Permission) => (actor: Actor) => scopeWhere(actor, permission, { company: 'companyId', party: 'partyId' }) as Prisma.SalesOrderWhereInput
// The drills say a customer's and a supplier's name to everybody who may open them (`shown`).
const orderCustomers = (permission: Permission) => partyChoices((actor) => ({ salesOrders: { some: ordersOf(permission)(actor) } }), 'shown')
const orderStyles = (permission: Permission) => styleChoices((actor) => ({ salesOrderLines: { some: orderLines(permission)(actor) } }))
const orderSeasons = (permission: Permission): ChoicesRead =>
  rowChoices(async ({ db, actor }) => (await db.season.findMany({ where: { salesOrders: { some: ordersOf(permission)(actor) } }, select: { id: true, code: true, name: true } })).map((season) => ({ value: season.id, label: `${season.code} · ${season.name}` })))
/** The purchase orders of the supply drill. */
const supplyOrders = (actor: Actor) => scopeWhere(actor, PURCHASING_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.PurchaseOrderWhereInput
/** The work orders in work of the wip drill. */
const wipOrders = (actor: Actor): Prisma.WorkOrderWhereInput => ({ AND: [workOrderWhere(actor, PRODUCTION_REPORTS_VIEW), { status: { in: ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] }, releasedAt: { not: null } }] })
/** The sites of the leather drill: only where the person reaches every customer (B-PR-07). */
const leatherSites = async ({ db, actor }: ChoicesCaller) => everyPartySites(actor, PRODUCTION_REPORTS_VIEW, await sitesFor(db, actor, PRODUCTION_REPORTS_VIEW)).map((site) => site.id)
const atLeatherSites =
  (read: (siteIds: string[]) => ChoicesRead): ChoicesRead =>
  async (caller, ask) =>
    read(await leatherSites(caller))(caller, ask)

/** N33 — the choices of the filter bars of the home pages, each through the list's own door and wall. */
export const HOME_FILTERS: readonly FilterSource[] = [
  filterSource(TASK_FILTERS, tasksDoor, HOME_VIEW, {
    assignee: peopleOf(async ({ db, actor }) => (await db.task.findMany({ where: myTasks(actor), distinct: ['assigneeId'], select: { assigneeId: true } })).map((row) => row.assigneeId)),
    createdBy: peopleOf(async ({ db, actor }) => (await db.task.findMany({ where: myTasks(actor), distinct: ['createdById'], select: { createdById: true } })).map((row) => row.createdById)),
    recordType: withWords([{ value: 'NONE', label: 'A task of its own', names: { en: 'A task of its own', it: 'Attività a sé' } }], recordTypes(async ({ db, actor }) => (await db.task.findMany({ where: myTasks(actor), distinct: ['recordType'], select: { recordType: true } })).map((row) => row.recordType))),
    customer: customersOf(async ({ db, actor }) => (await db.task.findMany({ where: myTasks(actor), distinct: ['partyId'], select: { partyId: true } })).map((row) => row.partyId)),
  }),
  // The alerts: the rules, the people and the sites of the alerts this person sees (the record's own right and place, `visibleWhere`).
  filterSource(ALERT_FILTERS, alertsDoor, ALERTS_VIEW, {
    rule: rowChoices(async ({ db, actor }) => (await db.alertRule.findMany({ where: { alerts: { some: alertsWall(actor) } }, orderBy: { name: 'asc' }, select: { id: true, name: true } })).map((rule) => ({ value: rule.id, label: rule.name }))),
    assignee: withWords([{ value: 'NONE', label: 'Nobody yet', names: { en: 'Nobody yet', it: 'Ancora nessuno' } }], peopleOf(async ({ db, actor }) => (await db.alert.findMany({ where: alertsWall(actor), distinct: ['assignedToId'], select: { assignedToId: true } })).map((row) => row.assignedToId))),
    site: async (caller, ask) => {
      const ids = (await caller.db.alert.findMany({ where: alertsWall(caller.actor), distinct: ['siteId'], select: { siteId: true } })).flatMap((row) => row.siteId ?? [])
      return siteChoices(() => ({ id: { in: ids } }))(caller, ask)
    },
  }),
  // The team inbox's bar needs no source: its one read choice (the assignee) is the inbox's own members, which the page holds.
  filterSource(NOTIFICATION_FILTERS, notificationsDoor, HOME_VIEW, {
    recordType: recordTypes(async ({ db, actor }) => (actor.userId ? await db.notification.findMany({ where: { userId: actor.userId }, distinct: ['recordType'], select: { recordType: true } }) : []).map((row) => row.recordType)),
  }),
  filterSource(REMINDER_FILTERS, tasksDoor, HOME_VIEW, {
    recordType: recordTypes(async ({ db, actor }) => (actor.userId ? await db.reminder.findMany({ where: { userId: actor.userId }, distinct: ['recordType'], select: { recordType: true } }) : []).map((row) => row.recordType)),
  }),
  filterSource(OTIF_RECORD_FILTERS, officeContextOf, HOME_KPIS_VIEW, {
    customer: orderCustomers(ORDERS_VIEW),
    product: orderStyles(ORDERS_VIEW),
    site: siteChoices((actor) => ({ salesOrderLines: { some: orderLines(ORDERS_VIEW)(actor) } })),
    season: orderSeasons(ORDERS_VIEW),
  }),
  filterSource(LEAD_RECORD_FILTERS, officeContextOf, HOME_KPIS_VIEW, { customer: orderCustomers(ORDERS_VIEW), product: orderStyles(ORDERS_VIEW), season: orderSeasons(ORDERS_VIEW) }),
  filterSource(MARGIN_RECORD_FILTERS, officeContextOf, HOME_KPIS_VIEW, { customer: orderCustomers(COSTING_VIEW), product: orderStyles(COSTING_VIEW), season: orderSeasons(COSTING_VIEW) }),
  filterSource(WIP_RECORD_FILTERS, officeContextOf, HOME_KPIS_VIEW, {
    site: siteChoices((actor) => ({ workOrders: { some: wipOrders(actor) } })),
    line: withWords([{ value: 'NONE', label: 'No line', names: { en: 'No line', it: 'Nessuna linea' } }], lineChoices((actor) => ({ workOrders: { some: wipOrders(actor) } }))),
  }),
  filterSource(LEATHER_RECORD_FILTERS, officeContextOf, HOME_KPIS_VIEW, {
    site: atLeatherSites((siteIds) => siteChoices(() => ({ id: { in: siteIds } }))),
    grade: plainChoices(async (caller) => (await caller.db.hide.findMany({ where: { siteId: { in: await leatherSites(caller) }, cutLogs: { some: {} } }, distinct: ['grade'], select: { grade: true } })).map((hide) => hide.grade)),
    supplier: atLeatherSites((siteIds) => partyChoices(() => ({ lots: { some: { siteId: { in: siteIds }, hides: { some: { cutLogs: { some: {} } } } } } }), 'shown')),
    lot: atLeatherSites((siteIds) => lotChoices(() => ({ siteId: { in: siteIds }, hides: { some: { cutLogs: { some: {} } } } }))),
    product: atLeatherSites((siteIds) => styleChoices(() => ({ workOrders: { some: { siteId: { in: siteIds }, cutLogs: { some: {} } } } }))),
  }),
  filterSource(SUPPLY_RECORD_FILTERS, officeContextOf, HOME_KPIS_VIEW, {
    supplier: partyChoices((actor) => ({ purchaseOrders: { some: supplyOrders(actor) } }), 'shown'),
    site: siteChoices((actor) => ({ purchaseOrders: { some: supplyOrders(actor) } })),
  }),
]
