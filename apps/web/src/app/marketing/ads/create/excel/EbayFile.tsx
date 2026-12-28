'use client'

/** The file of eBay: one CSV with everything, changed, dropped or pasted, looked at, and sent at once. */
import { useMemo, useState, type ReactNode } from 'react'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { Banner, Disclosure, Field, FileDropzone, JobProgress, Listbox } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { Button, Textarea } from '@/design-system/primitives'
import { Card } from '../../_parts/Card'
import { count, ymd } from '../../campaigns/_manager/format'
import { Planned } from '../_makers/parts'
import { ChangesTable, OrderPick, type TableLine } from './ChangesTable'
import type { LineOrder } from './order'
import { budgetWords, ebayWhat, goesNow, type EbayFlag, type EbayLine } from './ebayFile'
import type { EbayPhase, EbayRun } from './useEbayFile'
import { getFile, saveBlob } from './useDownload'
import { Swap } from '../../_parts/Swap'

const n = (k: number, one: string) => `${count(k)} ${one}${k === 1 ? '' : 's'}`

export function EbayDownload({ first, lead, closed }: { first: boolean; lead: ReactNode; /** Why this person gets no file. */ closed: string | null }) {
  const [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  const save = async () => { setBusy(true); setBad(null); try { saveBlob(await getFile('ebay-ads/export.csv'), `ebay-ads-${ymd(new Date())}.csv`) } catch (e) { setBad((e as Error).message) } finally { setBusy(false) } }
  const all = (label: string, words: string) => <Field label={label}><Listbox width="100%" disabled ariaLabel={label} value="all" onChange={() => {}} options={[{ value: 'all', label: words }]} /></Field>
  return (
    <>
      <div className="ads-row">{lead}</div>
      <Banner tone="info" title="The eBay file always has everything">All campaigns, listings with their rates, keywords with their bids, and budgets, in all markets. Choose a part: <Planned /></Banner>
      {all('What', 'Everything')}<div className="ads-two">{all('Market', 'All markets')}{all('Only', 'All')}</div>
      {bad && <Banner tone="danger" title="No file">{bad}</Banner>}
      <div className="ads-row xl-end"><Button variant={first ? 'primary' : undefined} heldReason={closed ?? (busy ? 'The file is being made' : null)} onClick={() => void save()}><Download size={14} aria-hidden /> <Swap now={busy ? 'Making the file…' : 'Download everything'} all={['Making the file…', 'Download everything']} /></Button></div>
    </>
  )
}

export function EbayUpload({ run }: { run: EbayRun }) {
  const [text, setText] = useState(''), p = run.phase
  return (
    <>
      {p.at === 'start' && <>
        <FileDropzone onFiles={(f) => { if (f[0]) void run.file(f[0]) }} accept=".csv" hint="The eBay .csv file" labels={{ unsupported: () => 'This is not a .csv file. Choose the file that eBay gave you, as it is.' }} />
        {p.words && <Banner tone="danger" title="Not read">{p.words}.</Banner>}
        <Disclosure summary="Or paste lines" open><div className="ads-col xl-paste"><Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Copy lines from the file and put them here" aria-label="Lines" /><span><Button size="sm" heldReason={text.trim() ? null : 'Paste lines first'} onClick={() => void run.read('Pasted lines', text)}>Read these lines</Button></span></div></Disclosure>
      </>}
      {p.at === 'reading' && <JobProgress label={`Reading ${p.name}`} detail="Nothing is sent while Nexus reads." />}
      {p.at !== 'start' && p.at !== 'reading' && <>
        <div className="ads-picked-line"><FileSpreadsheet size={16} aria-hidden /><b className="xl-name">{p.name}</b><span className="ads-sub">{n(p.read.lines.length, 'line')} with a change{p.read.same > 0 && `, ${count(p.read.same)} as before`}</span><span className="ads-grow" /><Button size="sm" heldReason={p.at === 'sending' || p.at === 'lost' ? 'This file is being sent' : null} onClick={run.other}>Other file</Button></div>
        {p.at === 'look' && <p className="ads-check warn"><span>{p.read.lines.length ? 'Look at the changes below, then send them.' : 'Nothing in this file changes anything.'}</span></p>}
      </>}
    </>
  )
}

type Open = Exclude<EbayPhase, { at: 'start' | 'reading' }>
export function EbayLookCard({ run, phase }: { run: EbayRun; phase: Open }) {
  const { lines } = phase.read, [anyway, setAnyway] = useState<ReadonlySet<number>>(new Set()), [flag, setFlag] = useState<EbayFlag | null>(null), [only, setOnly] = useState<'all' | 'stays'>('all'), [order, setOrder] = useState<LineOrder>('row')
  const going = lines.filter((l) => goesNow(l, anyway)), limit = lines.filter((l) => l.goes === 'limit'), ends = lines.filter((l) => l.end), bad = lines.filter((l) => l.goes === 'bad'), what = useMemo(() => ebayWhat(lines.filter((l) => l.goes !== 'bad')), [lines])
  const done = phase.at === 'done', results = done ? phase.results : null, arrived = results ? [...results.values()].filter((r) => r.ok && !r.try).length : 0, tried = results ? [...results.values()].filter((r) => r.try).length : 0, refused = results ? [...results.values()].filter((r) => !r.ok).length : 0
  const pick = (f: EbayFlag | null) => { setFlag(f === flag ? null : f); setOnly('all') }, tick = (row: number) => setAnyway((was) => { const s = new Set(was); if (!s.delete(row)) s.add(row); return s })
  const stays = (l: EbayLine) => (results ? !results.get(l.row)?.ok : !goesNow(l, anyway)), shown = lines.filter((l) => (flag === 'limit' ? l.goes === 'limit' : flag === 'end' ? l.end : flag === 'bad' ? l.goes === 'bad' : only === 'all' || stays(l)))
  const table = (l: EbayLine): TableLine => {
    const r = results?.get(l.row), yes = anyway.has(l.row), base = { row: l.row, name: l.name, changes: [l.change], muted: l.goes === 'bad' }
    if (results) return r ? { ...base, words: r.try ? 'Only tried' : r.ok ? 'Arrived' : 'Refused', tone: r.try ? 'warning' : r.ok ? 'positive' : 'danger', says: r.try ? 'eBay got nothing: sending to eBay is switched off in Nexus' : r.says || l.says } : { ...base, words: l.goes === 'bad' ? 'A mistake' : 'Stayed here', tone: l.goes === 'bad' ? 'danger' : 'neutral', says: l.says }
    if (l.goes === 'bad') return { ...base, words: 'A mistake', tone: 'danger', says: l.says }
    if (l.goes === 'goes') return { ...base, words: 'Goes', tone: 'positive', says: l.says }
    return { ...base, words: yes ? 'Goes, over what it earns' : 'Over what it earns', tone: yes ? 'warning' : 'danger', says: <>{l.says} {phase.at === 'look' && <Button size="xs" onClick={() => tick(l.row)}>{yes ? 'Do not send' : 'Send anyway'}</Button>}</> }
  }
  const budgets = budgetWords(going)
  return (
    <Card step={4} done={done} title={done ? (arrived ? `Sent: ${n(arrived, 'change')}` : 'Nothing arrived') : phase.at === 'look' ? (lines.length ? `Look at the ${n(lines.length, 'change')}` : 'Nothing to send') : `Sending ${n(phase.count, 'change')}`}
      sub={done ? 'eBay changes by a file cannot go back yet. To go back, set the old value again.' : lines.length ? 'What says “Goes” is sent. The others stay here and say why.' : 'Every line of this file is as it is at eBay.'}
      right={phase.at === 'look' && lines.length ? <Button variant="primary" heldReason={going.length ? null : 'Nothing goes: look at what stays'} onClick={() => run.send(anyway)}><Upload size={14} aria-hidden /> {going.length ? `Send ${n(going.length, 'change')}` : 'Send'}</Button> : done ? <Button heldReason="Not for eBay yet: planned">Take back…</Button> : undefined}>
      {phase.at === 'look' && phase.words && <Banner tone="warning" title="Not sent">{phase.words}</Banner>}
      {phase.at === 'look' && going.length > 0 && <p className="ads-sub">eBay gets them at once after the press: you cannot stop them, and a file cannot go back. Wait some minutes: <Planned /></p>}
      {phase.at === 'sending' && <JobProgress label={`Sending ${n(phase.count, 'change')} to eBay`} detail="One after the other. Keep this page open: eBay files are not kept." />}
      {phase.at === 'lost' && <Banner tone="warning" title="The answer got lost" action={<Button size="sm" onClick={run.again}>Ask again</Button>}>eBay may have your changes. Ask again: Nexus sends nothing twice.</Banner>}
      {tried > 0 && <Banner tone="warning" title="eBay got nothing">Sending to eBay is switched off in Nexus: {n(tried, 'change')} {tried === 1 ? 'was' : 'were'} only tried.</Banner>}
      {phase.at === 'look' && (limit.length > 0 || ends.length > 0 || bad.length > 0 || budgets.length > 0) && <Banner tone="warning" title="Before you send this"><ul className="mk-list">
        {limit.length > 0 && <li><Button variant="link" inline wrap aria-pressed={flag === 'limit'} onClick={() => pick('limit')}>{limit.length === 1 ? '1 rate is' : `${count(limit.length)} rates are`} over what a sale earns. {limit.length === 1 ? 'It stays' : 'They stay'} here until you say “Send anyway”.</Button></li>}
        {ends.length > 0 && <li><Button variant="link" inline wrap aria-pressed={flag === 'end'} onClick={() => pick('end')}>{n(ends.length, 'campaign')} would end for ever. eBay cannot start {ends.length === 1 ? 'it' : 'them'} again.</Button></li>}
        {bad.length > 0 && <li><Button variant="link" inline wrap aria-pressed={flag === 'bad'} onClick={() => pick('bad')}>{bad.length === 1 ? '1 line has' : `${count(bad.length)} lines have`} a mistake and {bad.length === 1 ? 'is' : 'are'} not sent.</Button></li>}
        {budgets.map((b) => <li key={b}>{b}</li>)}</ul></Banner>}
      {lines.length > 0 && <>
        <Tiles size="sm" metrics={[done ? { label: 'Arrived', value: count(arrived), accent: 'var(--nds-success)' } : { label: 'Goes', value: count(going.length), accent: 'var(--nds-success)' }, ...(refused ? [{ label: 'Refused by eBay', value: count(refused), accent: 'var(--nds-danger)' }] : []), { label: 'Over what it earns', value: count(limit.length), accent: 'var(--nds-danger)' }, ...(bad.length ? [{ label: 'A mistake', value: count(bad.length), accent: 'var(--nds-danger)' }] : []), { label: 'What', value: what.value, hint: what.hint }]} />
        <div className="ads-row xl-picks"><span className="ads-grow" />{flag && <Button size="sm" variant="link" onClick={() => pick(null)}>Show all lines</Button>}<OrderPick value={order} onChange={setOrder} /><Listbox size="sm" width={180} ariaLabel="Show" value={only} onChange={(v) => { setOnly(v as 'all' | 'stays'); setFlag(null) }} options={[{ value: 'all', label: `All ${n(lines.length, 'change')}` }, { value: 'stays', label: `Only what stays (${count(lines.filter(stays).length)})` }]} /></div>
        <ChangesTable key={`${flag}${only}${order}`} order={order} all={lines.length} lines={shown.map(table)} />
      </>}
    </Card>
  )
}
