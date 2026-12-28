'use client'

/** Tab Campaigns: may Nexus change it, its limits, its locks, who works there. Every edit is a draft; one look before anything is saved. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ALONE } from '@nexus/shared/ads-manager'
import { ChevronDown, LockKeyhole, Moon } from 'lucide-react'
import { Banner, EmptyState, Menu } from '@/design-system/components'
import type { FilterDimension } from '@/design-system/patterns'
import { switchColumn, type ColDef } from '@/design-system/grid'
import { Button, Checkbox, Tag, Tooltip } from '@/design-system/primitives'
import '../../../campaigns/_manager/manager.css'
import { AdsLink, ChannelMark, marketName, useWhere } from '../../../_frame'
import { Name } from '../../../_parts/money/Fit'
import { EditNum } from '../../../_parts/money/parts'
import { Review, type Results } from '../../../_parts/money/Review'
import { headRoom } from '../../../_parts/money/room'
import { ListCard } from '../../../_parts/ListCard'
import { SaveBar } from '../../../_parts/SaveBar'
import { NotRead, ReadingLines } from '../../../_parts/states'
import { waitWords } from '../../../_parts/stopTime'
import type { AddressChange } from '../../../_today/useAddress'
import { plural, sumWords } from '../../../_today/values'
import { outcomeSaid, queuedOf } from '../../../budget-manager/_camps/steps'
import { dayWords, money, unitsOf } from '../../../campaigns/_manager/format'
import { SHOP_SAYS, SHOP_WORDS, shopTone, STATUS_WORDS } from '../../../campaigns/_manager/levels'
import { sendSteps, stopWaiting, takeBack, wrote, type Outcome } from '../../../campaigns/_manager/send'
import { emitAdsChange } from '../../_shared/adsBus'
import { ALONE_SAYS, backCamps, edit, editMany, folderOf, faultOf, faultsIn, GAPS, groupsOf, hasGap, inGroup, linesOf, locksOf, lockWords, mayOf, mayWord, movedOf, NO_GROUP, retidy, sendCamps, stepsOf, valueOf, type Camp, type CampDraft, type CampGroup, type CampStep, type Edit, type Gap, type GroupBy, type NumField } from './camps'
import { CHANGE_NEEDS_MONEY, NEEDS_MONEY } from '../../../_shared/whole'
import { CampaignWindow, LockWindow, NumberWindow, RulesWindow, StatusWindow, type NumKind } from './CampWindows'
import { useRoomCamps } from './useRoomCamps'

const VIEWS = [{ value: 'campaign', label: 'Campaigns' }, { value: 'portfolio', label: 'Portfolios' }, { value: 'product', label: 'Products' }, { value: 'market', label: 'Markets' }], CELL = 'nds-ag-cell', NEW_RULE = '/marketing/ads/rules-automation/budget/new-budget'
const TYPE: Readonly<Record<string, string>> = { down_only: 'Down only', up_and_down: 'Up and down', fixed: 'Fixed', rule_based: 'By a rule at Amazon' }
const PLANNED = 'Planned: nothing in Nexus reads this word yet', DOWN = 'Nexus works only with “down only”. It is never switched here'
type Win = { w: 'lock' | 'rules' | 'status'; ids: string[] } | { w: 'num'; ids: string[]; kind: NumKind }
/** A row as the table keeps it: the switch reads its own field. */
interface Row extends Camp { mayNow: boolean }

export function Campaigns({ q, put, held, onDirty }: { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void; held: string | null; onDirty: (n: number) => void }) {
  const where = useWhere(), read = useRoomCamps(where), { camps } = read, [draft, setDraft] = useState<CampDraft>({}), [win, setWin] = useState<Win | null>(null), [look, setLook] = useState<{ steps: CampStep[]; before: Camp[] } | null>(null)
  const byId = useMemo(() => new Map((camps ?? []).map((c) => [c.id, c])), [camps]), n = Object.keys(draft).length, by = (['portfolio', 'product', 'market'] as const).find((x) => x === q.get('by')) ?? null, group = q.get('gr'), rules = useMemo(() => new Map((read.rules.rules ?? []).map((r) => [r.id, r])), [read.rules.rules])
  useEffect(() => { if (camps && !look) setDraft((d) => retidy(d, camps)) }, [camps, look])
  useEffect(() => { onDirty(n); return () => onDirty(0) }, [n, onDirty])
  const change = useCallback((c: Camp, e: Edit) => setDraft((d) => edit(d, c, e)), []), put1 = useRef(change); put1.current = change

  // ── what is shown ──
  const list = (k: string) => q.get(k)?.split(',').filter(Boolean) ?? [], fMay = list('may'), fGap = list('gap') as Gap[], fPo = list('po'), fPr = list('pr'), fSt = list('st'), fShop = list('shop')
  const inIt = (c: Camp) => { if (!group) return true; const i = group.indexOf(':'); return inGroup(c, group.slice(0, i) as GroupBy, group.slice(i + 1)) }
  // The filters read what is stored: a row does not go away under the hand that changes it.
  const fits = (c: Camp, skip = '') => inIt(c) && (skip === 'may' || !fMay.length || fMay.includes(mayWord(c))) && (skip === 'gap' || !fGap.length || fGap.some((g) => hasGap(c, g))) && (skip === 'po' || !fPo.length || fPo.includes(folderOf(c)[0])) && (skip === 'pr' || !fPr.length || c.line.products.first.some((p) => fPr.includes(p.id))) && (skip === 'st' || !fSt.length || fSt.includes(c.line.status)) && (skip === 'shop' || !fShop.length || fShop.includes(c.line.delivery?.shop ?? 'unknown'))
  const rows = camps?.filter((c) => fits(c)).map((c): Row => ({ ...c, mayNow: mayOf(c, draft) })) ?? null, lowOn = fGap.includes('low'), clear = () => put({ may: null, gap: null, po: null, pr: null, st: null, shop: null, gr: null, f: null })
  const multi = (key: string, label: string, value: string[], of: (c: Camp) => Array<readonly [string, string]>): FilterDimension => { const m = new Map<string, { label: string; count: number }>(); for (const c of (camps ?? []).filter((x) => fits(x, key))) for (const [v, l] of of(c)) m.set(v, { label: l, count: (m.get(v)?.count ?? 0) + 1 }); for (const v of value) if (!m.has(v)) m.set(v, { label: v, count: 0 }); return { key, label, kind: 'multiselect', value, onChange: (v) => put({ [key]: v.join(',') || null }), options: [...m].map(([v, o]) => ({ value: v, ...o })).sort((a, b) => b.count - a.count), searchable: m.size > 8 } }
  const filters: FilterDimension[] = [
    multi('may', 'Nexus may', fMay, (c) => [[mayWord(c), { yes: 'Yes', no: 'No', read: 'Only read' }[mayWord(c)]]]),
    { key: 'gap', label: 'Look at', kind: 'multiselect', value: fGap, onChange: (v) => put({ gap: v.join(',') || null }), options: (Object.keys(GAPS) as Gap[]).filter((g) => !['lo', 'hi', 'both'].includes(g) || !camps?.length || camps.some((c) => !c.hidden)).map((g) => ({ value: g, label: GAPS[g], count: (camps ?? []).filter((c) => fits(c, 'gap') && hasGap(c, g)).length })) },
    multi('po', 'Portfolio', fPo, (c) => [folderOf(c)]),
  ]
  const more: FilterDimension[] = [multi('pr', 'Product', fPr, (c) => c.line.products.first.map((p) => [p.id, p.name] as const)), multi('st', 'Status', fSt, (c) => [[c.line.status, STATUS_WORDS[c.line.status]]]), multi('shop', 'At the shop', fShop, (c) => [[c.line.delivery?.shop ?? 'unknown', SHOP_WORDS[c.line.delivery?.shop ?? 'unknown']]])]

  const cols = useMemo((): ColDef<Row>[] => {
    const why = (c: Camp) => held ?? c.held, text = (colId: string, headerName: string, width: number, f: (c: Row) => string | number | null, o: ColDef<Row> = {}): ColDef<Row> => ({ colId, headerName, width, hide: true, cellClass: CELL, valueGetter: (p) => p.data && f(p.data), ...o })
    const num = (k: NumField, headerName: string, width: number, unit: '€' | '%', o: ColDef<Row> = {}): ColDef<Row> => ({ colId: k, headerName, width, cellClass: CELL, suppressHeaderMenuButton: true, valueGetter: (p) => p.data && valueOf(p.data, k, draft), ...o, cellRenderer: ({ data: c }: { data: Row }) => c.hidden && k !== 'own' ? <span className="ads-muted" title={NEEDS_MONEY}>–</span> : c.ebay ? <span className="ads-muted">{k === 'target' ? 'By rate' : '–'}</span> : unit === '€' && unitsOf(c.line.currency ?? 'EUR') !== 100 ? <span>{c[k] === null ? 'None' : money(c[k], c.line.currency)}</span>
      : <EditNum value={valueOf(c, k, draft)} was={c[k]} quiet none="None" unit={unit} currency={c.line.currency} w={unit === '%' ? 66 : 74} bad={faultOf(c, k, draft)} held={why(c)} label={`${headerName}, ${c.line.name}`} onChange={(v) => put1.current(c, { [k]: v })} /> })
    const planned = (colId: string, headerName: string) => text(colId, headerName, 180, () => 'Planned', { cellRenderer: () => <Tooltip label={PLANNED} portal><span className="ads-muted" tabIndex={0}>Planned</span></Tooltip> })
    return ([
      { colId: 'name', headerName: 'Campaign', flex: 1, minWidth: 300, cellClass: 'nds-ag-cell nds-ag-cell-clip', valueGetter: (p) => p.data?.line.name, cellRenderer: ({ data: c }: { data: Row }) => <span className="ads-m-rn"><ChannelMark channel={c.line.channel} size={18} /><span className="ads-two-line"><b><Name full={c.line.name} /></b><em className="ads-m-in" title={c.line.portfolio?.name}><span>{c.line.portfolio?.name ?? 'No portfolio'}</span>{c.line.market && <span>{` · ${marketName(c.line.market)}`}</span>}</em></span></span> },
      { width: 112, suppressHeaderMenuButton: true, ...switchColumn<Row>('mayNow', { header: 'Nexus may', label: (c) => `Nexus may change ${c.line.name}`, disabledReason: (c) => why(c), pending: (c) => draft[c.id]?.may !== undefined }) },
      num('target', 'Target ACoS', 116, '%'), num('lo', 'Lowest bid', 112, '€'), num('hi', 'Highest bid', 116, '€'),
      { colId: 'helpers', headerName: 'Helpers', width: 100, hide: lowOn, cellClass: CELL, valueGetter: (p) => p.data?.helpers.length, cellRenderer: ({ data: c }: { data: Row }) => { const face = c.helpers.length ? c.helpers.length : <Tag tone="warning">None</Tag>; return c.ebay ? <span title={c.helpers.join(', ')}>{face}</span> : <Button size="xs" variant="link" heldReason={why(c)} title={c.helpers.join(', ') || undefined} aria-label={`${plural(c.helpers.length, 'helper')} of ${c.line.name}. Choose its budget rules`} onClick={() => setWin({ w: 'rules', ids: [c.id] })}>{face}</Button> } },
      { colId: 'locked', headerName: 'Locked', width: 140, hide: lowOn, cellClass: CELL, valueGetter: (p) => p.data && lockWords(locksOf(p.data, draft)), cellRenderer: ({ data: c }: { data: Row }) => { const w = lockWords(locksOf(c, draft)), was = lockWords(c.locks); return <span className="ads-lv" title={c.lock?.note ?? undefined}>{w && <LockKeyhole size={12} aria-hidden />}{w || <span className="ads-muted">Nothing</span>}{w !== was && <Tag tone="warning">Not saved</Tag>}</span> } },
      { colId: 'low', headerName: 'Bids held low', width: 190, hide: !lowOn, cellClass: CELL, valueGetter: (p) => p.data?.low?.since, cellRenderer: ({ data: c }: { data: Row }) => c.low ? <span className="ads-lv"><Moon size={12} aria-hidden /> {dayWords(c.low.since.slice(0, 10))}, by {c.low.by}</span> : <span className="ads-muted">No</span> },
      { colId: 'status', headerName: 'At the shop', width: 212, cellClass: CELL, valueGetter: (p) => p.data && `${p.data.line.status} ${p.data.line.delivery?.shop}`, cellRenderer: ({ data: c }: { data: Row }) => { const s = c.line.delivery?.shop ?? 'unknown', on = c.line.status === 'on', words = on ? SHOP_WORDS[s] : STATUS_WORDS[c.line.status]; return <Button size="xs" variant="quiet" heldReason={held} title={SHOP_SAYS[s].says} aria-label={`${c.line.name}: ${words}. Stop, pause or start`} onClick={() => setWin({ w: 'status', ids: [c.id] })}><Tag tone={on ? (shopTone(s) === 'danger' ? 'danger' : shopTone(s) === 'positive' ? 'positive' : shopTone(s)) : 'neutral'}>{words}</Tag>{draft[c.id]?.status && <Tag tone="warning">Not saved</Tag>}<ChevronDown size={13} aria-hidden /></Button> } },
      num('bmin', 'Lowest budget', 130, '€', { hide: true }), num('bmax', 'Highest budget', 134, '€', { hide: true }), text('own', 'Limit for your own bids', 190, (c) => { const v = valueOf(c, 'own', draft); return c.ebay ? '–' : v === null ? 'Off' : `${v} ×` }),
      text('budget', 'Budget a day', 130, (c) => c.line.settings?.budgetCents ?? null, { type: 'rightAligned', valueFormatter: (p) => (p.data?.line.settings?.budgetCents == null ? '–' : money(p.data.line.settings.budgetCents, p.data.line.currency)) }),
      text('portfolio', 'Portfolio', 170, (c) => c.line.portfolio?.name ?? 'None'), text('product', 'Product', 190, (c) => c.line.products.first.map((p) => p.name).join(', ') || 'Not known'), text('market', 'Market', 120, (c) => (c.line.market ? marketName(c.line.market) : '–')),
      text('brules', 'Budget rules', 220, (c) => (c.ebay ? '–' : c.rules === null ? 'Not read' : c.rules.map((id) => rules.get(id)?.name ?? '').filter(Boolean).join(', ') || 'None')),
      text('type', 'Bidding type', 130, (c) => (c.ebay ? '–' : TYPE[c.line.settings?.biddingType ?? ''] ?? '–')), planned('method', 'Bid method'), planned('self', 'Bid automation'),
    ] satisfies ColDef<Row>[]).map((c): ColDef<Row> => ({ ...headRoom(c), equals: () => false }))
  }, [draft, held, lowOn, rules])

  // ── the windows and the look ──
  const pickOf = (ids: readonly string[]) => ids.flatMap((id) => byId.get(id) ?? []), picked = win ? pickOf(win.ids) : [], close = () => setWin(null), keep = (e: Edit) => { setDraft((d) => editMany(d, picked, e)); close() }
  const openId = q.get('open'), one = openId ? byId.get(openId) ?? null : null, faults = camps ? faultsIn(camps, draft) : [], start = () => { if (camps) { const mine = camps.filter((c) => draft[c.id]); setLook({ steps: stepsOf(mine, draft, rules), before: mine }) } }
  const bulk = (cs: readonly Row[]) => {
    const can = cs.filter((c) => !c.held), ids = can.map((c) => c.id), out = cs.length - can.length, amazon = can.filter((c) => !c.ebay).map((c) => c.id), why = held ?? (can.length ? null : 'These are only read'), whyAmazon = held ?? (amazon.length ? null : 'Only campaigns of Amazon have this'), whyMoney = whyAmazon ?? (can.some((c) => c.hidden) ? CHANGE_NEEDS_MONEY : null), num = (kind: NumKind) => setWin({ w: 'num', ids: amazon, kind }), may = (on: boolean) => setDraft((d) => editMany(d, can, { may: on }))
    return <><Button size="sm" variant="primary" heldReason={why} onClick={() => may(true)}>Nexus may</Button><Button size="sm" heldReason={why} onClick={() => may(false)}>Nexus may not</Button><Button size="sm" heldReason={whyMoney} onClick={() => num('bids')}>Bid limits…</Button><Button size="sm" heldReason={whyMoney} onClick={() => num('budgets')}>Budget limits…</Button><Button size="sm" heldReason={whyMoney} onClick={() => num('target')}>Target ACoS…</Button><Button size="sm" heldReason={whyAmazon} onClick={() => setWin({ w: 'rules', ids: amazon })}>Rules…</Button><Button size="sm" heldReason={whyAmazon} onClick={() => setWin({ w: 'lock', ids: amazon })}>Lock…</Button>
      <Menu label={<>More <ChevronDown size={13} aria-hidden /></>} triggerProps={{ className: 'nds-btn sm' }} items={[{ id: 'status', label: 'Stop, pause or start…', disabled: !!why, onSelect: () => setWin({ w: 'status', ids }) }, { id: 'own', label: 'Limit for your own bids…', disabled: !!whyAmazon, onSelect: () => num('own') }, { id: 'type', label: 'Bidding type…', description: DOWN, disabled: true }]} />{out > 0 && <span className="ads-sub">{out} only read, left out</span>}</>
  }
  const nothing = <EmptyState title={camps?.length ? 'No campaign fits' : 'No campaign at these places'} description={camps?.length ? `Take a filter away to see all ${camps.length}.` : 'Choose another shop or market.'} action={camps?.length ? <Button onClick={clear}>Show all</Button> : undefined} />
  if (read.error && !camps) return <NotRead what="The campaigns" onRetry={read.again}>Their limits stay as they are. {read.error}</NotRead>
  if (by) return camps ? <Groups by={by} rows={groupsOf(camps, by, marketName)} onView={(v) => put({ by: v === 'campaign' ? null : v, gr: null })} onOpen={(id) => put({ by: null, gr: `${by}:${id}` }, true)} /> : <ReadingLines rows={8} label="the campaigns" />
  return (
    <>
      {read.own.error && <NotRead what="Your own bid limits and the notes of the locks" onRetry={read.again}>All else in this list is right.</NotRead>}
      {read.cut > 0 && <Banner tone="info" title={`${read.cut.toLocaleString('en-GB')} campaigns are not in this list`}>It holds the 2,000 that spend most. Choose fewer places to see the others.</Banner>}
      {group && camps && <Banner tone="info" title={`Only ${groupsOf(camps.filter(inIt), group.slice(0, group.indexOf(':')) as GroupBy, marketName).find((g) => group.endsWith(`:${g.id}`))?.name ?? 'one group'}`} onDismiss={() => put({ gr: null })}>{plural(camps.filter(inIt).length, 'campaign')}.</Banner>}
      {lowOn && camps && <Banner tone="info" title={`${plural(camps.filter((c) => c.low).length, 'campaign')} ${camps.filter((c) => c.low).length === 1 ? 'has' : 'have'} bids held low`} action={<Button size="sm" asChild><AdsLink href="/marketing/ads/budget-manager?tab=campaigns&f=low">Give them back…</AdsLink></Button>}>The old bids are kept. They come back when what holds them ends, or when you give them back.</Banner>}
      {fGap.length === 1 && fGap[0] === 'none' && camps && <Banner tone="info" title={GAPS.none} action={<Button size="sm" asChild><AdsLink href={`/marketing/ads/campaigns?${new URLSearchParams({ status: ALONE.status.join(), who: ALONE.who.join(), kind: ALONE.kind.join() })}`}>Give many a rule…</AdsLink></Button>}>{ALONE_SAYS}</Banner>}
      <ListCard<Row> key={lowOn ? 'low' : 'all'} noun="campaigns" rows={rows} total={camps?.length ?? 0} cols={cols} searchIn={(c) => `${c.line.name} ${c.line.portfolio?.name ?? ''} ${c.line.products.first.map((p) => p.name).join(' ')}`} remember={lowOn ? 'room-low' : 'room-campaigns'} kind="two-line" searchWords="Search campaigns" views={VIEWS} view="campaign" onView={(v) => put({ by: v === 'campaign' ? null : v })} filters={filters} more={more} onClear={clear} bulk={bulk} onOpen={(c) => put({ open: c.id }, true)} cardSub={(c) => c.line.portfolio?.name ?? 'No portfolio'} nothing={nothing} />
      {n > 0 && <SaveBar column="hi" rows={Object.keys(draft)} count={n} message={<><b>{plural(n, 'campaign')}</b> changed, not saved</>} applyLabel="Look and save…" applyHeldReason={held ?? (faults[0] ? `${faults[0].name}: ${faults[0].words}` : null)} onApply={start} onDiscard={() => setDraft({})} />}
      {one && <CampaignWindow key={one.id} c={one} draft={draft} held={held} onEdit={(e) => change(one, e)} onLook={() => { put({ open: null }); start() }} onOpen={(w) => setWin({ w, ids: [one.id] })} onClose={() => put({ open: null })} />}
      {win?.w === 'lock' && <LockWindow camps={picked} draft={draft} onKeep={keep} onClose={close} />}
      {win?.w === 'rules' && <RulesWindow camps={picked} draft={draft} read={read.rules} newHref={NEW_RULE} onKeep={keep} onClose={close} />}
      {win?.w === 'num' && <NumberWindow kind={win.kind} camps={picked} onKeep={keep} onClose={close} />}
      {win?.w === 'status' && <StatusWindow camps={picked} onKeep={keep} onClose={close} />}
      {look && <CampReview {...look} draft={draft} fresh={read.fresh} onSent={read.again} onClose={() => { setLook(null); read.again() }} />}
    </>
  )
}

/** One look: what stands now is read again first, then all lines go, and each says what became of it. Those to the shop wait a moment and can be stopped. */
function CampReview({ steps, before, draft, fresh, onSent, onClose }: { steps: readonly CampStep[]; before: readonly Camp[]; draft: CampDraft; fresh: () => Promise<Camp[]>; onSent: () => void; onClose: () => void }) {
  const [out, setOut] = useState<Outcome[]>([]), [moved, setMoved] = useState<readonly string[] | null>(null), [unread, setUnread] = useState(false), [over, setOver] = useState(false), was = useRef({ before, draft, fresh })
  useEffect(() => { let alive = true; const { before: b, draft: d, fresh: read } = was.current; read().then((now) => { if (alive) setMoved(movedOf(b, now, d)) }, () => { if (alive) { setUnread(true); setMoved([]) } }); return () => { alive = false } }, [])
  const past = steps.filter((s) => s.past), go = over ? steps : steps.filter((s) => !s.past), shop = [...new Set(go.filter((s) => s.to === 'shop').map((s) => (s.line.channel === 'EBAY' ? 'eBay' : 'Amazon')))], told = (o: Outcome[]) => { setOut(o); emitAdsChange('ads.guardrail.changed'); if (steps.some((s) => s.kind === 'rule')) emitAdsChange('ads.rule.changed'); onSent() }, said = (o: readonly Outcome[]): Results => Object.fromEntries(o.map((x) => [x.step.id, outcomeSaid(x)]))
  return <Review size={'xl ads-m-top' as 'xl'} title={`Look and save ${plural(steps.length, 'change')}`} saveLabel={`Save ${go.length || steps.length}`} changes={linesOf(steps)} ackLabel="I understand: here Nexus, or your ads, may do more than now." leadHeld={moved === null ? 'Reading what stands now…' : null}
    summary={`Limits and locks stay in Nexus: the shop never sees them.${shop.length ? ` A stop, a pause or a start goes to ${shop.join(' and ')}${shop.includes('Amazon') ? `. A start waits ${waitWords()} first, so you can stop it` : ''}.` : ''}`}
    warnings={[...(unread ? ['What stands now could not be read again. The column “Now” is from a moment ago.'] : []), ...(moved?.length ? [<span key="m"><b>Somebody changed this since you looked:</b> {moved.slice(0, 5).join('. ')}{moved.length > 5 ? `, and ${moved.length - 5} more` : ''}. Save writes over it.</span>] : []), ...(past.length ? [<Checkbox key="p" checked={over} onChange={(e) => setOver(e.target.checked)} label={`Send ${past.length === 1 ? 'the one that goes' : `the ${past.length} that go`} past a limit of yours too`} />] : [])]}
    send={async () => { const o = await sendCamps(go, (s) => sendSteps(s, { over })); told(o); return said(o) }} queued={queuedOf(out)} back={async (_went, stop) => { const went = new Set(out.filter(wrote).map((x) => x.step.id)), o = stop ? await stopWaiting(out) : await backCamps(out, takeBack); told(o); return said(o.filter((x) => went.has(x.step.id) || wrote(x) || x.state === 'stopped')) }} onClose={onClose} />
}

function Groups({ by, rows, onView, onOpen }: { by: GroupBy; rows: CampGroup[]; onView: (v: string) => void; onOpen: (id: string) => void }) {
  const word = { portfolio: 'Portfolio', product: 'Product', market: 'Market' }[by], part = (k: 'on' | 'may' | 'limits' | 'shows', headerName: string, width: number): ColDef<CampGroup> => ({ colId: k, headerName, width, type: 'rightAligned', valueGetter: (p) => p.data?.[k], cellRenderer: ({ data: g }: { data: CampGroup }) => <span className="ads-num">{g[k] === g.n ? 'All' : <><b>{g[k]}</b><span className="ads-muted"> of {g.n}</span></>}</span> })
  const cols: ColDef<CampGroup>[] = [
    { colId: 'name', headerName: word, flex: 1, minWidth: 220, cellClass: 'nds-ag-cell nds-ag-cell-clip', valueGetter: (p) => p.data?.name, cellRenderer: ({ data: g }: { data: CampGroup }) => <span className="ads-two-line"><b><Name full={g.name} /></b>{g.id === NO_GROUP && by === 'portfolio' && <em>No portfolio rule can reach these</em>}</span> }, { colId: 'n', headerName: 'Campaigns', width: 118, type: 'rightAligned', valueGetter: (p) => p.data?.n },
    part('on', 'On', 104), part('may', 'Nexus may', 128), part('limits', 'With both bid limits', 172), part('shows', 'Shows at the shop', 164), { colId: 'locked', headerName: 'Locked', width: 104, type: 'rightAligned', valueGetter: (p) => p.data?.locked },
    { colId: 'none', headerName: GAPS.none, width: 172, type: 'rightAligned', valueGetter: (p) => p.data?.none, cellRenderer: ({ data: g }: { data: CampGroup }) => (g.none ? <Tag tone="warning">{g.none}</Tag> : <span className="ads-muted">0</span>) }, { colId: 'budget', headerName: 'Budget a day', width: 150, type: 'rightAligned', valueGetter: (p) => p.data?.budgets.reduce((s, b) => s + b.cents, 0), cellRenderer: ({ data: g }: { data: CampGroup }) => (g.budgets.length ? sumWords(g.budgets) : '–') },
  ]
  return <ListCard<CampGroup> key={by} noun={{ portfolio: 'portfolios', product: 'products', market: 'markets' }[by]} rows={rows} total={rows.length} cols={cols} searchIn={(g) => g.name} remember={`room-${by}`} views={VIEWS} view={by} onView={onView} onOpen={(g) => onOpen(g.id)} cardSub={(g) => plural(g.n, 'campaign')} kind="two-line" />
}
