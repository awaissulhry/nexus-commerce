'use client'

/**
 * Change log: everything that changed the ads on Amazon and eBay, by a person, a rule, a plan, the Brain, Claude, or at the shop. Read
 * change by change, look by look (one look of one rule or plan), as the switches and limits that were moved, and week by week. The
 * server filters, searches and turns the pages over all changes of the chosen days; the file has all of them too.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Clock, FileDown, NotebookPen, Undo2 } from 'lucide-react'
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { ADS_TODAY_FATE, ADS_TODAY_MAKERS, type AdsTodayChange, type AdsTodayLog, type AdsTodayLogHead, type AdsTodayMaker, type AdsTodayRun, type AdsTodayStep } from '@nexus/shared/ads-today'
import { Banner, EmptyState } from '@/design-system/components'
import { Tiles } from '../_parts/money/Tiles'
import { GridPager, type ColDef } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Pill, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { AdsLink, AdsPage, useWhere } from '../_frame'
import { useFrameFacts } from '../_frame/FrameFacts'
import { sinceWords } from '../_frame/frameFacts'
import { StopWindow } from '../_frame/StopWindow'
import { count, percent, whenCap, ymd, whenWords } from '../campaigns/_manager/format'
import { useChoices, useRead, useSteadyQuery } from '../campaigns/_manager/read'
import { Dates } from '../_parts/Dates'
import { ListCard, serverSort } from '../_parts/ListCard'
import { NotRead, ReadingLines } from '../_parts/states'
import { Swap } from '../_parts/Swap'
import { stopIt } from '../_today/back'
import { MAKER, notReadOf, underOf } from '../_today/change'
import { logCols, Who } from '../_today/changeCols'
import { ChangeWindow, type WentBack } from '../_today/ChangeWindow'
import { stepWord } from '../_today/Step'
import { useAddress, type AddressChange } from '../_today/useAddress'
import { testModeOf, testWords } from '../_today/testMode'
import { useLastPart } from '../_today/useLastPart'
import { plural } from '../_today/values'
import { useStep } from '../rules-automation/_rules/StepUp'
import { notDone } from '../_shared/lostWords'
import { useNews } from '../_shared/useNews'
import { choiceOf, CLEAR, doesMore, firstTile, fromOld, isNarrowed, LOG_SORTS, queryOf, RESULT, runBackWords, stepOf, WENT_CHOICE, WHAT, withBefore, type Control } from './log'
import { Weeks } from './Weeks'
import { NoteWindow, runName, RunWindow } from './windows'
import '../_today/today.css'

const VIEWS = [{ value: 'changes', label: 'Changes' }, { value: 'runs', label: 'Looks' }, { value: 'controls', label: 'Switches and limits' }, { value: 'weeks', label: 'Weeks' }], MAKER_OPTIONS = ADS_TODAY_MAKERS.map((m) => ({ value: m, label: MAKER[m] })), cell = 'nds-ag-cell', DAY = 86_400_000, LATER = VIEWS.slice(1).map((v) => v.value)
type Hand<T> = { current: (x: T) => void }
const runCols = (open: Hand<AdsTodayRun>): ColDef<AdsTodayRun>[] => [
  { colId: 'by', headerName: 'Who looked', flex: 1, minWidth: 240, valueGetter: (p) => (p.data ? runName(p.data) : ''), cellRenderer: (p: { data: AdsTodayRun }) => <Who maker={p.data.maker} by={runName(p.data)} /> },
  { colId: 'when', headerName: 'When', width: 150, cellClass: cell, valueGetter: (p) => p.data?.at, cellRenderer: (p: { data: AdsTodayRun }) => whenCap(p.data.at) }, { colId: 'shopof', headerName: 'Shop', width: 100, cellClass: cell, valueGetter: (p) => (p.data?.channel === 'ebay' ? 'eBay' : 'Amazon') },
  { colId: 'looked', headerName: 'Looked at', width: 120, type: 'rightAligned', valueGetter: (p) => p.data?.looked ?? null, valueFormatter: (p) => (p.value == null ? 'Not counted' : count(p.value)) }, { colId: 'n', headerName: 'Changes', width: 106, type: 'rightAligned', valueGetter: (p) => p.data?.n ?? 0 },
  { colId: 'ok', headerName: 'At the shop', width: 300, cellClass: cell, valueGetter: (p) => p.data?.arrived ?? 0, cellRenderer: (p: { data: AdsTodayRun }) => <span className="ads-t-kindcell">{p.data.arrived > 0 && <Tag tone="positive">{p.data.arrived} arrived</Tag>}{p.data.onTheirWay > 0 && <Tag tone="info">{p.data.onTheirWay} on their way</Tag>}{p.data.held > 0 && <Tag tone="warning">{p.data.held} held back</Tag>}{p.data.refused > 0 && <Tag tone="danger">{p.data.refused} refused</Tag>}</span> },
  { colId: 'back', headerName: '', width: 200, sortable: false, cellClass: cell, cellRenderer: (p: { data: AdsTodayRun }) => (p.data.back ? <Button size="xs" onClick={() => open.current(p.data)}><Undo2 size={12} aria-hidden /> Take back all {p.data.back}…</Button> : p.data.onTheirWay > 0 ? <Button size="xs" onClick={() => open.current(p.data)}>Stop {p.data.onTheirWay}…</Button> : <span className="ads-muted ads-small">{runBackWords(p.data)}</span>) },
]
const controlHref = (c: Control): string => (c.kind === 'rule-level' && c.ruleId ? `/marketing/ads/rules-automation/automations?rule=${encodeURIComponent(c.ruleId)}` : c.kind === 'campaign-allowed' ? '/marketing/ads/campaigns' : c.kind === 'brakes' ? '/marketing/ads/settings?tab=limits' : '/marketing/ads/rules-automation/control-room')
const controlCols = (back: Hand<Control>): ColDef<Control>[] => [
  { colId: 'what', headerName: 'What', flex: 1, minWidth: 280, cellClass: cell, valueGetter: (p) => p.data?.what, cellRenderer: (p: { data: Control }) => <b title={p.data.what}>{p.data.what}</b> }, { colId: 'when', headerName: 'When', width: 160, cellClass: cell, valueGetter: (p) => p.data?.at, cellRenderer: (p: { data: Control }) => whenCap(p.data.at) }, { colId: 'who', headerName: 'Who', width: 208, cellClass: cell, valueGetter: (p) => p.data?.by },
  { colId: 'change', headerName: 'From → to', width: 220, cellClass: cell, valueGetter: (p) => `${p.data?.from ?? ''} ${p.data?.to ?? ''}`, cellRenderer: (p: { data: Control }) => <span className="ads-t-ba">{p.data.from ? `${p.data.from} → ` : ''}<b>{p.data.to ?? '–'}</b></span> },
  { colId: 'more', headerName: 'Nexus may now', width: 150, cellClass: cell, valueGetter: (p) => (p.data ? { true: 'Do more', false: 'Do less', null: '' }[String(doesMore(p.data)) as 'true'] : ''), cellRenderer: (p: { data: Control }) => { const m = doesMore(p.data); return m === null ? <span className="ads-muted">–</span> : <Tag tone={m ? 'info' : 'neutral'}>{m ? 'Do more' : 'Do less'}</Tag> } },
  { colId: 'back', headerName: '', width: 160, sortable: false, cellClass: cell, cellRenderer: (p: { data: Control }) => (p.data.kind === 'rule-level' && p.data.from && p.data.ruleId ? <Button size="xs" onClick={() => back.current(p.data)}><Undo2 size={12} aria-hidden /> Set it back{doesMore(p.data) === false ? '…' : ''}</Button> : <Button size="xs" asChild><AdsLink href={controlHref(p.data)}>Open it…</AdsLink></Button>) },
]

export function ChangeLog() {
  const [q, put] = useAddress(fromOld), where = useWhere(), facts = useFrameFacts(), query = useSteadyQuery(where), held = usePermission('ads.campaigns.manage') ? null : 'Needs the permission to change campaigns', heldRules = usePermission('ads.automation.manage') ? null : 'Needs the permission to change ads automation'
  const bar = useRead<AdsTopBar>('/advertising/top-bar'), inTest = testWords(testModeOf(bar.data), { amazon: where.has('AMAZON'), ebay: where.has('EBAY') })
  const keepPart = useLastPart('changelog', 'view', LATER, put)
  const c = useMemo(() => choiceOf(q), [q]), rawView = q.get('view') ?? 'changes', view = VIEWS.some((v) => v.value === rawView) ? rawView : 'changes', win = q.get('win'), openId = q.get('open'), ready = where.ready && where.list.state !== 'reading', changes = view === 'changes'
  // The words follow the keys at once; the server is asked when the hand rests.
  const [text, setText] = useState(c.q), asked = useRef(c.q)
  useEffect(() => { if (c.q !== asked.current) { asked.current = c.q; setText(c.q) } }, [c.q])
  useEffect(() => { if (text === asked.current) return; const t = window.setTimeout(() => { asked.current = text; put({ q: text, page: null }) }, 350); return () => window.clearTimeout(t) }, [text, put])
  const listQuery = queryOf(c, query), head = useRead<AdsTodayLogHead>(ready && view !== 'weeks' ? `/advertising/today/log-head?${queryOf(c, query, true)}` : null), log = useRead<AdsTodayLog>(ready && changes ? `/advertising/today/log?${listQuery}` : null)
  const runs = useRead<{ runs: AdsTodayRun[] }>(view === 'runs' || win?.startsWith('run-') ? `/advertising/today/runs?from=${c.from}&to=${c.to}` : null), span = Math.min(90, Math.max(1, Math.ceil((Date.now() - Date.parse(`${c.from}T00:00:00`)) / DAY))), controls = useRead<{ rows: Control[] }>(view === 'controls' ? `/advertising/control-room/control-changes?days=${span}&limit=200` : null)
  const [wanted, setWanted] = useState(false), choices = useChoices(query, wanted || !!(c.product || c.campaign || c.portfolio)), [busy, setBusy] = useState<string | null>(null), [starting, setStarting] = useState(false), [said, setSaid] = useState<{ tone: 'success' | 'danger'; title: string; more?: string; /** The list where it was pressed can stand far below. */ show?: true } | null>(null), news = useNews([said?.show ? said.title : null], { block: 'nearest', again: said })
  const h = head.data, inDays = h?.older ? `since ${whenCap(h.older)}` : 'in these days', cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1), gone = notReadOf(log.data?.unread.length ? log.data.unread : h?.unread ?? []), fateless = !!h?.unread.includes(ADS_TODAY_FATE), narrowed = isNarrowed(c), again = useCallback(() => { log.again(); head.again(); runs.again() }, [log.again, head.again, runs.again]) // eslint-disable-line react-hooks/exhaustive-deps
  const choose = useCallback((change: AddressChange) => put({ page: null, ...change }), [put]), flip = (went: string) => choose({ went: c.went.length === 1 && c.went[0] === went ? null : went, view: null }), only = (w: string) => c.went.length === 1 && c.went[0] === w
  const one = openId ? log.data?.items.find((l) => l.id === openId) ?? null : null, run = win?.startsWith('run-') ? runs.data?.runs.find((r) => r.id === win.slice(4)) ?? null : null
  const openChange = useRef<(l: AdsTodayChange) => void>(() => {}), openRun = useRef<(r: AdsTodayRun) => void>(() => {}), setBack = useRef<(x: Control) => void>(() => {}), order = useRef<() => string[]>(() => [])
  openChange.current = (l) => put({ open: l.id }, true); openRun.current = (r) => put({ win: `run-${r.id}` }, true)
  const wantedStep = useRef<AdsTodayStep>('OFF'), step = useStep(() => controls.again(), (why, name) => { const no = notDone('It was not set back', why); setSaid({ tone: 'danger', title: no.title, more: `“${name}”: ${no.text}` }) },
    (runs, name) => setSaid(runs === wantedStep.current ? { tone: 'success', title: `“${name}” is on ${stepWord(runs)} again.` } : { tone: 'success', title: `“${name}” is on ${stepWord(runs)}.`, more: `The rule is set to ask first. Open the rule to put it on ${stepWord(wantedStep.current)}.` }))
  setBack.current = (x) => { const to = stepOf(x.from); if (heldRules) { setSaid({ tone: 'danger', title: 'Not changed', more: heldRules }); return } if (!to || !x.ruleId || step.busy) return; setSaid(null); wantedStep.current = to; void step.pick({ id: x.ruleId, name: x.what.replace(/^Rule: /, '') }, to) }
  // The server sorts all pages: a sort of one page would tell something else.
  const cols = useMemo(() => serverSort(logCols((l) => openChange.current(l)), LOG_SORTS, { colId: c.sort, dir: c.dir }), [c.sort, c.dir]), rcols = useMemo(() => runCols(openRun), []), ccols = useMemo(() => controlCols(setBack), [])
  const done = (w: WentBack | null, words: string) => { put({ open: null, win: null }); again(); setSaid(w ? { tone: 'success', show: true, title: w.n === 1 ? '1 change went back' : `${w.n} changes of this look went back`, more: `${w.n === 1 ? 'It stands in this list as a new change' : 'They stand in this list as new changes'}, made by hand. ${w.asks ? `“${w.rule}” is on Ask me now.${w.note ? ` ${w.note}` : ''}` : w.note ?? (w.rule ? `“${w.rule}” may do the same again at its next look.` : '')}` } : { tone: 'success', show: true, title: words }) }
  const stopAllNow = async () => {
    setBusy('stop')
    try { const r = await fetch(`${getBackendUrl()}/api/advertising/today/log?${queryOf({ ...c, went: ['on_its_way'], page: 1, per: 200 }, query)}`, { cache: 'no-store' }), b = (await r.json()) as AdsTodayLog, ids = (b.items ?? []).flatMap((l) => (l.back.can === 'stop' ? [l.back.id] : [])); if (!ids.length) setSaid({ tone: 'danger', title: 'Nothing was stopped', more: 'They left already, or they are being sent now.' }); else { const { stopped, words } = await stopIt(ids); setSaid({ tone: words ? 'danger' : 'success', title: `${plural(stopped, 'change')} stopped before ${stopped === 1 ? 'it was' : 'they were'} sent`, ...(words ? { more: `The others were too late: ${words}` } : {}) }) } } catch { setSaid({ tone: 'danger', title: 'No answer from Nexus', more: 'Look at the list again before you press once more.' }) }
    setBusy(null); again()
  }
  const file = async () => { setBusy('file'); try { const r = await fetch(`${getBackendUrl()}/api/advertising/today/log.csv?${listQuery}`, { cache: 'no-store' }); if (!r.ok) throw new Error(String(r.status)); const url = URL.createObjectURL(await r.blob()), a = document.createElement('a'); a.href = url; a.download = `ads-changes_${c.from}_${c.to}.csv`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 10_000) } catch { setSaid({ tone: 'danger', title: 'The file was not made', more: 'Try again, or choose fewer days.' }) } finally { setBusy(null) } }

  const multi = (key: 'maker' | 'what' | 'went', label: string, options: Array<{ value: string; label: string; count?: number }>): FilterDimension => ({ key, label, kind: 'multiselect', value: [...c[key]], onChange: (v) => choose({ [key]: v.join(',') }), options })
  const pick = (key: 'product' | 'campaign' | 'portfolio', label: string, list: ReadonlyArray<{ id: string; name: string }> | undefined): FilterDimension => ({ key, label, kind: 'multiselect', value: c[key] ? [c[key]!] : [], onChange: (v) => choose({ [key]: v.at(-1) ?? null }), options: (list ?? (c[key] ? [{ id: c[key]!, name: 'Reading…' }] : [])).map((x) => ({ value: x.id, label: x.name })), searchable: true, heldReason: !list && choices.error ? 'The names could not be read' : null })
  const toggle = (key: 'back' | 'noname' | 'noreason', label: string): FilterDimension => ({ key, label, kind: 'toggle', value: c[key], onChange: (v) => choose({ [key]: v ? '1' : null }) })
  const filters: FilterDimension[] = [multi('maker', 'Who', MAKER_OPTIONS.map((o) => ({ ...o, ...(h ? { count: o.value === 'plan' && !c.hourly ? h.hourly : h.makers[o.value as AdsTodayMaker] } : {}) }))), multi('what', 'What', WHAT.map((w) => ({ value: w.id, label: w.label }))), multi('went', 'At the shop', WENT_CHOICE.map((w) => ({ value: w.id, label: w.label }))),
    { key: 'small', label: h?.hourly ? `Without the ${count(h.hourly)} hourly bids` : 'Without the hourly bids', kind: 'toggle', value: !c.hourly, onChange: (v) => choose({ hourly: v ? null : '1', ...(v && c.maker.includes('plan') ? { maker: c.maker.filter((m) => m !== 'plan').join(',') } : {}) }) }, pick('product', 'Product', choices.data?.products)]
  const more: FilterDimension[] = [pick('campaign', 'Campaign', choices.data?.campaigns), pick('portfolio', 'Portfolio', choices.data?.portfolios), { key: 'rule', label: 'Rule or plan', kind: 'multiselect', value: c.by ? [c.by] : [], onChange: (v) => choose({ by: v.at(-1) ?? null }), options: (h?.by ?? []).map((b) => ({ value: b.id ?? b.name, label: b.name, count: b.n })), searchable: true }, toggle('back', 'Can be taken back'), toggle('noname', 'Only without a name'), toggle('noreason', 'Only without a reason')]
  const total = log.data?.total ?? 0, bad = h ? h.notArrived.held + h.notArrived.refused : 0, none = <EmptyState icon={<Clock size={28} aria-hidden />} title={narrowed || !c.hourly ? 'No change fits this choice' : 'Nothing changed in these days'} description={narrowed ? 'Other changes are there: take a filter away, or choose more days.' : h?.hourly && !c.hourly ? `${count(h.hourly)} hourly bids are not shown.` : 'Choose more days, or look at all places.'} action={<span className="ads-row">{narrowed && <Button onClick={() => { setText(''); asked.current = ''; put(CLEAR) }}>Show all changes</Button>}{!narrowed && !!h?.hourly && !c.hourly && <Button onClick={() => choose({ hourly: '1' })}>Show the hourly bids</Button>}</span>} />
  const [result, setResult] = useState<string[]>([]), runRows = useMemo(() => runs.data?.runs.filter((r) => (!c.maker.length || c.maker.includes(r.maker)) && (!result.length || RESULT.some((x) => result.includes(x.id) && x.fits(r))) && where.has(r.channel)) ?? null, [runs.data, c.maker, result, where]), rowsOfControls = useMemo(() => (controls.data ? withBefore(controls.data.rows).filter((r) => r.at.slice(0, 10) <= c.to) : null), [controls.data, c.to])
  const first = firstTile(h ?? { today: 0, byDay: [] }, c.to, ymd(new Date()))
  const setView = (v: string) => { const part = v === 'changes' ? null : v; keepPart(part); put({ view: part, open: null, win: null, page: null }) }, trend = h && h.byDay.length > 1 ? { values: h.byDay.map((d) => d.n), label: 'Changes each day' } : undefined
  const file_ = <Button size="sm" disabled={busy === 'file' || !total} onClick={() => void file()}><Swap icon={<FileDown size={13} aria-hidden />} now={busy === 'file' ? 'Making it…' : `All ${count(total)} as a file`} all={['Making it…']} /></Button>

  return (
    <AdsPage where title="Change log" subtitle="Everything that changed your ads: who, why, and a way back." actions={<>{view !== 'weeks' && <Dates value={{ start: new Date(`${c.from}T00:00:00`), end: new Date(`${c.to}T00:00:00`) }} onChange={(d) => choose({ from: ymd(d.start), to: ymd(d.end) })} />}<Button size="sm" onClick={() => put({ win: 'note' }, true)}><NotebookPen size={13} aria-hidden /> Add a note</Button></>}>
      {facts.state?.halted && <Banner tone="danger" title={`Everything is stopped ${sinceWords(facts.state.haltedAt)}`} action={<Button size="sm" onClick={() => setStarting(true)}>Start again</Button>}>Nexus changes nothing alone now. You can still take a change back.</Banner>}
      {inTest && <Banner tone="warning" title={`Test mode: nothing goes to ${inTest}`}>What you take back or stop here changes in Nexus only.</Banner>}
      {said && <div ref={news} tabIndex={-1} className="ads-news"><Banner tone={said.tone} title={said.title} onDismiss={() => setSaid(null)}>{said.more}</Banner></div>}
      {view === 'weeks' ? <Weeks where={where} views={VIEWS} asked={q.get('week')} onWeek={(week) => put({ week })} onView={setView} held={held} /> : <>
        <Tiles minTileWidth={200} metrics={[
          { label: first.label, value: h ? count(first.n) : head.error ? '–' : '…', accent: 'var(--nds-primary)', hint: h ? (h.newest ? `Newest ${whenWords(h.newest).replace(/^today /, '')}` : 'Nothing in these days') : head.error ? 'Could not be read' : 'Reading…', trend, onClick: () => put({ ...CLEAR, view: null }) },
          { label: 'By hand', value: h ? count(h.byYou) : head.error ? '–' : '…', accent: 'var(--nds-viz-cat-4)', hint: h?.people ? `By ${plural(h.people, 'person', 'people')}, ${inDays}` : cap(inDays), onClick: () => choose({ maker: c.maker.includes('you') ? null : 'you', view: null }), active: c.maker.includes('you') },
          { label: 'On their way', value: fateless ? '–' : h ? count(h.onTheirWay) : head.error ? '–' : '…', accent: 'var(--nds-viz-cat-1)', hint: fateless ? 'Could not be read' : h?.onTheirWay ? 'What has not left can be stopped' : 'Nothing is on its way', onClick: () => flip('on_its_way'), active: only('on_its_way') },
          { label: 'Did not arrive', value: fateless ? '–' : h ? count(bad) : head.error ? '–' : '…', accent: 'var(--nds-danger)', hint: fateless ? 'Could not be read' : h ? `${count(h.notArrived.held)} held back by Nexus, ${count(h.notArrived.refused)} refused by the shop` : '', onClick: () => flip('bad'), active: only('bad') },
          { label: 'With a reason', value: h ? (h.withReason.all ? percent((h.withReason.n / h.withReason.all) * 100, 0) : '–') : head.error ? '–' : '…', accent: 'var(--nds-success)', hint: h?.withReason.all ? `${count(h.withReason.all - h.withReason.n)} of ${count(h.withReason.all)} have none` : 'Every change should say why', onClick: () => choose({ noreason: c.noreason ? null : '1', view: null }), active: c.noreason },
          { label: 'Taken back', value: h ? count(h.takenBack) : head.error ? '–' : '…', accent: 'var(--nds-warning)', hint: cap(inDays), onClick: () => flip('back'), active: only('back') },
        ]} />
        {h?.older && <p className="ads-sub">There are more changes in these days than are read at once. The numbers above count since {whenCap(h.older)}. Choose fewer days for the older ones.</p>}
        {gone && <NotRead what={gone.what} onRetry={again}>{gone.more}</NotRead>}
        {changes && !!h?.by.length && <div className="ads-t-chips"><span>By rule or plan:</span>{h.by.slice(0, 8).map((b) => { const id = b.id ?? b.name, on = c.by === id; return <Pill key={`${b.maker}${id}`} size="md" tone={on ? 'info' : 'neutral'} onClick={() => choose({ by: on ? null : id })} aria-pressed={on}>{b.name} <b>{count(b.n)}</b>{b.bad > 0 && <span className="ads-t-bad"> {b.bad} not arrived</span>}</Pill> })}</div>}
        {changes ? (log.error && !log.data ? <NotRead what="The change log" onRetry={again}>This does not mean that nothing changed. Nexus goes on and writes every change down. {log.error}</NotRead> : !ready ? <ReadingLines rows={10} label="the change log" />
          : <ListCard<AdsTodayChange> key="changes" noun="changes" rows={log.data?.items ?? null} total={total} cols={cols} sorted={{ now: { colId: c.sort, dir: c.dir }, onChange: (s) => choose({ sort: s && s.colId !== 'when' ? s.colId : null, dir: s?.dir === 'asc' ? 'asc' : null }) }} searchIn={() => text} q={text} onQ={setText} remember="today-log" kind="two-line" searchWords="Search all of them" views={VIEWS} view={view} onView={setView} filters={filters} more={more} onClear={() => { setText(''); asked.current = ''; put(CLEAR) }} pager={false} order={order} onOpen={(l) => put({ open: l.id }, true)} cardSub={underOf} nothing={none}
            actions={<span className="ads-row" onPointerEnter={() => setWanted(true)} onFocus={() => setWanted(true)}>{file_}{only('on_its_way') && total > 0 && <Button size="sm" variant="primary" heldReason={held} disabled={busy === 'stop'} onClick={() => void stopAllNow()}><Swap now={busy === 'stop' ? 'Stopping…' : 'Stop all that can be stopped'} all={['Stopping…']} /></Button>}</span>}
            foot={<GridPager page={c.page} pageCount={Math.max(1, Math.ceil(total / c.per))} pageSize={c.per} pageSizes={[25, 50, 100, 200]} onPage={(n) => put({ page: n === 1 ? null : String(n) })} onPageSize={(n) => put({ per: n === 50 ? null : String(n), page: null })} left={log.data?.older ? <span className="ads-sub">Only the newest 10,000 of these days are read, back to {whenCap(log.data.older)}. Choose fewer days for the older ones.</span> : undefined} />} />)
          : view === 'runs' ? (runs.error && !runs.data ? <NotRead what="The looks" onRetry={() => runs.again()}>{runs.error}</NotRead> : <ListCard<AdsTodayRun> key="runs" noun="looks" rows={runRows} total={runs.data?.runs.length ?? 0} cols={rcols} searchIn={(r) => runName(r)} remember="today-runs" kind="two-line" searchWords="Search a rule or plan" views={VIEWS} view={view} onView={setView} onOpen={(r) => openRun.current(r)} filters={[multi('maker', 'Who', MAKER_OPTIONS.filter((o) => o.value !== 'you' && o.value !== 'shop')), { key: 'result', label: 'Result', kind: 'multiselect', value: result, onChange: setResult, options: RESULT.map((r) => ({ value: r.id, label: r.label })) }]} onClear={() => { setResult([]); choose({ maker: null }) }} nothing={<EmptyState title="No look changed something" description="Looks that changed nothing are not shown. Choose more days, or take a filter away." />} />)
            : controls.error && !controls.data ? <NotRead what="The switches and limits" onRetry={() => controls.again()}>{controls.error}</NotRead> : <ListCard<Control> key="controls" noun="switches" one="switch" rows={rowsOfControls} total={rowsOfControls?.length ?? 0} cols={ccols} searchIn={(r) => `${r.what} ${r.by}`} remember="today-controls" searchWords="Search" views={VIEWS} view={view} onView={setView} nothing={<EmptyState title="No switch was moved" description="Every switch, stop, brake and limit stands here, moved by a person or by Nexus itself." />} />}
        {view === 'runs' && <p className="ads-sub">One line is one look of one rule or plan. Looks that changed nothing are hidden. A look of a rule goes back as a whole, for 24 hours. Only the newest 400 are shown.</p>}
        {view === 'controls' && <p className="ads-sub">Every switch, stop, brake and limit of the ads, by a person or by Nexus itself. Counted over all channels and markets.</p>}
      </>}
      {one && <ChangeWindow c={one} ids={order.current()} onGo={(id) => put({ open: id })} onClose={() => put({ open: null })} held={held} onDone={done} />}
      {openId && !one && log.data && changes && <Banner tone="info" title="This change is not on this page of the list" onDismiss={() => put({ open: null })}>It can be older, or a filter hides it.</Banner>}
      {run && <RunWindow r={run} held={held} onClose={() => put({ win: null })} onDone={done} />}
      {win === 'note' && <NoteWindow held={held} where={query} onClose={() => put({ win: null })} onSaved={() => { put({ win: null }); again(); setSaid({ tone: 'success', title: 'The note is saved.' }) }} />}
      {step.window}
      {starting && <StopWindow mode="start" onClose={() => setStarting(false)} onDone={facts.readState} />}
    </AdsPage>
  )
}
