/** What the order window says, from what the server read. Pure: Node tests import it. */
import type { Need } from '@nexus/shared/order-needs'
import type { OrderMoney, OrderWindowData, WindowActionId } from '@nexus/shared/orders'
import { ratePct } from '../../insights/_lib/words'
import { moneyWords } from '../../fulfillment/_lib/money'
import { minusEuros, NOT_KNOWN } from '../_lib/words'
import { euros } from '../../insights/_lib/words'

export interface MoneyLine { label: string; value: string; why?: string }
/** From what the buyer paid down to what stays. "about" where the channel has not said its last word; never a 0 for "not known". */
/** "The buyer paid" is not true while the channel says: not paid. */
export const paidWords = (row: Pick<OrderWindowData['row'], 'payment'>): string => (row.payment ? 'The buyer pays' : 'The buyer paid')
export function moneyLines(money: OrderMoney, channelName: string, carrier: string | null, paid = 'The buyer paid'): { lines: MoneyLine[]; profit: MoneyLine } {
  const about = (sure: boolean) => (sure ? '' : ' (about)')
  const minus = (cents: number | null): string => (cents === null ? NOT_KNOWN : minusEuros(cents))
  return {
    lines: [
      { label: paid, value: euros(money.paid) },
      { label: `VAT${money.vatPercent === null ? '' : ` ${ratePct(money.vatPercent)}`}`, value: minus(money.vat) },
      ...(money.refunds ? [{ label: 'Paid back, without VAT', value: minus(money.refunds) }] : []),
      // A shop of our own takes no fee: a line of 0.00 says nothing.
      ...(money.fees === 0 && money.feesSure ? [] : [{ label: `${channelName} fee${about(money.feesSure)}`, value: minus(money.fees) }]),
      ...(money.byAmazon ? [] : [{ label: `${carrier ? `Label ${carrier}` : 'Label'}${about(money.shippingSure)}`, value: minus(money.shipping) }]),
      ...(money.returnLabels ? [{ label: 'Return labels', value: minus(money.returnLabels) }] : []),
      { label: `Cost of the product${about(money.goodsSure)}`, value: minus(money.goods) },
    ],
    profit: { label: 'Profit', value: money.profit === null ? NOT_KNOWN : euros(money.profit), ...(money.why.length ? { why: `${money.why.join('. ')}.` } : {}) },
  }
}

/** Lines of 200 and a total of 195: "Less €20.00 discount, plus €15.00 shipping." null = the lines are the total. */
export function betweenWords({ between, row }: Pick<OrderWindowData, 'between' | 'row'>): string | null {
  if (!between) return null
  const sum = (cents: number) => moneyWords(cents / 100, row.total.currency)
  const parts = [between.discount > 0 && `less ${sum(between.discount)} discount`, between.shipping > 0 && `plus ${sum(between.shipping)} shipping`, between.other > 0 && `plus ${sum(between.other)} the channel does not name`].filter((x): x is string => !!x)
  if (!parts.length) return null
  const words = parts.join(', ')
  return `${words[0].toUpperCase()}${words.slice(1)}. ${paidWords(row)} ${sum(Math.round(row.total.amount * 100))}.`
}

/** Why no profit can be worked out for an order. */
export function noMoneyWords(row: Pick<OrderWindowData['row'], 'state' | 'channel' | 'total'>, paidLabel?: OrderWindowData['paidLabel']): string {
  if (row.state === 'CANCELLED') {
    if (!paidLabel) return 'The order is cancelled: it brought nothing.'
    const stays = paidLabel.labels === 1 ? 'the label stays paid' : `${paidLabel.labels} labels stay paid`
    const open = !paidLabel.open ? '' : paidLabel.labels === 1 ? ' The carrier has not said yet if it gives the money back.' : ` For ${paidLabel.open} of them the carrier has not said yet if it gives the money back.`
    return (paidLabel.cents === null ? `The order is cancelled. It brought nothing, and ${stays}. Nexus does not know what ${paidLabel.labels === 1 ? 'it' : 'they'} cost.` : `The order is cancelled. It brought nothing and cost ${euros(paidLabel.cents)}: ${stays}.`) + open
  }
  if (row.total.amount === 0 && row.channel !== 'AMAZON') return 'The buyer paid nothing for it: a swap or a gift.'
  if (row.total.amount > 0 && row.total.currency !== 'EUR') return `Nexus has no exchange rate for ${row.total.currency} on that day yet, so it cannot work out the profit.`
  return 'The channel has not said the final price yet.'
}

/** "1 order, no returns", "First order", "Amazon hides it". */
export function beforeWords(buyer: Pick<OrderWindowData['buyer'], 'otherOrders' | 'otherReturns'>): string {
  if (buyer.otherOrders === null) return NOT_KNOWN
  if (buyer.otherOrders === 0) return 'First order'
  return `${buyer.otherOrders} ${buyer.otherOrders === 1 ? 'order' : 'orders'}, ${buyer.otherReturns ? `${buyer.otherReturns} sent back` : 'no returns'}`
}

/** The size the buyer asked for, from the reason that says it. */
export const wantedSize = (needs: readonly Need[]): string | null => needs.find((need) => need.kind === 'WANTS_SIZE')?.verbs.find((verb) => verb.id === 'change_size')?.about ?? null

/** Why a button is grey for a person who may only look at an order. */
export const NO_RIGHT = 'You do not have the right for this. Ask the owner.'

/** The buttons that always show, in their order; "Release" in the place of "Hold" while the parcel waits. */
export function shownActions(actions: OrderWindowData['actions']): WindowActionId[] {
  return [actions.release.held === null ? 'release' : 'hold', ...(actions.ship_anyway.held === null ? ['ship_anyway' as const] : []), 'change_size', 'address', 'cancel', 'refund', 'return', 'invoice', 'write']
}
export const ACTION_WORDS: Record<WindowActionId, string> = { hold: 'Hold', release: 'Release', ship_anyway: 'Ship anyway', change_size: 'Change size', address: 'Change address', cancel: 'Cancel', refund: 'Refund', return: 'Return', invoice: 'Invoice', write: 'Write to buyer' }

/** The line under the headline of the next step: what stands behind it, and what else waits. */
export function needWords(needs: readonly Need[]): string {
  const [first, second] = needs
  if (!first) return ''
  const end = (words: string) => (/[.!?]$/.test(words) ? words : `${words}.`)
  return [end(first.short), second && `Also: ${second.title.charAt(0).toLowerCase()}${end(second.title.slice(1))}`].filter(Boolean).join(' ')
}
