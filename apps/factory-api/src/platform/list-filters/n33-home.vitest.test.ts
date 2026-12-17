import { describe, expect, it } from 'vitest'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import { ALERT_FILTERS, LEAD_RECORD_FILTERS, LEATHER_RECORD_FILTERS, MARGIN_RECORD_FILTERS, NOTIFICATION_FILTERS, OTIF_RECORD_FILTERS, REMINDER_FILTERS, SUPPLY_RECORD_FILTERS, TASK_FILTERS, TEAM_INBOX_FILTERS, WIP_RECORD_FILTERS } from '@nexus/factory-domain/views/filters/lists/home'
import type { CommandCaller } from '../../core/command'
import { leadDrill } from '../../modules/insights/kpis/drills/lead-times'
import { leatherDrill } from '../../modules/insights/kpis/drills/leather-yield'
import { marginDrill } from '../../modules/insights/kpis/drills/margin'
import { otifDrill } from '../../modules/insights/kpis/drills/otif'
import { supplyDrill } from '../../modules/insights/kpis/drills/supply'
import { wipDrill } from '../../modules/insights/kpis/drills/wip'
import { listAlerts } from '../alerts/alerts'
import { listQueue } from '../email-in/team-inbox/queue'
import { listNotifications } from '../notifications/notifications'
import { listReminders } from '../tasks/reminders/reminders'
import { listTasks } from '../tasks/tasks'
import { askOnlyCaller, askOnlyClient, everyAsk } from './testing/ask-only'

/**
 * N33 — every way the bars of the home pages can ask is a question the database knows, on the page and on its tiles (no database here:
 * what they find is the *.pg tests'). An unknown field is refused, never dropped.
 */
const { client: bare } = askOnlyClient()
/** One company with one site is there (a drill reads its rows per company and site); every other read is asked of the ask-only client. */
const PLACE = '0190f0e2-6666-7000-8000-000000000003'
const place = { findMany: async () => [{ id: PLACE, companyId: PLACE, code: 'S1', name: 'Site 1', currency: 'EUR', timezone: 'Europe/Rome', fiscalYearStartMonth: 1 }] }
const client = new Proxy(bare, { get: (target, name) => (name === 'company' || name === 'site' ? { ...Reflect.get(target, name), findMany: place.findMany } : Reflect.get(target, name)) }) as typeof bare

type Ask = (caller: CommandCaller, f: string) => Promise<unknown>
/** Every right of the six drills and their amounts. */
const DRILL = ['home.kpis.view', 'orders.view', 'costing.view', 'purchasing.view', 'planning.view', 'inventory.stock.view', 'production.reports.view', 'money.price', 'money.cost', 'money.margin'].join()
const LISTS: readonly [ListFilterSpec, right: string, Ask, ...Ask[]][] = [
  [TASK_FILTERS, 'home.view', (caller, f) => listTasks(caller, { f, scope: 'MINE', limit: 50 }), (caller, f) => listTasks(caller, { f, scope: 'CREATED', tile: 'DONE_7D', q: 'a', limit: 50 })],
  [REMINDER_FILTERS, 'home.view', (caller, f) => listReminders(caller, { f, view: 'ALL' }), (caller, f) => listReminders(caller, { f, view: 'OPEN' })],
  [NOTIFICATION_FILTERS, 'home.view', (caller, f) => listNotifications(caller, { f, tab: 'ALL', state: 'ALL', limit: 50 }), (caller, f) => listNotifications(caller, { f, tab: 'SYSTEM', state: 'OPEN', limit: 50 })],
  [ALERT_FILTERS, 'alerts.view', (caller, f) => listAlerts(caller, { f, limit: 50 }), (caller, f) => listAlerts(caller, { f, tile: 'CRITICAL', q: 'a', limit: 50 })],
  [OTIF_RECORD_FILTERS, DRILL, (caller, f) => otifDrill(caller, { f })],
  [LEAD_RECORD_FILTERS, DRILL, (caller, f) => leadDrill(caller, { f })],
  [WIP_RECORD_FILTERS, DRILL, (caller, f) => wipDrill(caller, { f })],
  [LEATHER_RECORD_FILTERS, DRILL, (caller, f) => leatherDrill(caller, { f })],
  [MARGIN_RECORD_FILTERS, DRILL, (caller, f) => marginDrill(caller, { f })],
  // Without planning.view: the open shortages are the planning module's own read, of the same sites.
  [SUPPLY_RECORD_FILTERS, DRILL.replace('planning.view,', ''), (caller, f) => supplyDrill(caller, { f })],
]

describe('N33 — the home lists', () => {
  for (const [spec, right, ...asks] of LISTS) {
    it(`${spec.list} answers every field and refuses an unknown one`, async () => {
      const caller = askOnlyCaller(client, right.split(',') as never)
      for (const ask of asks) {
        for (const f of everyAsk(spec)) await expect(ask(caller, f), f).resolves.toBeDefined()
        await expect(ask(caller, 'notAField:X')).rejects.toThrow(/does not know one of these filters/)
      }
    })
  }

  it('home.mail.team-inbox answers every field, with a number per view only while the bar asks', async () => {
    const INBOX = '0190f0e2-6666-7000-8000-000000000002'
    // The inbox is there (its members, its company); its mail is asked of the ask-only client.
    const db = new Proxy(client, { get: (target, name) => (name === 'teamInbox' ? { findUnique: async () => ({ id: INBOX, companyId: INBOX, memberIds: [], active: true }) } : Reflect.get(target, name)) }) as typeof client
    const caller = askOnlyCaller(db, ['email.triage', 'email.inboxes.manage'] as never)
    for (const f of everyAsk(TEAM_INBOX_FILTERS)) expect((await listQueue(caller, INBOX, { view: 'MINE', f, limit: 50 })).counts, f).toMatchObject({ OPEN: 0, MINE: 0, ALL: 0 })
    expect((await listQueue(caller, INBOX, { view: 'ALL', limit: 50 })).counts).toBeNull()
    await expect(listQueue(caller, INBOX, { view: 'OPEN', f: 'notAField:X', limit: 50 })).rejects.toThrow(/does not know one of these filters/)
  })
})
