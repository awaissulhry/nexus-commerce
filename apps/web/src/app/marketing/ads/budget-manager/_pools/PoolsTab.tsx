'use client'

/** Shared money: one amount a day for several campaigns, and how Nexus shares it. Two systems, one list. */
import { useCallback, useMemo, useState } from 'react'
import { Layers, Plus } from 'lucide-react'
import { Banner, EmptyState, Listbox, Modal, type Metric } from '@/design-system/components'
import { EditModeBar } from '@/design-system/patterns'
import { modeColumn, type ColDef } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import '../../rules-automation/dayparting/hours.css'
import { AdsLink, ChannelMark, marketName, useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { Tiles } from '../../_parts/money/Fit'
import { headRoom } from '../../_parts/money/room'
import { euro, many, pct } from '../../_parts/money/format'
import { Review, type Results } from '../../_parts/money/Review'
import { ListCard } from '../../_parts/ListCard'
import { sideBySide } from '../../_parts/words'
import { NotRead, ReadingLines } from '../../_parts/states'
import { emitAdsChange, useAdsSync } from '../../rules-automation/_shared/adsBus'
import { call, useRead } from '../../rules-automation/dayparting/_data/api'
import { relativeWords } from '../../rules-automation/dayparting/_model/clock'
import { useCamps } from '../_data/useCamps'
import { loses } from '../_model/camps'
import type { TabProps } from '../_month/MonthTab'
import { CLAMP, dayOf, deadWords, HOW, ideasOf, MODE, modesOf, poolSub, restWords, sumOf, type Pool, type PoolLook, type PoolMode } from './pools'
import { PartsList, Shares, TwoColours, type PartLine } from './parts'
import { PoolWindow } from './PoolWindow'

const CELL = 'nds-ag-cell nds-ag-cell-clip', NEW = '/marketing/ads/budget-manager/new-pool'
export const editHref = (p: Pool) => `${NEW}?mode=edit&id=${encodeURIComponent(p.key)}`
type Row = Pool & { id: string }
/** What one of them would share now, line by line. */
export const partLines = (p: Pool, look: PoolLook | null): PartLine[] => p.campaigns.map((c) => { const n = look?.parts.find((x) => x.partId === c.partId), own = [c.minCents != null && `lowest ${euro(c.minCents, p.currency)}`, c.maxCents != null && `highest ${euro(c.maxCents, p.currency)}`].filter(Boolean).join(', '); return { id: c.partId, name: c.name, sub: <>{[c.channel === 'EBAY' ? 'eBay' : 'Amazon', c.market && marketName(c.market), /enabled|running|active/i.test(c.status) ? 'on' : c.status.toLowerCase()].filter(Boolean).join(' · ')}{own && <><br />Its own {own}</>}</>, now: c.budgetCents, next: n?.nextCents ?? null, note: c.noWrite ? 'only read' : n?.clamp ? (n.clamp === 'held' && n.heldBy ? n.heldBy : CLAMP[n.clamp]) : undefined, currency: p.currency } })

export function PoolsTab({ q, put, held }: Pick<TabProps, 'q' | 'put' | 'held'>) {
  const where = useWhere(), router = useRouter(), read = useRead<{ pools: Pool[] }>('money-pages/pools', { every: 300_000 }), camps = useCamps(where)
  useAdsSync(['ads.budget.changed'], useCallback(() => void read.again(), [read.again]))
  const [draft, setDraft] = useState<Record<string, PoolMode>>({}), [look, setLook] = useState(false), [sure, setSure] = useState<Pool | null>(null), [bad, setBad] = useState<string | null>(null), [pick, setPick] = useState('')
  const pools = useMemo(() => read.data?.pools.filter((p) => !p.campaigns.length || p.campaigns.some((c) => where.has(c.channel, c.market))) ?? null, [read.data, where]), rows = useMemo(() => pools?.map((p): Row => ({ ...p, id: p.key, mode: draft[p.key] ?? p.mode })) ?? null, [pools, draft]), changed = (pools ?? []).filter((p) => p.key in draft), openKey = q.get('open'), open = pools?.find((p) => p.key === openKey) ?? null
  const shown = pools?.find((p) => p.key === pick) ?? pools?.find((p) => p.mode !== 'OFF') ?? pools?.[0] ?? null, share = useRead<PoolLook>(shown ? `money-pages/pools/look?key=${encodeURIComponent(shown.key)}` : null, { keep: false }), dead = deadWords(share.data)
  const show = (p: Pool, t?: string) => put({ open: p.key, t: t ?? null })
  const taken = useMemo(() => new Set((read.data?.pools ?? []).flatMap((p) => p.campaigns.flatMap((c) => c.campaignId ?? []))), [read.data])
  const ideas = useMemo(() => (camps.camps && read.data ? ideasOf(camps.camps.map((c) => ({ id: c.line.id, name: c.line.name, productId: c.line.products.count === 1 ? c.line.products.first[0]?.id ?? null : null, product: c.line.products.first[0]?.name ?? '', market: c.line.market, marketName: c.line.market ? marketName(c.line.market) : '', currency: c.line.currency, budgetCents: c.budget, usedPct: c.used?.pct ?? null, empty: c.empty || (c.used?.pct ?? 0) >= 100, earns: loses(c) === false, can: !c.held && c.may && c.line.status === 'on' })), taken) : null), [camps.camps, read.data, taken])

  const cols = useMemo((): ColDef<Row>[] => ([
    { colId: 'name', headerName: 'Shared money', flex: 1, minWidth: 236, cellClass: CELL, valueGetter: (p) => p.data?.name, cellRenderer: ({ data: p }: { data: Row }) => <span className="ads-m-rn"><span style={{ display: 'inline-flex', gap: 3 }}>{[...new Set(p.campaigns.map((c) => c.channel))].map((c) => <ChannelMark key={c} channel={c.toLowerCase()} size={16} />)}</span><span className="ads-two-line"><b>{p.name}</b><em>{poolSub(p)}</em></span></span> },
    { width: 136, ...modeColumn<Row>('mode', { header: 'Mode', steps: (['OFF', 'WATCH', 'HAND', 'AUTO'] as const).map((v) => ({ value: v, label: MODE[v].w })), heldOption: (p, step) => (modesOf(p.system).includes(step as PoolMode) ? null : step === 'AUTO' ? 'Planned: over two shops Nexus does not move money alone' : 'Only over two shops: Amazon alone has Auto'), pending: (p) => p.key in draft }) },
    { colId: 'day', headerName: 'Money a day', width: 132, type: 'rightAligned', valueGetter: (p) => p.data?.dayCents, valueFormatter: (p) => (p.data ? dayOf(p.data) : '') },
    { colId: 'parts', headerName: 'Parts now', width: 200, cellClass: 'nds-ag-cell', sortable: false, cellRenderer: ({ data: p }: { data: Row }) => (p.campaigns.length ? <Shares values={p.campaigns.map((c) => c.budgetCents)} label={`Parts now: ${p.campaigns.map((c) => `${c.name} ${euro(c.budgetCents, p.currency)}`).join(', ')}`} /> : <span className="ads-muted">No campaign yet</span>) },
    { colId: 'now', headerName: 'They have now', width: 136, type: 'rightAligned', valueGetter: (p) => p.data && sumOf(p.data), valueFormatter: (p) => euro(p.value as number, p.data?.currency) },
    { colId: 'moved', headerName: 'Moved 7 d', width: 128, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.moved7d, cellRenderer: ({ data: p }: { data: Row }) => <span className="ads-num">{p.moved7d || !p.would7d ? many(p.moved7d, 'time') : <span className="ads-muted" title="It only watched: nothing was sent">{p.would7d} noted</span>}</span> },
    { colId: 'last', headerName: 'Last look', width: 128, valueGetter: (p) => p.data?.lastLookAt ?? '', valueFormatter: (p) => (p.value ? relativeWords(p.value as string) : 'Never') },
    { colId: 'rest', headerName: 'Rest between moves', width: 160, hide: true, valueGetter: (p) => p.data?.restMinutes, valueFormatter: (p) => restWords(p.value as number) }, { colId: 'most', headerName: 'Biggest move', width: 130, hide: true, type: 'rightAligned', valueGetter: (p) => p.data?.mostPct, valueFormatter: (p) => pct(p.value as number) },
  ] satisfies ColDef<Row>[]).map((c): ColDef<Row> => ({ ...headRoom(c), equals: () => false })), [draft])

  if (read.error && !read.data) return <NotRead what="Your shared money" onRetry={() => void read.again()}>It goes on as before.</NotRead>
  if (!pools) return <ReadingLines rows={5} label="the shared money" />
  const on = pools.filter((p) => p.mode !== 'OFF'), money = (ps: readonly Pool[], f: (p: Pool) => number) => { const by = new Map<string, number>(); for (const p of ps) by.set(p.currency, (by.get(p.currency) ?? 0) + f(p)); return sideBySide([...by].map(([c, v]) => euro(v, c))) || '–' }, would = pools.reduce((a, p) => a + p.would7d, 0), moved = pools.reduce((a, p) => a + p.moved7d, 0)
  const tiles: Metric[] = [
    { label: 'Shared each day', value: money(on, (p) => p.dayCents), accent: 'var(--nds-primary)', hint: `${pools.filter((p) => p.mode === 'AUTO').length} by itself, ${pools.filter((p) => p.mode === 'WATCH').length} on Watch, ${pools.length - on.length} off` }, { label: 'Budgets of their campaigns now', value: money(on, sumOf), accent: 'var(--nds-viz-cat-1)', hint: many(on.reduce((a, p) => a + p.campaigns.length, 0), 'campaign') },
    { label: moved ? 'Moved money, 7 days' : 'Would have moved, 7 days', value: moved || would, accent: 'var(--nds-warning)', hint: moved ? 'Looks that moved money' : would ? 'It only watched: nothing was sent' : 'Nothing was out of place' }, { label: 'Campaigns that could share', value: ideas ? ideas.reduce((a, x) => a + x.ids.length, 0) : '…', accent: 'var(--nds-success)', hint: ideas ? `${many(ideas.length, 'idea')} below` : 'Reading' },
  ]
  const make = <Button size="sm" variant="primary" heldReason={held} onClick={() => router.push(NEW)}><Plus size={14} aria-hidden /> New shared money</Button>
  return <>
    <Tiles metrics={tiles} linkAs={AdsLink} />
    <p className="ads-m-note"><Layers size={14} aria-hidden /><span><b>Shared money</b> is one amount a day for several campaigns. Nexus gives more of it to the ones that do well. All together it stays about the amount: the lowest budgets of the campaigns can bring it a little over. Over two shops Nexus moves nothing alone: you press.</span></p>
    {bad && <Banner tone="danger" title="It was not deleted" onDismiss={() => setBad(null)}>{bad}</Banner>}
    {!pools.length ? <div className="ads-card"><EmptyState title="No shared money yet" description="Put campaigns together that sell the same product. One amount a day, and more of it for the ones that do well." action={make} /></div>
      : <ListCard<Row> noun="shared amounts" remember="budget-pools" rows={rows} total={pools.length} cols={cols} kind="two-line" pager={false} searchWords="Search" searchIn={(p) => `${p.name} ${p.campaigns.map((c) => c.name).join(' ')}`} onOpen={(p) => show(p)} actions={make} cardSub={poolSub}
        handlers={{ onMode: held ? undefined : (p: Row, v: string) => setDraft((d) => { const { [p.key]: _was, ...rest } = d; return pools.find((x) => x.key === p.key)?.mode === v ? rest : { ...rest, [p.key]: v as PoolMode } }) }}
        rowMenu={(p) => [{ id: 'o', label: 'Open', onSelect: () => show(p) }, { id: 'e', label: held ? 'Look at it' : 'Change…', onSelect: () => router.push(editHref(p)) }, { id: 'c', label: 'Copy…', disabled: !!held, onSelect: () => router.push(`${NEW}?copy=${encodeURIComponent(p.key)}`) }, { id: 'h', label: 'History', onSelect: () => show(p, 'moves') }, { id: 's', separator: true as const }, { id: 'x', label: 'Delete, budgets stay…', disabled: !!held, onSelect: () => setSure(p) }]} rowMenuName={(p) => `More for ${p.name}`} nothing={<EmptyState title="Nothing fits this search" />} />}
    <div className="ads-m-side">
      {shown && <Card title="Who gets what" sub={`${euro(sumOf(shown), shown.currency)} together now. ${shown.mode === 'AUTO' ? 'Nexus shares' : 'Nexus would share'} ${dayOf(shown)}: ${HOW[shown.how].w.toLowerCase()}.`} right={<Listbox size="sm" width={230} ariaLabel="Which shared money" value={shown.key} onChange={setPick} options={pools.map((p) => ({ value: p.key, label: p.name }))} />}>
        <TwoColours now="Now" then="What Nexus would set" />
        {share.error && !share.data ? <p className="ads-sub">What it would share could not be read. <Button size="sm" variant="link" onClick={() => void share.again()}>Try again</Button></p> : dead && <Banner tone={share.data?.dead === 'off' ? 'info' : 'warning'} title={dead.t} action={<Button size="sm" onClick={() => show(shown)}>Look…</Button>}>{dead.why}</Banner>}
        <PartsList parts={partLines(shown, share.data)} /></Card>}
      <Card title="Good to share" sub="Same product and market: one campaign runs out, another does not use its money.">
        {!ideas ? <p className="ads-sub">{camps.error ? 'The campaigns could not be read.' : 'Reading the campaigns'}</p> : !ideas.length ? <p className="ads-sub">No idea now. It needs a campaign that runs out and earns, and one beside it that hardly uses its money.</p>
          : <ul className="ads-m-ideas">{ideas.map((x) => <li key={x.id}><span className="ads-two-line"><b>{x.name}</b><em>“{x.empty}” runs out. “{x.idle}” uses {pct(x.idlePct)}.</em></span><span className="ads-num">{euro(x.dayCents, x.currency)} a day</span><Button size="sm" heldReason={held} onClick={() => router.push(`${NEW}?camps=${encodeURIComponent(x.ids.join(','))}&name=${encodeURIComponent(x.name.split(',')[0]!)}`)}>Share it…</Button></li>)}</ul>}</Card>
    </div>
    {changed.length > 0 && <EditModeBar message={<><b>{changed.length} with a new mode</b>, not saved</>} count={changed.length} applyLabel="Look and save…" onApply={() => setLook(true)} onDiscard={() => setDraft({})} />}
    {look && <ModeReview pools={changed.map((p) => ({ p, to: draft[p.key]! }))} onSent={(ok) => { setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !ok.includes(k)))); void read.again() }} onClose={() => setLook(false)} />}
    {sure && <Modal open onClose={() => setSure(null)} size="sm" title={`Delete “${sure.name}”?`} subtitle="Every campaign keeps the budget it has now." footer={<><span className="ads-grow" /><Button onClick={() => setSure(null)}>Keep it</Button><Button variant="danger" onClick={() => { const p = sure; setSure(null); void call('POST', 'money-pages/pools/remove', { key: p.key }).then((a) => { if (!a.ok) setBad(a.error); void read.again() }) }}>Delete</Button></>}><p className="ads-sub">Its history goes with it. This cannot be taken back. To stop it for a while, set it to Off.</p></Modal>}
    {open && <PoolWindow key={open.key} pool={open} ids={pools.map((p) => p.key)} tab={q.get('t')} held={held} onTab={(t) => put({ t })} onGo={(key) => put({ open: key, t: null })} onChanged={() => void read.again()} onClose={() => put({ open: null, t: null })} />}
  </>
}

/** A new mode is looked at before it counts: Auto moves real money by itself. */
export function ModeReview({ pools, onSent, onClose }: { pools: ReadonlyArray<{ p: Pool; to: PoolMode }>; onSent: (ok: string[]) => void; onClose: () => void }) {
  const [fixed] = useState(pools), put = async (key: string, mode: PoolMode, words: string): Promise<Results[string]> => { const a = await call<{ ok: boolean; error?: string }>('POST', 'money-pages/pools/mode', { key, mode }); return a.ok && a.body?.ok !== false ? { ok: true, words } : { ok: false, words: `Not saved: ${a.body?.error ?? a.error}` } }
  const all = async (f: (x: (typeof fixed)[number]) => Promise<Results[string]>) => { const out: Results = {}; for (const x of fixed) out[x.p.key] = await f(x); emitAdsChange('ads.budget.changed'); return out }
  return <Review title={fixed.length === 1 ? `“${fixed[0]!.p.name}” to ${MODE[fixed[0]!.to].w}` : `Change ${fixed.length} modes`} saveLabel={`Save ${fixed.length}`} summary="The mode is saved in Nexus." labels={{ undo: 'Take back', undoing: 'One moment…' }} ackLabel={fixed.some((x) => x.to === 'AUTO') ? 'I understand: on Auto Nexus moves these budgets by itself' : undefined}
    changes={fixed.map(({ p, to }) => ({ id: p.key, where: p.name, what: 'Mode', now: MODE[p.mode].w, next: MODE[to].w, raise: to === 'AUTO', note: to === 'AUTO' ? `It may move money at its next look, at most ${p.mostPct}% of ${dayOf(p)} in one step` : MODE[to].says }))}
    send={() => all((x) => put(x.p.key, x.to, 'Saved'))} back={async () => all(async (x) => ({ ...await put(x.p.key, x.p.mode, 'As before'), verb: 'taken back' }))} onSent={(r) => onSent(Object.entries(r).filter(([, x]) => x.ok).map(([k]) => k))} onClose={onClose} />
}
