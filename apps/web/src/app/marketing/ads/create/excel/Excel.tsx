'use client'

/** Change many things in one file: download, change in Excel, upload, look, send, take back. All on one page. */
import { useCallback, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { CircleCheck, Eye, FileSpreadsheet, Info } from 'lucide-react'
import { Banner, FileDropzone, JobProgress } from '@/design-system/components'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { NotDone } from '../../_parts/NotDone'
import { NEEDS_ADS, NEEDS_MONEY } from '../../_shared/whole'
import { NotRead } from '../../_parts/states'
import { count } from '../../campaigns/_manager/format'
import { useRead } from '../_makers/api'
import { CREATE } from '../_makers/MakerShell'
import { DoneCard } from './DoneCard'
import { DownloadChoices } from './DownloadCard'
import { EbayDownload, EbayLookCard, EbayUpload } from './EbayFile'
import { BackWindow, FilesBefore, type BackAsk, type Files } from './FilesBefore'
import { asksCount, DROP_SAYS } from './look'
import { LookCard, LotWindow, SendingCard } from './LookCard'
import { getFile, saveBlob } from './useDownload'
import { useEbayFile } from './useEbayFile'
import { useFile, type FileRun, type SendAsk } from './useFile'
import '../_makers/makers.css'
import './excel.css'

type Shop = 'amazon' | 'ebay'
const FIRST: Omit<SendAsk, 'anyway'> & { of: string | null } = { of: null, moved: 'skip', yes: new Set(), when: '20' }

export function Excel() {
  const q = useSearchParams(), router = useRouter(), where = useWhere(), job = q.get('job'), asked = q.get('shop'), shop: Shop = asked === 'ebay' ? 'ebay' : asked === 'amazon' || job ? 'amazon' : where.only('EBAY') ? 'ebay' : 'amazon'
  // A file is full of bids and budgets: who may not see money gets none, and who may not change ads brings none in.
  const sees = usePermission(FIELDS.financialsAdspendView), may = usePermission('ads.campaigns.manage'), noFile = sees ? null : NEEDS_MONEY, noUp = noFile ?? (may ? null : NEEDS_ADS)
  const files = useRead<Files>('bulk/imports?limit=25'), reload = files.again
  const goTo = useCallback((p: Record<string, string | null>, replace = false) => { const next = new URLSearchParams(q.toString()); next.set('tab', 'excel'); for (const [k, v] of Object.entries(p)) { if (v === null) next.delete(k); else next.set(k, v) } const to = `${CREATE}?${next.toString()}`; if (replace) router.replace(to, { scroll: false }); else router.push(to, { scroll: false }) }, [q, router])
  const onJob = useCallback((id: string | null) => goTo({ job: id, step: null }, true), [goTo])
  const run = useFile(job, onJob, reload), eb = useEbayFile(reload), p = run.phase, e = eb.phase
  const [back, setBack] = useState<BackAsk | null>(null), [words, setWords] = useState<{ of: string; ok: boolean; words: string } | null>(null), [last, setLast] = useState(FIRST), [bad, setBad] = useState<string | null>(null)
  const sendAs: FileRun = { ...run, send: (a) => { setLast({ of: p.at === 'look' ? p.look.planToken : last.of, moved: a.moved, yes: a.yes, when: a.when }); setWords(null); return run.send(a) } }
  const checked = async (id: string, name: string | null) => { setBad(null); try { saveBlob(await getFile(`advertising/bulk/import/${encodeURIComponent(id)}/annotated`), `${(name ?? 'bulksheet').replace(/\.xlsx$/i, '')}-reviewed.xlsx`) } catch (x) { setBad(`The checked file could not be made: ${(x as Error).message}`) } }
  const stop = async () => { const id = 'id' in p ? p.id ?? '' : ''; const said = await run.stop(); setWords({ of: id, ok: /^Stopped/.test(said), words: said }) }
  const takeBack = async () => { if (!back) return; const out = await run.back(back.id); setWords({ of: back.id, ...out }); setBack(null) }
  const open = 'id' in p ? p.id : null, amazon = shop === 'amazon', first = amazon ? p.at === 'start' : e.at === 'start'
  const lead = <SegmentedControl size="sm" ariaLabel="Shop" value={shop} onChange={(v) => goTo({ shop: v, job: null, step: null, what: null })} options={[{ value: 'amazon', label: 'Amazon, Excel' }, { value: 'ebay', label: 'eBay, CSV' }]} />
  return (
    <>
      <div className="xl-steps">
        <Card step={1} title="Download" sub="Your campaigns as a file.">{amazon ? <DownloadChoices first={first} lead={lead} closed={noFile} /> : <EbayDownload first={first} lead={lead} closed={noFile} />}</Card>
        <Card step={2} title="Change it in Excel" sub={amazon ? 'Five things to know.' : 'Three things to know.'}><Know amazon={amazon} /></Card>
        <Card step={3} title="Upload" sub="Nexus reads it and shows every change. Nothing is sent yet.">{noUp && first ? <p className="ads-check"><Eye size={15} aria-hidden /><span>{noUp}. The owner of the business gives it.</span></p> : amazon ? <AmazonUpload run={run} /> : <EbayUpload run={eb} />}</Card>
      </div>
      {bad && <Banner tone="warning" title="No file" onDismiss={() => setBad(null)}>{bad}.</Banner>}
      {amazon && p.at === 'look' && <LookCard key={p.look.planToken} run={sendAs} phase={p} first={last.of === p.look.planToken ? last : null} onChecked={() => void checked(p.id, p.name)} />}
      {amazon && p.at === 'sending' && <SendingCard run={run} phase={p} onStop={() => void stop()} />}
      {amazon && p.at === 'done' && <DoneCard run={sendAs} phase={p} ask={last} words={words?.of === p.id ? words : null} onStop={() => void stop()} onBack={() => setBack({ id: p.id, name: p.done.job.filename ?? 'this file', rows: p.done.rows.length < p.done.job.successRows ? null : p.done.rows })} onChecked={() => void checked(p.id, p.done.job.filename)} onAgain={() => { setWords(null); run.lookAgain() }} />}
      {!amazon && e.at !== 'start' && e.at !== 'reading' && <EbayLookCard run={eb} phase={e} />}
      {words && words.of !== open && (words.ok ? <Banner tone="success" title="Taken back" onDismiss={() => setWords(null)}>{words.words.replace(/[^.!?]$/, '$&.')}</Banner> : <NotDone title={/^\d/.test(words.words) ? 'Not all of it went back' : 'It did not go back'} words={words.words.replace(/[^.!?]$/, '$&.')} onDismiss={() => setWords(null)} />)}
      <FilesBefore files={files} shown={amazon ? open : null} busy={run.busy === 'back'} closed={{ look: noFile, back: noUp }} onBack={setBack} onChecked={(id, name) => void checked(id, name)} />
      {amazon && run.lot && <LotWindow run={sendAs} lot={run.lot} />}
      {back && <BackWindow ask={back} busy={run.busy === 'back'} onClose={() => setBack(null)} onBack={() => void takeBack()} />}
    </>
  )
}

const AMAZON_KNOW: ReadonlyArray<[string, string]> = [
  ['Write in the column “Operation”', 'Update = change. Create = new. Archive = away for ever. Empty = this line stays.'],
  ['Change bids, budgets, names, on or off', 'Commas and points both work. Places and portfolios are only to read: change them in the Ad Manager.'],
  ['Create: ad groups, keywords and products', 'Not a campaign. Keywords for a new ad group go into a second file.'],
  ['The bid in the file is your normal bid', 'While a plan holds it low, the file still has your own bid. A change counts from when the plan ends.'],
  ['No number = never measured', 'Keywords and ad groups have empty numbers here. It is not zero. Leave the first two columns.'],
]
const EBAY_KNOW: ReadonlyArray<[string, string]> = [
  ['Write in the column “action”', 'add, remove, pause, resume or end. Empty = only the numbers of the line count.'],
  ['Change rates, bids and budgets', 'Commas and points both work: 7,5 or 7.5.'],
  ['Leave the other lines as they are', 'Nexus sends only what you changed.'],
]
/** A small picture of the sheet: "+" is what a person wrote. */
const Sheet = ({ rows }: { rows: ReadonlyArray<readonly string[]> }) => (
  <div className="xl-pic" aria-hidden><FileSpreadsheet size={18} /><div className="g">{rows.flatMap((r, y) => r.map((c, x) => <span key={`${y}${x}`} className={y === 0 ? 'h' : c.startsWith('+') ? 'on' : undefined}>{c.replace('+', '')}</span>))}</div></div>
)
function Know({ amazon }: { amazon: boolean }) {
  return (
    <>
      <ul className="xl-know">{(amazon ? AMAZON_KNOW : EBAY_KNOW).map(([t, says]) => <li key={t} className="ads-check ok"><CircleCheck size={15} aria-hidden /><span><b>{t}</b><br />{says}</span></li>)}</ul>
      <Sheet rows={amazon ? [['Operation', 'Keyword', 'Bid'], ['+Update', 'rain suit…', '+0.36'], ['', 'rain cover…', '0.40']] : [['action', 'listing', 'rate'], ['+remove', '1102000414', '7.0'], ['', '1102001415', '+6.5']]} />
      {amazon && <p className="ads-check"><Info size={14} aria-hidden /><span>A column with the bid of this minute, beside your normal one: <Tag>Planned</Tag></span></p>}
      {amazon && <p className="ads-check xl-end"><Info size={14} aria-hidden /><span>The file holds Sponsored Products. Brands and Display: change them in the Ad Manager.</span></p>}
    </>
  )
}

function AmazonUpload({ run }: { run: FileRun }) {
  const p = run.phase
  if (p.at === 'start') return (
    <>
      <FileDropzone onFiles={(f) => { if (f[0]) void run.upload(f[0]) }} accept=".xlsx" maxBytes={50 * 1024 * 1024} hint="An .xlsx file of up to 50 MB" labels={DROP_SAYS} />
      {p.words && <Banner tone="danger" title="Not read">{p.words}{/[.!?]$/.test(p.words) ? '' : '.'}</Banner>}
      <p className="ads-small ads-sub">Paste lines in place of a file: only for eBay today. For Amazon: <Tag>Planned</Tag></p>
    </>
  )
  if (p.at === 'reading') return <JobProgress label={`Reading ${p.name}`} startedAt={p.since} detail={p.lines ? `${count(p.lines)} lines read` : 'The file is on its way'} note={Date.now() - p.since > 120_000 ? 'It takes longer than most files. You can leave: it stands in “Files before”.' : 'Nothing is sent while Nexus reads.'} />
  if (p.at === 'opening') return <JobProgress label="Opening the file" detail="One moment." />
  if (p.at === 'lost') return <NotRead what="This file" onRetry={run.retry}>{p.words}. Nothing is sent twice.</NotRead>
  const name = p.at === 'done' ? p.done.job.filename ?? 'The file' : p.name, waits = p.at === 'done' ? p.done.job.way?.waits ?? 0 : 0
  return (
    <>
      <div className="ads-picked-line"><FileSpreadsheet size={16} aria-hidden /><b className="xl-name">{name}</b>{p.at === 'look' && <span className="ads-sub">{count(p.look.counts.total + p.look.counts.errorRows)} lines filled in, {count(asksCount(p.look))} with a change</span>}{p.at === 'done' && <span className="ads-sub">{count(p.done.job.totalRows)} lines</span>}<span className="ads-grow" /><Button size="sm" heldReason={p.at === 'sending' ? 'This file is being sent' : null} onClick={run.other}>Other file</Button></div>
      {p.at === 'look' && <p className="ads-check warn"><Info size={15} aria-hidden /><span>{asksCount(p.look) ? 'Look at the changes below, then send them.' : 'Nothing in this file changes anything.'}</span></p>}
      {p.at === 'sending' && <p className="ads-check"><Info size={15} aria-hidden /><span>Your changes are being sent.</span></p>}
      {p.at === 'done' && <p className={`ads-check ${waits ? '' : 'ok'}`}>{waits ? <Info size={15} aria-hidden /> : <CircleCheck size={15} aria-hidden />}<span>{waits ? `${count(waits)} change${waits === 1 ? ' waits' : 's wait'}.` : 'This file is done: see below.'}</span></p>}
    </>
  )
}

