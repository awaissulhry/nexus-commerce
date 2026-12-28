'use client'

/** One report: change it, compare, keep it, send it. All reports open here (`/marketing/ads/reporting/<report>`, `?saved=` a report of a person). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Bookmark, ChevronDown, FileSpreadsheet, History, Info, Mail, RefreshCw, Sigma } from 'lucide-react'
import { Banner, EmptyState, Listbox, Menu, SavedChip, Sparkline, type MenuItemDef } from '@/design-system/components'
import { GridPager, type ColDef, type GridApi } from '@/design-system/grid'
import type { FilterDimension } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, AdsPage, marketName, useWhere } from '../_frame'
import { usePermission } from '@/lib/auth/AuthProvider'
import { NEEDS_LEAVES, NEEDS_MONEY } from '../_shared/whole'
import { Tiles } from '../_parts/money/Tiles'
import { Card } from '../_parts/Card'
import { ListCard, TOTALS_ID } from '../_parts/ListCard'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { whereAsked } from '../_parts/whereAsked'
import { useAddress } from '../_today/useAddress'
import { dayWords } from '../campaigns/_manager/format'
import { plural } from '../_today/values'
import { HeadDates } from '../campaigns/_manager/HeadDates'
import { COMPARES, compareOf, daysOf, daysWords, lengthOf } from './address'
import { AllChannels } from './AllChannels'
import { BesideShop, OnlyByAds } from './BesideShop'
import { REPORT_CATALOGUE } from './catalogue'
import { Graph } from './Graph'
import { downloadReport, runReport, type ColumnMeta, type ReportParams, type ReportResult } from './report-api'
import { ANY_CHANNEL, columnSaid, leftOutSaid, daysSaid, linesSaid, notMade, notWholeSaid, numberSaid, oneOf, reportSaid, unsureSaid, valueSaid, planOf } from './reportWords'
import { DeleteWindow, MailWindow, NumbersWindow, RenameWindow, SaveWindow, ShareWindow, VersionsWindow } from './reportWindows'
import { archiveSaved, listSaved, paramsToQuery, queryDiffers, queryToParams, updateSaved, type SavedQuery, type SavedReport } from './saved-api'
import { fetchSummary, type KpiMetric, type SummaryResult } from './summary-api'
import { listSchedules, type Schedule } from './schedules-api'
import { listShareLinks } from './shares-api'
import '../campaigns/_manager/manager.css'
import '../_insight/insight.css'
import { Swap } from '../_parts/Swap'

type Row = Record<string, unknown> & { id: string }
const HOME = '/marketing/ads/reporting', WINDOWS = ['mail', 'share', 'numbers', 'versions', 'save', 'rename', 'delete'] as const, MODE = { before: 'previous', year: 'yoy', none: 'none' } as const, TILES = 6
/** The two numbers that say the most of a report, if it has them. */
const FIRST: ReadonlyArray<readonly string[]> = [['cost', 'acos'], ['netProductSales', 'netProceedsTotal'], ['brandCustomers', 'awarenessIndex'], ['impressionShare', 'purchaseShare']]
const firstOf = (all: readonly KpiMetric[]): string[] => { const metrics = all.filter((m) => !m.hidden); return FIRST.find((p) => p.every((id) => metrics.some((m) => m.id === id)))?.slice() ?? metrics.slice(0, 2).map((m) => m.id) }

export function ReportOne({ reportId }: { reportId: string }) {
  const not = notMade(reportId)
  return not ? <NotMade id={reportId} not={not} /> : <Made reportId={reportId} />
}
/** By its address only (an old link, a mail): nothing is read, so there is nothing to try again. */
function NotMade({ id, not }: { id: string; not: NonNullable<ReturnType<typeof notMade>> }) {
  const name = reportSaid(id).answers ? reportSaid(id).name : 'Report'
  return (
    <AdsPage where crumb={name} title={name} subtitle="A report of Nexus." actions={<Button size="sm" variant="quiet" asChild><AdsLink href={`${HOME}?tab=reports`}><ArrowLeft size={13} aria-hidden /> All reports</AdsLink></Button>}>
      <EmptyState title={not.title} description={not.more} action={<Button asChild><AdsLink href={not.opens?.href ?? `${HOME}?tab=reports`}>{not.opens?.label ?? 'See the reports that are ready'}</AdsLink></Button>} />
    </AdsPage>
  )
}
/** What a hidden number needs: who sees what the ads cost still may not see what a sale leaves. */
const useNeeds = () => (usePermission('financials.adspend.view') ? NEEDS_LEAVES : NEEDS_MONEY)

function Made({ reportId }: { reportId: string }) {
  const [q, put] = useAddress(), where = useWhere(), amazon = whereAsked('amazon', where), ready = where.ready && where.list.state !== 'reading', said = reportSaid(reportId), router = useRouter(), win = WINDOWS.find((w) => w === q.get('win')) ?? null, savedId = q.get('saved'), how = compareOf(q.get('cmp'))
  // ── what is asked ──
  const days = daysOf(q), [own, setOwn] = useState<Pick<ReportParams, 'adProducts' | 'search' | 'groupBy' | 'columns' | 'sortCol' | 'sortDir' | 'page' | 'pageSize'> & { markets: string[] | null }>({ markets: null, adProducts: [], search: '', groupBy: [], columns: [], sortCol: null, sortDir: 'desc', page: 1, pageSize: 50 }), [round, setRound] = useState(0), [text, setText] = useState(''), [cur, setCur] = useState<string | null>(null)
  const markets = own.markets ?? amazon.markets ?? [], params = useMemo((): ReportParams => ({ reportId, from: days.from, to: days.to, marketplaces: markets, adProducts: own.adProducts, search: own.search, groupBy: own.groupBy, columns: own.columns, sortCol: own.sortCol, sortDir: own.sortDir, page: own.page, pageSize: own.pageSize }), [reportId, days.from, days.to, markets.join(), own]) // eslint-disable-line react-hooks/exhaustive-deps
  const change = useCallback((next: Partial<typeof own>) => setOwn((o) => ({ ...o, ...next, page: next.page ?? 1 })), [])
  useEffect(() => { const t = window.setTimeout(() => setOwn((o) => (o.search === text.trim() ? o : { ...o, search: text.trim(), page: 1 })), 350); return () => window.clearTimeout(t) }, [text])
  // ── saved ones, their mails and links ──
  const [saved, setSaved] = useState<SavedReport[] | null>(null), [mails, setMails] = useState<Schedule[] | null>(null), [noMails, setNoMails] = useState<string | null>(null), [links, setLinks] = useState(0), active = saved?.find((r) => r.id === savedId) ?? null, opened = useRef<string | null>(null)
  const readSaved = useCallback(async () => { try { setSaved(await listSaved(reportId)) } catch { setSaved([]) } void listSchedules().then((m) => { setMails(m); setNoMails(null) }, (e: unknown) => setNoMails((e as Error).message)); void listShareLinks().then((l) => setLinks(l.filter((x) => x.isActive && x.reportId === reportId).length), () => {}) }, [reportId])
  useEffect(() => { void readSaved() }, [readSaved])
  const show = useCallback((r: SavedReport) => {
    const p = queryToParams(r.query, { ...params, ...daysOf(new URLSearchParams()) }); opened.current = r.id
    setOwn({ markets: r.query.marketplaces?.length ? r.query.marketplaces : null, adProducts: p.adProducts, search: p.search, groupBy: p.groupBy, columns: p.columns, sortCol: p.sortCol, sortDir: p.sortDir, page: 1, pageSize: params.pageSize }); setText(p.search)
    put({ saved: r.id, from: null, to: null, ...(r.query.from && r.query.to ? daysWords({ from: r.query.from, to: r.query.to }) : {}) })
  }, [params, put])
  useEffect(() => { if (active && opened.current !== active.id) show(active) }, [active?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // ── the numbers: the lines and the tiles are asked apart, so one never waits for the other ──
  const eBayOnly = ready && !amazon.on, wide = ANY_CHANNEL.includes(reportId) && ready && !savedId && own.markets === null && where.places.some((p) => p.channel !== 'AMAZON' && p.hasAds), waitsForSaved = !!savedId && saved === null, on = ready && amazon.on && !wide && !waitsForSaved
  const [result, setResult] = useState<ReportResult | null>(null), [summary, setSummary] = useState<SummaryResult | null>(null), [error, setError] = useState<string | null>(null), [noTiles, setNoTiles] = useState<string | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { if (!on) return; const stop = new AbortController(); setBusy(true); runReport(params, stop.signal, round > 0).then((r) => { setResult(r); setError(null) }, (e: unknown) => { if (!stop.signal.aborted) setError((e as Error).message) }).finally(() => { if (!stop.signal.aborted) setBusy(false) }); return () => stop.abort() }, [params, on, round])
  const asked = JSON.stringify([params.from, params.to, params.marketplaces, params.adProducts, params.search, how, cur, round])
  useEffect(() => { if (!on) return; const stop = new AbortController(); fetchSummary(params, MODE[how], stop.signal, cur, round > 0).then((s) => { setSummary(s); setNoTiles(null) }, (e: unknown) => { if (!stop.signal.aborted) setNoTiles((e as Error).message) }); return () => stop.abort() }, [asked, on]) // eslint-disable-line react-hooks/exhaustive-deps

  const [work, setWork] = useState<string | null>(null), [note, setNote] = useState<{ bad: boolean; words: string } | null>(null)
  const act = async (key: string, does: () => Promise<string | void>) => { setWork(key); setNote(null); try { const words = await does(); if (words) setNote({ bad: false, words }) } catch (e) { setNote({ bad: true, words: e instanceof Error ? e.message : String(e) }) } finally { setWork(null) } }
  const query: SavedQuery = { ...paramsToQuery(params), marketplaces: markets }, moves = !q.get('from'), now: SavedQuery = moves ? { ...query, from: null, to: null } : query, changed = !!active && opened.current === active.id && queryDiffers({ ...active.query, marketplaces: active.query.marketplaces }, { ...now, marketplaces: own.markets ?? [] })
  const file = (format: 'csv' | 'xlsx') => act(format, () => downloadReport(params, format)), n = lengthOf(days), name = active?.name ?? said.name, mail = planOf(active?.id ?? null, mails, waitsForSaved), open = (w: (typeof WINDOWS)[number]) => put({ win: w }), shut = () => put({ win: null })
  const more: MenuItemDef[] = [{ id: 'c', label: 'CSV file', onSelect: () => void file('csv') }, { id: 'l', label: 'Share a link…', onSelect: () => open('share') }, ...(active ? [{ id: 'v', label: 'Versions…', onSelect: () => open('versions') }, { id: 'r', label: 'Another name…', onSelect: () => open('rename') }, { id: 'd', label: 'Delete this report…', tone: 'danger' as const, onSelect: () => open('delete') }] : [])]
  const reads = on && !waitsForSaved
  return (
    <AdsPage where crumb={name} title={name} subtitle={wide ? 'What the ads cost and bring, for the channels and markets that you pick.' : `${said.answers || 'A report of Nexus'}. ${said.channel === 'EBAY' ? 'eBay' : 'Amazon'}${said.weekly ? ', once a week' : ''}.`}
      actions={<><Button size="sm" variant="quiet" asChild><AdsLink href={`${HOME}?tab=reports`}><ArrowLeft size={13} aria-hidden /> All reports</AdsLink></Button><HeadDates days={q.get('from') ? days : null} onDays={(d) => put(d ?? { from: null, to: null })} />{!wide && !eBayOnly && <><Button size="sm" onClick={() => open('mail')}><Mail size={13} aria-hidden /> By mail…</Button><Button size="sm" variant="primary" heldReason={work ? 'Nexus makes the file…' : null} onClick={() => void file('xlsx')}><FileSpreadsheet size={13} aria-hidden /> Excel</Button><Menu align="right" label={<ChevronDown size={14} aria-label="More ways to send" />} triggerProps={{ className: 'nds-btn sm' }} items={more} /></>}</>}>
      {note && <Banner tone={note.bad ? 'danger' : 'success'} title={note.bad ? 'It did not work' : note.words} onDismiss={() => setNote(null)}>{note.bad ? note.words : undefined}</Banner>}
      {savedId && saved && !active && <Banner tone="warning" title="This saved report is gone">You see the ready report “{said.name}”.</Banner>}
      {wide ? <AllChannels by={reportId === 'campaign' ? 'campaigns' : 'products'} where={where} days={days} how={how} onHow={(v) => put({ cmp: v === 'before' ? null : v })} />
        : eBayOnly ? <Card title={`${where.words} does not make the report “${said.name}”`} sub="It is a report of Amazon. On eBay you see the cost, the clicks and the sales of each campaign and each listing."><div className="ads-row"><Button asChild><AdsLink href={`${HOME}/campaign`}>Open the report “Campaigns”</AdsLink></Button><Button asChild><AdsLink href="/marketing/ads/campaigns?level=ads">Your ads in the Ad Manager</AdsLink></Button><Button onClick={() => where.set({ channels: ['amazon'], markets: null, places: null })}>Show Amazon</Button></div></Card>
          : <>
            {ready && where.places.some((p) => p.channel !== 'AMAZON' && p.hasAds) && !active && <p className="ads-small ads-sub">You see Amazon here: no other channel makes this report.</p>}
            <div className="ads-i-bar"><Bookmark size={14} aria-hidden className="ads-muted" />
              {(saved ?? []).map((r) => <SavedChip key={r.id} label={r.name} meta={`v${r.version}`} active={r.id === active?.id} onSelect={() => show(r)} actions={[{ icon: <History size={12} aria-hidden />, label: `Versions of ${r.name}`, onClick: () => { if (r.id !== active?.id) show(r); open('versions') } }]} />)}
              {active && <Button size="sm" variant="link" onClick={() => { opened.current = null; setOwn((o) => ({ ...o, markets: null, adProducts: [], search: '', groupBy: [], columns: [], sortCol: null, page: 1 })); setText(''); put({ saved: null, from: null, to: null }) }}>The ready report</Button>}
              {changed && <><Tag tone="warning">Changed</Tag><Button size="sm" heldReason={work ? 'One moment…' : null} onClick={() => void act('save', async () => { const r = await updateSaved(active!.id, { query: { ...now, marketplaces: own.markets ?? [] } }); await readSaved(); return `“${r.name}” is saved: version ${r.version}.` })}>Save changes</Button></>}
              <Button size="sm" onClick={() => open('save')}><Swap now={active ? 'Save as a new one…' : 'Save as…'} all={['Save as a new one…', 'Save as…']} /></Button>
              <span className="ads-grow" /><Listbox size="sm" width={226} ariaLabel="Compare with" value={how} onChange={(v) => put({ cmp: v === 'before' ? null : v })} options={COMPARES(n)} /><Button size="sm" onClick={() => setRound((x) => x + 1)}><RefreshCw size={13} aria-hidden /> Read again</Button><Button size="sm" onClick={() => open('numbers')}><Sigma size={13} aria-hidden /> Your numbers…</Button></div>
            {(!ready || waitsForSaved) && <Skeleton height={104} />}
            {reads && <Numbers summary={summary} error={noTiles} again={() => setRound((x) => x + 1)} noun={said.weekly ? 'Week by week' : 'Day by day'} onCurrency={setCur} onDays={(d) => put({ ...daysWords(d), win: null })} />}
            {reads && (error && !result ? <NotRead what="The report" onRetry={() => setRound((x) => x + 1)}>{error}</NotRead> : <>
              {error && <NotRead what="The newest lines" onRetry={() => setRound((x) => x + 1)}>These are the ones from before. {error}</NotRead>}
              <Lines key={reportId} result={result} busy={busy} noun={said.noun} reportId={reportId} text={text} onText={setText} own={own} markets={markets} onChange={change} asksToday={params.to >= new Date().toISOString().slice(0, 10)} /></>)}
            {reads && reportId === 'campaign' && <div className="ads-i-split"><BesideShop days={days} markets={markets} /><OnlyByAds /></div>}
          </>}
      {win === 'mail' && <MailWindow key={active?.id ?? 'ready'} name={name} saved={active} query={now} plan={mail} failed={noMails} again={() => { setNoMails(null); void readSaved() }} onClose={shut} onChanged={() => void readSaved()} />}
      {win === 'share' && <ShareWindow name={name} reportId={reportId} query={query} onClose={shut} onChanged={() => void readSaved()} />}
      {win === 'numbers' && result && <NumbersWindow reportId={reportId} reportName={said.name} columns={result.options.columns} onClose={shut} onChanged={() => setRound((x) => x + 1)} />}
      {win === 'versions' && active && <VersionsWindow saved={active} onClose={shut} onBack={(r) => { setSaved((all) => all?.map((x) => (x.id === r.id ? r : x)) ?? all); setNote({ bad: false, words: `“${r.name}” is back: version ${r.version}.` }); show(r) }} />}
      {win === 'rename' && active && <RenameWindow saved={active} onClose={shut} onSaved={(r) => { shut(); setNote({ bad: false, words: `Its name is “${r.name}” now.` }); void readSaved() }} />}
      {win === 'save' && <SaveWindow query={query} taken={(saved ?? []).map((r) => r.name)} start={active ? `${active.name}, copy` : ''} days={`${dayWords(days.from)} to ${dayWords(days.to)}`} onClose={shut} onSaved={(r) => { setSaved((all) => [r, ...(all ?? [])]); opened.current = r.id; put({ win: null, saved: r.id, ...(r.query.from ? {} : { from: null, to: null }) }); setNote({ bad: false, words: `“${r.name}” is saved.` }) }} />}
      {win === 'delete' && active && <DeleteWindow names={[active.name]} readyName={said.name} mails={mails?.filter((m) => m.savedReportId === active.id) ?? null} links={links} onClose={shut} onYes={async () => { await archiveSaved(active.id); router.push(`${HOME}?tab=reports`) }} />}
    </AdsPage>
  )
}

/** The tiles, and the picture of the ones that are pressed: two in one, more than two each in its own. */
function Numbers({ summary: s, error, again, noun, onCurrency, onDays }: { summary: SummaryResult | null; error: string | null; again: () => void; noun: string; onCurrency: (c: string) => void; onDays: (d: { from: string; to: string }) => void }) {
  const [pick, setPick] = useState<string[] | null>(null), needs = useNeeds()
  if (error && !s) return <NotRead what="The sums and the picture" onRetry={again}>The lines below are right. {error}</NotRead>
  if (!s) return <><Skeleton height={104} /><Skeleton height={300} /></>
  const metrics = s.metrics.slice(0, TILES), M = new Map(metrics.map((m) => [m.id, m])), shown = (pick ?? firstOf(metrics)).filter((id) => M.has(id) && !M.get(id)!.hidden), on = shown.length ? shown : firstOf(metrics).slice(0, 1), say = (id: string, whole = false) => (v: number) => numberSaid(v, id, M.get(id)!.format, s.currency, whole), label = (id: string) => columnSaid({ id, label: M.get(id)!.label })
  const now = (m: KpiMetric) => (m.counted === undefined ? m.current : m.counted), points = (id: string) => /Index$/.test(id), by = (m: KpiMetric) => (m.deltaPct == null ? undefined : points(m.id) && now(m) != null && m.previous != null ? `${now(m)! >= m.previous ? '+' : '−'}${Math.abs(Math.round((now(m)! - m.previous) * 100))} points` : `${m.deltaPct > 0 ? '+' : m.deltaPct < 0 ? '−' : ''}${Math.abs(m.deltaPct * 100).toFixed(1)}%`)
  const tone = (m: KpiMetric) => (m.betterWhen == null || !m.deltaPct ? 'neutral' as const : (m.deltaPct > 0) === (m.betterWhen === 'higher') ? 'positive' as const : 'negative' as const), rows = s.series.map((r) => ({ ...r, day: dayWords(String(r.bucket)) })), title = s.bucket === 'week' ? 'Week by week' : s.bucket === 'month' ? 'Month by month' : noun
  const same = on.length === 2 && M.get(on[0]!)!.format === M.get(on[1]!)!.format && points(on[0]!) === points(on[1]!), color = (id: string) => `var(--nds-viz-cat-${metrics.findIndex((m) => m.id === id) + 1})`, axis = (id: string, side: 'left' | 'right') => ({ key: id, label: label(id), color: color(id), axis: side, format: say(id), ...(id === 'cost' || id === 'netProductSales' ? { shape: 'bar' as const } : {}) })
  return (
    <>
      {(s.currencies?.length ?? 0) > 1 && <div className="ads-row"><span className="ads-sub">Your markets pay in {s.currencies!.length} currencies, which are never one sum. The numbers on top are in</span><Listbox size="sm" width={96} ariaLabel="Currency" value={s.currency} onChange={onCurrency} options={s.currencies!.map((c) => ({ value: c, label: c }))} /></div>}
      <Tiles metrics={metrics.map((m) => (m.hidden ? { label: label(m.id), value: '–', hint: needs } : { label: label(m.id), value: m.current == null ? 'None' : numberSaid(m.current, m.id, m.format, s.currency, true), accent: on.includes(m.id) ? color(m.id) : undefined, ...(by(m) ? { delta: { value: by(m), tone: tone(m) } } : {}), ...(m.previous != null ? { hint: `${m.counted == null ? '' : `${numberSaid(m.counted, m.id, m.format, s.currency, true)}, `}before ${numberSaid(m.previous, m.id, m.format, s.currency, true)}` } : {}), trend: { values: s.series.map((r) => (typeof r[m.id] === 'number' ? (r[m.id] as number) : null)).filter((v): v is number => v !== null), label: `${label(m.id)}, ${title.toLowerCase()}` }, active: on.includes(m.id), title: 'Press to show it in the picture below', onClick: () => setPick(on.includes(m.id) ? (on.length > 1 ? on.filter((x) => x !== m.id) : on) : [...on, m.id]) }))} />
      {s.notWhole && <Banner tone="warning" title="Some numbers are there only for more days" action={<Button size="sm" onClick={() => onDays({ from: s.notWhole!.from, to: s.notWhole!.to })}>{`Show ${daysSaid(s.notWhole)}`}</Button>}>{notWholeSaid(s.notWhole)}</Banner>}
      {s.unsure && <Banner tone="warning" title="Some numbers are perhaps there twice">{unsureSaid(s.unsure.lines, s.unsure)}</Banner>}
      {s.sharedDays && <Banner tone="warning" title="Some days stand in two files">{`${plural(s.sharedDays.lines, 'line')} of your files share the days ${dayWords(s.sharedDays.from)} to ${dayWords(s.sharedDays.to)}, and each line has only one sum for all its days. So the numbers above count these days twice.`}</Banner>}
      <Card title={title} sub={on.length <= 2 ? 'Press a number above to add it or take it away.' : 'More than two: each one gets its own small picture.'}>
        {!on.length ? <EmptyState title="No picture" description={`${needs}: all numbers of this report are money.`} /> : !rows.length ? <EmptyState title="No picture" description={s.timeSeries ? 'No line in these days.' : `A line of this report covers its own days, so there is no day by day.${s.sharedDays || s.unsure ? '' : ' The sums above are exact.'}`} />
          : on.length <= 2 ? <Graph key={on.join()} data={rows} xKey="day" height={230} left={axis(on[0]!, 'left')} right={axis(on[1] ?? on[0]!, on[1] && !same ? 'right' : 'left')} />
            : <div className="ads-i-small">{on.map((id) => <div key={id}><span className="ads-row"><b className="ads-grow">{label(id)}</b><span>{M.get(id)!.current == null ? 'None' : say(id, true)(M.get(id)!.current!)}</span></span><Sparkline fluid shape="line" height={70} values={s.series.map((r) => (typeof r[id] === 'number' ? (r[id] as number) : null))} label={label(id)} format={say(id)} /><span className="ads-row ads-small ads-sub"><span className="ads-grow">{rows[0]!.day}</span><span>{rows.at(-1)!.day}</span></span></div>)}</div>}
        {s.compare !== 'none' && leftOutSaid(s.comparedWindow) && <p className="ads-small ads-sub">{leftOutSaid(s.comparedWindow)}</p>}
      </Card>
    </>
  )
}

type Own = { markets: string[] | null; adProducts: string[]; groupBy: string[]; columns: string[]; sortCol: string | null; sortDir: 'asc' | 'desc'; page: number; pageSize: number }
/** The lines. The server groups, sorts and turns the pages; the list asks it, and shows what came. */
function Lines({ result: r, busy, noun, reportId, text, onText, own, markets, onChange, asksToday }: { result: ReportResult | null; busy: boolean; noun: string; reportId: string; text: string; onText: (s: string) => void; own: Own; markets: readonly string[]; onChange: (next: Partial<Own>) => void; asksToday: boolean }) {
  const table = useRef<GridApi<Row> | null>(null), tell = useRef(onChange), needs = useNeeds(); tell.current = onChange
  const by = r?.applied.groupBy ?? [], dims = r?.columns.filter((c) => c.kind === 'dimension') ?? [], metricIds = r?.columns.filter((c) => c.kind === 'metric').map((c) => c.id) ?? [], sort = r?.applied.sort, currency = r?.currency ?? 'EUR', own_ = by.length > 0 && !own.groupBy.length, words = own_ ? noun : 'lines'
  const say = (row: Row | undefined, c: ColumnMeta) => (!row ? '' : valueSaid(row[c.id], c, String(row.currency ?? currency)))
  const rows = useMemo(() => r?.rows.map((x, i): Row => ({ ...x, id: `${r.page}:${i}` })) ?? null, [r])
  const cols = useMemo((): ColDef<Row>[] => {
    if (!r) return []
    const first = dims.find((c) => c.format === 'text' && !['marketplace', 'adProduct', 'currency', 'matchType'].includes(c.id)) ?? dims[0], link = reportId === 'campaign' || reportId === 'sb-sd' ? 'campaign' : null
    const at = (c: ColumnMeta) => ({ sort: sort?.col === c.id ? sort.dir : null })
    return [
      ...dims.map((c, i): ColDef<Row> => ({ colId: c.id, headerName: columnSaid(c), headerTooltip: c.help, ...(c === first ? { flex: 1, minWidth: 240 } : { width: c.format === 'date' ? 104 : c.id === 'categoryNodeName' ? 230 : 130 }), cellClass: 'nds-ag-cell', comparator: () => 0, ...at(c), valueGetter: (p) => p.data?.[c.id],
        cellRenderer: (p: { data: Row }) => (p.data.id === TOTALS_ID ? (i ? null : <b>All {linesSaid(r.total, words)}</b>) : c.id === link && p.data[c.id] ? <AdsLink className="ads-link" href={`/marketing/ads/campaigns?level=campaigns&chs=amazon&q=${encodeURIComponent(String(p.data[c.id]))}`}>{String(p.data[c.id])}</AdsLink> : <>{say(p.data, c)}</>) })),
      ...r.options.columns.filter((c) => c.kind === 'metric').map((c): ColDef<Row> => ({ colId: c.id, headerName: columnSaid(c), headerTooltip: c.hidden ? needs : c.help, sortable: !c.hidden, width: 116, hide: !metricIds.includes(c.id), type: 'rightAligned', comparator: () => 0, ...at(c), valueGetter: (p) => p.data?.[c.id], valueFormatter: (p) => (p.data ? say(p.data, c) : '') })),
    ]
  }, [r, needs]) // eslint-disable-line react-hooks/exhaustive-deps
  // The order and the columns a person chooses in the table are questions to the server.
  const saved = useMemo(() => ({ initialState: undefined, bind: (api: GridApi<Row>) => {
    api.addEventListener('sortChanged', (e: { source?: string }) => { if (e.source === 'api' || e.source === 'gridOptionsChanged' || e.source === 'gridOptionsUpdated') return; const s = api.getColumnState().find((c) => c.sort); tell.current({ sortCol: s?.colId ?? null, sortDir: s?.sort === 'asc' ? 'asc' : 'desc' }) })
    api.addEventListener('columnVisible', (e: { source?: string }) => { if (e.source === 'gridOptionsChanged' || e.source === 'gridOptionsUpdated') return; const on = api.getColumnState().filter((c) => !c.hide).map((c) => c.colId), all = new Set(known.current); tell.current({ columns: on.filter((id) => all.has(id)) }) })
  } }), []), known = useRef<string[]>([])
  known.current = r?.options.columns.filter((c) => c.kind === 'metric').map((c) => c.id) ?? []
  const total = r?.totals ? ({ ...r.totals, id: TOTALS_ID } as Row) : null, pages = r ? Math.max(1, Math.ceil(r.total / r.pageSize)) : 1, kinds = r?.options.adProducts ?? []
  const filters: FilterDimension[] = [
    { key: 'by', label: 'One line for each', kind: 'multiselect', value: by, onChange: (v) => { const all = r?.options.dimensions.map((d) => d.id) ?? []; onChange({ groupBy: all.filter((d) => v.includes(d)), sortCol: null }) }, options: (r?.options.dimensions ?? []).map((d) => ({ value: d.id, label: columnSaid(d) })) },
    ...((r?.options.marketplaces.length ?? 0) > 1 ? [{ key: 'market', label: 'Market', kind: 'multiselect' as const, value: own.markets ?? [], onChange: (v: string[]) => onChange({ markets: v.length ? v : null }), options: r!.options.marketplaces.map((m) => ({ value: m, label: marketName(m) })) }] : []),
    ...(kinds.length > 1 ? [{ key: 'kind', label: 'Kind of ad', kind: 'multiselect' as const, value: own.adProducts, onChange: (v: string[]) => onChange({ adProducts: v }), options: kinds.map((k) => ({ value: k, label: valueSaid(k, { id: 'adProduct', format: 'text' }, 'EUR') })) }] : []),
  ]
  const entry = REPORT_CATALOGUE.find((x) => x.id === reportId)
  const narrowed = !!own.adProducts.length || !!own.markets || !!text.trim()
  return (
    <>
      <ListCard<Row> key={by.join() || 'first'} noun={words} one={oneOf(words)} rows={rows} total={r?.total ?? 0} cols={cols} table={table} saved={saved} sorted={{ now: sort ? { colId: sort.col, dir: sort.dir } : null, onChange: (s) => onChange({ sortCol: s?.colId ?? null, sortDir: s?.dir ?? 'desc' }) }} kind="text" pager={false} remember={`report-${reportId}`} searchWords={`Search in ${noun}`} searchIn={() => text.trim().toLowerCase()} q={text} onQ={onText}
        filters={filters} onClear={() => onChange({ groupBy: [], markets: null, adProducts: [] })} totals={total ? () => total : undefined} actions={busy && r ? <span className="ads-small ads-sub" role="status">Reading…</span> : undefined}
        nothing={<EmptyState title={narrowed ? 'No line fits' : 'No line in these days'} description={asksToday ? 'Amazon sends the numbers of a day in the night after it. “By hour” shows today.' : narrowed ? 'Take the words or a filter away to see the others.' : 'Choose more days, or another market.'} action={narrowed ? <Button size="sm" onClick={() => { onText(''); onChange({ markets: null, adProducts: [], groupBy: [] }) }}>Show all</Button> : undefined} />}
        foot={r ? <div className="ads-col ads-i-foot">{r.noTotalsReason && !r.totalsPer && <p className="ads-small ads-sub"><b>No total for this report.</b> {reportId === 'brand-metrics' ? 'Amazon counts the same buyers at each depth of a category: a sum would count them more than once.' : r.noTotalsReason}</p>}
          <GridPager page={r.page} pageCount={pages} pageSize={r.pageSize} pageSizes={[25, 50, 100, 250]} left={linesSaid(r.total, words)} onPage={(p) => onChange({ page: p })} onPageSize={(size) => onChange({ pageSize: size })} /></div> : undefined} />
      {r?.totalsPer && <Card title="All together, by currency" sub="Money of two currencies is never one sum."><Table label="Sums by currency" columns={['Currency', ...r.columns.filter((c) => c.kind === 'metric').map((c) => columnSaid(c))]} align={[undefined, ...metricIds.map(() => 'right' as const)]} rows={r.totalsPer.map((t) => ({ id: String(t.currency), cells: [<b key="b">{String(t.currency)}</b>, ...r.columns.filter((c) => c.kind === 'metric').map((c) => valueSaid(t[c.id], c, String(t.currency)))] }))} /></Card>}
      {entry && <p className="ads-i-note"><Info size={13} aria-hidden /><span>One line of the data is {entry.grain.replace(/ × /g, ', ')}. It comes from: {entry.source}.</span></p>}
      {reportId === 'search-term' && <p className="ads-i-note"><Info size={13} aria-hidden /><span>Amazon names most of the clicks, not all: the sum here is less than the sum of your campaigns.</span></p>}
      {reportId === 'brand-metrics' && <p className="ads-i-note"><Info size={13} aria-hidden /><span>Beside the middle brand you see these numbers in <AdsLink className="ads-link" href={`${HOME}?tab=brand`}>Brand</AdsLink>.</span></p>}
      {markets.length > 0 && r && own.markets === null && r.options.marketplaces.length > markets.length && <p className="ads-small ads-sub">Only {markets.map(marketName).join(', ')}, as “Where” says.</p>}
    </>
  )
}
