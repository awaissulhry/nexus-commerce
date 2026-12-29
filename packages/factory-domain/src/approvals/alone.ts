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
 *   never    what is no yes between two people of the house: the last check and the release of protective clothing, materials for it, a
 *            supplier's new bank account, credit that is held, and what a customer was promised that two people look at.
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

/** The requests a person alone may say yes to. The database's guard of the requests reads the same list. */
export const ALONE_KINDS = ['PURCHASE_ORDER', 'PURCHASE_ORDER_CHANGE', 'PURCHASE_REQUEST', 'SALES_ORDER', 'SALES_ORDER_CHANGE', 'PRICE_CHANGE', 'COST_SHEET'] as const satisfies readonly ApprovalTaskKind[]
export const mayBeAlone = (kind: string): boolean => (ALONE_KINDS as readonly string[]).includes(kind)

/** What the server read for one person, one right and one company. */
export interface AloneFacts {
  /** The company switched it on. */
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
