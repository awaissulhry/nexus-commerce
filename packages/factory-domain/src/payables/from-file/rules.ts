/** What a file of a supplier's e-invoice is, once it was opened: one list for the server that says it and the page that has the words. */

export const FILE_STATES = [
  /** It can come in. */
  'READY',
  /** It comes in with a new supplier. */
  'NEW',
  /** Just taken. */
  'IN',
  /** Here already. */
  'HERE',
  /** A paper of the tax office about an invoice: nothing to take. */
  'NOTICE',
  'NO',
] as const
export type FileState = (typeof FILE_STATES)[number]

/** Why a file cannot be read as an invoice. */
export const NOT_READ = ['PDF', 'NOT_AN_INVOICE', 'NOTICE', 'BROKEN', 'TOO_LARGE', 'TOO_MANY', 'EMPTY_ZIP'] as const
export type NotRead = (typeof NOT_READ)[number]
/** Why an invoice stays out. A reason that is none of these is said in general words. */
export const STAYS_OUT = [
  'OURS', 'OTHER_ADDRESSEE', 'SELF_INVOICE', 'NEGATIVE', 'TOO_MANY_LINES', 'FUTURE', 'SAME_TWICE', 'NOT_YOURS', 'TWO_SUPPLIERS', 'KNOWN_CLOSED', 'NO_NAME', 'TAX_NUMBERS', 'NEW_NOT_YOU', 'SOFT_LOCKED', 'PERIOD_LOCKED',
  // The same number and day are here already, and say something else (./same).
  'OTHER_SUM', 'OTHER_ACCOUNT',
  // Meanwhile somebody made a supplier who may be the sender: it is asked first.
  'MAYBE_OURS',
  // It is ours, and it belongs to every company: who may change it for every company says yes.
  'OURS_NOT_YOU',
] as const
export type StaysOut = (typeof STAYS_OUT)[number]
