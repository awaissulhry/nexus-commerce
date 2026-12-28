'use client'

/** The windows of a report: by mail, share a link, your own numbers, versions, read a file of Amazon, delete. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { CheckCircle2, Link2, Mail, Play, Trash2 } from 'lucide-react'
import { Banner, Field, FileDropzone, Listbox, Modal, Tabs } from '@/design-system/components'
import { Button, Input, SegmentedControl, Select, Skeleton, Tag, Toggle, ToolbarButton } from '@/design-system/primitives'
import { AdsLink } from '../_frame'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { WordsBox } from '../_parts/WordsBox'
import { plural } from '../_today/values'
import { count, dayWords, whenCap } from '../campaigns/_manager/format'
import { createCustomMetric, deleteCustomMetric, listCustomMetrics, previewFormula, updateCustomMetric, type CustomMetric } from './custom-metrics-api'
import { errorFile, listImports, lookInto, readIn, throwAway, type ImportFile, type ImportLook } from './imports-api'
import type { ColumnFormat, ColumnMeta } from './report-api'
import { columnSaid, dateSaid, DAYS_IN, fileReport, fileSaid, isMail, mailState, namelessSaid, nextMail, people, planTitle, staleSaid, sumSaid, unsureSaid, versionSaid, WEEKDAYS } from './reportWords'
import { createSaved, listVersions, restoreVersion, updateSaved, type SavedQuery, type SavedReport, type SavedVersion } from './saved-api'
import { MoneyHidden } from './MoneyHidden'
import { createSchedule, deleteSchedule, listDeliveries, runScheduleNow, showMoneyInMail, updateSchedule, type Delivery, type Schedule } from './schedules-api'
import { createShareLink, listShareLinks, revokeShareLink, shareUrl, showMoneyInLink, type ShareLink } from './shares-api'

/** One thing at a time in a window: what runs, what went wrong, what is said. */
function useWork() {
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ bad: boolean; words: string } | null>(null)
  const run = useCallback(async (does: () => Promise<string | void>): Promise<boolean> => { setBusy(true); setSaid(null); try { const words = await does(); if (words) setSaid({ bad: false, words }); return true } catch (e) { setSaid({ bad: true, words: e instanceof Error ? e.message : String(e) }); return false } finally { setBusy(false) } }, [])
  return { busy, said, setSaid, run, note: said && <Banner tone={said.bad ? 'danger' : 'success'} title={said.bad ? 'It did not work' : said.words} onDismiss={() => setSaid(null)}>{said.bad ? said.words : undefined}</Banner>, wait: busy ? 'One moment…' : null }
}
const Foot = ({ children }: { children: ReactNode }) => <span className="ads-grow">{children}</span>
const HOURS = Array.from({ length: 24 }, (_, h) => h)

// ── by mail ─────────────────────────────────────────────────────────────────────

/** `saved`: a report of a person. Without it the ready report becomes one first (`name`, `query`): only a saved report can be sent. */
interface MailAsked { name: string; saved: SavedReport | null; query: SavedQuery; plan: Schedule | null; start?: 'plan' | 'log'; onClose: () => void; onChanged: () => void }
/** `plan` undefined: the mails are not read yet. The window waits for them: it would show the wrong hour and no address, and a Save would write that over the plan. */
export function MailWindow({ plan, failed, again, ...p }: Omit<MailAsked, 'plan'> & { plan: Schedule | null | undefined; failed?: string | null; again: () => void }) {
  if (plan !== undefined) return <MailForm {...p} plan={plan} />
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={p.onClose} title={`“${p.saved?.name ?? p.name}” by mail`} subtitle="Nexus makes the file new each time and sends it." footer={<Button onClick={p.onClose}>Close</Button>}>
      {failed ? <NotRead what="The mails" onRetry={again}>They go on as before. {failed}</NotRead> : <Skeleton height={260} />}
    </Modal>
  )
}
function MailForm({ name, saved, query, plan, start = 'plan', onClose, onChanged }: MailAsked) {
  const w = useWork(), [tab, setTab] = useState(start), [f, setF] = useState({ frequency: plan?.frequency ?? 'weekly', hourLocal: plan?.hourLocal ?? 8, dayOfWeek: plan?.dayOfWeek ?? 1, dayOfMonth: plan?.dayOfMonth ?? 1, windowMode: plan?.windowMode ?? 'last30', format: plan?.format ?? 'xlsx', isActive: plan?.isActive ?? true })
  const [to, setTo] = useState<string[]>(plan ? people(plan.recipients) : []), [title, setTitle] = useState(saved?.name ?? name), [log, setLog] = useState<Delivery[] | null>(null), [sure, setSure] = useState(false), bad = to.filter((x) => !isMail(x)), off = plan?.lastDelivery?.status === 'DRY_RUN'
  useEffect(() => { if (tab === 'log' && plan) listDeliveries(plan.id).then(setLog, (e: unknown) => { setLog([]); w.setSaid({ bad: true, words: (e as Error).message }) }) }, [tab, plan?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const body = () => ({ ...f, recipients: to.join(', '), dayOfWeek: f.frequency === 'weekly' ? f.dayOfWeek : null, dayOfMonth: f.frequency === 'monthly' ? f.dayOfMonth : null })
  const held = w.wait ?? (!to.length ? 'Add an address first' : bad.length ? `“${bad[0]}” is no address` : !title.trim() ? 'Give the report a name' : null)
  const keep = async () => { if (await w.run(async () => { if (plan) await updateSchedule(plan.id, body()); else await createSchedule({ ...body(), savedReportId: (saved ?? await createSaved(title.trim(), query)).id }) })) { onChanged(); onClose() } }
  const now = () => w.run(async () => { const r = await runScheduleNow(plan!.id); onChanged(); if (r.status === 'FAILED') throw new Error(r.error ?? 'The mail was not sent.'); return r.status === 'SENT' ? `One mail went out, with ${plural(r.rows, 'line')}.` : `The file is made, with ${plural(r.rows, 'line')}. It was not sent: mails are switched off in Nexus.` })
  const set = (x: Partial<typeof f>) => setF({ ...f, ...x })
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title={`“${saved?.name ?? name}” by mail`} subtitle="Nexus makes the file new each time and sends it."
      footer={tab === 'plan' ? <>{plan && <Button heldReason={w.wait} onClick={() => void now()}><Play size={13} aria-hidden /> Send one now</Button>}<span className="ads-grow" />{plan && (sure ? <Button variant="danger" heldReason={w.wait} onClick={async () => { if (await w.run(async () => { await deleteSchedule(plan.id) })) { onChanged(); onClose() } }}>Yes, no more mails</Button> : <Button variant="danger-outline" onClick={() => setSure(true)}>Delete…</Button>)}<Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void keep()}>{plan ? 'Save' : 'Send it from now on'}</Button></> : <><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}>
      <div className="ads-col ads-gap">
        {plan && <Tabs ariaLabel="Mail" active={tab} onChange={(id) => setTab(id as 'plan' | 'log')} tabs={[{ id: 'plan', label: 'Plan' }, { id: 'log', label: 'Sent mails' }]} />}
        {w.note}
        {plan?.hidden && <MoneyHidden hidden={plan.hidden} busy={w.busy} onShow={() => void w.run(async () => { await showMoneyInMail(plan.id); onChanged(); return 'The money goes with this mail now. It is your mail.' })} />}
        {off && <Banner tone="warning" title="Mails are switched off in Nexus">The file was made and not sent. This plan sends its mails once an admin switches them on at the server.</Banner>}
        {tab === 'plan' ? <>
          {!saved && !plan && <Field label="Its name in your reports" hint="Only a report of yours can be sent, so Nexus keeps this one under that name"><Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></Field>}
          {plan && <div className="ads-row"><Toggle checked={f.isActive} onChange={(v) => set({ isActive: v })} aria-label="Send this report" /><span>{f.isActive ? 'It is sent' : 'It waits. Nothing is sent.'}</span></div>}
          <div className="ads-row"><span className="ads-sub">Send it</span><SegmentedControl size="sm" ariaLabel="How often" value={f.frequency} onChange={(v) => set({ frequency: v })} options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }]} />
            {f.frequency === 'weekly' && <Select size="sm" aria-label="Day" value={f.dayOfWeek} onChange={(e) => set({ dayOfWeek: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</Select>}
            {f.frequency === 'monthly' && <><span className="ads-sub">on day</span><Select size="sm" aria-label="Day of the month" value={f.dayOfMonth} onChange={(e) => set({ dayOfMonth: Number(e.target.value) })}>{Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</Select></>}
            <span className="ads-sub">at</span><Select size="sm" aria-label="Hour" value={f.hourLocal} onChange={(e) => set({ hourLocal: Number(e.target.value) })}>{HOURS.map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</Select><span className="ads-sub">Rome time</span></div>
          <Field label="To" error={bad.length ? `“${bad[0]}” is no address` : undefined}><WordsBox aria-label="To" value={to} onChange={setTo} placeholder="Add an address, then Enter" /></Field>
          <div className="ads-two"><Field label="Days in it"><Listbox width="100%" ariaLabel="Days in it" value={f.windowMode} onChange={(v) => set({ windowMode: v })} options={DAYS_IN.filter((d) => d.value !== 'saved' || (query.from && query.to))} /></Field><Field label="File"><Listbox width="100%" ariaLabel="File" value={f.format} onChange={(v) => set({ format: v })} options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} /></Field></div>
          <p className="ads-i-say"><Mail size={15} aria-hidden /><span>In words: <b>{planTitle(f)}</b>, to {to.length === 1 ? '1 person' : `${to.length} people`}, as {f.format === 'csv' ? 'a CSV' : 'an Excel'} file. {f.isActive ? `The next one goes out on ${dateSaid(nextMail(f))}.` : 'It waits until you switch it on.'}</span></p>
        </> : !log ? <Skeleton height={160} /> : !log.length ? <p className="ads-sub">No mail went out yet.</p> : <Table narrow label="Sent mails" columns={['When', 'To', 'Lines', 'What happened']} widths={['26%', '18%', '14%', '42%']} align={[undefined, undefined, 'right']} rows={log.map((d) => { const s = mailState(d.status); return { id: d.id, cells: [whenCap(d.createdAt), <span key="t" title={d.recipients}>{people(d.recipients).length === 1 ? '1 person' : `${people(d.recipients).length} people`}</span>, count(d.rows), <span key="s" className="ads-row tight"><Tag tone={s === 'Sent' ? 'positive' : s === 'Not sent' ? 'danger' : 'warning'}>{s === 'Mails are off' ? 'Made, mails are off' : s}</Tag>{(d.error ?? d.staleNote) && <span className="ads-small ads-sub">{d.error ?? staleSaid(d.staleNote!)}</span>}</span>] } })} />}
      </div>
    </Modal>
  )
}

// ── a link ──────────────────────────────────────────────────────────────────────

export function ShareWindow({ name, reportId, query, onClose, onChanged }: { name: string; reportId: string; query: SavedQuery; onClose: () => void; onChanged?: () => void }) {
  const w = useWork(), [made, setMade] = useState<string | null>(null), [days, setDays] = useState('14'), [who, setWho] = useState(''), [links, setLinks] = useState<ShareLink[] | null>(null), [copied, setCopied] = useState(false)
  const read = useCallback(async () => setLinks((await listShareLinks()).filter((l) => l.reportId === reportId)), [reportId])
  useEffect(() => { read().catch(() => setLinks([])) }, [read])
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); setCopied(true) } catch { setCopied(false) } }
  const make = () => w.run(async () => { const out = await createShareLink({ reportId, query: { ...query, pageSize: 200 }, label: who.trim() || undefined, ttlDays: Number(days) }), url = shareUrl(out.token); setMade(url); await copy(url); await read(); onChanged?.() })
  const open = links?.filter((l) => l.isActive || l.over) ?? []
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title={`Share “${name}” with a link`} subtitle="Who has the link can read this report. Nobody can change anything, and no login is needed." footer={<><span className="ads-grow" /><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={w.wait} onClick={() => void make()}><Link2 size={14} aria-hidden /> {made ? 'Make one more' : 'Make the link and copy it'}</Button></>}>
      <div className="ads-col ads-gap">
        {w.note}
        {made && <Banner tone="success" title={copied ? 'The link is made, and copied' : 'The link is made. Copy it now'} action={<Button size="sm" onClick={() => void copy(made)}>{copied ? 'Copy it again' : 'Copy it now'}</Button>}><b className="ads-i-link">{made}</b><br />Nexus shows it only this one time and keeps no copy. If you lose it, make a new one.</Banner>}
        <div className="ads-two"><Field label="It works for"><Listbox width="100%" ariaLabel="It works for" value={days} onChange={setDays} options={['7', '14', '30', '90'].map((v) => ({ value: v, label: `${v} days` }))} /></Field><Field label="For whom" hint="Only you see this word"><Input value={who} maxLength={80} placeholder="Tax office" onChange={(e) => setWho(e.target.value)} /></Field></div>
        <p className="ads-small ads-sub">The link keeps the days, the filters and the columns of now: {query.from && query.to ? `${dayWords(query.from)} to ${dayWords(query.to)}` : 'all days'}. It shows the first 200 lines and the sum of all.</p>
        {open.length > 0 && <Table narrow label="Links" columns={['Link for', 'Works until', 'Opened', '']} widths={['34%', '24%', '20%', '22%']} align={[undefined, undefined, undefined, 'right']} rows={open.map((l) => ({ id: l.id, cells: [<span key="b" className="ads-col"><b>{l.label ?? 'No word'}</b><MoneyHidden hidden={l.hidden} busy={w.busy} onShow={() => void w.run(async () => { await showMoneyInLink(l.id); await read(); onChanged?.(); return 'This link shows the money now. It is your link.' })} /></span>, l.over ? <span key="o" className="ads-two-line ads-wraps"><b>Over</b><em>{l.over}</em></span> : dayWords(l.expiresAt.slice(0, 10)), l.viewCount ? plural(l.viewCount, 'time') : 'Never', <Button key="x" size="sm" heldReason={w.wait} onClick={() => void w.run(async () => { await revokeShareLink(l.id); await read(); onChanged?.(); return 'The link is closed. Nobody can open it any more.' })}>Close it</Button>] }))} />}
      </div>
    </Modal>
  )
}

// ── your own numbers ─────────────────────────────────────────────────────────────

const SHOW_AS = [{ value: 'money', label: 'Money' }, { value: 'pct', label: 'Percent' }, { value: 'ratio', label: 'Number with decimals' }, { value: 'int', label: 'Whole number' }], SIGNS: ReadonlyArray<readonly [string, string]> = [['+', '+'], ['-', '−'], ['*', '×'], ['/', '÷'], ['(', '('], [')', ')']]
const EMPTY = { id: null as string | null, name: '', formula: '', format: 'money', betterWhen: '' }
export function NumbersWindow({ reportId, reportName, columns, onClose, onChanged }: { reportId: string; reportName: string; columns: readonly ColumnMeta[]; onClose: () => void; onChanged: () => void }) {
  const w = useWork(), [list, setList] = useState<CustomMetric[] | null>(null), [f, setF] = useState(EMPTY), [look, setLook] = useState<{ ok: boolean; error: string | null } | null>(null), [sure, setSure] = useState<string | null>(null), parts = columns.filter((c) => c.kind === 'metric' && !c.id.startsWith('cm_') && !c.id.startsWith('custom'))
  const read = useCallback(async () => setList(await listCustomMetrics(reportId)), [reportId])
  useEffect(() => { read().catch((e: unknown) => { setList([]); w.setSaid({ bad: true, words: (e as Error).message }) }) }, [read]) // eslint-disable-line react-hooks/exhaustive-deps
  // The server looks at the sum while it is typed: it knows every number of this report.
  useEffect(() => { setLook(null); if (!f.formula.trim()) return; let over = false; const t = window.setTimeout(() => { previewFormula(reportId, f.formula).then((x) => { if (!over) setLook(x) }, (e: unknown) => { if (!over) setLook({ ok: false, error: (e as Error).message }) }) }, 300); return () => { over = true; window.clearTimeout(t) } }, [f.formula, reportId])
  const put = (x: string) => setF({ ...f, formula: `${f.formula.trimEnd()}${f.formula.trim() ? ' ' : ''}${x} ` }), held = w.wait ?? (!f.name.trim() ? 'Give it a name' : !f.formula.trim() ? 'Write the sum' : look && !look.ok ? 'The sum is not complete' : null)
  const keep = () => w.run(async () => { const body = { reportId, name: f.name.trim(), formula: f.formula.trim(), format: f.format, betterWhen: f.betterWhen || null }; if (f.id) await updateCustomMetric(f.id, body); else await createCustomMetric(body); setF(EMPTY); await read(); onChanged(); return `“${body.name}” is saved. You find it under Columns.` })
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title="Your own numbers" subtitle={`Make a new column of “${reportName}” from the others.`} footer={<><span className="ads-grow" /><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={held} onClick={() => void keep()}>{f.id ? 'Save the change' : 'Save the number'}</Button></>}>
      <div className="ads-col ads-gap">
        {w.note}
        <div className="ads-three"><Field label="Name"><Input value={f.name} maxLength={60} placeholder="Cost of one order" onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Show it as"><Listbox width="100%" ariaLabel="Show it as" value={f.format} onChange={(v) => setF({ ...f, format: v })} options={SHOW_AS} /></Field><Field label="Better when it is"><Listbox width="100%" ariaLabel="Better when it is" value={f.betterWhen} onChange={(v) => setF({ ...f, betterWhen: v })} options={[{ value: '', label: 'Neither' }, { value: 'higher', label: 'Higher' }, { value: 'lower', label: 'Lower' }]} /></Field></div>
        <Field label="The sum" hint="Use + − × ÷ and brackets, as on a calculator" error={look && !look.ok ? sumSaid(look.error) : undefined}><Input value={f.formula} placeholder="cost / orders" onChange={(e) => setF({ ...f, formula: e.target.value })} /></Field>
        <div className="ads-row tight"><span className="ads-sub">Put in</span>{parts.map((c) => <Button key={c.id} size="xs" title={c.help} onClick={() => put(c.id)}>{columnSaid(c)}</Button>)}{SIGNS.map(([x, label]) => <Button key={x} size="xs" aria-label={label} onClick={() => put(x)}>{label}</Button>)}</div>
        {look?.ok && <p className="ads-i-say"><CheckCircle2 size={15} aria-hidden /><span>The sum works. Save it, then the column stands in the list.</span></p>}
        {!list ? <Skeleton height={80} /> : list.length > 0 && <Table narrow label="Your numbers" columns={['Your numbers', 'The sum', 'State', '']} widths={['32%', '34%', '12%', '22%']} align={[undefined, undefined, 'right', 'right']} rows={list.map((m) => ({ id: m.id, cells: [<b key="b">{m.name}</b>, m.formula, m.brokenReason ? <Tag key="x" tone="danger" title={m.brokenReason}>Broken</Tag> : 'Works', <span key="a" className="ads-row tight ads-i-end">{sure === m.id ? <><Button size="xs" variant="danger" heldReason={w.wait} onClick={() => void w.run(async () => { await deleteCustomMetric(m.id); setSure(null); await read(); onChanged(); return `“${m.name}” is deleted.` })}>Delete it</Button><Button size="xs" onClick={() => setSure(null)}>Keep</Button></> : <><Button size="xs" onClick={() => setF({ id: m.id, name: m.name, formula: m.formula, format: m.format as ColumnFormat, betterWhen: m.betterWhen ?? '' })}>Change</Button><ToolbarButton size="sm" tone="danger" icon={<Trash2 size={13} />} label={`Delete ${m.name}`} onClick={() => setSure(m.id)} /></>}</span>] }))} />}
      </div>
    </Modal>
  )
}

// ── versions ────────────────────────────────────────────────────────────────────

export function VersionsWindow({ saved, onClose, onBack }: { saved: SavedReport; onClose: () => void; onBack: (r: SavedReport) => void }) {
  const w = useWork(), [list, setList] = useState<SavedVersion[] | null>(null)
  useEffect(() => { listVersions(saved.id).then(setList, (e: unknown) => { setList([]); w.setSaid({ bad: true, words: (e as Error).message }) }) }, [saved.id, saved.version]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title={`Versions of “${saved.name}”`} subtitle="Each time you save, the old one stays here." footer={<><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}>
      <div className="ads-col ads-gap">{w.note}{!list ? <Skeleton height={160} /> : <Table narrow label="Versions" columns={['Version', 'When', 'What changed', '']} widths={['14%', '24%', '40%', '22%']} align={[undefined, undefined, undefined, 'right']} rows={list.map((v) => ({ id: v.id, cells: [<b key="b">{v.version}</b>, whenCap(v.createdAt), versionSaid(v.changeNote, v.version), v.isCurrent ? <Tag key="t" tone="info">Now</Tag> : <Button key="g" size="sm" heldReason={w.wait} onClick={() => void w.run(async () => { onBack(await restoreVersion(saved.id, v.version)); return `It is version ${v.version} again.` })}>Go back to this</Button>] }))} />}</div>
    </Modal>
  )
}

// ── save, delete ─────────────────────────────────────────────────────────────────

export function SaveWindow({ query, taken, start, days, onClose, onSaved }: { query: SavedQuery; taken: readonly string[]; start: string; /** "25 Nov to 24 Dec". */ days: string; onClose: () => void; onSaved: (r: SavedReport) => void }) {
  const w = useWork(), [name, setName] = useState(start), [moves, setMoves] = useState('m'), had = taken.some((t) => t.trim().toLowerCase() === name.trim().toLowerCase())
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title="Save this report" subtitle="It keeps the columns, filters, dates and the order." footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={w.wait ?? (!name.trim() ? 'Give it a name' : had ? 'A report has this name already' : null)} onClick={() => void w.run(async () => { onSaved(await createSaved(name.trim(), moves === 'm' ? { ...query, from: null, to: null } : query)) })}>Save</Button></>}>
      <div className="ads-col ads-gap">{w.note}<Field label="Name" error={had ? 'A report has this name already' : undefined}><Input value={name} maxLength={120} placeholder="Italy and Germany, 30 days" onChange={(e) => setName(e.target.value)} data-autofocus /></Field><Field label="Days in it"><Listbox width="100%" ariaLabel="Days in it" value={moves} onChange={setMoves} options={[{ value: 'm', label: 'Always the last 30 days' }, { value: 'f', label: `Always ${days}` }]} /></Field></div>
    </Modal>
  )
}
export function RenameWindow({ saved, onClose, onSaved }: { saved: SavedReport; onClose: () => void; onSaved: (r: SavedReport) => void }) {
  const w = useWork(), [name, setName] = useState(saved.name)
  return <Modal open size="sm" initialFocus="dialog" onClose={onClose} title="Another name" footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={w.wait ?? (!name.trim() ? 'Give it a name' : null)} onClick={() => void w.run(async () => { onSaved(await updateSaved(saved.id, { name: name.trim() })) })}>Save</Button></>}><div className="ads-col ads-gap">{w.note}<Field label="Name"><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-autofocus /></Field></div></Modal>
}
export function DeleteWindow({ names, readyName, mails, links, onClose, onYes }: { names: readonly string[]; readyName?: string; /** null: not read, and the window does not say that there is none. */ mails: readonly Schedule[] | null; /** Open links of these reports. */ links: number; onClose: () => void; onYes: () => Promise<void> }) {
  const w = useWork(), on = mails?.filter((m) => m.isActive) ?? [], one = names.length === 1
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title={one ? `Delete “${names[0]}”?` : `Delete ${names.length} reports?`} subtitle={one && readyName ? `The ready report “${readyName}” stays.` : 'The ready reports stay.'} footer={<><Button onClick={onClose}>{one ? 'Keep it' : 'Keep them'}</Button><span className="ads-grow" /><Button variant="danger" heldReason={w.wait} onClick={() => void w.run(onYes)}>Delete</Button></>}>
      <div className="ads-col ads-gap">{w.note}<p>{on.length ? <><b>{on.length === 1 ? 'Its mail stops too' : `${on.length} mails stop too`}</b>: {on.map((m) => `${planTitle(m).toLowerCase()}, to ${people(m.recipients).length === 1 ? '1 person' : `${people(m.recipients).length} people`}`).join('; ')}.</> : mails ? 'No mail goes out with it.' : 'Nexus could not read the mails now. If one goes out with it, that stops too.'}</p>{links > 0 && <p className="ads-sub">{links === 1 ? 'A link that you shared goes on working until its day.' : `${links} links that you shared go on working until their day.`} You close them under “Links you shared”.</p>}</div>
    </Modal>
  )
}

// ── a file of Amazon ─────────────────────────────────────────────────────────────

const span = (a: string | null, b: string | null) => (!a || !b ? '–' : a === b ? `${dayWords(a)} ${a.slice(0, 4)}` : `${dayWords(a)}${a.slice(0, 4) === b.slice(0, 4) ? '' : ` ${a.slice(0, 4)}`} to ${dayWords(b)} ${b.slice(0, 4)}`)
export function ImportWindow({ onClose }: { onClose: () => void }) {
  const w = useWork(), [file, setFile] = useState<File | null>(null), [look, setLook] = useState<ImportLook | null>(null), [list, setList] = useState<ImportFile[] | null>(null), [done, setDone] = useState<string | null>(null)
  // A file that cannot be read leads to nothing: the next one can be chosen at once, in the same window.
  const bad = look?.status === 'FAILED'
  const read = useCallback(async () => setList(await listImports()), [])
  useEffect(() => { read().catch(() => setList([])) }, [read])
  const see = () => w.run(async () => { const it = await lookInto(file!.name, await file!.text()); setLook(it); if (it.status === 'FAILED') setFile(null); await read() }), take = (id: string, name: string) => w.run(async () => { const out = await readIn(id); setLook(null); setFile(null); setDone(id); await read(); return `“${name}” is read in: ${plural(out.rows, 'line')}.` }), drop = (id: string) => w.run(async () => { await throwAway(id); setLook(null); setFile(null); await read(); return 'Thrown away. Nothing of it is in Nexus.' })
  const errors = (id: string, name: string) => w.run(async () => { const url = URL.createObjectURL(await errorFile(id)), a = document.createElement('a'); a.href = url; a.download = `${name}-errors.csv`; a.click(); URL.revokeObjectURL(url) })
  const state = (i: ImportFile) => (i.status === 'COMMITTED' ? <Tag tone="positive">Read in</Tag> : i.status === 'FAILED' ? <Tag tone="danger">Not readable</Tag> : <Tag tone="warning">Waits for your yes</Tag>)
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title="Read a file of Amazon" subtitle="For old days that Nexus does not have. The report “Unified” of the ads console, as a CSV file." footer={<><Foot><span className="ads-sub">Nexus first shows what is in the file. Nothing is changed at Amazon.</span></Foot><Button onClick={onClose}>Close</Button>{look && !bad ? <><Button heldReason={w.wait} onClick={() => void drop(look.importId)}>Throw it away</Button><Button variant="primary" heldReason={w.wait} onClick={() => void take(look.importId, look.fileName)}>Read it in</Button></> : <Button variant="primary" heldReason={w.wait ?? (file ? null : 'Choose a file first')} onClick={() => void see()}>Look into the file</Button>}</>}>
      <div className="ads-col ads-gap">
        {w.note}{done && <p className="ads-sub">Its numbers stand in their own report: <AdsLink className="ads-link" href={fileReport(list?.find((i) => i.id === done))}>Read from files</AdsLink>. They are not mixed with what Amazon sends every day.</p>}
        {bad && <Banner tone="danger" title={`Nexus cannot read “${look.fileName}”`}>{look.errors[0] ? fileSaid(look.errors[0].message) : 'It has no line of ads.'}</Banner>}
        {(!look || bad) && <FileDropzone accept=".csv" onFiles={(f) => { setFile(f[0] ?? null); setLook(null); w.setSaid(null) }} hint={file ? <b>{file.name}</b> : 'CSV, as Amazon gives it. An Excel file: save it as CSV first.'} />}
        {look && !bad && <><dl className="ads-i-file">{[['File', look.fileName], ['Days', span(look.windowStart, look.windowEnd)], ['Lines', count(look.rowsRead)], ['New', count(look.rowsNew)], ['The same as before', count(look.rowsUnchanged)], ['Other numbers than before', count(look.rowsConflicting)], ...(look.rowsShared ? [['Share only some days with an older file', count(look.rowsShared)]] : []), ...(look.rowsUnsure ? [['Perhaps the same as older ones', count(look.rowsUnsure)]] : []), ['Left out', count(look.rowsSkipped + look.rowsErrored)], ['Views, clicks, orders', `${count(look.totals.impressions)} · ${count(look.totals.clicks)} · ${count(look.totals.purchases)}`]].map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
          {!!look.rowsNameless && <Banner tone="warning" title="These numbers take the place of older ones">{namelessSaid(look.rowsNameless)}</Banner>}
          {!!look.rowsUnsure && <Banner tone="warning" title="Some lines would perhaps count twice">{unsureSaid(look.rowsUnsure)}</Banner>}
          {!!look.rowsShared && <Banner tone="warning" title="Some days would stand in two files">{`${plural(look.rowsShared, 'line')} of this file and of an older one share some days, and a line has only one sum for all its days. The report would count these days twice. A file with one line for each day has no such lines.`}</Banner>}
          {look.errors.length > 0 && <Banner tone="warning" title={`${plural(look.rowsErrored, 'line')} cannot be read`} action={<Button size="sm" onClick={() => void errors(look.importId, look.fileName)}>See them, CSV</Button>}>Line {look.errors[0]!.line}: {look.errors[0]!.message}</Banner>}</>}
        {list && list.length > 0 && (!look || bad) && <Table narrow label="Files" columns={['File', 'Days', 'Lines', 'State', '']} widths={['34%', '26%', '12%', '14%', '14%']} align={[undefined, undefined, 'right', undefined, 'right']} rows={list.map((i) => ({ id: i.id, cells: [<b key="b" className="ads-i-long">{i.fileName}</b>, span(i.windowStart, i.windowEnd), count(i.rowsRead), <span key="s">{state(i)}</span>, i.status === 'PREVIEW' ? <span key="x" className="ads-row tight ads-i-end"><Button size="xs" heldReason={w.wait} onClick={() => void take(i.id, i.fileName)}>Read in</Button><ToolbarButton size="sm" tone="danger" icon={<Trash2 size={13} />} label={`Throw ${i.fileName} away`} onClick={() => void drop(i.id)} /></span> : <span key="x" className="ads-row tight ads-i-end">{i.status === 'COMMITTED' && <AdsLink className="ads-link" href={fileReport(i)}>See it</AdsLink>}{i.rowsErrored > 0 && <Button size="xs" onClick={() => void errors(i.id, i.fileName)}>Errors</Button>}{i.status !== 'COMMITTED' && <ToolbarButton size="sm" tone="danger" icon={<Trash2 size={13} />} label={`Throw ${i.fileName} away`} onClick={() => void drop(i.id)} />}</span>] }))} />}
      </div>
    </Modal>
  )
}
