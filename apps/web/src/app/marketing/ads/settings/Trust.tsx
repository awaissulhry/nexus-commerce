'use client'

/** Ads settings › Trust: is it the same here and at the shops? A list by name with a button on each line, our changes on the way, the reports of the shops, the last new campaigns, a technical test. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, CheckCheck, RefreshCw, Send, TriangleAlert, Undo2 } from 'lucide-react'
import type { AdsTrustAnswer } from '@nexus/shared/ads-settings'
import type { AdsTodayLog, AdsTodayLogHead } from '@nexus/shared/ads-today'
import { FEATURES } from '@nexus/shared/permissions'
import { Banner, Disclosure, EmptyState, Modal, type MenuItemDef } from '@/design-system/components'
import { Tiles } from '../_parts/money/Tiles'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import type { ColDef } from '@/design-system/grid'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, ChannelMark, marketName } from '../_frame'
import { SetRow } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { ListCard } from '../_parts/ListCard'
import { NotRead } from '../_parts/states'
import { stopChange } from '../_parts/stopChange'
import { Table } from '../_parts/Table'
import { plainWords } from '../_shared/serverWords'
import { changeWords, titleOf, underOf } from '../_today/change'
import { Planned } from '../_parts/Planned'
import { plural } from '../_today/values'
import type { AddressChange } from '../_today/useAddress'
import { count, whenCap } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import type { PipelineHealth } from '../reporting/pipeline-api'
import { compareNow, settleEbay, takeBack, takeTheirs } from './settingsApi'
import { TechTest } from './TechTest'
import { ebayRowOf, FEED, feedWords, headWords, rowOf, WHY, type EbayDrift, type TrustRow } from './trustWords'

const LOG = '/marketing/ads/changelog', cell = 'nds-ag-cell', message = (e: unknown) => plainWords(e instanceof Error ? e.message : String(e)), low = (at: string) => { const w = whenCap(at); return w.charAt(0).toLowerCase() + w.slice(1) }
const why = (r: TrustRow) => (r.why === 'theirs' && r.channel === 'EBAY' ? 'Changed at eBay' : WHY[r.why])
type View = 'now' | 'done'
type Act = { what: 'theirs' | 'ours' | 'back'; rows: TrustRow[] }
/** What the old page counts beside the list: changes that never arrived, and the notes of Nexus about its own work. */
interface Writes { writes: { deadLetters: number; pending: number; stuckOverADay: number; campaignsWithFailedWrite: number }; integrity: { findings: Array<{ code: string; severity: string; message: string; action: string }> } | null }

export function Trust({ q, put }: { q: URLSearchParams; put: (change: AddressChange, step?: boolean) => void }) {
  const read = useRead<AdsTrustAnswer>('/advertising/ads-settings/trust'), ebay = useRead<{ drifts: EbayDrift[] }>('/ebay-ads/reconciliation'), old = useRead<Writes>('/advertising/trust'), head = useRead<AdsTodayLogHead>('/advertising/today/log-head'), router = useRouter(), may = usePermission(FEATURES.adsCampaignsManage), held = may ? null : 'Needs the permission to change campaigns'
  const t = read.data, now = useMemo(() => (t ? [...t.now.map(rowOf), ...(ebay.data?.drifts ?? []).map((d) => ebayRowOf(d))] : null), [t, ebay.data]), done = useMemo(() => t?.done.map(rowOf) ?? null, [t]), needs = now?.filter((r) => r.needs) ?? [], view: View = q.get('view') === 'done' || (!q.get('view') && t && !needs.length && !!t.done.length) ? 'done' : 'now'
  const [act, setAct] = useState<Act | null>(null), [text, setText] = useState(''), [whys, setWhys] = useState<string[]>([]), [signs, setSigns] = useState(false), [error, setError] = useState<string | null>(null), [asked, setAsked] = useState(false), acts = useRef({ setAct }); acts.current = { setAct }
  const running = t?.compared.running ?? false, again = useRef(read.again); again.current = read.again
  // While it compares, the page looks again every 15 seconds, and says it itself when it is done.
  useEffect(() => { if (!running && !asked) return; const timer = setInterval(() => again.current(), 15_000); return () => clearInterval(timer) }, [running, asked])
  useEffect(() => { if (running) setAsked(false) }, [running])
  const compare = async () => { setError(null); setAsked(true); try { await compareNow(); again.current() } catch (e) { setError(message(e)); setAsked(false) } }
  const cols = useMemo((): ColDef<TrustRow>[] => [
    { colId: 'name', headerName: 'What', flex: 1, minWidth: 240, valueGetter: (p) => p.data?.name, cellRenderer: (p: { data: TrustRow }) => <span className="ads-i-tree"><ChannelMark channel={p.data.channel} size={16} /><span className="ads-two-line nm"><b title={p.data.name}>{p.data.name}</b><em>{p.data.kind}{p.data.market ? `, ${marketName(p.data.market)}` : ''}{p.data.campaign && p.data.campaign.name !== p.data.name ? `, in ${p.data.campaign.name}` : ''}</em></span></span> },
    { colId: 'field', headerName: 'Value', width: 126, cellClass: cell, valueGetter: (p) => p.data?.field },
    { colId: 'nexus', headerName: 'In Nexus', width: 122, type: 'rightAligned', valueGetter: (p) => p.data?.nexus, cellRenderer: (p: { data: TrustRow }) => <b title={p.data.nexus}>{p.data.nexus}</b> },
    { colId: 'shop', headerName: 'At the shop', width: 122, type: 'rightAligned', valueGetter: (p) => p.data?.shop, cellRenderer: (p: { data: TrustRow }) => <b title={p.data.shop}>{p.data.shop}</b> },
    ...(view === 'now' ? [
      { colId: 'why', headerName: 'Why', width: 186, cellClass: cell, valueGetter: (p) => (p.data ? why(p.data) : ''), cellRenderer: (p: { data: TrustRow }) => <span className="ads-two-line"><span>{why(p.data)}</span><em>{p.data.needs ? `since ${low(p.data.since)}` : 'settles alone'}</em></span> },
      { colId: 'do', headerName: 'Do it', width: 256, sortable: false, cellClass: cell, cellRenderer: (p: { data: TrustRow; context: { current: { held?: string | null } } }) => { const r = p.data, no = p.context.current.held; return !r.needs ? <span className="ads-muted">Nothing to do</span> : <span className="ads-row tight"><Button size="sm" heldReason={no ?? (r.canTake ? null : 'Nexus cannot take this one alone. Open the campaign.')} onClick={() => acts.current.setAct({ what: 'theirs', rows: [r] })}><ArrowDownToLine size={13} aria-hidden /> Take theirs</Button><Button size="sm" heldReason={no ?? (r.ebay ? null : 'Planned. Until then: make the change again in the campaign.')} onClick={() => acts.current.setAct({ what: 'ours', rows: [r] })}><Send size={13} aria-hidden /> Send ours</Button></span> } },
    ] satisfies ColDef<TrustRow>[] : [
      { colId: 'done', headerName: 'What was done', width: 230, cellClass: cell, valueGetter: (p) => p.data?.doneAt, cellRenderer: (p: { data: TrustRow }) => <span className="ads-two-line"><span>{p.data.canBack ? 'Took the value of the shop' : 'The same again at the next read'}</span><em>{p.data.doneAt ? whenCap(p.data.doneAt) : ''}{p.data.by ? `, by ${p.data.by}` : ', by itself'}</em></span> },
      { colId: 'do', headerName: '', width: 132, sortable: false, cellClass: cell, cellRenderer: (p: { data: TrustRow; context: { current: { held?: string | null } } }) => (p.data.canBack ? <Button size="sm" heldReason={p.context.current.held} onClick={() => acts.current.setAct({ what: 'back', rows: [p.data] })}><Undo2 size={13} aria-hidden /> Take back</Button> : null) },
    ] satisfies ColDef<TrustRow>[]),
  ], [view])
  if (read.error && !t) return <NotRead what="The comparison" onRetry={() => read.again()}>Your ads go on. {read.error}</NotRead>
  if (!t || !now || !done) return <><Skeleton height={92} /><Skeleton height={96} /><Skeleton height={320} /></>
  const said = headWords(t.compared, needs.length, low), blind = t.compared.state !== 'fresh', all = view === 'done' ? done : now, shown = whys.length && view === 'now' ? all.filter((r) => whys.includes(r.why)) : all, takable = needs.filter((r) => r.canTake), bad = old.data ? old.data.writes.deadLetters + old.data.writes.stuckOverADay : null, h = head.data
  const menu = (r: TrustRow): MenuItemDef[] => [{ id: 'o', label: 'Open the campaign', disabled: !r.campaign, onSelect: () => router.push(`/marketing/ads/${r.channel === 'EBAY' ? 'ebay/' : ''}campaigns/${encodeURIComponent(r.campaign!.id)}`) }, { id: 'h', label: 'What changed there', disabled: !r.campaign, onSelect: () => router.push(`${LOG}?campaign=${encodeURIComponent(r.campaign!.id)}`) }]
  return (
    <>
      <NextStepHero tone={said.tone} icon={said.tone === 'success' ? 'ok' : said.tone === 'warning' ? 'alert' : undefined} title={said.title} description={said.words}
        action={<span className="ads-row tight"><Button variant="quiet" onClick={() => setSigns(true)}>What the signs mean</Button>{takable.length > 1 && <Button heldReason={held} onClick={() => setAct({ what: 'theirs', rows: takable })}>Take theirs for {takable.length === needs.length ? `all ${needs.length}` : takable.length}</Button>}<Button variant="primary" heldReason={held ?? (running || asked ? 'Nexus compares now' : null)} onClick={() => void compare()}><RefreshCw size={13} aria-hidden /> {running || asked ? 'Compares…' : 'Compare all now'}</Button></span>} />
      {error && <Banner tone="danger" title="It did not work" onDismiss={() => setError(null)}>{error}</Banner>}
      {ebay.error && !ebay.data && <NotRead what="What differs on eBay" onRetry={() => ebay.again()}>The list below is only Amazon.</NotRead>}
      <Tiles metrics={[
        { label: 'Not the same', value: blind && !needs.length ? 'Not known' : count(needs.length), accent: blind || needs.length ? 'var(--nds-warning)' : 'var(--nds-success)', hint: needs.length ? [['theirs', 'changed at the shop'], ['not_taken', 'not taken']].flatMap(([w, s]) => { const n = needs.filter((r) => r.why === w).length; return n ? [`${n} ${s}`] : [] }).join(', ') : blind ? 'nothing was compared' : 'nothing needs you', onClick: () => put({ view: 'now' }) },
        { label: `Put right, ${t.days} days`, value: count(done.length), accent: 'var(--nds-primary)', hint: done.length ? `${count(done.filter((r) => !r.by).length)} by itself, ${count(done.filter((r) => r.by).length)} by a person` : 'nothing yet', onClick: () => put({ view: 'done' }) },
        { label: 'Our changes on the way', value: h ? count(h.onTheirWay) : head.error ? 'Not read' : '…', accent: 'var(--nds-primary)', hint: old.data ? (old.data.writes.stuckOverADay ? `${count(old.data.writes.stuckOverADay)} older than a day` : 'none older than a day') : undefined },
        { label: 'Changes a shop did not take', value: bad === null ? (old.error ? 'Not read' : '…') : count(bad), accent: bad ? 'var(--nds-warning)' : 'var(--nds-success)', hint: old.data?.writes.campaignsWithFailedWrite ? `in ${plural(old.data.writes.campaignsWithFailedWrite, 'campaign')}` : bad === 0 ? 'all arrived' : undefined },
        { label: 'Bids that differ', value: t.compared.bids === null ? 'Not known' : count(t.compared.bids), accent: 'var(--nds-viz-cat-1)', hint: 'their names are planned' },
      ]} />
      <ListCard<TrustRow> key={view} noun="values" rows={shown} total={all.length} cols={cols} kind="two-line" remember={`settings-trust-${view}`} searchWords="Search a name" searchIn={(r) => `${r.name} ${r.campaign?.name ?? ''} ${r.field} ${r.market ? marketName(r.market) : ''}`} q={text} onQ={setText} handlers={{ held }} views={[{ value: 'now', label: `Not the same (${now.length})` }, { value: 'done', label: `Put right (${done.length})` }]} view={view} onView={(v) => put({ view: v })} rowMenu={menu} rowMenuName={(r) => `More for ${r.name}`} cardSub={(r) => `${r.kind}${r.market ? `, ${marketName(r.market)}` : ''}`}
        filters={view === 'now' ? [{ key: 'why', label: 'Why', kind: 'multiselect', value: whys, onChange: setWhys, options: (['theirs', 'not_taken', 'on_way'] as const).map((w) => ({ value: w, label: WHY[w], count: now.filter((r) => r.why === w).length })) }] : undefined} onClear={() => setWhys([])}
        bulk={(rows, clear) => (view === 'done' ? <Button size="sm" variant="primary" heldReason={held ?? (rows.some((r) => r.canBack) ? null : 'None of these can go back')} onClick={() => { setAct({ what: 'back', rows: rows.filter((r) => r.canBack) }); clear() }}>Take back {rows.filter((r) => r.canBack).length}</Button> : <Button size="sm" variant="primary" heldReason={held ?? (rows.some((r) => r.canTake) ? null : 'Nexus cannot take these alone')} onClick={() => { setAct({ what: 'theirs', rows: rows.filter((r) => r.canTake) }); clear() }}>Take theirs for {rows.filter((r) => r.canTake).length}</Button>)}
        nothing={shown.length < all.length || text ? <EmptyState title="No value fits" description="Take the words or the filter away." /> : view === 'done' ? <EmptyState title={`Nothing was put right in ${t.days} days`} description="When a value differs and is the same again, it stands here." /> : blind ? <EmptyState icon={<TriangleAlert size={24} aria-hidden />} title="Empty does not mean good here" description="Nothing was compared in the last hours. Press “Compare all now”." /> : <EmptyState icon={<CheckCheck size={24} aria-hidden />} title="Everything is the same" description="When something differs, it stands here with its name." />} />
      <div className="ads-i-split"><OnTheWay held={held} /><Notes notes={old.data?.integrity?.findings ?? null} error={old.error} again={() => old.again()} /></div>
      <Feeds />
      <div className="ads-i-split">
        <Card title="The last new campaigns" sub="After each start Nexus looks at Amazon if all is there.">{!t.launches.length ? <p className="ads-sub">No start was checked yet.</p> : <Table narrow label="New campaigns" columns={['Start', 'The same', 'Different', 'Not there', 'Not known']} widths={['40%', '15%', '15%', '15%', '15%']} align={[undefined, 'right', 'right', 'right', 'right']} rows={t.launches.map((l) => ({ id: l.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{l.name}{l.campaigns > 1 ? ` and ${l.campaigns - 1} more` : ''}</b><em>{whenCap(l.at)}</em></span>, count(l.verified), l.differs ? <b key="d" className="ads-i-bad">{count(l.differs)}</b> : '0', l.notTaken ? <b key="t" className="ads-i-bad">{count(l.notTaken)}</b> : '0', count(l.notKnown)] }))} />}</Card>
        <TechTest />
      </div>
      {act && <DoIt act={act} onClose={(changed) => { setAct(null); if (changed) { read.again(); ebay.again() } }} />}
      {signs && <Modal open size="md" initialFocus="dialog" onClose={() => setSigns(false)} title="What the signs mean" subtitle="The same signs stand in the top bar of every page." footer={<><span className="ads-grow" /><Button variant="primary" onClick={() => setSigns(false)}>Close</Button></>}><div>
        <SetRow icon={<CheckCheck size={16} />} tone="success" title="Same as at the shops" sub="Nexus compared in the last 13 hours, and all is the same." /><SetRow icon={<TriangleAlert size={16} />} tone="warning" title="4 are not the same" sub="Someone changed a value at a shop, or a shop did not take a change of Nexus. You choose." /><SetRow icon={<TriangleAlert size={16} />} tone="danger" title="Not compared since …" sub="More than 13 hours without a comparison. Nobody knows if all is the same." /></div></Modal>}
    </>
  )
}

/** The question before a value is taken, sent again or put back; each line gets its own answer. */
function DoIt({ act: { what, rows }, onClose }: { act: Act; onClose: (changed: boolean) => void }) {
  const [busy, setBusy] = useState(false), [out, setOut] = useState<Record<string, string | true> | null>(null), ok = out ? Object.values(out).filter((v) => v === true).length : 0, ebayRows = rows.filter((r) => r.ebay), shop = what === 'ours'
  const go = async () => {
    setBusy(true); const said: Record<string, string | true> = {}, own = rows.filter((r) => !r.ebay)
    if (own.length) try { for (const x of (what === 'back' ? await takeBack(own.map((r) => r.id)) : await takeTheirs(own.map((r) => ({ id: r.id, seen: r.seen })))).results) said[x.id] = x.ok ? true : plainWords(x.error ?? 'It did not work.') } catch (e) { for (const r of own) said[r.id] = message(e) }
    for (const r of ebayRows) try { await settleEbay(r.ebay!, shop ? 'reapply' : 'accept'); said[r.id] = true } catch (e) { said[r.id] = message(e) }
    setOut(said); setBusy(false)
  }
  const n = rows.length, title = what === 'back' ? 'Put back what Nexus had?' : shop ? 'Send the value of Nexus again?' : n === 1 ? 'Take the value of the shop?' : `Take ${n} values of the shops?`
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={() => { if (!busy) onClose(!!out) }} title={out ? (ok === n ? 'Done' : `${ok} of ${n} done`) : title} subtitle={shop ? 'This goes to eBay at once, and there is no time to stop it. It counts for your limits like every change.' : what === 'back' ? 'Only Nexus changes. The two then differ again, and the list says so.' : 'Only Nexus changes. At the shop nothing happens.'}
      footer={out ? <><span className="ads-grow" /><Button variant="primary" onClick={() => onClose(true)}>Done</Button></> : <><Button heldReason={busy ? 'One moment…' : null} onClick={() => onClose(false)}>Go back</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void go()}>{what === 'back' ? 'Put it back' : shop ? 'Send it to eBay' : n === 1 ? 'Take it' : `Take ${n}`}</Button></>}>
      <div className="ads-col ads-gap">
        <Table label="Values" columns={['Where', 'What', shop ? 'At eBay now' : 'In Nexus now', 'New', ...(out ? ['Answer'] : [])]} widths={out ? ['32%', '14%', '14%', '14%', '26%'] : ['44%', '18%', '19%', '19%']} align={[undefined, undefined, 'right', 'right', undefined]} rows={rows.map((r) => ({ id: r.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{r.name}</b><em>{r.kind}{r.market ? `, ${marketName(r.market)}` : ''}</em></span>, r.field, shop || what === 'back' ? r.shop : r.nexus, <b key="w">{shop || what === 'back' ? r.nexus : r.shop}</b>, ...(out ? [out[r.id] === true ? <Tag key="o" tone="positive">Done</Tag> : <span key="o" className="ads-i-bad">{out[r.id] ?? 'No answer'}</span>] : [])] }))} />
        {!out && what === 'theirs' && rows.some((r) => r.field === 'State' && r.shop !== 'On') && <Banner tone="info" title="Your rules and helpers then leave these alone">They change nothing that is paused or archived.</Banner>}
      </div>
    </Modal>
  )
}

/** Buttons of the picture that are not built yet: they stand there with their reason. */
const AGAIN_WHY = 'Planned: one press for one line is not built yet. Take the value of the shop, or set yours again', GET_WHY = 'Planned: Nexus asks for each report again by itself. One press for it is not built yet'
function OnTheWay({ held }: { held: string | null }) {
  const read = useRead<AdsTodayLog>('/advertising/today/log?went=on_its_way&per=10'), [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState<Record<string, string>>({}), a = read.data, lines = a?.items.slice(0, 4) ?? []
  const stop = async (row: string, id: string) => { setBusy(row); const out = await stopChange(id); setSaid((s) => ({ ...s, [row]: out.words })); setBusy(null); if (out.ok) read.again() }
  return (
    <Card title="Our changes on the way" sub="A change that Nexus makes alone waits 5 minutes. Yours waits some seconds. A stop goes at once." right={<Button size="sm" variant="link" asChild><AdsLink href={`${LOG}?went=on_its_way`}>{a && a.total > lines.length ? `All ${count(a.total)}` : 'Change log'}</AdsLink></Button>}>
      {read.error && !a ? <NotRead what="The changes on the way" onRetry={() => read.again()}>{read.error}</NotRead> : !a ? <Skeleton height={150} /> : !lines.length ? <p className="ads-sub">Nothing is on its way now.</p>
        : <Table narrow label="On the way" columns={['Change', 'Since', '']} widths={['60%', '20%', '20%']} align={[undefined, undefined, 'right']} rows={lines.map((c) => ({ id: c.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{titleOf(c)}</b><em>{said[c.id] ?? `${underOf(c)}, ${changeWords(c)}`}</em></span>, whenCap(c.at), c.back.can === 'stop' ? <Button key="b" size="sm" heldReason={held ?? (busy === c.id ? 'One moment…' : null)} onClick={() => void stop(c.id, (c.back as { id: string }).id)}>Stop it</Button> : <span key="b" className="ads-muted">It goes now</span>] }))} />}
      <SetRow title="A change that the shop did not take" sub={<>Take the value of the shop in the list above, or set yours again. <AdsLink className="ads-link" href={`${LOG}?went=bad`}>See them</AdsLink></>}><Planned><span className="ads-row tight"><Button size="sm" heldReason={AGAIN_WHY}>Send again</Button><Button size="sm" heldReason={AGAIN_WHY}>Let go</Button></span></Planned></SetRow>
    </Card>
  )
}

function Notes({ notes, error, again }: { notes: NonNullable<Writes['integrity']>['findings'] | null; error: string | null; again: () => void }) {
  return (
    <Card title="Notes of Nexus" sub="What Nexus saw in its own work, and what you can do." right={<Button size="sm" asChild><AdsLink href="/marketing/ads/health">Alerts & health</AdsLink></Button>}>
      {error && !notes ? <NotRead what="The notes" onRetry={again}>{error}</NotRead> : !notes ? <Skeleton height={150} /> : !notes.length ? <p className="ads-sub">No note: every part of Nexus did its work.</p>
        : <Table narrow label="Notes" columns={['What', 'How bad']} widths={['78%', '22%']} rows={notes.map((n) => ({ id: n.code, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{plainWords(n.message)}</b><em>{plainWords(n.action)}</em></span>, <Tag key="t" tone={n.severity === 'CRITICAL' ? 'danger' : 'warning'}>{n.severity === 'CRITICAL' ? 'Needs you' : 'Look'}</Tag>] }))} />}
    </Card>
  )
}

function Feeds() {
  const read = useRead<PipelineHealth>('/advertising/reporting/pipeline'), p = read.data, odd = p?.contradictions ?? [], late = p?.feeds.filter((f) => ['late', 'failing'].includes(f.status)).length ?? 0
  return (
    <Card title="Reports from the shops" sub={!p ? 'Without them Nexus sees old numbers.' : `${late ? `${plural(late, 'report')} late.` : 'All reports are in time.'} ${odd.length ? `${plural(odd.length, 'time')} two reports tell different numbers.` : 'No two reports tell different numbers.'} Nexus asks for them again by itself.`} right={<span className="ads-row tight"><Planned><Button size="sm" heldReason={GET_WHY}>Get all again</Button></Planned><Button size="sm" onClick={() => read.again()}><RefreshCw size={13} aria-hidden /> Read again</Button></span>}>
      {read.error && !p ? <NotRead what="The reports" onRetry={() => read.again()}>{read.error}</NotRead> : !p ? <Skeleton height={300} /> : <>
        {odd.map((c) => <Banner key={`${c.kind}-${c.marketplace}-${c.date}`} tone={c.severity === 'critical' ? 'danger' : 'warning'} title={`${marketName(c.marketplace)}, ${c.date}: two reports tell different numbers`}>{plainWords(c.detail)}</Banner>)}
        <Table label="Reports" columns={['Report', 'State', 'Newest day', 'Last look', 'Lines', '']} widths={['32%', '17%', '14%', '17%', '10%', '10%']} align={[undefined, undefined, undefined, undefined, 'right', 'right']} rows={p.feeds.map((f) => { const s = feedWords(f), n = FEED[f.id]; return { id: f.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{n?.name ?? f.label}</b><em>{n?.for ?? f.source}</em></span>, <Tag key="s" tone={s.tone}>{s.words}</Tag>, f.lastDataDay ? `${f.lastDataDay.slice(8, 10)}.${f.lastDataDay.slice(5, 7)}.` : '–', <span key="l" className="ads-two-line"><span>{f.lastRunAt ? whenCap(f.lastRunAt) : '–'}</span>{f.recentFailures > 0 && <em>{plural(f.recentFailures, 'try', 'tries')} failed</em>}</span>, count(f.rows), <Button key="g" size="sm" heldReason={GET_WHY}>Get it</Button>] } })} />
        <Disclosure summary="Numbers for the technician"><Table narrow label="Numbers for the technician" columns={['What', '']} align={[undefined, 'right']} rows={[
          ...p.jobs.reportJobs.map((j) => ({ id: j.status, cells: [`Report jobs: ${j.status.toLowerCase().replace(/_/g, ' ')}`, count(j.n)] })), { id: 'x', cells: ['Files that did not download', `${count(p.jobs.exportFailures.total)}, can still be fetched: ${count(p.jobs.exportFailures.recoverable)}`] }, { id: 'r', cells: ['Runs without a number of lines', count(p.jobs.reportRunsMissingRowCount.total)] },
        ]} /><ul className="ads-small ads-sub">{[p.jobs.exportFailures.note, p.jobs.reportRunsMissingRowCount.note, ...p.feeds.flatMap((f) => (f.note ? [`${f.label}: ${f.note}`] : []))].map((n) => <li key={n}>{plainWords(n)}</li>)}</ul></Disclosure></>}
    </Card>
  )
}
