'use client'

/** "What is in the numbers?": what we count, what is an estimate and what stands apart. The rest of the page stays free of small print. */
import type { ReactNode } from 'react'
import { DetailPopover } from '@/design-system/components'
import type { AboutView, How, PeriodView } from '../_lib/answers'
import { dayWords, euros, ownMoney, plural, zoneWords } from '../_lib/words'
import f from './insights.module.css'

const ADS: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', GOOGLE: 'Google', META: 'Meta' }
const HOW: Record<How, string> = { REAL: 'real', ESTIMATE: 'an estimate', PARTLY: 'partly real, partly an estimate', NONE: 'none in these days' }

/** The lines, most useful first. Only what is true for these days is said. */
export function aboutLines(a: AboutView, period: PeriodView): ReactNode[] {
  const lines: ReactNode[] = [
    <><b>Sales</b> are without VAT, on the day of the order, in {zoneWords(period.timeZone)}.</>,
    <><b>Cancelled orders</b> are left out{a.cancelledOrders ? `: ${plural(a.cancelledOrders, 'order')}` : ''}.{a.notPaidYetOrders ? ` ${plural(a.notPaidYetOrders, 'order')} not paid yet ${a.notPaidYetOrders === 1 ? 'is' : 'are'} in.` : ''}</>,
    <><b>Refunds</b> count on the day the money went back.{a.refundsWithoutAmount ? ` ${plural(a.refundsWithoutAmount, 'refund')} without an amount ${a.refundsWithoutAmount === 1 ? 'is' : 'are'} not in.` : ''}</>,
  ]
  if (a.parts) lines.push(<><b>Profit</b> is sales less refunds, channel fees, shipping, return labels, ads and product cost. Fees: {HOW[a.parts.fees]}. Shipping: {HOW[a.parts.shipping]}. Cost: {HOW[a.parts.goods]}.{a.sizesWithoutCost ? ` ${plural(a.sizesWithoutCost, 'size')} without a cost ${a.sizesWithoutCost === 1 ? 'is' : 'are'} not in the profit.` : ''}</>)
  if (a.cancelledLabels) {
    const { labels, eur, open, notKnown } = a.cancelledLabels
    lines.push(<><b>Paid labels of cancelled orders</b> count as shipping: {plural(labels, 'label')}, {notKnown === labels ? 'price not known' : euros(eur)}.{open ? ` For ${open} of them the carrier has not said yet if the money comes back.` : ''}{notKnown && notKnown < labels ? ` The price of ${notKnown} is not known: not in.` : ''}</>)
  }
  if (a.ordersWithoutShippingCost) lines.push(<><b>{plural(a.ordersWithoutShippingCost, 'order')}</b> {a.ordersWithoutShippingCost === 1 ? 'has' : 'have'} no label cost in Nexus: the profit is too high by it.</>)
  if (a.ads?.through && a.ads.through < period.lastDay) lines.push(<><b>Ads</b> after {dayWords(a.ads.through)} are an estimate. Amazon sends them two days later.</>)
  if (a.ads?.missingDays.length) lines.push(<><b>Amazon&apos;s ads report is late</b> for {a.ads.missingDays.length <= 3 ? a.ads.missingDays.map(dayWords).join(', ') : plural(a.ads.missingDays.length, 'day')}.</>)
  if (a.ads?.failed.length) lines.push(<><b>Not read:</b> the ads of {a.ads.failed.map((x) => ADS[x] ?? x).join(' and ')}.</>)
  if (a.ads?.leftOut.length) lines.push(<><b>Not in:</b> ads of {a.ads.leftOut.map((x) => ADS[x] ?? x).join(' and ')}. They belong to no channel and no market.</>)
  if (a.vatEstimateOrders) lines.push(<><b>{plural(a.vatEstimateOrders, 'order')}</b> use the usual VAT rate of the country, because nobody set the real one. Set it in Tax.</>)
  if (a.ordersWithoutPrice) lines.push(<><b>{plural(a.ordersWithoutPrice, 'order')}</b> {a.ordersWithoutPrice === 1 ? 'has' : 'have'} no price yet. The channel sends it later; the money is not in.</>)
  for (const x of a.withoutExchangeRate) lines.push(<><b>{plural(x.orders, 'order')} in {x.currency}</b> ({ownMoney(x.paidCents, x.currency)}): no exchange rate, so not in the money.</>)
  for (const r of a.exchangeRates) if (r.perEuro) lines.push(<><b>{r.currency}</b>: {ownMoney(100, r.currency)} = €{(1 / r.perEuro).toFixed(4)}{r.day ? `, the rate of ${dayWords(r.day)}` : ''}. Each order uses the rate of its day.</>)
  for (const x of a.laterRates) lines.push(<><b>{plural(x.orders, 'order')} in {x.currency}</b> {x.orders === 1 ? 'is' : 'are'} from before {dayWords(x.firstDay)}, the first day with a rate: that later rate stands in.</>)
  if (a.dayTotalsUntil) lines.push(<><b>Until {dayWords(a.dayTotalsUntil)}</b> some days are the day totals of the channel: Nexus does not have all single orders of them.</>)
  if (a.notComparedDay) lines.push(<><b>{dayWords(a.notComparedDay)} {a.notComparedDay.slice(0, 4)}</b> is not in the comparison: a channel gave only its whole day, and today is not over.</>)
  return lines
}

export function About({ about, period }: { about: AboutView; period: PeriodView }) {
  return (
    <span className={f.about}>
      <DetailPopover trigger="What is in the numbers?" triggerLabel="What is in the numbers?" triggerClassName={f.aboutButton} label="What is in the numbers" hoverDelay={0}>
        <ul className={f.aboutList}>{aboutLines(about, period).map((line, i) => <li key={i}>{line}</li>)}</ul>
      </DetailPopover>
    </span>
  )
}
