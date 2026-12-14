/**
 * `StageBar`'s words (Outbound visual pass D2). English by default; a host passes the words it translates. Counts come
 * in already written by the part's `format`.
 */
export interface StageBarLabels {
  /** Every part is 0 (share): one line instead of a row of zeros. */
  empty: string
  /** A count still being read. */
  loading: string
  /** A count that could not be read: never 0. */
  unknown: string
  /** A share chip's name: "Overdue: 2 orders, 17 %". `noun` is the host's (may be empty). */
  chip: (label: string, value: string, pct: number, noun: string) => string
  /** Why a part with nothing is held, when the segment brings no `heldReason`: "Nothing in Later". */
  held: (label: string) => string
  /** Meter: the part left to fill ("2 open"). */
  rest: string
  /** Meter: the end ("of 7"). */
  of: (max: string) => string
  /** Meter, over max: "3.4 over 23". */
  over: (by: string, max: string) => string
  /** Flow: the late count beside a node's number ("2 late"). */
  late: (n: string) => string
  /** Flow: a node's name: "Queue: 16, 2 late, 2 orders · 1 parcel". */
  node: (label: string, value: string, late: string | null, sub: string | null) => string
  /** Flow: a node still being read. */
  nodeLoading: string
  /** Flow: a node not read ("not read, Nexus answered 503"). */
  nodeUnknown: (why: string | null) => string
}

export const STAGE_BAR_LABELS: StageBarLabels = {
  empty: 'Nothing to show',
  loading: '…',
  unknown: '—',
  chip: (label, value, pct, noun) => `${label}: ${value}${noun ? ` ${noun}` : ''}, ${pct} %`,
  held: (label) => `Nothing in ${label}`,
  rest: 'open',
  of: (max) => `of ${max}`,
  over: (by, max) => `${by} over ${max}`,
  late: (n) => `${n} late`,
  node: (label, value, late, sub) => `${label}: ${value}${late ? `, ${late}` : ''}${sub ? `, ${sub}` : ''}`,
  nodeLoading: 'loading',
  nodeUnknown: (why) => `not read${why ? `, ${why}` : ''}`,
}
