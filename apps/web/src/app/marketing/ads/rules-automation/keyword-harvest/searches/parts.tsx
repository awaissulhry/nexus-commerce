'use client'

/** Small pieces of the page Keyword harvest that more than one view draws: cells with two lines, how an ad found a buyer, the move of a harvest, every change one by one, the line of news. */
import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowRight, Ban, Sprout, Undo2 } from 'lucide-react'
import { Banner, SummaryTable, Thumbnail } from '@/design-system/components'
import { Button, Tag, Tooltip } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { Swap } from '../../../_parts/Swap'
import { Wraps } from '../../../_parts/Wraps'
import type { CandidateSource, HarvestCandidateRow, TermNumbers } from '../_shared/types'
import { cash, goesTo, howWord, matchWord, nameOf, plural } from './searchModel'
import type { Write } from './questionWrites'
import type { SearchTasks } from './useSearchTasks'

/** Two lines in a cell. A number is never cut; a name may end in "…": the grid says it whole for the pointer and the keyboard, as long as the cell has no `title` of its own. */
export const Two = ({ a, b, right, title }: { a: ReactNode; b?: ReactNode; right?: boolean; title?: string }) => <span className="ads-two-line ads-h2" data-right={right || undefined} title={title}><b>{a}</b>{b != null && <em>{b}</em>}</span>
/** Auto, Broad, Phrase: how the ad found the buyer. */
export const HowTag = ({ role }: { role: string | null | undefined }) => { const w = howWord(role); return w ? <span className="ads-how">{w}</span> : null }
export const Go = ({ href, children }: { href: string | null | undefined; children: string }) => (href ? <AdsLink className="ads-link" href={href}>{children}</AdsLink> : <span>{children}</span>)
export const ProductCell = ({ name, market, src }: { name: string; market?: string; src?: string | null }) => <span className="ads-h-prod"><span className="pic"><Thumbnail src={src ?? null} alt="" hoverPreview={false} /></span><Two a={name} b={market ? marketName(market) : undefined} /></span>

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

/** What just happened, above the list or in the open window: how long it can be stopped, what did not go and why. */
export function NewsLine({ t }: { t: SearchTasks }) {
  const n = t.news, box = useRef<HTMLDivElement>(null), at = n?.words ?? n?.no[0]
  // The button that was pressed may be gone: the keyboard goes on here.
  useEffect(() => { if (!at) return; const w = window.setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) box.current?.querySelector('button')?.focus() }, 150); return () => window.clearTimeout(w) }, [at])
  if (!n) return null
  return (
    <div ref={box} className="ads-h-news"><Banner tone={n.tone} title={<Wraps>{n.words || 'Nothing was changed'}</Wraps>} onDismiss={t.dropNews} action={(t.can.length > 0 || n.back) && <span className="ads-row">
      {t.can.length > 0 && <Button size="sm" heldReason={t.stopping ? 'One moment…' : null} onClick={() => void t.stop(t.can)}><Undo2 size={13} aria-hidden /> <Swap now={t.stopping ? 'Stopping…' : 'Stop'} all={['Stopping…']} /></Button>}
      {n.back && <Button size="sm" heldReason={t.busy ? 'One moment…' : null} onClick={() => void t.undoSaid(Object.values(t.acts).filter((a) => a.back).map((a) => a.row), n.back!)}><Undo2 size={13} aria-hidden /> <Swap now={t.busy ? 'Taking back…' : n.back.label} all={['Taking back…']} /></Button>}
    </span>}>{t.time}{n.no.map((x) => <span key={x} className="no">{x}</span>)}</Banner></div>
  )
}
