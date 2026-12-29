'use client'

/**
 * Nexus Brain: it runs the campaigns you have. First what it does alone now, with the buttons that end it; then every product with the
 * Brain and what each part may do; then what it learned and what it did. The Brain works on Amazon only.
 */
import { useMemo, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import type { AdsBrainPageAnswer, AdsBrainPart, AdsBrainProduct, AdsBrainStep } from '@nexus/shared/ads-brain'
import { ADS_BRAIN_PARTS } from '@nexus/shared/ads-brain'
import type { AdsTodayLogHead } from '@nexus/shared/ads-today'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { Banner, EmptyState, Thumbnail, type MenuItemDef } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { modeColumn, type ColDef } from '@/design-system/grid'
import { EditModeBar } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { usePermission } from '@/lib/auth/AuthProvider'
import { marketName, type Where } from '../../_frame'
import { ListCard } from '../../_parts/ListCard'
import { NotRead } from '../../_parts/states'
import { plural } from '../../_today/values'
import type { AddressChange } from '../../_today/useAddress'
import { count, whenCap } from '../../campaigns/_manager/format'
import { useRead } from '../../campaigns/_manager/read'
import { inPlaces } from '../goals/goalWords'
import { Alone } from './Alone'
import { AddProduct, Leave } from './AddProduct'
import { saveBrainSteps } from './brainApi'
import { BrainWindow } from './BrainWindow'
import { aloneOf, closedOf, heldWords, PART, placeOf, rowOf, STEP, type PartRow } from './brainWords'
import { Learned } from './Learned'
import { LookSteps } from './LookSteps'
import { useBrainActs } from './useBrainActs'

const cell = 'nds-ag-cell', STEPS = (['OFF', 'WATCH', 'ASK', 'AUTO'] as const).map((s) => ({ value: s, label: STEP[s], note: { OFF: 'It does not look', WATCH: 'It decides and writes it down', ASK: 'It asks you before each change', AUTO: 'It does it alone, inside your limits' }[s] }))
type Draft = Readonly<Record<string, AdsBrainStep>>
/** A product with the steps that are picked and not saved: a new pick is a new line, so its cells are drawn again. */
type Line = AdsBrainProduct & { picked: Partial<Record<AdsBrainPart, AdsBrainStep>> }

export function Brain({ q, put, where, markets }: { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void; where: Where; markets: readonly string[] | null }) {
  const read = useRead<AdsBrainPageAnswer>(`/advertising/automation/brain/page${markets?.length ? `?markets=${markets.join(',')}` : ''}`), head = useRead<AdsTodayLogHead>('/advertising/today/log-head?maker=brain'), router = useRouter(), rights = [usePermission(FEATURES.adsAutomationManage), usePermission(FEATURES.adsCampaignsManage), usePermission(FIELDS.financialsAdspendView)], held = !rights[0] ? 'Needs the permission to change the automation' : !rights[1] ? 'Needs the permission to change campaigns' : !rights[2] ? 'Needs the permission to see money' : null
  const again = useRef(read.again); again.current = read.again
  const t = useBrainActs(async () => { again.current() }), a = read.data, [draft, setDraft] = useState<Draft>({}), [look, setLook] = useState(false), [add, setAdd] = useState(false), [away, setAway] = useState<AdsBrainProduct | null>(null), [text, setText] = useState(''), order = useRef<() => string[]>(() => []), doing = useRef(held); doing.current = held
  const rows = useMemo(() => a?.products ?? null, [a]), lines = useMemo(() => rows?.map((r): Line => ({ ...r, picked: Object.fromEntries(ADS_BRAIN_PARTS.flatMap((x) => (draft[`${r.id}:${x}`] ? [[x, draft[`${r.id}:${x}`]!]] : []))) })) ?? null, [rows, draft]), open = q.get('open') ? rows?.find((r) => r.id === q.get('open')) ?? null : null, changed: Array<{ row: PartRow; to: AdsBrainStep }> = useMemo(() => Object.entries(draft).flatMap(([id, to]) => { const cut = id.lastIndexOf(':'), p = rows?.find((r) => r.id === id.slice(0, cut)); return p ? [{ row: rowOf(p, id.slice(cut + 1) as AdsBrainPart), to }] : [] }), [draft, rows])
  const cols = useMemo((): ColDef<Line>[] => [
    { colId: 'name', headerName: 'Product', flex: 1.5, minWidth: 204, valueGetter: (p) => p.data?.name, cellRenderer: (p: { data: Line }) => <span className="ads-i-tree"><Thumbnail src={p.data.imageUrl} alt="" /><span className="ads-two-line nm"><b title={p.data.name}>{p.data.name}</b><em>{marketName(p.data.market)}, {plural(p.data.campaigns, 'campaign')}{p.data.enrolled ? '' : ', only some of them'}</em></span></span> },
    { colId: 'waits', headerName: 'For you', width: 104, cellClass: cell, valueGetter: (p) => p.data?.waiting, cellRenderer: (p: { data: Line }) => (p.data.waiting ? <Tag tone="info">{plural(p.data.waiting, 'question')}</Tag> : <span className="ads-muted">0</span>) },
    ...ADS_BRAIN_PARTS.map((part): ColDef<Line> => ({ flex: 1, minWidth: 115, headerTooltip: `${PART[part].name}: ${PART[part].says}`, suppressHeaderMenuButton: true, ...modeColumn<Line>(part, {
      header: PART[part].short, steps: STEPS, value: (r) => { const n = r.parts[part]; return r.picked[part] ?? (n.held ? { set: n.step, acts: n.does, heldBy: { label: heldWords(n)! } } : n.step) }, pending: (r) => part in r.picked,
      heldOption: (r, step) => closedOf(part, r.parts[part], step as AdsBrainStep), lockReason: (r) => doing.current ?? (r.enrolled ? null : 'Only some of its campaigns are with the Brain. Open it, then “Campaigns”') }) })),
  ], [])
  const menu = (r: AdsBrainProduct): MenuItemDef[] => [{ id: 'o', label: 'Open', onSelect: () => put({ open: r.id }, true) }, { id: 'w', label: 'What it would do', onSelect: () => put({ open: r.id, btab: 'would' }, true) }, { id: 'c', label: 'Leave out a campaign…', onSelect: () => put({ open: r.id, btab: 'camps' }, true) }, { id: 'l', label: 'Lock a value…', onSelect: () => put({ open: r.id, btab: 'limits' }, true) }, { id: 'h', label: 'What it did', onSelect: () => router.push(`/marketing/ads/changelog?maker=brain&product=${encodeURIComponent(r.productId)}`) }, ...(r.enrolled ? [{ id: 'x', label: 'Take away from the Brain…', tone: 'danger' as const, disabled: !!held, onSelect: () => setAway(r) }] : [])]
  if (read.error && !a) return <NotRead what="The Brain" onRetry={() => read.again()}>This does not mean that it is off: what it may do, it goes on doing. “Stop all” at the top works. {read.error}</NotRead>
  if (!a || !rows) return <><Skeleton height={160} /><Skeleton height={96} /><Skeleton height={320} /></>
  const alone = aloneOf(rows), waits = rows.reduce((n, r) => n + r.waiting, 0), h = head.data, products = new Set(alone.map((r) => r.product.id)).size
  // The head counts the changes of everybody: only the lines of the Brain are its own.
  const lost = (h?.by ?? []).filter((b) => b.maker === 'brain').reduce((n, b) => n + b.bad, 0)
  return (
    <>
      <Alone a={a} t={t} held={held} onOpen={(id) => put({ open: id }, true)} />
      {a.unread.length > 0 && <NotRead what={a.unread.join('; ')} onRetry={() => read.again()}>These products are missing below. What the Brain may do there, it goes on doing.</NotRead>}
      {a.server !== 'on' && <Banner tone="info" title={a.server === 'off' ? 'The Brain is switched off on the server' : 'The server lets the Brain only watch'}>What you set here is kept, and starts to work when the server allows it.</Banner>}
      <Tiles metrics={[
        { label: 'The Brain works alone on', value: plural(products, 'product'), accent: products ? 'var(--nds-warning)' : 'var(--nds-success)', hint: alone.length ? [...new Set(alone.map((r) => PART[r.part].name))].join(', ') : 'it only looks, or asks you' },
        { label: 'Questions for you', value: count(waits), accent: waits ? 'var(--nds-warning)' : 'var(--nds-success)', hint: waits ? 'on Suggestions' : 'nothing waits', ...(waits ? { onClick: () => router.push('/marketing/ads/suggestions') } : {}) },
        { label: 'Changes of the Brain, 7 days', value: h ? count(h.makers.brain ?? 0) : head.error ? 'Not read' : '…', accent: 'var(--nds-primary)', hint: h ? `${lost ? `${count(lost)} did not arrive` : h.makers.brain ? 'all arrived' : 'nothing changed'}${h.older ? `, read back to ${whenCap(h.older)}` : ''}` : undefined, onClick: () => router.push('/marketing/ads/changelog?maker=brain') },
        { label: 'Products with the Brain', value: count(rows.length), accent: 'var(--nds-viz-cat-1)', hint: a.sharedLive ? `and ${plural(a.sharedLive, 'campaign')} of several products` : inPlaces(where.words) },
      ]} />
      <ListCard<Line> noun="products with the Brain" one="product with the Brain" rows={lines} total={rows.length} cols={cols} kind="media" pager={false} remember="ads-brain" searchWords="Search a product" searchIn={(r) => `${r.name} ${r.sku} ${marketName(r.market)}`} q={text} onQ={setText} order={order} onOpen={(r) => put({ open: r.id }, true)} rowMenu={menu} rowMenuName={(r) => `More for ${placeOf(r)}`} cardSub={(r) => `${marketName(r.market)}, ${plural(r.campaigns, 'campaign')}`}
        handlers={{ onMode: (r: AdsBrainProduct, next: string, part: string) => setDraft((d) => { const id = `${r.id}:${part}`, { [id]: _, ...rest } = d; return r.parts[part as AdsBrainPart].step === next ? rest : { ...rest, [id]: next as AdsBrainStep } }) }}
        actions={<Button size="sm" variant="primary" heldReason={held} onClick={() => setAdd(true)}><Plus size={14} aria-hidden /> Add a product…</Button>}
        nothing={rows.length ? <EmptyState title="No product fits" description="Take the words away to see the others." /> : <EmptyState title={`The Brain has no product ${/^All\b/.test(where.words) ? 'yet' : inPlaces(where.words)}`} description="Add a product. It starts with Watch: it writes down what it would do and changes nothing." action={<Button variant="primary" heldReason={held} onClick={() => setAdd(true)}>Add a product…</Button>} />}
        foot={<p className="ads-small ads-sub ads-listfoot">Watch = the Brain writes down what it would do and changes nothing. Your own lock or bid always wins. The Brain never deletes a campaign, and the bidding type stays “down only”.</p>} />
      <Learned rows={rows} />
      {changed.length > 0 && <EditModeBar message={<><b>{plural(changed.length, 'part')}</b> with a new step, not saved</>} count={changed.length} applyLabel="Look and save…" onApply={() => setLook(true)} onDiscard={() => setDraft({})} />}
      {look && <LookSteps list={changed} onClose={() => setLook(false)} onSave={() => { setLook(false); setDraft({}); void t.run('step', changed.map((c) => c.row), () => saveBrainSteps(changed.map((c) => c.row), (r) => changed.find((c) => c.row.id === r.id)!.to)) }} />}
      {add && <AddProduct where={where} have={rows} t={t} onClose={() => setAdd(false)} />}
      {away && <Leave p={away} t={t} onClose={() => setAway(null)} />}
      {open && <BrainWindow key={open.id} p={open} ids={order.current().length ? order.current() : rows.map((r) => r.id)} tab={q.get('btab') ?? 'parts'} currency={where.places.find((x) => x.channel === 'AMAZON' && x.market === open.market)?.currency ?? 'EUR'} t={t} held={held} onTab={(id) => put({ btab: id === 'parts' ? null : id })} onGo={(id) => put({ open: id })} onClose={() => put({ open: null, btab: null })} onLeave={() => { put({ open: null, btab: null }); setAway(open) }} />}
    </>
  )
}
