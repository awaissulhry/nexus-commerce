'use client'

/** Ads settings › Limits: one table for every market, and the categories and products with numbers of their own. Under it how much budgets may go up in a day, what the limits stopped, the brakes and the protected words. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CornerDownRight, Plus, ShieldCheck, Siren } from 'lucide-react'
import type { AdsManagerChoices } from '@nexus/shared/ads-manager'
import type { AdsLimitRow, AdsLimitsAnswer, AdsRaiseLimit } from '@nexus/shared/ads-settings'
import { FEATURES } from '@nexus/shared/permissions'
import { Banner, Disclosure, EmptyState, Field, Listbox, Modal, Thumbnail, type MenuItemDef } from '@/design-system/components'
import type { ColDef } from '@/design-system/grid'
import { EditModeBar } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, marketName } from '../_frame'
import { IconTile, SetRow } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { ListCard } from '../_parts/ListCard'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { currencySymbol } from '../_shell/adsMarkets'
import { plainWords } from '../_shared/serverWords'
import { NEEDS_MONEY } from '../_shared/whole'
import { Planned } from '../_parts/Planned'
import { plural } from '../_today/values'
import type { AddressChange } from '../_today/useAddress'
import { count, dayWords, money, readNumber, whenCap } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { brakeBody, brakeChanges, brakeText, editedFields, euros, parseBrake, setOf, type EngineLimit, type Guardrails } from '../rules-automation/control-room/limitsWords'
import { catalogApi, type CategoryNode } from '../rules-automation/control-room/strategy/strategyApi'
import { categoryChoices } from '../rules-automation/control-room/strategy/strategyWords'
import { protectWord, readProtected, unprotectWord } from '../rules-automation/negative-targeting/waste/wasteApi'
import { bodyOf, LimitWindow, LookAndSave } from './LimitWindow'
import { gateWord, GRAIN, inOrder, lineName, lineSays, raiseName, shownOf, tooFast, type Kind } from './limitWords'
import { strategyApi, type StrategyChangeBody, type StrategyPreview } from '../rules-automation/control-room/strategy/strategyApi'
import { call, dropRaise, saveRaise } from './settingsApi'
import '../rules-automation/_searches/searches.css'
import { Swap } from '../_parts/Swap'
import { WordsBox } from '../_parts/WordsBox'

const message = (e: unknown) => plainWords(e instanceof Error ? e.message : String(e)), cell = 'nds-ag-cell'
const Num = ({ r, k }: { r: AdsLimitRow; k: Kind }) => { const s = shownOf(r, k); return s.under ? <span className="ads-two-line ads-h2" data-right><b className="ads-muted">{s.words}</b><em>{s.under}</em></span> : s.own ? <b>{s.words}</b> : <span className="ads-muted">{s.words}</span> }

export function Limits({ q, put }: { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void }) {
  const read = useRead<AdsLimitsAnswer>('/advertising/ads-settings/limits'), a = read.data, may = usePermission(FEATURES.adsAutomationManage), held = may ? null : 'Needs the permission to change the automation', [text, setText] = useState(''), [level, setLevel] = useState<string[]>([]), [add, setAdd] = useState(false), [remove, setRemove] = useState<{ row: AdsLimitRow; look: { body: StrategyChangeBody; preview: StrategyPreview } } | null>(null), [error, setError] = useState<string | null>(null), order = useRef<() => string[]>(() => [])
  const rows = useMemo(() => (a ? inOrder(a) : null), [a]), shown = useMemo(() => rows?.filter((r) => !level.length || level.includes(r.level)) ?? null, [rows, level]), open = q.get('open') ? rows?.find((r) => r.id === q.get('open')) ?? null : null, hands = useRef({ put }); hands.current = { put }
  const cols = useMemo((): ColDef<AdsLimitRow>[] => [
    { colId: 'name', headerName: 'Holds for', flex: 1, minWidth: 250, sortable: false, valueGetter: (p) => (p.data ? lineName(p.data) : ''), cellRenderer: (p: { data: AdsLimitRow }) => { const r = p.data; return <span className={r.level === 'MARKET' ? 'ads-i-tree' : 'ads-i-tree ads-i-under'}>{r.level !== 'MARKET' && <CornerDownRight size={14} aria-hidden className="ads-muted" />}{r.level === 'PRODUCT' && <Thumbnail src={r.imageUrl} alt="" />}<span className="ads-two-line nm"><b>{lineName(r)}</b><em>{lineSays(r)}</em></span></span> } },
    ...([['target', 'Target ACoS', 122], ['lo', 'Lowest bid', 116], ['hi', 'Highest bid', 122], ['step', 'Biggest step', 122]] as const).map(([k, headerName, width]): ColDef<AdsLimitRow> => ({ colId: k, headerName, width, type: 'rightAligned', sortable: false, valueGetter: (p) => (p.data ? shownOf(p.data, k).words : ''), cellRenderer: (p: { data: AdsLimitRow }) => <Num r={p.data} k={k} /> })),
    { colId: 'month', headerName: 'Money a month', width: 236, sortable: false, cellClass: cell, valueGetter: (p) => p.data?.month?.capCents, cellRenderer: (p: { data: AdsLimitRow; context: { current: { month?: AdsLimitsAnswer['month'] } } }) => <Month r={p.data} month={p.context.current.month} /> },
    { colId: 'who', hide: true, headerName: 'Changed', width: 190, sortable: false, cellClass: cell, valueGetter: (p) => p.data?.updatedAt, cellRenderer: (p: { data: AdsLimitRow }) => (p.data.updatedAt ? <span className="ads-two-line"><span>{whenCap(p.data.updatedAt)}</span><em>{p.data.updatedBy}</em></span> : <span className="ads-muted">Never</span>) },
    { colId: 'x', headerName: '', width: 112, sortable: false, cellClass: cell, cellRenderer: (p: { data: AdsLimitRow }) => <Button size="sm" onClick={() => hands.current.put({ open: p.data.id }, true)}>Change…</Button> },
  ], [])
  const askRemove = async (r: AdsLimitRow) => { setError(null); try { const body = bodyOf(r, { op: 'remove', expectVersion: r.version }); setRemove({ row: r, look: { body, preview: await strategyApi.preview(body) } }) } catch (e) { setError(message(e)) } }
  const menu = (r: AdsLimitRow): MenuItemDef[] => [{ id: 'o', label: 'Change…', onSelect: () => put({ open: r.id }, true) }, { id: 'h', label: 'Who changed it', onSelect: () => put({ open: r.id, ltab: 'log' }, true) }, ...(r.level !== 'MARKET' ? [{ id: 'd', label: 'Use the numbers from above…', disabled: !!held, onSelect: () => void askRemove(r) }] : [])]
  if (read.error && !a) return <NotRead what="The limits" onRetry={() => read.again()}>What is saved holds as before. {read.error}</NotRead>
  return (
    <>
      {error && <Banner tone="danger" title="It did not work" onDismiss={() => setError(null)}>{error}</Banner>}
      {a && a.unread.length > 0 && <NotRead what={a.unread.join(', ')} onRetry={() => read.again()}>What is saved holds as before.</NotRead>}
      <ListCard<AdsLimitRow> noun="places with limits" one="place with limits" rows={shown} total={rows?.length ?? 0} cols={cols} kind="two-line" pager={false} remember="settings-limits" searchWords="Search a name" searchIn={(r) => `${lineName(r)} ${marketName(r.market)}`} q={text} onQ={setText} order={order} handlers={{ month: a?.month }} onOpen={(r) => put({ open: r.id }, true)} rowMenu={menu} rowMenuName={(r) => `More for ${lineName(r)}`} cardSub={lineSays}
        filters={[{ key: 'level', label: 'Holds for', kind: 'multiselect', value: level, onChange: setLevel, options: [{ value: 'MARKET', label: 'Markets' }, { value: 'CATEGORY', label: 'Categories' }, { value: 'PRODUCT', label: 'Products' }] }]} onClear={() => setLevel([])} actions={<Button size="sm" variant="primary" heldReason={held} onClick={() => setAdd(true)}><Plus size={14} aria-hidden /> Limit for a product or category…</Button>}
        nothing={<EmptyState title={rows?.length ? 'No limit fits' : 'Nexus reads no market yet'} description={rows?.length ? 'Take the words or the filter away to see the others.' : 'Open a market in Connections first.'} />}
        foot={<p className="ads-small ads-sub ads-listfoot">Grey = the number from the line above. The mark in a bar shows where the month should be today{a?.month.through ? `; the cost is counted until ${dayWords(a.month.through)}` : ''}. At a month limit Nexus puts all bids very low. Sponsored Brands and Display do not stop there. A new limit holds from the next change on. Over a limit nothing is sent, and the question stays. Bids that are already higher stay as they are.</p>} />
      <div className="ads-i-split"><Raises a={a} held={held} again={() => read.again()} /><Stopped a={a} put={put} rows={rows} /></div>
      <div className="ads-i-split"><Brakes held={held} /><Words held={held} /></div>
      {open && <LimitWindow key={open.id} line={open} ids={order.current().length ? order.current() : rows!.map((r) => r.id)} tab={q.get('ltab') ?? undefined} onGo={(id) => put({ open: id })} onClose={() => put({ open: null, ltab: null })} onSaved={() => read.again()} />}
      {add && a && <AddLine a={a} onClose={() => setAdd(false)} onMade={(id) => { setAdd(false); read.again(); put({ open: id }) }} />}
      {remove && <LookAndSave look={remove.look} name={lineName(remove.row)} currency={remove.row.currency} onClose={(done) => { setRemove(null); if (done) read.again() }} />}
    </>
  )
}
function Month({ r, month }: { r: AdsLimitRow; month?: AdsLimitsAnswer['month'] }) {
  // No day of this month has told its cost: that is not "€0 spent".
  const none = !month || month.through ? null : month.day <= 1 ? 'Cost known tomorrow' : 'Cost not read'
  if (!r.month) return <span className="ads-two-line"><span className="ads-muted">{r.level === 'MARKET' ? 'No limit' : `Inside the limit of ${marketName(r.market)}`}</span>{r.spentCents !== undefined && r.level === 'MARKET' && <em>{none ?? `${money(r.spentCents, r.currency, true)} spent this month`}</em>}</span>
  if (r.month.capCents === undefined) return <span className="ads-muted">Hidden</span>
  const spent = r.month.spentCents ?? 0, fast = !!month && tooFast(spent, r.month.capCents, month.day, month.days)
  return <span className="ads-two-line ads-i-month"><span className="ads-i-sharebar"><span className="tr" aria-hidden><i style={{ width: `${Math.min(100, (spent / r.month.capCents) * 100)}%`, background: r.month.reached ? 'var(--nds-viz-bad)' : fast ? 'var(--nds-viz-warn)' : 'var(--nds-viz-cat-1)' }} />{month && <em style={{ left: `${(month.day / month.days) * 100}%` }} />}</span><b>{money(r.month.capCents, r.currency, true)}</b></span><em>{r.month.reached ? 'Used up: bids are very low until the 1st' : `${none ?? `${money(spent, r.currency, true)} spent`}${month ? `, day ${month.day} of ${month.days}` : ''}`}</em></span>
}

/** A limit for budgets that go UP in one day. It never held a budget that runs: the old words said so, these do not. */
function Raises({ a, held, again }: { a: AdsLimitsAnswer | null; held: string | null; again: () => void }) {
  const [add, setAdd] = useState(false), [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [sure, setSure] = useState<string | null>(null), wait = held ?? (busy ? 'One moment…' : null)
  const run = async (id: string, does: () => Promise<unknown>) => { setBusy(id); setError(null); try { await does(); again(); return true } catch (e) { setError(message(e)); return false } finally { setBusy(null); setSure(null) } }
  const body = (c: AdsRaiseLimit, more: object) => ({ grain: c.grain, scopeId: c.scopeId, label: c.label, dailyCapCents: c.capCents ?? null, enabled: c.enabled, ...more })
  return (
    <Card title="How much budgets may go up in a day" sub="All daily budgets of a part together. What wants more is stopped, no matter who asks. Budgets that run now do not change." right={<Button size="sm" heldReason={held} onClick={() => setAdd(true)}><Plus size={13} aria-hidden /> Add</Button>}>
      {error && <Banner tone="danger" title="Not saved" onDismiss={() => setError(null)}>{error}</Banner>}
      {!a ? <Skeleton height={140} /> : !a.raises.length ? <p className="ads-sub">No limit of this kind yet. The month limits in the table hold all the same.</p>
        : <Table narrow label="How much budgets may go up" columns={['On', 'Holds for', 'Up at most', 'Up today', '']} widths={['12%', '36%', '20%', '14%', '18%']} align={[undefined, undefined, 'right', 'right', 'right']} rows={a.raises.map((c) => ({ id: c.id, cells: [<Toggle key="t" checked={c.enabled} disabled={!!wait || c.capCents === undefined} onChange={(v) => void run(c.id, () => saveRaise(body(c, { enabled: v })))} aria-label={`${raiseName(c)} on`} />, <span key="n" className="ads-two-line ads-i-long"><b>{raiseName(c)}</b><em>{GRAIN[c.grain]}</em></span>, c.capCents === undefined ? 'Hidden' : c.capCents === null ? 'Not set' : <span key="m"><b>{money(c.capCents, c.currency, true)}</b> a day</span>, c.usedCents === undefined ? 'Hidden' : money(c.usedCents, c.currency, true), sure === c.id ? <span key="s" className="ads-row tight ads-i-end"><Button size="xs" variant="danger" heldReason={wait} onClick={() => void run(c.id, () => dropRaise(c))}>Delete it</Button><Button size="xs" onClick={() => setSure(null)}>Keep</Button></span> : <Button key="d" size="sm" heldReason={wait} aria-label={`Delete the limit of ${raiseName(c)}`} onClick={() => setSure(c.id)}>Delete…</Button>] }))} />}
      {/* On the picture, not built yet: a limit of eBay can stop Nexus, and nothing here pauses an ad. */}
      <SetRow title="A month limit for eBay" sub="Its ads cost only when they sell. Pause them one by one in the Ad Manager."><Planned><Button size="sm" heldReason="Planned: Nexus cannot pause all eBay ads of a market with one press yet">Pause ads…</Button></Planned></SetRow>
      {add && a && <AddRaise a={a} busy={!!busy} onClose={() => setAdd(false)} onSave={async (b) => { if (await run('new', () => saveRaise(b))) setAdd(false) }} />}
    </Card>
  )
}
function AddRaise({ a, busy, onSave, onClose }: { a: AdsLimitsAnswer; busy: boolean; onSave: (b: { grain: string; scopeId: string; label: string; dailyCapCents: number }) => void; onClose: () => void }) {
  const [grain, setGrain] = useState<AdsRaiseLimit['grain']>('PORTFOLIO'), [id, setId] = useState(''), [text, setText] = useState(''), names = useRead<AdsManagerChoices>('/advertising/manager/choices?channels=amazon'), n = readNumber(text)
  const options = grain === 'MARKET' ? a.markets.map((m) => ({ value: m.code, label: marketName(m.code) })) : (grain === 'PORTFOLIO' ? names.data?.portfolios : grain === 'LINE' ? names.data?.products : names.data?.campaigns)?.map((x) => ({ value: x.id, label: x.name })) ?? [], picked = options.find((o) => o.value === id), had = a.raises.some((r) => r.grain === grain && r.scopeId === id)
  const market = grain === 'MARKET' ? id : grain === 'LINE' ? null : (grain === 'PORTFOLIO' ? names.data?.portfolios : names.data?.campaigns)?.find((x) => x.id === id)?.market ?? null, cur = a.markets.find((m) => m.code === market)?.currency ?? a.markets[0]?.currency ?? 'EUR'
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title="New limit for budgets that go up" subtitle="Once the budgets went up by this much in a day, the next raise is stopped, and you see it in the list." footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'Saving…' : !picked ? 'Choose which one' : had ? 'It has a limit already' : n === null ? 'Write an amount' : null} onClick={() => onSave({ grain, scopeId: id, label: picked!.label, dailyCapCents: Math.round(n! * 100) })}>Save the limit</Button></>}>
      <div className="ads-col ads-gap"><SegmentedControl ariaLabel="Holds for" value={grain} onChange={(v) => { setGrain(v as AdsRaiseLimit['grain']); setId('') }} options={(['MARKET', 'PORTFOLIO', 'LINE', 'CAMPAIGN'] as const).map((g) => ({ value: g, label: g === 'LINE' ? 'Product' : GRAIN[g] }))} />
        {names.error && grain !== 'MARKET' ? <NotRead what="The names" onRetry={() => names.again()}>{names.error}</NotRead> : <Field label="Which one"><Listbox width="100%" ariaLabel="Which one" value={id} onChange={setId} options={options} /></Field>}
        <Field label="Up at most, in one day"><Input prefix={currencySymbol(cur)} inputMode="decimal" value={text} placeholder="40" onChange={(e) => setText(e.target.value)} /></Field></div>
    </Modal>
  )
}

function Stopped({ a, rows, put }: { a: AdsLimitsAnswer | null; rows: readonly AdsLimitRow[] | null; put: (change: AddressChange, step?: boolean) => void }) {
  const [all, setAll] = useState(false), s = a?.stopped, lines = s ? (all ? s.lines : s.lines.slice(0, 4)) : []
  return (
    <Card title="What your limits stopped" sub={s ? (s.total ? `${s.days} days: Nexus held ${plural(s.total, 'change')} back. Nothing was sent, the old value stays. That is what a limit is for.` : `${s.days} days: no limit stopped anything.`) : 'Nothing was sent, the old value stays.'} right={s && s.lines.length > 4 ? <Button size="sm" variant="link" onClick={() => setAll(!all)}>{all ? 'Show the newest 4' : `Show ${s.lines.length}`}</Button> : undefined}>
      {!s ? <Skeleton height={140} /> : s.total > 0 && <Table narrow label="Stopped changes" columns={['Limit', 'What it said', '']} widths={['30%', '50%', '20%']} align={[undefined, undefined, 'right']} rows={lines.map((l) => { const at = rows?.find((r) => r.level === 'MARKET' && r.market === l.market); return { id: l.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{gateWord(l.by)}</b><em>{l.market ? `${marketName(l.market)}, ` : ''}{whenCap(l.at)}</em></span>, <span key="w" className="ads-two-line ads-i-long"><span>{plainWords(l.reason, { currency: at?.currency ?? 'EUR' })}</span>{l.campaign && <em>{l.campaign.name}</em>}</span>, l.by === 'keyword_protected' || l.by === 'spend_ceiling' || !at ? (l.campaign ? <Button key="c" size="sm" asChild><AdsLink href={`/marketing/ads/campaigns/${encodeURIComponent(l.campaign.id)}`}>Campaign</AdsLink></Button> : '') : <Button key="b" size="sm" onClick={() => put({ open: at.id }, true)}>Limit…</Button>] } })} />}
      <div className="ads-row"><span className="ads-sub ads-grow">Questions that want more than a limit wait on Suggestions, and say so there.</span><Button size="sm" asChild><AdsLink href="/marketing/ads/suggestions">Suggestions</AdsLink></Button></div>
      <SetRow title="Ideas that want more than a limit" sub="They wait on Suggestions. At your yes the limit asks you again. There you can cut the bids of all of them to your highest bid."><Button size="sm" asChild><AdsLink href="/marketing/ads/suggestions?win=limits-bid">Look, and cut…</AdsLink></Button></SetRow>
    </Card>
  )
}

function Brakes({ held }: { held: string | null }) {
  const read = useRead<Guardrails>('/advertising/control-room/guardrails'), helpers = useRead<{ engineLimits?: EngineLimit[] }>('/advertising/automation/state'), g = read.data, [d, setD] = useState<{ actions: string; spend: string } | null>(null), [look, setLook] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const was = g ? { actions: brakeText('actions', g.actionsPerHour.set), spend: brakeText('spend', g.spendPerHourCents?.set ?? null) } : null, v = d ?? was, A = v ? parseBrake('actions', v.actions) : null, S = v ? parseBrake('spend', v.spend) : null, typed = A?.ok && S?.ok ? { actions: A.value, spend: S.value } : null, edited = g && typed ? editedFields(setOf(g), typed) : [], changes = g && typed ? brakeChanges(g, typed, edited) : []
  const save = async () => { setBusy(true); setError(null); try { await call('POST', '/advertising/automation/thresholds', brakeBody(typed!, edited)); setLook(false); setD(null); read.again() } catch (e) { setError(message(e)) } finally { setBusy(false) } }
  const side = (k: 'actions' | 'spend', n: number) => (k === 'actions' ? count(n) : euros(n)), limit = (k: 'actions' | 'spend', x: 'was' | 'next') => { const y = k === 'actions' ? g!.actionsPerHour : g!.spendPerHourCents!; return x === 'was' ? y.effective : (k === 'actions' ? typed!.actions : typed!.spend) ?? y.default }
  return (
    <Card title="Emergency brakes" sub="They count the whole Amazon account, not one market. If one is passed, Nexus stops itself and tells you. Your ads go on. Empty = the normal number." right={<IconTile tone="danger"><Siren size={16} aria-hidden /></IconTile>}>
      {read.error && !g ? <NotRead what="The brakes" onRetry={() => read.again()}>They hold as before. {read.error}</NotRead> : !g || !v ? <Skeleton height={200} /> : <div>
        <SetRow title="Changes in one hour" sub={A && !A.ok ? A.error : `Holds now: ${count(g.actionsPerHour.effective)}. It counts the changes of rules.`}><span className="ads-i-price"><Input size="sm" inputMode="numeric" value={v.actions} placeholder={String(g.actionsPerHour.default)} disabled={!!held} onChange={(e) => setD({ ...v, actions: e.target.value })} aria-label="Changes in one hour" /></span></SetRow>
        <SetRow title="Money in one hour" sub={!g.spendPerHourCents ? `It holds. ${NEEDS_MONEY}.` : S && !S.ok ? S.error : `Holds now: ${euros(g.spendPerHourCents.effective)}, all markets together.`}>{!g.spendPerHourCents ? <b>–</b> : <span className="ads-i-price"><Input size="sm" prefix="€" inputMode="decimal" value={v.spend} placeholder={String(g.spendPerHourCents.default / 100)} disabled={!!held} onChange={(e) => setD({ ...v, spend: e.target.value })} aria-label="Money in one hour" /></span>}</SetRow>
        <SetRow title="A budget may move in one day" sub="All helpers together. A bigger step needs two or three days, or your own hand."><b>−30% to +50%</b><Tag>Fixed</Tag></SetRow>
        <SetRow title="Biggest single change" sub="One bid, budget or place"><b title={g.maxWriteValueCents === undefined ? NEEDS_MONEY : undefined}>{g.maxWriteValueCents === undefined ? '–' : euros(g.maxWriteValueCents)}</b><Tag>Fixed</Tag></SetRow></div>}
      {(edited.length > 0 || (d && !typed)) && <EditModeBar message={<><b>{edited.length === 2 ? 'Two brakes' : 'One brake'}</b> changed, not saved</>} count={edited.length} applyLabel="Look and save…" onApply={() => { if (typed) setLook(true) }} onDiscard={() => setD(null)} />}
      <Disclosure summary="Limits of each helper">{helpers.error ? <NotRead what="The limits of the helpers" onRetry={() => helpers.again()}>{helpers.error}</NotRead> : <Table narrow label="Limits of each helper" columns={['Helper', 'In one check', 'In one day', 'In one hour']} align={[undefined, 'right', 'right', 'right']} rows={(helpers.data?.engineLimits ?? []).map((l) => ({ id: l.key, cells: [l.label, l.perTick === null ? '–' : count(l.perTick), l.perDay === null ? '–' : count(l.perDay), count(l.breakerPerHour)] }))} />}</Disclosure>
      {look && g && typed && <Modal open size="md" initialFocus="dialog" onClose={() => setLook(false)} title="Save the brakes?" subtitle="They hold from the next check on. Nothing goes to Amazon." footer={<><Button onClick={() => setLook(false)}>Go back</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'Saving…' : !changes.length ? 'The number is the same' : null} onClick={() => void save()}>Save</Button></>}><div className="ads-col ads-gap">{error && <Banner tone="danger" title="Not saved">{error}</Banner>}{edited.some((k) => limit(k, 'next') > limit(k, 'was')) && <Banner tone="warning" title="A higher number lets Nexus go on longer before it stops itself" />}<Table narrow label="Changes" columns={['Brake', 'Now', 'New']} align={[undefined, 'right', 'right']} rows={edited.map((k) => ({ id: k, cells: [k === 'actions' ? 'Changes in one hour' : 'Money in one hour', side(k, limit(k, 'was')), <b key="n">{side(k, limit(k, 'next'))}</b>] }))} /></div></Modal>}
    </Card>
  )
}

function Words({ held }: { held: string | null }) {
  const [all, setAll] = useState<Awaited<ReturnType<typeof readProtected>> | null>(null), [error, setError] = useState<string | null>(null), [d, setD] = useState<string[] | null>(null), [why, setWhy] = useState(''), [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null)
  const read = async () => { try { setAll(await readProtected()); setError(null) } catch (e) { setError(message(e)) } }
  useEffect(() => { void read() }, [])
  const was = useMemo(() => [...new Set((all?.words ?? []).map((w) => w.term))], [all]), now = d ?? was, more = now.filter((w) => !was.includes(w)), less = was.filter((w) => !now.includes(w)), n = more.length + less.length
  const save = async () => { setBusy(true); setFailed(null); const bad: string[] = []; for (const term of more) { const r = await protectWord({ term, matchType: 'CONTAINS', marketplace: null, campaignId: null, reason: why.trim() || null }); if (!r.ok) bad.push(`“${term}”: ${r.words}`) } for (const term of less) for (const w of all!.words.filter((x) => x.term === term)) { const r = await unprotectWord(w.id); if (!r.ok) bad.push(`“${term}”: ${r.words}`) } await read(); setD(null); setWhy(''); setBusy(false); if (bad.length) setFailed(bad.join('. ')) }
  return (
    <Card title="Protected words and products" sub="Nobody may block these words: no rule, no Brain, no Claude. You can." right={<IconTile tone="success"><ShieldCheck size={16} aria-hidden /></IconTile>}>
      {failed && <Banner tone="danger" title="Not all words are saved" onDismiss={() => setFailed(null)}>{failed}</Banner>}
      {error && !all ? <NotRead what="The protected words" onRetry={() => void read()}>They hold as before. {error}</NotRead> : !all ? <Skeleton height={160} /> : <>
        <Field label={plural(now.length, 'protected word')} hint={<>A search with one of these words is never blocked. <AdsLink className="ads-link" href="/marketing/ads/rules-automation/negative-targeting?protected=1">Choose the kind and the place of each word</AdsLink></>}><WordsBox aria-label="Protected words" value={now} disabled={!!held || busy} onChange={setD} placeholder="Add a word, then Enter" /></Field>
        {more.length > 0 && <Field label={more.length === 1 ? `Why “${more[0]}”` : 'Why these words'} hint="Only a note for you"><Input value={why} maxLength={200} placeholder="For example: our brand" onChange={(e) => setWhy(e.target.value)} /></Field>}
        <p className="ads-sub">You protect a product in its own line of the table above: “Change…”, then “Stops”.</p></>}
      {n > 0 && <EditModeBar message={<><b>{[more.length ? `${plural(more.length, 'word')} more` : null, less.length ? `${plural(less.length, 'word')} not protected any more` : null].filter(Boolean).join(', ')}</b>, not saved</>} count={n} applyLabel={<Swap now={busy ? 'Saving…' : 'Save'} all={['Saving…', 'Save']} />} onApply={() => { if (!busy) void save() }} onDiscard={() => setD(null)} />}
    </Card>
  )
}

/** A line of its own for a category or a product. It holds nothing until a number is written in it, so the first number is written in its window. */
function AddLine({ a, onClose, onMade }: { a: AdsLimitsAnswer; onClose: () => void; onMade: (id: string) => void }) {
  const [level, setLevel] = useState<'PRODUCT' | 'CATEGORY'>('PRODUCT'), [market, setMarket] = useState(a.markets[0]?.code ?? 'IT'), [id, setId] = useState(''), [tree, setTree] = useState<CategoryNode[] | null>(null), [error, setError] = useState<string | null>(null), names = useRead<AdsManagerChoices>('/advertising/manager/choices?channels=amazon')
  useEffect(() => { if (level === 'CATEGORY' && !tree) catalogApi.categories().then(setTree, (e: unknown) => setError(message(e))) }, [level, tree])
  const taken = new Set(a.rows.filter((r) => r.market === market && r.level === level).map((r) => r.scopeId)), options = level === 'PRODUCT' ? (names.data?.products ?? []).filter((p) => !taken.has(p.id)).map((p) => ({ value: p.id, label: p.name })) : categoryChoices(tree ?? [], taken).map((c) => ({ value: c.value, label: c.label, disabled: c.disabled })), name = options.find((o) => o.value === id)?.label ?? '', cur = a.markets.find((m) => m.code === market)?.currency ?? 'EUR', [go, setGo] = useState(false)
  const line: AdsLimitRow = { id: 'new', market, currency: cur, level, scopeId: id, name, imageUrl: null, version: 0, updatedAt: null, updatedBy: null, stage: null, targetAcosPct: null, minBidCents: null, maxBidCents: null, maxChangePct: null, older: null, month: null, gone: null }
  if (go) return <LimitWindow line={line} ids={['new']} onGo={() => {}} onClose={onClose} onSaved={() => onMade('')} />
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title="Own limits for a product or a category" subtitle="It takes all numbers from the market. Then you write only what is different." footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={id ? null : `Choose a ${level === 'PRODUCT' ? 'product' : 'category'} first`} onClick={() => setGo(true)}>Go on to the numbers</Button></>}>
      <div className="ads-col ads-gap">{(error ?? names.error) && <NotRead what="The names" onRetry={() => { setError(null); names.again(); setTree(null) }}>{error ?? names.error}</NotRead>}
        <SegmentedControl ariaLabel="Holds for" value={level} onChange={(v) => { setLevel(v as 'PRODUCT' | 'CATEGORY'); setId('') }} options={[{ value: 'PRODUCT', label: 'Product' }, { value: 'CATEGORY', label: 'Category' }]} />
        <div className="ads-two"><Field label="Market"><Listbox width="100%" ariaLabel="Market" value={market} onChange={(v) => { setMarket(v); setId('') }} options={a.markets.map((m) => ({ value: m.code, label: marketName(m.code) }))} /></Field><Field label={level === 'PRODUCT' ? 'Product' : 'Category'} hint={level === 'PRODUCT' ? 'All sizes and colours' : 'All products in it, new ones too'}><Listbox width="100%" ariaLabel={level === 'PRODUCT' ? 'Product' : 'Category'} value={id} onChange={setId} options={options} /></Field></div>
        <p className="ads-sub">Product goes before category, category before market. The month limits always go together: each one holds.</p></div>
    </Modal>
  )
}
