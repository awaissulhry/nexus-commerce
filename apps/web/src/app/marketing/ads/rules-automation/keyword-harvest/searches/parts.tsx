'use client'

/** Small pieces of the page Keyword harvest that more than one view draws: the move of a harvest, every change one by one. The cells and the line of news are shared (`_searches/parts.tsx`). */
import { ArrowRight, Ban, Sprout } from 'lucide-react'
import { SummaryTable } from '@/design-system/components'
import { Tag, Tooltip } from '@/design-system/primitives'
import { Go, HowTag, NewsLine, ProductCell, Two } from '../../_searches/parts'
import type { CandidateSource, HarvestCandidateRow, TermNumbers } from '../_shared/types'
import { cash, goesTo, matchWord, nameOf, plural } from './searchModel'
import type { Write } from './questionWrites'

export { Go, HowTag, NewsLine, ProductCell, Two }

/** The way of a harvest in one picture: the places where the search is found now, and its own keyword. */
export function SearchMove({ c, numbers }: { c: HarvestCandidateRow; numbers: TermNumbers | null }) {
  const to = goesTo(c), of = new Map((numbers?.places ?? []).map((p) => [p.adGroupId, p]))
  return (
    <div className="ads-move" role="group" aria-label="What harvest does">
      <div className="from"><h4>Found in {plural(c.sources.length, 'place')}</h4>
        <ul>{c.sources.map((s) => { const p = of.get(s.adGroup.id); return <li key={s.adGroup.id}><span className="nm"><HowTag role={s.role} /> <Go href={s.campaign.href}>{s.campaign.name}</Go></span><span className="mt">{p ? `${plural(p.orders, 'order')}, ${cash(c, p.spendCents)}` : plural(s.clicks, 'click')}</span><Blk s={s} /></li> })}</ul></div>
      <span className="arrow" aria-hidden><Sprout size={16} /><ArrowRight size={16} /></span>
      <div className="to"><h4>A keyword of its own</h4><div className="own"><b>{nameOf(c)}</b><span className="ads-row tight"><Tag tone="info">{matchWord(c)}</Tag>{to?.isNew && <Tag tone="info">New campaign</Tag>}<span className="bid">Bid <b>{cash(c, c.startBidCents)}</b></span></span><span className="ads-sub">in {to ? <Go href={to.campaignHref}>{to.campaign}</Go> : 'a place you pick'}{to?.isNew && to.budgetCents !== undefined && `, ${cash(c, to.budgetCents)} a day`}</span></div></div>
    </div>
  )
}
const Blk = ({ s }: { s: CandidateSource }) => (s.action === 'negate' ? <span className="blk"><Ban size={12} aria-hidden /> Blocked here</span> : s.action === 'standing' ? <span className="blk"><Ban size={12} aria-hidden /> Blocked already</span> : <Tooltip label={s.why || 'Your setting keeps this place'} portal><span className="blk" tabIndex={0}>Keeps running</span></Tooltip>)

/** Every change, one by one, in its groups. */
const GROUPS: ReadonlyArray<{ id: Write['group']; word: string; where: string }> = [{ id: 'campaign', word: 'New campaign', where: 'Portfolio' }, { id: 'portfolio', word: 'New portfolio', where: 'Where' }, { id: 'keywords', word: 'Keywords', where: 'Campaign and ad group' }, { id: 'negatives', word: 'Blocks', where: 'Campaign and ad group' }]
export function Writes({ list }: { list: readonly Write[] }) {
  return <div className="ads-col ads-gap">{GROUPS.map((g) => { const mine = list.filter((w) => w.group === g.id); return mine.length ? <div key={g.id} className="ads-col"><h4 className="ads-h-group">{g.word} <Tag>{mine.length}</Tag></h4><SummaryTable label={g.word} density="roomy" stackOnPhone columns={['What', 'Change', g.where]} widths={['32%', '30%', '38%']} align={[undefined, undefined, 'left']} rows={mine.map((w) => ({ id: w.id, cells: [<b key="w" className="ads-h-wrap">{w.what}</b>, w.change, w.where.length ? <span key="p" className="ads-h-wrap">{w.where.map((r, i) => <span key={i}>{i > 0 && ', '}<Go href={r.href}>{r.name}</Go></span>)}</span> : '–'] }))} /></div> : null })}</div>
}
