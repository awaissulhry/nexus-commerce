import { said, inWords, type Issue } from '../core/errors'
import type { BusinessDate } from '../core/time'
import { needsCustomer } from './proposals'
import { OFFER_ANSWERS, PACKAGE_LIMITS, pieceKey, sendsNow, waitsFor, type LineAnswer, type LineOffer, type OfferAnswer, type PackageCourier, type PackageLineFacts, type PackagePayer, type PieceShare, type WhenNotReady } from './rules'

/**
 * The factory's answer to a package: what it changes, whether the customer must say yes to it, and what the customer then picks. A change never becomes true without that yes, except: the same piece of another order (never asked), and waiting or leaving a
 * piece out for a customer who chose just that or is only told. Another piece, another courier, another address and a transport price
 * the customer has not seen always ask. A price that goes up without the yes is refused for everybody. Pure.
 */

/** Another way offered for the missing pieces, as it is sent. */
export type OfferInput = Omit<LineOffer, 'id'>

/** The answer to one line, as the office (or the packing bench) sends it. */
export interface LineAnswerInput {
  readonly lineId: string
  readonly answer: LineAnswer
  readonly keeps: number
  readonly instead: PieceShare | null
  readonly waitUntil: BusinessDate | null
  /** The other ways the customer may pick; left out: all the app proposes, when the customer is asked at all. An empty list: none. */
  readonly offers?: readonly OfferInput[] | undefined
}

/** Two ways are the same one when the customer would read the same. */
export const sameWay = (a: Pick<OfferInput, 'answer' | 'instead'>, b: Pick<OfferInput, 'answer' | 'instead'>): boolean =>
  a.answer === b.answer && (a.instead ? pieceKey(a.instead) : '') === (b.instead ? pieceKey(b.instead) : '')

/** Whether an answer is well made for its line (empty: it is). Which piece may stand in is the API's to check: only the customer's own. */
export function lineAnswerProblems(line: Pick<PackageLineFacts, 'quantity' | 'place'>, answer: LineAnswerInput, at: string): Issue[] {
  const problems: Issue[] = []
  const push = (field: string, message: string) => problems.push({ path: `${at}/${field}`, message })
  const whole = (value: number) => Number.isSafeInteger(value) && value >= 0
  if (!whole(answer.keeps) || answer.keeps > line.quantity) push('keeps', said(`From 0 to ${line.quantity} of the asked pieces go now.`, `Ora vanno da 0 a ${line.quantity} dei capi chiesti.`))
  if (line.place === 'OUR_WAREHOUSE' && answer.answer !== 'KEEP' && answer.answer !== 'LEFT_OUT') push('answer', said('Goods in our warehouse go on as they were asked, or not at all.', 'La merce nel nostro magazzino va avanti come è stata chiesta, oppure resta.'))
  if (line.place === 'OUR_WAREHOUSE' && answer.answer === 'LEFT_OUT' && answer.keeps !== 0) push('keeps', said('What was asked from our warehouse goes all together, or not at all.', 'Quello che è stato chiesto dal nostro magazzino va tutto insieme, oppure resta.'))
  const replaces = answer.answer === 'SAME_PIECE' || answer.answer === 'REPLACED'
  if (answer.answer === 'KEEP' && answer.keeps !== line.quantity) push('keeps', said('The asked pieces all go: this is no change.', 'Vanno tutti i capi chiesti: non è un cambiamento.'))
  if (answer.answer !== 'KEEP' && answer.keeps >= line.quantity) push('keeps', said('All asked pieces go: nothing is missing.', 'Vanno tutti i capi chiesti: non manca nulla.'))
  if (replaces !== (answer.instead !== null)) push('instead', replaces ? said('Say which piece goes instead.', 'Indica quale capo va al suo posto.') : said('A piece goes instead only of a missing one.', 'Un capo va al posto di un altro solo se quello manca.'))
  if (answer.instead && (!Number.isSafeInteger(answer.instead.quantity) || answer.instead.quantity < 1 || answer.instead.quantity > line.quantity - answer.keeps)) push('instead/quantity', said(`From 1 to ${line.quantity - answer.keeps} pieces go instead.`, `Al loro posto vanno da 1 a ${line.quantity - answer.keeps} capi.`))
  if (answer.waitUntil !== null && answer.answer !== 'WAIT_UNTIL') push('waitUntil', said('A day to wait for goes with waiting only.', 'Un giorno da aspettare c’è solo quando si aspetta.'))
  const offers = answer.offers ?? []
  if (offers.length > 0 && !(OFFER_ANSWERS as readonly string[]).includes(answer.answer)) push('offers', said('Nothing is asked here: there is nothing to pick.', 'Qui non si chiede nulla: non c’è nulla da scegliere.'))
  if (offers.length > PACKAGE_LIMITS.offers) push('offers', said(`At most ${PACKAGE_LIMITS.offers} other ways.`, `Al massimo ${PACKAGE_LIMITS.offers} altri modi.`))
  offers.forEach((offer, index) => {
    const lacking = line.quantity - answer.keeps
    if ((offer.answer === 'REPLACED') !== (offer.instead !== null)) push(`offers/${index}/instead`, offer.answer === 'REPLACED' ? said('Say which piece goes instead.', 'Indica quale capo va al suo posto.') : said('A piece goes instead only of a missing one.', 'Un capo va al posto di un altro solo se quello manca.'))
    if (offer.instead && (!Number.isSafeInteger(offer.instead.quantity) || offer.instead.quantity < 1 || offer.instead.quantity > lacking)) push(`offers/${index}/instead/quantity`, said(`From 1 to ${lacking} pieces go instead.`, `Al loro posto vanno da 1 a ${lacking} capi.`))
    if (offer.waitUntil !== null && offer.answer !== 'WAIT_UNTIL') push(`offers/${index}/waitUntil`, said('A day to wait for goes with waiting only.', 'Un giorno da aspettare c’è solo quando si aspetta.'))
    if (sameWay(offer, answer as OfferInput) || offers.slice(0, index).some((other) => sameWay(other, offer))) push(`offers/${index}`, said('This way is offered already.', 'Questo modo è già proposto.'))
  })
  return problems
}

/** What the factory changes beside the pieces. */
export interface HeaderNow {
  readonly courier: PackageCourier
  readonly courierName: string | null
  readonly payer: PackagePayer
  /** Minor units; null: none known. */
  readonly transportPrice: number | null
  readonly wantedOn: BusinessDate | null
  readonly leavesOn: BusinessDate | null
  /** The address in one line (compared, never stored). */
  readonly address: string
}

export type ChangeItem =
  | { readonly kind: 'LINE'; readonly lineId: string; readonly answer: Exclude<LineAnswer, 'KEEP'>; readonly asks: boolean }
  | { readonly kind: 'COURIER' | 'DAY' | 'PRICE' | 'ADDRESS'; readonly asks: boolean }

/**
 * Everything an answer changes, each with whether it asks the customer. `asked`: what the customer agreed to last (its ask, or its yes);
 * `answer`: how the package stands with the answer in it.
 */
export function changesOf(
  asked: HeaderNow,
  answer: HeaderNow,
  lines: readonly (Pick<PackageLineFacts, 'id' | 'answer'> & { readonly offers: readonly unknown[] })[],
  facts: { readonly whenNotReady: WhenNotReady; readonly justTell: boolean },
): ChangeItem[] {
  const out: ChangeItem[] = []
  for (const line of lines) if (line.answer !== null && line.answer !== 'KEEP') out.push({ kind: 'LINE', lineId: line.id, answer: line.answer, asks: line.offers.length > 0 || needsCustomer(line.answer, facts) })
  // "The factory picks" leaves the courier to us: naming one is no change of what was asked.
  if (asked.courier !== answer.courier || (asked.courierName ?? '') !== (answer.courierName ?? '')) out.push({ kind: 'COURIER', asks: asked.courier !== 'FACTORY_PICKS' })
  // Leaving later than wanted is waiting; "as soon as it can" and an earlier day are no change.
  if (asked.wantedOn !== null && answer.leavesOn !== null && answer.leavesOn > asked.wantedOn) out.push({ kind: 'DAY', asks: needsCustomer('WAIT_UNTIL', facts) })
  if (priceAsks(asked, answer)) out.push({ kind: 'PRICE', asks: true })
  if (asked.address !== answer.address) out.push({ kind: 'ADDRESS', asks: true })
  return out
}

/** The customer pays more than it was shown, or pays a price it was not shown yet: always its yes. Less, or nothing: only told. */
export function priceAsks(asked: Pick<HeaderNow, 'payer' | 'transportPrice'>, answer: Pick<HeaderNow, 'payer' | 'transportPrice'>): boolean {
  if (answer.payer === 'CUSTOMER_ACCOUNT') return asked.payer !== 'CUSTOMER_ACCOUNT'
  if (answer.payer !== 'CUSTOMER') return false
  const now = answer.transportPrice ?? 0
  if (now === 0) return false
  return asked.payer !== 'CUSTOMER' || asked.transportPrice === null || now > asked.transportPrice
}

export const asksCustomer = (changes: readonly ChangeItem[]): boolean => changes.some((change) => change.asks)

// ---- the customer's answer --------------------------------------------------------------------------------------------------------------

/** What the customer picked for a line: one of the ways it was offered. A line it says nothing of takes the first one. */
export interface CustomerPick {
  readonly lineId: string
  readonly offerId: string
}

/** Every way offered for a line, the first one first; it carries the line's own id. Nothing is offered where nothing is asked. */
export function waysOf(line: PackageLineFacts): LineOffer[] {
  if (line.answer === null || !(OFFER_ANSWERS as readonly string[]).includes(line.answer)) return []
  return [{ id: line.id, answer: line.answer as OfferAnswer, instead: line.instead, waitUntil: line.waitUntil }, ...line.offers]
}

/**
 * The lines after the customer's picks, or null when a pick was never offered. Each way was offered by the factory, so each is the last
 * word: nobody is asked again.
 */
export function afterPicks<Line extends PackageLineFacts>(lines: readonly Line[], picks: readonly CustomerPick[]): Line[] | null {
  if (picks.some((pick) => !lines.some((line) => line.id === pick.lineId && waysOf(line).some((way) => way.id === pick.offerId)))) return null
  return lines.map((line) => {
    const pick = picks.find((entry) => entry.lineId === line.id)
    const way = pick ? waysOf(line).find((entry) => entry.id === pick.offerId)! : null
    return { ...line, offers: [], ...(way ? { answer: way.answer, instead: way.instead, waitUntil: way.waitUntil } : {}) }
  })
}

/** Something goes, now or when it is ready: else the package would be empty. */
export const somethingGoes = (lines: readonly PackageLineFacts[]): boolean => lines.some((line) => sendsNow(line).length > 0 || waitsFor(line) > 0)

// ---- what a customer sends --------------------------------------------------------------------------------------------------------

export interface AddressInput {
  readonly name: string
  readonly lines: string
  readonly postcode: string | null
  readonly city: string
  readonly country: string | null
  readonly phone: string | null
}

/** An address in one line, for a comparison and for the words "to …": name, street, postcode and town, country. */
export const addressLine = (to: AddressInput): string =>
  [to.name, to.lines.replace(/\s*\r?\n\s*/g, ', '), [to.postcode, to.city].filter(Boolean).join(' '), to.country].map((part) => part?.trim() ?? '').filter((part) => part !== '').join(', ')

/** What is wrong with an address (empty: nothing). Nothing is asked when the customer collects. */
export function addressProblems(to: AddressInput, courier: PackageCourier, at = 'body/to'): Issue[] {
  if (courier === 'COLLECTS') return []
  const problems: Issue[] = []
  if (to.name.trim() === '') problems.push({ path: `${at}/name`, ...inWords('Who gets it?', 'Chi lo riceve?') })
  if (to.lines.trim() === '') problems.push({ path: `${at}/lines`, ...inWords('The street and the number.', 'La via e il numero.') })
  if (to.city.trim() === '') problems.push({ path: `${at}/city`, ...inWords('The town.', 'La città.') })
  return problems
}

export function wantedDayProblems(day: BusinessDate | null, today: BusinessDate, at = 'body/wantedOn'): Issue[] {
  if (day === null) return []
  if (day < today) return [{ path: at, ...inWords('This day has passed.', 'Questo giorno è passato.') }]
  const ahead = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  return ahead > PACKAGE_LIMITS.daysAhead ? [{ path: at, ...inWords('This day is more than a year away.', 'Questo giorno è tra più di un anno.') }] : []
}
