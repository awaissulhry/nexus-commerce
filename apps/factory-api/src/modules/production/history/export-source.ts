import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { parseInstant } from '@nexus/factory-domain/core/time'
import { PRODUCTION_DISPATCH_VIEW } from '@nexus/factory-domain/production/dispatch/permissions'
import { HISTORY_WORDS } from '@nexus/factory-domain/production/history/track'
import { HISTORY_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { actorOf } from '../../../core/context'
import { barTerm, defineExportSource } from '../../../platform/exports/source'
import { basketNameOfCode } from '../baskets/name'
import { HISTORY_ACTS_TERM, type HistoryPerson, type HistoryRowView } from './contract'
import { historyPage, historyViews, historyWhere, officeOfHistory, type HistoryQuery } from './read'

/**
 * Production › Who had what (S5 N26; `/production/history`): the history as a file (CSV / Excel), through the page's own read
 * (read.ts: the same walls — company, site, customer, and a worker named only where the site names workers and its PERFORMANCE gate
 * is open). The address is the page's: q, f (the filter bar, N33) and the older single terms order, basket, workOrder, customer,
 * department, team, person, act, site, from, to.
 * Columns When · What · Basket · Order · Customer · Department · Team · To · From · By · Note. Newest first.
 */

const idOf = (value: string | null): string | undefined => (value && isUuid(value) ? value : undefined)
const instantTerm = (value: string | null): string | undefined => (value && parseInstant(value) ? value : undefined)

/** A person as the file writes them: the name, "A person" when the site keeps workers back, the system or a rule in words. */
function personText(person: HistoryPerson | null, words: (key: string) => string): string | null {
  if (!person) return null
  if (person.hidden) return words('hidden')
  if (person.kind === 'SYSTEM' || person.kind === 'RULE') return words(`by.${person.kind}`)
  return person.name
}

/** A move's acts name where it went too: "Sewing → Quality", "Packing → Ready to ship" (no step to go to). */
const MOVE_ACTS: readonly HistoryRowView['act'][] = ['MOVED', 'SENT_BACK', 'MOVE_UNDONE']

/** The department of the act (of that moment); for a move, from → to. */
function departmentText(row: HistoryRowView, words: (key: string) => string): string | null {
  const from = row.department?.name ?? row.step?.name ?? null
  if (!MOVE_ACTS.includes(row.act)) return from
  const to = row.toDepartment?.name ?? row.toStep?.name ?? words('readyToShip')
  return from ? `${from} → ${to}` : to
}

export const historyExport = defineExportSource<HistoryQuery, HistoryRowView>({
  listKey: 'production.history',
  permission: PRODUCTION_DISPATCH_VIEW,
  query(address) {
    const q = address.get('q')?.trim()
    const act = address.get('act')
    const f = barTerm(address, HISTORY_FILTERS)
    const term = (name: keyof HistoryQuery) => (idOf(address.get(name)) ? { [name]: idOf(address.get(name)) } : {})
    return {
      ...(q ? { q: q.slice(0, 100) } : {}),
      ...(f ? { f } : {}),
      ...term('order'),
      ...term('basket'),
      ...term('workOrder'),
      ...term('customer'),
      ...term('department'),
      ...term('team'),
      ...term('person'),
      ...term('site'),
      ...(act && HISTORY_ACTS_TERM.test(act) ? { act } : {}),
      ...(instantTerm(address.get('from')) ? { from: instantTerm(address.get('from')) } : {}),
      ...(instantTerm(address.get('to')) ? { to: instantTerm(address.get('to')) } : {}),
    }
  },
  async read(caller, query, cursor, limit) {
    const context = officeOfHistory(caller)
    const actor = actorOf(context)
    return caller.withClient(async (client) => {
      const { where, cut } = await historyWhere(client, actor, context, query)
      // A file cannot say that rows are missing: it is made whole or not at all.
      if (cut) throw new ValidationError('This search finds too many orders or people for one file. Type more of the number or the name.', [{ path: 'address/q', ...inWords('Type more.', 'Scrivi di più.') }], 'Questa ricerca trova troppi ordini o persone per un solo file. Scrivi di più del numero o del nome.')
      const { rows, nextBefore } = await historyPage(client, where, cursor, limit)
      return { rows: await historyViews(client, rows), next: nextBefore }
    })
  },
  columns: {
    when: { value: (row) => ({ at: row.at }) },
    what: { value: (row, words) => words(`act.${row.act}`) },
    basket: { value: (row, words) => row.basket?.code ? basketNameOfCode(row.basket.code) : (row.act === 'TEAM_GIVEN' || row.act === 'TEAM_TAKEN_OFF' ? words('wholeOrder') : words('wholeStep')) },
    order: { value: (row) => row.order?.number ?? null },
    customer: { value: (row) => row.customer?.name ?? row.customer?.code ?? null },
    department: { value: (row, words) => departmentText(row, words) },
    team: { value: (row) => row.team?.name ?? null },
    to: { value: (row, words) => personText(row.to, words) },
    from: { value: (row, words) => personText(row.from, words) },
    by: { value: (row, words) => personText(row.by, words) },
    note: { value: (row) => row.reason },
  },
  words: {
    en: { ...HISTORY_WORDS.en },
    it: { ...HISTORY_WORDS.it },
  },
})
