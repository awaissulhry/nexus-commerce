import type { ByCustomer, ExtraRight, Given, PersonAnswer } from './api'
import { RIGHTS_OF_WORK, type CustomerWork } from '@nexus/factory-domain/people/by-customer/rules'
import { PEOPLE_BY_CUSTOMER_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import { readTerm, rowTest } from '@nexus/factory-domain/views/filters/spec'
import { valuesIn } from '../../../list-frame/filters/model'

/**
 * owb-of4 step 3 — People by customer (design § 5f, § 5h, round 36), pure: who works for which customer (a tick per person and
 * customer), each person's extra rights (Allow production · Pack and send · Print and start), and the bulk acts over the selected
 * people: Give to every customer runs at once; Take out for every customer… asks first (round 36). The customer reads the name of a
 * factory person only when the person is given to it; floor people are not here.
 */

export const NS = 'people-by-customer'

/** The right the page's one read needs (`GET /people/by-customer`: the API manifest's roles.assign — the owner and an admin). */
export const BY_CUSTOMER_RIGHT = 'roles.assign'

/**
 * gh-b-12 (glitch hunt 2026-12-07, wave 3, the page sweep): read the page, or (without roles.assign) show its refusal ("Only the owner
 * and an admin change this.") at once and ask nothing — before, the read went out and came back 403.
 */
export function byCustomerReads(permissions: readonly string[]): 'read' | 'held' {
  return permissions.includes(BY_CUSTOMER_RIGHT) ? 'read' : 'held'
}

export const givenKey = (partyId: string, userId: string): string => `${partyId}:${userId}`

/** The ticks as a set (`<partyId>:<userId>`). */
export const givenSetOf = (given: readonly Given[]): ReadonlySet<string> => new Set(given.map((row) => givenKey(row.partyId, row.userId)))

/**
 * A tick's answer put into the read: given — the pair's row as the answer names it (who gave it, since when); taken out — the pair's
 * row leaves the list (the server ended it: `endedAt`, never a delete). The intent decides, so an ended row the answer may still name
 * never shows as given.
 */
export function withTick(read: ByCustomer, partyId: string, userId: string, isGiven: boolean, answer: readonly Given[]): ByCustomer {
  const others = read.given.filter((row) => !(row.partyId === partyId && row.userId === userId))
  if (!isGiven) return { ...read, given: others }
  const row = answer.find((entry) => entry.partyId === partyId && entry.userId === userId)
  return { ...read, given: row ? [...others, row] : others }
}

/**
 * Give to / take out for every customer, put into the read: given — the person keeps the rows it had (every customer skips the ones
 * already given) and gains the answer's new ones; taken out — the person has none left.
 */
export function withEvery(read: ByCustomer, userId: string, isGiven: boolean, answer: readonly Given[]): ByCustomer {
  if (!isGiven) return { ...read, given: read.given.filter((row) => row.userId !== userId) }
  const known = givenSetOf(read.given)
  return { ...read, given: [...read.given, ...answer.filter((row) => row.userId === userId && !known.has(givenKey(row.partyId, row.userId)))] }
}

/** An extra right's answer put into the read. */
export function withExtra(read: ByCustomer, answer: PersonAnswer): ByCustomer {
  return { ...read, people: read.people.map((person) => (person.userId === answer.person.userId ? { ...person, extra: answer.person.extra } : person)) }
}

/** N33: what the filter bar leaves: the people (rows) and the customers (columns). "Works for nobody" counts every customer, not only the columns shown. */
export function shownUnder(read: ByCustomer, term: string): Pick<ByCustomer, 'people' | 'customers'> {
  const picked = valuesIn(PEOPLE_BY_CUSTOMER_FILTERS, term, 'customer')
  const busy = new Set(read.given.map((row) => row.userId))
  type Person = ByCustomer['people'][number]
  const passes = rowTest<typeof PEOPLE_BY_CUSTOMER_FILTERS, Person>(
    PEOPLE_BY_CUSTOMER_FILTERS,
    readTerm(PEOPLE_BY_CUSTOMER_FILTERS, term, () => true).asks,
    { customer: () => picked, work: (person) => person.kind ?? 'OTHER', nobody: (person) => (busy.has(person.userId) ? 'no' : 'yes') },
    '',
  )
  return { people: read.people.filter(passes), customers: picked.length > 0 ? read.customers.filter((customer) => picked.includes(customer.partyId)) : read.customers }
}

/** A tick's next value (what PUT sends): the opposite of now. */
export const nextGiven = (given: ReadonlySet<string>, partyId: string, userId: string): boolean => !given.has(givenKey(partyId, userId))

export const hasExtra = (person: { readonly extra: readonly ExtraRight[] }, right: ExtraRight): boolean => person.extra.includes(right)

/** The bulk acts: Give to every customer runs at once; Take out for every customer… asks first (it ends every given row of them). */
export type BulkStep = { readonly kind: 'run'; readonly given: boolean; readonly userIds: readonly string[] } | { readonly kind: 'ask'; readonly userIds: readonly string[]; readonly rows: number } | { readonly kind: 'none' }

export function bulkStepOf(act: 'give' | 'takeOut', userIds: readonly string[], given: readonly Given[], mayWrite: boolean): BulkStep {
  if (!mayWrite || userIds.length === 0) return { kind: 'none' }
  if (act === 'give') return { kind: 'run', given: true, userIds }
  return { kind: 'ask', userIds, rows: given.filter((row) => userIds.includes(row.userId)).length }
}

/** The customers a person works for, as chips on the phone's card (by the customers' order). */
export function customersOfPerson(read: Pick<ByCustomer, 'customers' | 'given'>, userId: string): ByCustomer['customers'] {
  const set = givenSetOf(read.given)
  return read.customers.filter((customer) => set.has(givenKey(customer.partyId, userId)))
}

/**
 * owb-of-lm1 (LOOK MATCH, prototype peoplePage): what a person may do now, in one line — production and the print first ("Sees no
 * production. Cannot print and start the work."), then the shipments when given ("Plans shipments, and also packs and sends them.").
 */
export function rightsLineOf(person: { readonly extra: readonly ExtraRight[]; readonly kind?: CustomerWork | null }, t: (key: string) => string): string {
  const production = hasExtra(person, 'ALLOW_PRODUCTION') ? t('rights.line.production') : t('rights.line.noProduction')
  const print = hasExtra(person, 'PRINT_AND_START') ? t('rights.line.print') : t('rights.line.noPrint')
  // owr-s2-10 (M-20; prototype chat.js peoplePage): sales reads only its shipments' line; a designer its production and print
  if (person.kind === 'SALES') return hasExtra(person, 'PACK_AND_SEND') ? t('rights.line.pack') : t('rights.line.noPack')
  if (person.kind === 'DESIGNER') return [production, print].join(' ')
  return [production, print, ...(hasExtra(person, 'PACK_AND_SEND') ? [t('rights.line.pack')] : [])].join(' ')
}

/**
 * owr-s2-10 (M-20; prototype chat.js peoplePage "Extra rights — your yes for one person"): the people who get a row — the ones whose work
 * serves customers — and their ONE button: the work's rights together (a designer: production AND the print; sales: pack and send).
 * `on`: every right of the work is held; a press gives them all (or takes them all back).
 */
export function workRightOf(person: { readonly extra: readonly ExtraRight[]; readonly kind?: CustomerWork | null }): { readonly kind: CustomerWork; readonly rights: readonly ExtraRight[]; readonly on: boolean } | null {
  if (!person.kind) return null
  const rights = RIGHTS_OF_WORK[person.kind]
  return { kind: person.kind, rights, on: rights.every((right) => hasExtra(person, right)) }
}

// ---- owr-s2-10b step 4 (M-20 leftover; prototype chat.js peoplePage: the black role chips, the customers' round letters) ----------------

/** The role chip's words: the work (Sales · Designer) of a person given to customers, else the role's own words. */
export function roleChipOf(person: { readonly kind?: 'SALES' | 'DESIGNER' | null; readonly roleWords: string }, t: (key: string) => string): string {
  return person.kind ? t(`role.${person.kind}`) : person.roleWords
}

/** A customer column head's round letter: the first letter of its name, in capitals ("·" for a name with no letter). */
export function customerLetterOf(name: string): string {
  const letter = [...name.trim()].find((char) => /\p{L}|\p{N}/u.test(char))
  return letter ? letter.toLocaleUpperCase() : '·'
}

/** What stands beside the words in a customer's head: the round letter, the gaps and the air of the cell. */
const HEAD_BESIDE = 48
/** One bold letter of a head, a little more than the mean of the long words (6.4 px). */
const HEAD_LETTER = 6.6

/** The least width of a customer's column: its longest word stands whole, so no name is broken in the middle of a word. */
export function customerWidthOf(name: string): number {
  const word = Math.max(0, ...name.split(/[\s-]+/).map((part) => part.length))
  return Math.min(230, Math.max(140, Math.ceil(word * HEAD_LETTER) + HEAD_BESIDE))
}

/** How many lines a customer's name takes in its head at the least width of its column. */
export function headLinesOf(name: string): number {
  const letters = Math.floor((customerWidthOf(name) - HEAD_BESIDE) / HEAD_LETTER)
  let lines = 1
  let used = 0
  for (const word of name.split(/\s+/)) {
    if (used > 0 && used + 1 + word.length > letters) {
      lines += 1
      used = word.length
    } else used += (used > 0 ? 1 : 0) + word.length
  }
  return lines
}

/** The height of the heads: two lines of a name, or three when one of the names needs them (on a phone always: a very long word is broken there). */
export const headHeightOf = (names: readonly string[], phone: boolean): number => (phone || names.some((name) => headLinesOf(name) > 2) ? 54 : 40)
