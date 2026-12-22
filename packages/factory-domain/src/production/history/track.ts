/**
 * Who had which basket (S5 N26, owner round 2026-12-17; session-5 plan.md § 2 N26, § 3; research-parts/3-history.md § 5 option B):
 * the pure part of the office's history (factory-db baskets.prisma BasketTrack, append-only). apps/factory-api production/history
 * writes a row for every hand act in the act's own transaction (track.ts trackActs) and reads them for Production › Who had what
 * (read.ts), the order page's "Who had it" and the export (export-source.ts).
 *
 *   BASKET_TRACK_ACTS   the acts, as the database's enum BasketTrackAct (additive: a new hand act adds its word in both)
 *   holderChanges       who gained or lost a basket between two sets of dispatch rows of one step (the office board's drag)
 *   namesShown          the stricter Baskets board rule (Owner Q2 = A): a worker is named only where the site's floor rules name
 *                       workers AND its PERFORMANCE legal gate is open (Statuto dei Lavoratori art. 4); an office user always
 *   HISTORY_WORDS       the words of the acts and of the people a row may name, in English and Italian (the office's languages)
 *
 * Nothing here counts a person's work (Statuto art. 4; Owner answers W1, F2): the history lists acts, never a figure per person.
 * No money.
 */

export const BASKET_TRACK_ACTS = [
  'GIVEN',
  'TAKEN_BACK',
  'PASSED_ON',
  'REMOVED',
  'HELP_TAKEN',
  'TAKEN_OVER',
  'MOVED',
  'SENT_BACK',
  'MOVE_UNDONE',
  'TEAM_GIVEN',
  'TEAM_TAKEN_OFF',
  'STARTED_FOR',
  'DONE_FOR',
] as const
export type BasketTrackAct = (typeof BASKET_TRACK_ACTS)[number]

/** The acts about a whole order and a team (no work order, no basket, no person to or from). */
export const TEAM_ACTS: readonly BasketTrackAct[] = Object.freeze(['TEAM_GIVEN', 'TEAM_TAKEN_OFF'])

/** The acts that hand a basket to a person: a later act may end them (a take back, a pass on, a removal, a take over). */
export const HOLDING_ACTS: readonly BasketTrackAct[] = Object.freeze(['GIVEN', 'PASSED_ON', 'HELP_TAKEN', 'TAKEN_OVER', 'STARTED_FOR'])

/** The acts that end an earlier one (the database's rule for endsId, …_baskets_track_guards). */
export const ENDING_ACTS: readonly BasketTrackAct[] = Object.freeze(['TAKEN_BACK', 'PASSED_ON', 'REMOVED', 'TAKEN_OVER', 'MOVE_UNDONE', 'TEAM_TAKEN_OFF'])

/** The acts that take a basket FROM a person (they end that person's holding act). */
export const FROM_PERSON_ACTS: readonly BasketTrackAct[] = Object.freeze(['TAKEN_BACK', 'PASSED_ON', 'REMOVED', 'TAKEN_OVER'])

/** The records an act writes (the row's sourceType; the database's list). */
export const BASKET_TRACK_SOURCES = ['DispatchAssignment', 'BasketMove', 'OrderTeam', 'OperationScan'] as const
export type BasketTrackSource = (typeof BASKET_TRACK_SOURCES)[number]

/** The longest words a row keeps (the database's rule). */
export const TRACK_REASON_MAX = 500

/** The person's words as a row keeps them: trimmed, 1 to 500 characters, else none. */
export function trackReason(words: string | null | undefined): string | null {
  const trimmed = words?.trim() ?? ''
  return trimmed.length === 0 ? null : trimmed.slice(0, TRACK_REASON_MAX)
}

// ── holderChanges ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One dispatch row of a step as the history reads it: who holds it (null: a station's queue, nobody) and its baskets (none: the whole step). */
export interface HolderRow {
  readonly workerId: string | null
  readonly bundleIds: readonly string[]
}

/** A person who gained or lost a basket (bundleId null: the whole step, a row that names no basket). */
export interface HolderChange {
  readonly act: 'GIVEN' | 'PASSED_ON' | 'REMOVED'
  readonly bundleId: string | null
  readonly toWorkerId: string | null
  readonly fromWorkerId: string | null
}

const WHOLE = '\u0000whole'

function holders(rows: readonly HolderRow[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const row of rows) {
    if (row.workerId === null) continue
    for (const key of row.bundleIds.length === 0 ? [WHOLE] : row.bundleIds) out.set(key, (out.get(key) ?? new Set()).add(row.workerId))
  }
  return out
}

/**
 * Who gained or lost which basket between the rows of one step before and after an act (the office board's drag, which moves rows
 * by a plan): per basket (and the whole step), one person out and one in is PASSED_ON from the one to the other; otherwise each
 * person in is GIVEN and each person out REMOVED. A row of nobody (a station's queue) holds for no person; a change of station alone
 * changes nobody. When some row names baskets, a row of the whole step holds each open basket (`open`) that no row of the same set
 * names ("all the rest", as the board's placements read it): a whole card split in two — the whole row stays, a new row names the
 * baskets that went — passes on only those. In the order of the baskets, the whole step first; people in id order.
 */
export function holderChanges(before: readonly HolderRow[], after: readonly HolderRow[], open: readonly string[] = []): HolderChange[] {
  const named = open.length > 0 && [...before, ...after].some((row) => row.bundleIds.length > 0)
  const spread = (rows: readonly HolderRow[]): readonly HolderRow[] => {
    if (!named) return rows
    const taken = new Set(rows.flatMap((row) => row.bundleIds))
    const rest = open.filter((bundleId) => !taken.has(bundleId))
    return rows.flatMap((row) => (row.bundleIds.length > 0 ? [row] : rest.length > 0 ? [{ ...row, bundleIds: rest }] : []))
  }
  const was = holders(spread(before))
  const now = holders(spread(after))
  const keys = [...new Set([...was.keys(), ...now.keys()])].sort()
  const out: HolderChange[] = []
  for (const key of keys) {
    const bundleId = key === WHOLE ? null : key
    const from = was.get(key) ?? new Set<string>()
    const to = now.get(key) ?? new Set<string>()
    const added = [...to].filter((id) => !from.has(id)).sort()
    const removed = [...from].filter((id) => !to.has(id)).sort()
    if (added.length === 1 && removed.length === 1) {
      out.push({ act: 'PASSED_ON', bundleId, toWorkerId: added[0]!, fromWorkerId: removed[0]! })
      continue
    }
    for (const workerId of added) out.push({ act: 'GIVEN', bundleId, toWorkerId: workerId, fromWorkerId: null })
    for (const workerId of removed) out.push({ act: 'REMOVED', bundleId, toWorkerId: null, fromWorkerId: workerId })
  }
  return out
}

// ── names ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What decides whether a site's history names its workers. */
export interface SiteNaming {
  /** ProductionSettings.scanSubject: WORKER names the worker on the floor's records, STATION the station only. */
  readonly scanSubject: 'WORKER' | 'STATION'
  /** The site's PERFORMANCE legal gate is in force (people/privacy). */
  readonly gateOpen: boolean
}

/**
 * Owner Q2 = A (2026-12-17), the Baskets board's stricter rule (board.ts "Give it to"): a worker is named in the office's history
 * only where the site names workers AND its PERFORMANCE gate is open; else the row says a person is on it, never who, and the person
 * filter is refused for that site.
 */
export const namesShown = (site: SiteNaming): boolean => site.scanSubject === 'WORKER' && site.gateOpen

// ── words ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type HistoryLocale = 'en' | 'it'

/**
 * The words of the history's codes (the export's `words`; the web's page reads the same). `act.<ACT>`, `by.<KIND>`, `hidden` (a
 * person the gate keeps back), `wholeOrder`, `wholeStep`, `readyToShip`, `held` ("Given … → …").
 */
export const HISTORY_WORDS: Readonly<Record<HistoryLocale, Readonly<Record<string, string>>>> = Object.freeze({
  en: Object.freeze({
    'act.GIVEN': 'Given',
    'act.TAKEN_BACK': 'Taken back',
    'act.PASSED_ON': 'Passed on',
    'act.REMOVED': 'Removed',
    'act.HELP_TAKEN': 'Taken to help',
    'act.TAKEN_OVER': 'Taken over',
    'act.MOVED': 'Moved',
    'act.SENT_BACK': 'Sent back',
    'act.MOVE_UNDONE': 'Move undone',
    'act.TEAM_GIVEN': 'Order to a team',
    'act.TEAM_TAKEN_OFF': 'Order off a team',
    'act.STARTED_FOR': 'Started for a person',
    'act.DONE_FOR': 'Done for a person',
    'by.SYSTEM': 'System',
    'by.RULE': 'Rule',
    hidden: 'A person',
    wholeOrder: 'Whole order',
    wholeStep: 'Whole step',
    readyToShip: 'Ready to ship',
    held: 'Held',
  }),
  it: Object.freeze({
    'act.GIVEN': 'Assegnato',
    'act.TAKEN_BACK': 'Ripreso',
    'act.PASSED_ON': 'Passato ad altri',
    'act.REMOVED': 'Tolto',
    'act.HELP_TAKEN': 'Preso per aiutare',
    'act.TAKEN_OVER': 'Rilevato',
    'act.MOVED': 'Spostato',
    'act.SENT_BACK': 'Rimandato indietro',
    'act.MOVE_UNDONE': 'Spostam. annullato',
    'act.TEAM_GIVEN': 'Ordine a una squadra',
    'act.TEAM_TAKEN_OFF': 'Ordine tolto a squadra',
    'act.STARTED_FOR': 'Iniziato per altri',
    'act.DONE_FOR': 'Fatto per altri',
    'by.SYSTEM': 'Sistema',
    'by.RULE': 'Regola',
    hidden: 'Una persona',
    wholeOrder: 'Intero ordine',
    wholeStep: 'Intera fase',
    readyToShip: 'Pronto per la spedizione',
    held: 'Tenuto',
  }),
})
