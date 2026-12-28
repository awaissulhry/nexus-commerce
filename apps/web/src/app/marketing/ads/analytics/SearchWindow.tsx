'use client'

/** One search: our part at each step, twelve weeks, our keywords with what sets their bids, and the one thing to do. */
import type { ReactNode } from 'react'
import type { AdsSearchRow } from '@nexus/shared/ads-insight'
import { PerformanceGraph, RecordLayout } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { IconTile, SetRow } from '../_insight/parts'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { Wraps } from '../_parts/Wraps'
import { setterWords } from '../campaigns/_manager/columns'
import { count, money, percent } from '../campaigns/_manager/format'
import { ActCell, NewsLine, ProductCell, ReadingRows } from '../rules-automation/_searches/parts'
import { useDetail } from '../rules-automation/_searches/useDetail'
import { plural } from '../rules-automation/_searches/words'
import { matchWord } from '../rules-automation/keyword-tracker/bidLines'
import { lastDay, weekWords } from '../rules-automation/keyword-tracker/rank'
import { ACT, partWords, STATE, whyWords } from './marketWords'
import type { ProductOf } from './MakeKeywords'
import { readSearch } from './RaiseBids'
import { Steps } from './Steps'
import type { Kind, SearchActs } from './useSearchActs'

const quarters = (top: number) => [0, top / 4, top / 2, (top * 3) / 4, top]
const TONE = { success: 'success', warning: 'warning', danger: 'danger', neutral: 'neutral' } as const
export interface SearchWindowProps {
  r: AdsSearchRow | null; reading: boolean; onRetry: () => void; week: string | null; currency: string; productOf: ProductOf; t: SearchActs; stamp: unknown
  nav?: DetailNav; icon: (r: AdsSearchRow) => ReactNode; heldFor: (act: AdsSearchRow['act'], r: AdsSearchRow) => string | null; onAct: (act: AdsSearchRow['act'], r: AdsSearchRow) => void; onClose: () => void
}
export function SearchWindow({ r, reading, onRetry, week, currency, productOf, t, stamp, nav, icon, heldFor, onAct, onClose }: SearchWindowProps) {
  const d = useDetail(r?.id ?? null, () => readSearch(r!, week), stamp)
  if (!r) return <DetailModal open onClose={onClose} title="Search" loading={reading} error={reading ? undefined : 'This search is not in the week shown, or not in the markets you chose.'} onRetry={onRetry} />
  const s = STATE[r.state], a = d.a, p = productOf(r), act = t.acts[r.id], known = a?.weeks.filter((w) => w.seen !== null) ?? [], top = Math.max(1, Math.ceil(Math.max(...known.flatMap((w) => [w.seen ?? 0, w.bought ?? 0])) * 25) * 4)
  const data = (a?.weeks ?? []).map((w) => ({ week: lastDay(w.week), ...(w.seen !== null ? { seen: +(w.seen * 100).toFixed(2) } : {}), ...(w.bought !== null ? { bought: +(w.bought * 100).toFixed(2) } : {}) }))
  const button = (k: AdsSearchRow['act'], primary = false) => <Button key={k} size={primary ? undefined : 'sm'} variant={primary ? 'primary' : undefined} heldReason={heldFor(k, r)} onClick={() => onAct(k, r)}>{ACT[k]}{k === 'product' ? '' : '…'}</Button>
  const others = (['make', 'raise', 'follow'] as const).filter((k) => k !== r.act && (k !== 'raise' || r.keywords > 0) && (k !== 'follow' || !r.followed))
  return (
    <DetailModal open onClose={onClose} nav={nav} title={<Wraps>{r.word}</Wraps>} subtitle={`${count(r.steps[0]?.all)} views and ${count(r.steps[3]?.all)} orders in the week in ${marketName(r.market)}, all sellers together.`}
      meta={<>{act ? <ActCell act={act} /> : <Tag tone={s.tone}>{s.tag}</Tag>}<Tag>{marketName(r.market)}</Tag>{week && <Tag>Week {weekWords(week)}</Tag>}{r.followed && <Tag tone="info">You follow it</Tag>}{r.blocked > 0 && <Tag tone="warning">Blocked in {plural(r.blocked, 'campaign')}</Tag>}</>}>
      <div className="ads-col ads-gap"><NewsLine<AdsSearchRow, Kind> t={t} />
        <RecordLayout asideLabel="What to do" main={<div className="ads-col ads-gap"><Steps steps={r.steps} />
          {d.error ? <NotRead what="The weeks and your keywords" onRetry={d.again}>{d.error}</NotRead> : !a ? <ReadingRows label="the weeks" n={5} /> : <>
            {known.length > 1 ? <PerformanceGraph data={data} xKey="week" height={190} left={{ key: 'seen', label: 'Your part of the views', color: 'var(--nds-viz-cat-1)', axis: 'left', format: (v) => `${v.toFixed(1)}%`, domain: [0, top], ticks: quarters(top) }} right={{ key: 'bought', label: 'Your part of the orders', color: 'var(--nds-viz-cat-3)', axis: 'left', format: (v) => `${v.toFixed(1)}%` }} /> : <p className="ads-sub">Amazon sent this search in fewer than two weeks, so there is no line to draw.</p>}
            {a.lines.length ? <Table narrow label="Your keywords" columns={['Your keyword', 'Bid', 'Who sets it', 'Clicks', 'ACoS']} widths={['42%', '15%', '18%', '12%', '13%']} align={[undefined, 'right', undefined, 'right', 'right']} rows={a.lines.map((l) => ({ id: l.id, ...(l.state === 'paused' ? { tone: 'muted' as const } : {}), cells: [
              <span key="n" className="ads-two-line ads-i-long"><b>{matchWord(l.match)}{l.state === 'paused' ? ', paused' : l.state === 'heldLow' ? ', held low now' : l.state === 'sleeps' ? ', sleeps' : ''}</b><em><AdsLink className="ads-link" href={`/marketing/ads/campaigns/${encodeURIComponent(l.campaign.id)}`}>{l.campaign.name}</AdsLink></em></span>,
              l.bidCents === undefined ? 'Hidden' : money(l.bidCents, currency), <Tag key="w" tone={l.setBy && l.setBy.kind !== 'nobody' && l.setBy.kind !== 'person' ? 'info' : 'neutral'}>{setterWords(l.setBy)}</Tag>, count(l.clicks), l.acosPct === undefined ? 'Hidden' : l.acosPct === null ? <span key="a" className="ads-muted">No sale</span> : percent(l.acosPct, 0)] }))} />
              : <p className="ads-sub">You have no keyword for this search. Buyers see you only when Amazon finds you by itself.</p>}
            {a.lines.length > 0 && <p className="ads-sub">Clicks and ACoS: the last 30 days.</p>}
            {a.blockedIn.length > 0 && <p className="ads-sub">You block exactly this search in {a.blockedIn.map((c) => c.name).join(', ')}.</p>}</>}
        </div>} aside={<div className="ads-col ads-gap">
          <div className="ads-i-advice"><IconTile tone={TONE[s.tone]}>{icon(r)}</IconTile><b>{whyWords(r)}</b>{button(r.act, true)}</div>
          {p ? <ProductCell name={p.name ?? p.sku ?? p.asin} src={p.image} under="Seen most in this search" /> : <p className="ads-sub">None of your products was seen in this search.</p>}
          <div><SetRow title="Top of search" sub="Your campaigns with this word, 30 days">{r.top === null ? 'Not known' : partWords(r.top, 0)}</SetRow><SetRow title="Counted by place" sub="A low place counts less">{r.byPlace === null ? (r.noPlace === 'no_keyword' ? 'No keyword' : r.noPlace === 'no_views' ? 'No ad was seen' : 'Not known') : partWords(r.byPlace)}</SetRow><SetRow title="Your products seen">{r.products}</SetRow>{r.off > 0 && <SetRow title="Keywords that are off">{r.off}</SetRow>}</div>
          <div className="ads-row tight">{others.map((k) => button(k))}</div></div>} />
      </div>
    </DetailModal>
  )
}
