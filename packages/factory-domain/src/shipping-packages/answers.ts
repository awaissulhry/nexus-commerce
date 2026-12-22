import type { Issue } from '../core/errors'
import type { BusinessDate } from '../core/time'
import { needsCustomer } from './proposals'
import { PACKAGE_LIMITS, type LineAnswer, type PackageCourier, type PackageLineFacts, type PackagePayer, type PieceShare, type WhenNotReady } from './rules'

/**
 * The factory's answer to a package: what it changes, whether the customer must say yes to it, and the three answers the customer then
 * has. A change never becomes true without that yes, except: the same piece of another order (never asked), and waiting or leaving a
 * piece out for a customer who chose just that or is only told. Another piece, another courier, another address and a transport price
 * the customer has not seen always ask. A price that goes up without the yes is refused for everybody. Pure.
 */

/** The answer to one line, as the office (or the packing bench) sends it. */
export interface LineAnswerInput {
  readonly lineId: string
  readonly answer: LineAnswer
  readonly keeps: number
  readonly instead: PieceShare | null
  readonly waitUntil: BusinessDate | null
}

/** Whether an answer is well made for its line (empty: it is). Which piece may stand in is the API's to check: only the customer's own. */
export function lineAnswerProblems(line: Pick<PackageLineFacts, 'quantity' | 'place'>, answer: LineAnswerInput, at: string): Issue[] {
  const problems: Issue[] = []
  const push = (field: string, message: string) => problems.push({ path: `${at}/${field}`, message })
  const whole = (value: number) => Number.isSafeInteger(value) && value >= 0
  if (!whole(answer.keeps) || answer.keeps > line.quantity) push('keeps', `From 0 to ${line.quantity} of the asked pieces go now.`)
  if (line.place === 'OUR_WAREHOUSE' && answer.answer !== 'KEEP' && answer.answer !== 'LEFT_OUT') push('answer', 'Goods in our warehouse go on as they are, the whole box, or not at all.')
  if (line.place === 'OUR_WAREHOUSE' && answer.answer === 'LEFT_OUT' && answer.keeps !== 0) push('keeps', 'A box in our warehouse goes on whole, or not at all.')
  const replaces = answer.answer === 'SAME_PIECE' || answer.answer === 'REPLACED'
  if (answer.answer === 'KEEP' && answer.keeps !== line.quantity) push('keeps', 'The asked pieces all go: this is no change.')
  if (answer.answer !== 'KEEP' && answer.keeps >= line.quantity) push('keeps', 'All asked pieces go: nothing is missing.')
  if (replaces !== (answer.instead !== null)) push('instead', replaces ? 'Say which piece goes instead.' : 'A piece goes instead only of a missing one.')
  if (answer.instead && (!Number.isSafeInteger(answer.instead.quantity) || answer.instead.quantity < 1 || answer.instead.quantity > line.quantity - answer.keeps)) push('instead/quantity', `From 1 to ${line.quantity - answer.keeps} pieces go instead.`)
  if (answer.waitUntil !== null && answer.answer !== 'WAIT_UNTIL') push('waitUntil', 'A day to wait for goes with waiting only.')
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
  lines: readonly Pick<PackageLineFacts, 'id' | 'answer'>[],
  facts: { readonly whenNotReady: WhenNotReady; readonly justTell: boolean },
): ChangeItem[] {
  const out: ChangeItem[] = []
  for (const line of lines) if (line.answer !== null && line.answer !== 'KEEP') out.push({ kind: 'LINE', lineId: line.id, answer: line.answer, asks: needsCustomer(line.answer, facts) })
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

// ---- the customer's three answers -------------------------------------------------------------------------------------------------

export const CUSTOMER_CHOICES = ['YES', 'WAIT', 'WITHOUT'] as const
/** Yes, send it so · wait for the asked pieces · send the rest without them. Each was offered by the factory, so each is final. */
export type CustomerChoice = (typeof CUSTOMER_CHOICES)[number]

export interface OfferedLine extends PackageLineFacts {
  /** The promised day of the pieces that were missing when the factory changed it; null: none was known. */
  readonly readyOn: BusinessDate | null
}

const missingOf = (line: OfferedLine): number => (line.answer === null || line.answer === 'KEEP' ? 0 : line.quantity - (line.keeps ?? 0))
const isMissing = (line: OfferedLine): boolean => line.place === 'FACTORY' && missingOf(line) > 0 && line.answer !== 'SAME_PIECE'

/** What the customer can answer: waiting only when a day is known for every missing piece, leaving out only when something still goes. */
export function choicesOf(lines: readonly OfferedLine[]): CustomerChoice[] {
  const missing = lines.filter(isMissing)
  if (missing.length === 0) return ['YES']
  const allWait = missing.every((line) => line.answer === 'WAIT_UNTIL')
  const allOut = missing.every((line) => line.answer === 'LEFT_OUT')
  const goes = lines.reduce((sum, line) => sum + (line.quantity - missingOf(line)) + (line.answer === 'SAME_PIECE' ? (line.instead?.quantity ?? 0) : 0), 0)
  return ['YES', ...(!allWait && missing.every((line) => line.readyOn !== null) ? (['WAIT'] as const) : []), ...(!allOut && goes > 0 ? (['WITHOUT'] as const) : [])]
}

/** The lines after the customer's answer: YES as the factory offered it; WAIT and WITHOUT change only the missing pieces. */
export function afterChoice<Line extends OfferedLine>(lines: readonly Line[], choice: CustomerChoice): Line[] {
  if (choice === 'YES') return [...lines]
  return lines.map((line) => {
    if (!isMissing(line)) return line
    return choice === 'WAIT' ? { ...line, answer: 'WAIT_UNTIL' as const, instead: null, waitUntil: line.readyOn } : { ...line, answer: 'LEFT_OUT' as const, instead: null, waitUntil: null }
  })
}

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
  if (to.name.trim() === '') problems.push({ path: `${at}/name`, message: 'Who gets it?' })
  if (to.lines.trim() === '') problems.push({ path: `${at}/lines`, message: 'The street and the number.' })
  if (to.city.trim() === '') problems.push({ path: `${at}/city`, message: 'The town.' })
  return problems
}

export function wantedDayProblems(day: BusinessDate | null, today: BusinessDate, at = 'body/wantedOn'): Issue[] {
  if (day === null) return []
  if (day < today) return [{ path: at, message: 'This day has passed.' }]
  const ahead = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  return ahead > PACKAGE_LIMITS.daysAhead ? [{ path: at, message: 'This day is more than a year away.' }] : []
}
