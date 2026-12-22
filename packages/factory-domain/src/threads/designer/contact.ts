import { can, type Actor, type Permission, type ScopedRecord } from '../../core/permissions'
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '../../sales/orders/permissions'

/**
 * THE ONE rule of the wall between the factory's designers and its customers: a designer works for the office, and reaches a customer
 * only through it, on this platform, with the office reading along. Pure: apps/factory-api asks it at every read and write that could
 * carry a word from one to the other (platform/threads/records.ts mayOnThread, readsCustomerWords, mayTellCustomer).
 *
 *   who       a factory designer = an office person who reads the orders of this place only while on them (orders.view.own without
 *             orders.view over it: the rule of brand-privacy/rules.ts). A customer's own designer is a person of the customer (a portal
 *             login): never this rule. Everybody else of the office: not this rule.
 *   start     nothing opens by itself: a designer named for a customer, put on an order or in a group stands at NONE.
 *   steps     the office opens a contact, for one order or for all of the customer's, until an end: PASS (what goes between them waits for one
 *             press of the office: ./passes.ts) or WRITE (in the order's own chat, by name, with the office reading along). What follows is
 *             NONE and PASS; WRITE opens the reads and writes of that chat, and nothing else.
 *   reads     the office's words of a conversation (its notes, the floor's), the quiet lines (facts of the order the designer works on,
 *             never one that repeats what the customer typed)
 *             and what the designer wrote. Never a word the customer and the office share with each other.
 *   writes    office notes. Nothing the customer reads, by any door: a message, a voice note, a file, an approval, a mail, a link.
 *   design    a finished design goes to the office; the office sends it, and the customer's "change it" comes back to the office (seesDesignAnswer)
 *   general   the customer's general conversation (a Party's thread) is closed: it names no order, so nobody gave it to the designer.
 *   never     an e-mail address, a phone number or a link of a customer's person, whatever the step.
 */

/** NONE: no contact · PASS: the office passes each word on · WRITE: writes in the order's conversation, the office reads along. */
export const CONTACT_STEPS = ['NONE', 'PASS', 'WRITE'] as const
export type ContactStep = (typeof CONTACT_STEPS)[number]
export const isContactStep = (value: unknown): value is ContactStep => (CONTACT_STEPS as readonly unknown[]).includes(value)

/** The conversations a step can open: an order's (and the sent order it came from). Never a group, a general one, a sample or a project. */
export const CONTACT_RECORDS = ['SalesOrder', 'PortalOrderRequest'] as const
export const isContactRecord = (recordType: string | null | undefined): recordType is (typeof CONTACT_RECORDS)[number] => (CONTACT_RECORDS as readonly unknown[]).includes(recordType)

/** Quiet lines that repeat words the customer typed (what it asks for, and why): its words, not a fact of the order. */
export const CUSTOMER_WORDS_LINES = ['quiet.fileAskedAgain'] as const

/**
 * The step the office gave this person with this customer on this order: the contact of the order itself, else the one for all orders, else
 * none. Fails closed: no person, no customer or no order named is NONE, but for a contact on all of the customer's orders.
 */
export function contactStepFor(actor: Pick<Actor, 'contacts'>, partyId: string | null | undefined, recordId: string | null | undefined): ContactStep {
  const own = (actor.contacts ?? []).filter((contact) => contact.partyId === partyId)
  const here = recordId ? own.find((contact) => contact.records?.includes(recordId)) : undefined
  return (here ?? own.find((contact) => contact.records === null))?.step ?? 'NONE'
}

/** Until when a contact stands: the design of its order is approved, a day (its last), or no end. */
export const CONTACT_UNTILS = ['DESIGN_APPROVED', 'DAY', 'NO_END'] as const
export type ContactUntil = (typeof CONTACT_UNTILS)[number]

export interface ContactChoice {
  readonly step: ContactStep
  /** For all orders of the customer (else for one order). */
  readonly all: boolean
  readonly until: ContactUntil
  readonly untilDay: string | null
}

/** Why a choice cannot be kept, by field; an empty list: it can. `today`: the factory's own day. */
export function contactChoiceProblems(choice: ContactChoice, today: string): { readonly path: string; readonly message: string; readonly words: ContactWords }[] {
  const problem = (path: string, words: ContactWords) => ({ path, message: words.en, words })
  if (choice.step === 'NONE') return []
  if (choice.until === 'DESIGN_APPROVED' && choice.all) return [problem('body/until', { en: 'For all orders, pick a last day or no end.', it: 'Per tutti gli ordini scegli un ultimo giorno o nessuna fine.' })]
  if (choice.until !== 'DAY') return choice.untilDay === null ? [] : [problem('body/untilDay', { en: 'A day goes only with “a day”.', it: 'Il giorno va solo con “un giorno”.' })]
  if (choice.untilDay === null) return [problem('body/untilDay', { en: 'Pick the last day.', it: 'Scegli l’ultimo giorno.' })]
  return choice.untilDay < today ? [problem('body/untilDay', { en: 'The last day is over: pick another one.', it: 'L’ultimo giorno è passato: scegline un altro.' })] : []
}

/** The record type of a customer's general conversation. */
export const GENERAL_RECORD = 'Party'

/** Whether this office person is a factory designer here (see the head). */
export const isFactoryDesigner = (actor: Actor, at: ScopedRecord): boolean => actor.audience === 'office' && can(actor, ORDERS_VIEW_OWN, at) && !can(actor, ORDERS_VIEW, at)

/** Some grant of theirs makes them a designer somewhere: a read that costs a query asks this first. */
export const designsSomewhere = (actor: Pick<Actor, 'audience' | 'grants'>): boolean =>
  actor.audience === 'office' && actor.grants.some((grant) => grant.permissions.includes(ORDERS_VIEW_OWN) && !grant.permissions.includes(ORDERS_VIEW))

/** A conversation right on a conversation that is closed to this person (the customer's general one, for a designer): no. */
export const closedToDesigner = (actor: Actor, permission: Permission, recordType: string | null | undefined, at: ScopedRecord): boolean =>
  recordType === GENERAL_RECORD && permission.startsWith('threads.') && isFactoryDesigner(actor, at)

/** Whether this person reads the words the customer and the office share on this record. `step`: the contact the office gave them here. */
export const readsCustomerWords = (actor: Actor, recordType: string | null | undefined, at: ScopedRecord, step: ContactStep = 'NONE'): boolean =>
  !isFactoryDesigner(actor, at) || (step === 'WRITE' && isContactRecord(recordType))

/** Whether what this person sends reaches the customer by itself (else the office sends it). */
export const tellsCustomer = (actor: Actor, recordType: string | null | undefined, at: ScopedRecord, step: ContactStep = 'NONE'): boolean => readsCustomerWords(actor, recordType, at, step)

/**
 * What a customer asks to change on a design (its answer to an approval) is a word of theirs: it goes to the person of the office who looks
 * after them, never straight to the designer. A designer who does not read the customer's words learns of it when the office passes it on.
 */
const CHANGE_ANSWERS: ReadonlySet<string> = new Set(['REFUSED', 'APPROVED_WITH_CHANGES'])
export const seesDesignAnswer = (status: string, reader: { readonly words: boolean; readonly passed?: boolean }): boolean => reader.words || reader.passed === true || !CHANGE_ANSWERS.has(status)

/** Whether a customer's people may know this factory person by name: not a designer, or one the office lets write to them. */
export const knownToCustomer = (person: { readonly designer: boolean; readonly step?: ContactStep }): boolean => !person.designer || person.step === 'WRITE'

export interface ContactWords {
  readonly it: string
  readonly en: string
}

/** The refusals, as the designer reads them. They name no customer. */
export const CONTACT_WORDS = Object.freeze({
  ONLY_OFFICE: { it: 'Solo l’ufficio scrive al cliente. Scrivi una nota: l’ufficio la legge e decide.', en: 'Only the office writes to the customer. Write a note: the office reads it and decides.' },
  ONLY_OFFICE_SHARES: { it: 'Solo l’ufficio mostra un file al cliente. Aggiungilo all’ordine: l’ufficio lo legge e lo manda.', en: 'Only the office shows a file to the customer. Add it to the order: the office looks and sends it.' },
  NOT_PASSED: { it: 'L’ufficio non ha aperto il contatto: chiedi di scrivere al cliente.', en: 'The office opened no contact: ask to write to the customer.' },
  ONLY_OFFICE_ASKS: { it: 'Solo l’ufficio chiede al cliente. Scrivi una nota: l’ufficio la legge e chiede.', en: 'Only the office asks the customer. Write a note: the office reads it and asks.' },
} satisfies Record<string, ContactWords>)
export type ContactWord = keyof typeof CONTACT_WORDS
