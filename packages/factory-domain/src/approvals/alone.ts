import type { ApprovalTaskKind } from './rules'

/**
 * "While you are the only person who may say yes, you may say yes to your own ask. It stops by itself when a second person can."
 *
 * The rule of the house is four eyes: nobody approves their own request, whoever they are (./rules.ts isOwnRequest). A company of one
 * person cannot keep it. So a company may switch this on (Company.aloneYesAt; companies.manage, with a fresh code); it is off until then,
 * and with it off everything is refused exactly as the rule says.
 *
 *   alone    no other active person holds the right now for this company: whatever their site or their customers, in the office or on the
 *            floor. One rule, in one place: the database's factory_others_may, asked by the API and by the guards alike. Never told by the
 *            person and never ticked. It ends by itself with the first other person: invited and active, back, or given the right.
 *   said     the record says that one person did both, with these words; it stays true when a second person comes later.
 *   never    what is no yes between two people of the house: the last check and the release of protective clothing, the materials for it, a
 *            time sheet of oneself, label texts and artwork, credit that is held, and what a customer was promised that two people look at.
 */
export const ALONE_WORDS = Object.freeze({
  /** The sentence beside the switch. */
  rule: Object.freeze({
    en: 'While you are the only person who may say yes, you may say yes to your own ask. It stops by itself when a second person can.',
    it: 'Finché sei l’unica persona che può dire sì, puoi dire sì alla tua stessa richiesta. Finisce da solo quando può farlo una seconda persona.',
  }),
  record: Object.freeze({ en: 'Asked and approved by the same person: nobody else in the company could.', it: 'Chiesto e approvato dalla stessa persona: nell’azienda nessun altro poteva.' }),
  made: Object.freeze({ en: 'Made and checked by the same person: nobody else in the company could.', it: 'Fatto e controllato dalla stessa persona: nell’azienda nessun altro poteva.' }),
})


/**
 * What the switch opens, as the card says it before the press. The list may grow, and the Owner's yes is always to what is really there: `list` is
 * the number of the list a door came with, the company keeps the number it said yes to (Company.aloneYesList), and a door of a later list stays
 * shut until the Owner said yes to that list too. The order is the card's.
 */
export const ALONE_DOORS = Object.freeze({
  REQUESTS: 1,
  SUPPLIER_INVOICES: 1,
  PAYMENT_LISTS: 1,
  LAST_CHECK: 1,
  HOLDS: 1,
  FIRST_PIECE: 1,
  CUT_ANYWAY: 1,
  OWN_WORKER: 1,
  QUOTES: 2,
  COUNTS: 2,
  CORRECTIONS: 2,
  SUBSTITUTIONS: 2,
  BANK_ACCOUNTS: 2,
  VERSIONS: 2,
  MEASURES: 2,
  LOST_TIME: 2,
  AMENDMENTS: 2,
  NONCONFORMITIES: 2,
  LOTS: 2,
  PROMISES: 2,
  CUSTOMERS_YES: 2,
} as const)
export type AloneDoor = keyof typeof ALONE_DOORS

/** The requests a person alone may say yes to, and the door each stands behind. The database's guard of the requests reads the same list. */
export const ALONE_KINDS = Object.freeze({
  PURCHASE_ORDER: 'REQUESTS',
  PURCHASE_ORDER_CHANGE: 'REQUESTS',
  PURCHASE_REQUEST: 'REQUESTS',
  SALES_ORDER: 'REQUESTS',
  SALES_ORDER_CHANGE: 'REQUESTS',
  PRICE_CHANGE: 'REQUESTS',
  COST_SHEET: 'REQUESTS',
  COUNT_VARIANCE: 'COUNTS',
  STOCK_ADJUSTMENT: 'COUNTS',
  RECEIPT_OVER_TOLERANCE: 'COUNTS',
  MATERIAL_SUBSTITUTION: 'SUBSTITUTIONS',
  SUPPLIER_BANK_CHANGE: 'BANK_ACCOUNTS',
} as const satisfies Partial<Readonly<Record<ApprovalTaskKind, AloneDoor>>>)
/** `list`: the list of doors the company said yes to. */
export const mayBeAlone = (kind: string, list: number = ALONE_LIST): boolean => {
  const door = (ALONE_KINDS as Readonly<Record<string, AloneDoor | undefined>>)[kind]
  return door !== undefined && ALONE_DOORS[door] <= list
}
/**
 * The rights whose page asks "may I decide my own here, or switch on that I may?" (GET …/alone/mine), for its record does not say it. `also`:
 * another right that opens the same act; then they are alone for both.
 */
export const ALONE_RIGHTS = Object.freeze({
  'production.scrap.approve': Object.freeze({ door: 'CORRECTIONS', also: [] }),
  'production.scan.correct': Object.freeze({ door: 'CORRECTIONS', also: ['floor.lead'] }),
  'production.scrap.overLimit': Object.freeze({ door: 'CORRECTIONS', also: ['floor.lead'] }),
  'production.offstandard.approve': Object.freeze({ door: 'LOST_TIME', also: ['floor.lead'] }),
  'production.instructions.approve': Object.freeze({ door: 'VERSIONS', also: [] }),
  'product.smv.approve': Object.freeze({ door: 'VERSIONS', also: [] }),
  'quality.plans.approve': Object.freeze({ door: 'VERSIONS', also: [] }),
  'quality.ncr.approve': Object.freeze({ door: 'NONCONFORMITIES', also: [] }),
  'quality.amendments.sign': Object.freeze({ door: 'AMENDMENTS', also: [] }),
  'sales.mtm.review': Object.freeze({ door: 'MEASURES', also: [] }),
  'purchasing.bank.callBack': Object.freeze({ door: 'BANK_ACCOUNTS', also: ['purchasing.bank.verify'] }),
  'orders.manage': Object.freeze({ door: 'PROMISES', also: [] }),
} as const satisfies Readonly<Record<string, { readonly door: AloneDoor; readonly also: readonly string[] }>>)
export type AloneRight = keyof typeof ALONE_RIGHTS

/** The newest list. */
export const ALONE_LIST: number = Math.max(...Object.values(ALONE_DOORS))
/** The doors of a list, and of the ones before it. */
export const doorsUpTo = (list: number): AloneDoor[] => (Object.keys(ALONE_DOORS) as AloneDoor[]).filter((door) => ALONE_DOORS[door] <= list)
/** The doors that came after the list a company said yes to. */
export const doorsAfter = (list: number): AloneDoor[] => (Object.keys(ALONE_DOORS) as AloneDoor[]).filter((door) => ALONE_DOORS[door] > list)

/** What the server read for one person, one right and one company. */
export interface AloneFacts {
  /** The company switched it on, with a list that has this door. */
  readonly on: boolean
  /** Another active person holds the right now. */
  readonly others: boolean
}
/** Two names of one person as people write them: capitals and spaces say nothing. The database's factory_same_name compares the same. */
export const sameName = (a: string, b: string): boolean => {
  const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()
  return plain(a) === plain(b)
}

export const mayAlone = (facts: AloneFacts): boolean => facts.on && !facts.others
