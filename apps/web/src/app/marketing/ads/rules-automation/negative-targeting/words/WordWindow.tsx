'use client'

/** The window of one word: for which product it wastes, what one block of it stops, every search with it, and where it runs. */
import { useEffect, useState } from 'react'
import { Ban, ShieldCheck } from 'lucide-react'
import { Banner, Card, SummaryTable } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { marketName } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import { Wraps } from '../../../_parts/Wraps'
import type { ScopeApi } from '../../_shared/scopeFilter/scopeFilterModel'
import type { WordTab } from '../address'
import { Expected, Place, StateCell } from '../parts'
import { HistoryTab, News, ReadingRows } from '../tabs'
import { useDetail } from '../../_searches/useDetail'
import { cash, plural, searches } from '../waste/rows'
import type { WasteTasks, WordItem } from '../waste/useWasteTasks'
import { readWord } from '../waste/wasteApi'
import { alsoSells, blockHeld, placeWhy, productsOf, stopsFirst, stopsOf, stopsSaid, termsOf, wordState } from './words'
import type { WordDetail, WordPlace, WordRow } from './wordsTypes'
import type { WordOpens } from './WordsList'

/** Every ad group where the word costs money: what a block does there, or why it is left out. `whole`: campaigns in place of ad groups. */
export function Groups({ v, places, does }: { v: WordRow; places: readonly WordPlace[]; /** Said as "what the block does", else as it is now. */ does?: boolean }) {
  return <SummaryTable label="Each ad group" density="roomy" stackOnPhone columns={['Campaign, ad group', 'Searches', 'Spent', 'Sold', does ? 'What the block does' : 'Now']} widths={[undefined, '82px', '114px', '60px', '28%']} align={[undefined, 'right', 'right', 'right', 'left']} rows={(does ? stopsFirst(places) : places).map((p, i) => ({ id: `${i}:${p.adGroupId ?? p.campaignId}`, ...(does && p.state !== 'OPEN' ? { tone: 'muted' as const } : {}), cells: [<Place key="c" campaign={p.campaign} adGroup={p.adGroup} whole={p.level === 'CAMPAIGN'} />, p.terms, cash(v, p.d.spendCents), p.d.orders, does ? (p.state === 'OPEN' ? <span key="a" className="ads-n-after"><Ban size={14} aria-hidden /><b>Stops {searches(p.terms)}</b></span> : <span key="a" className="ads-two-line ads-h-long"><b>Left out</b><em>{placeWhy(p)}</em></span>) : p.state === 'BLOCKED' ? <Tag key="t" tone="positive">Blocked</Tag> : p.state === 'OPEN' ? <Tag key="t" tone="danger">Wasting</Tag> : <span key="t" title={placeWhy(p) ?? undefined}><Tag>Runs</Tag></span>] }))} />
}
const Answer = ({ v, d }: { v: WordRow; d: WordDetail }) => {
  const s = stopsOf(d.places), { bad, good } = productsOf(d), state = wordState(v), spent = cash(v, v.d.spendCents), all = s.terms === v.terms
  if (v.state === 'PROTECTED') return <Banner tone="info" icon={<ShieldCheck size={18} aria-hidden />} title="You protect this word: Nexus never blocks it">It is in {searches(v.terms)}. {v.d.orders ? `They sold ${plural(v.d.orders, 'time')}.` : 'They sold nothing.'}</Banner>
  if (v.state === 'BLOCKED') return <Banner tone="success" title={`“${v.word}” is blocked where it costs money`}>A block stops it in {plural(v.places.blocked, 'ad group')}.</Banner>
  if (v.state === 'HELD') return <Banner tone="warning" title="It cannot be blocked">{state.why}. You can block the single searches that waste money.</Banner>
  if (v.state === 'NOT_WASTING') return <Banner tone="info" title={v.d.orders ? `It sells: ${plural(v.d.orders, 'order')} in ${v.test.windowDays} days` : 'It is not waste now'}>{state.why}. Nothing to do.</Banner>
  const goes = `One block stops ${all ? `all ${searches(v.terms)}` : `${s.terms} of its ${searches(v.terms)}`}, and every new search with this word${bad.length === 1 && good.length ? ` for ${bad[0]}` : ''}.`
  if (alsoSells(v)) return <Banner tone="warning" title={<Wraps>{`Careful: with “${v.word}” you sold ${plural(v.d.orders, 'time')}`}</Wraps>}>{goes} {good.length ? `It stays open for ${good.slice(0, 4).join(', ')}${good.length > 4 ? ` and ${good.length - 4} more` : ''}.` : ''} Or block only the single searches that waste money.</Banner>
  return <Banner tone="danger" title={<Wraps>{`“${v.word}” cost ${spent} in ${v.test.windowDays} days and sold nothing`}</Wraps>}>{goes}{good.length ? ` ${good.slice(0, 4).join(', ')}: not enough money spent yet, so it stays open there.` : ''}</Banner>
}

export function WordWindow({ r, loading, onRetry, tab, onTab, nav, lists, t, opens, held, protectHeld, onRow, onClose, returnFocusTo }: {
  r: WordItem | null; loading: boolean; onRetry: () => void; tab: WordTab; onTab: (t: WordTab) => void; nav?: DetailNav; lists: ScopeApi; t: WasteTasks; opens: WordOpens; held: string | null; protectHeld: string | null
  /** A search of it, in its own window. */ onRow: (id: string) => void; onClose: () => void; returnFocusTo?: () => HTMLElement | null
}) {
  const d = useDetail(r?.id ?? null, (id) => readWord(id, lists), t.news), [going, setGoing] = useState<string | null>(null)
  useEffect(() => { if (!t.busy) setGoing(null) }, [t.busy])
  if (!r) return <DetailModal open fixedHeight onClose={onClose} title="Word" loading={loading} error={loading ? undefined : 'This word is not in this list: your filters leave it out, or it costs money in only one search.'} onRetry={onRetry} returnFocusTo={returnFocusTo} />
  const v = d.a?.row ?? r.v, act = t.acts[r.id] ?? null, no = blockHeld(r, held), body = d.error ? <NotRead what="The word" onRetry={d.again}>{d.error}</NotRead> : !d.a ? <ReadingRows label="the word" n={5} /> : null, terms = d.a ? termsOf(d.a.terms) : [], s = d.a ? stopsOf(d.a.places) : null
  return (
    <DetailModal open fixedHeight onClose={onClose} returnFocusTo={returnFocusTo} title={<Wraps>{`The word “${v.word}”`}</Wraps>} subtitle={`In ${searches(v.terms)} that buyers typed, in ${plural(v.places.adGroups, 'ad group')}`} nav={nav} activeTab={tab} onTabChange={(x) => onTab(x as WordTab)}
      meta={<><Tag className="ads-wraps">{v.product?.name ?? plural(v.products, 'product')}</Tag><Tag>Amazon {marketName(v.market)}</Tag><StateCell s={wordState(v)} act={act} /></>}
      tabs={[{ id: 'overview', label: 'Overview' }, { id: 'searches', label: 'Searches', count: v.terms }, { id: 'where', label: 'Where it runs', count: v.places.adGroups }, { id: 'history', label: 'History' }]}
      footer={act ? <><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></> : <><Button size="sm" heldReason={protectHeld} onClick={() => opens.protect([v.word])}><ShieldCheck size={13} aria-hidden /> Protect it…</Button><span className="ads-grow" /><Button heldReason={no} onClick={() => opens.block([r], 'campaign')}>In whole campaigns…</Button><Button variant="primary" heldReason={no} onClick={() => opens.block([r])}><Ban size={14} aria-hidden /> Block this word…</Button></>}>
      {tab === 'history' ? <HistoryTab items={d.a?.history ?? null} error={d.error} again={d.again} held={held} t={t} busy={going} onBack={(it) => { setGoing(it.changeId ?? it.changeSetId ?? it.at); void t.backLine(r, it) }} /> : <div className="ads-col ads-gap"><News t={t} />{body ?? (tab === 'overview' ? <div className="ads-col ads-gap"><Answer v={v} d={d.a!} />
        <Card header="Each product on its own" description="A word can waste money for one product and sell for another. Nexus blocks it only where it wastes." headingLevel={3}><SummaryTable label="Each product" density="roomy" stackOnPhone columns={['Product', 'Searches', 'Clicks', 'Spent', 'Sold, of expected', 'Result']} widths={[undefined, '82px', '72px', '114px', '18%', '18%']} align={[undefined, 'right', 'right', 'right', undefined, 'left']} rows={d.a!.products.map((x, i) => ({ id: `${i}`, cells: [<b key="p" className="ads-h-wrap">{x.product?.name ?? 'Campaigns with several products'}</b>, x.terms, x.d.clicks.toLocaleString('en-GB'), cash(v, x.d.spendCents), <Expected key="e" w={x} />, x.test.met ? <Tag key="t" tone="danger">Waste</Tag> : x.d.orders ? <Tag key="t" tone="positive">It sells</Tag> : <Tag key="t">Not enough yet</Tag>] }))} /></Card>
        {!no && s && <Card header="What “Block this word” does" description={`Together it stops ${stopsSaid(v, s)}.`} headingLevel={3}><Groups v={v} places={d.a!.places} does /><p className="ads-sub ads-n-under">It is one block of the kind “phrase” in each ad group. A search like “{v.word} new” stops too, also when nobody typed it before.{v.coveredBy ? ` The word “${v.coveredBy}” wastes too: blocking that one stops both.` : ''}</p></Card>}</div>
        : tab === 'searches' ? <SummaryTable label="Searches" density="roomy" stackOnPhone columns={['Search', 'Ad groups', 'Clicks', 'Spent', 'Sold', '']} widths={[undefined, '86px', '82px', '114px', (v.d.orders ?? 0) > 9999 ? '122px' : '86px', '92px']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={[...terms.map((x) => ({ id: x.rowId, cells: [<b key="q" className="ads-h-wrap">{x.text}</b>, x.places, x.clicks.toLocaleString('en-GB'), cash(v, x.spend), x.orders ? <Tag key="o" tone="positive">{plural(x.orders, 'order')}</Tag> : 0, <Button key="b" size="sm" onClick={() => onRow(x.rowId)}>Open</Button>] })), { id: 't', tone: 'total' as const, cells: ['Together', '', v.d.clicks.toLocaleString('en-GB'), cash(v, v.d.spendCents), v.d.orders, ''] }]} />
          : <div className="ads-col ads-gap"><Groups v={v} places={d.a!.places} /><p className="ads-sub">Only the searches with “{v.word}” in them. {v.test.windowDays} days.</p></div>)}</div>}
    </DetailModal>
  )
}
