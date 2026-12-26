/** Every change that one yes sends, from the plan of the question itself: the new campaign, each keyword, each block where a search was found and in the wider campaigns. Each amount in the money of its own market. Pure. */
import { cash, goesTo, matchWord, nameOf, type Row } from './searchModel'

/** One change: what, how, and where it lands (a place that is not there yet has no address). */
export interface Write { id: string; group: 'keywords' | 'negatives' | 'campaign' | 'portfolio'; what: string; change: string; where: Array<{ name: string; href?: string | null }> }

export function writesOf(rows: readonly Row[]): Write[] {
  const out: Write[] = [], camps = new Set<string>()
  for (const { c } of rows) {
    const to = goesTo(c), of = c.waiting?.approvalId ?? c.id, name = nameOf(c)
    if (to?.isNew && !camps.has(`${of}|${to.campaign}`)) {
      camps.add(`${of}|${to.campaign}`)
      out.push({ id: `${of}|camp|${to.campaign}`, group: 'campaign', what: to.campaign, change: `${cash(c, to.budgetCents)} a day, bidding down only`, where: to.portfolio ? [to.portfolio] : [] })
    }
    out.push({ id: `${of}|kw|${c.id}`, group: 'keywords', what: name, change: `New ${matchWord(c).toLowerCase()}${c.kind === 'asin' ? '' : ' keyword'}${c.startBidCents === null ? '' : `, ${cash(c, c.startBidCents)}`}`, where: !to ? [] : to.isNew ? [{ name: `New: ${to.campaign}` }] : [{ name: to.campaign, href: to.campaignHref }, { name: to.group, href: to.groupHref }] })
    for (const s of c.sources) if (s.action === 'negate') out.push({ id: `${of}|src|${c.id}|${s.adGroup.id}`, group: 'negatives', what: name, change: 'Block, exact', where: [s.campaign, s.adGroup] })
    for (const f of c.funnel) out.push({ id: `${of}|fun|${c.id}|${f.adGroup.id}`, group: 'negatives', what: name, change: `Block, ${f.match === 'PHRASE' ? 'phrase' : 'exact'}`, where: [f.campaign, f.adGroup] })
  }
  return out
}
/** The same as sentences: "Block “rain jacket”, exact, in Corvara Auto, Auto 1". */
export const sentencesOf = (writes: readonly Write[]): string[] => writes.map((w) => (w.group === 'campaign' ? `New campaign ${w.what}, ${w.change}` : `${w.change.replace(/^(New [a-z ]+|Block)/, (x) => `${x} “${w.what}”`)}${w.where.length ? `, in ${w.where.map((x) => x.name).join(', ')}` : ''}`))
