'use client'

/** The technical test of Trust: asks Amazon some questions with the login of one market and shows what it answered. It only reads, and runs only when a person presses the button. */
import { useState } from 'react'
import { Copy, FlaskConical, KeyRound } from 'lucide-react'
import { Banner, Disclosure, Listbox, Modal } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { plainWords } from '../_shared/serverWords'
import { count, whenCap } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { call } from './settingsApi'
import { Swap } from '../_parts/Swap'

interface Profile { profileId: string; marketplace: string; region: string; accountLabel: string | null; mode: string; isActive: boolean }
interface Answer { id: string; description: string; method: string; path: string; status: number; ok: boolean; durationMs: number; responseSnippet: string; responseHeaders: Record<string, string>; requestHeaders: Record<string, string> }
interface Report { profileId: string; region: string; baseUrl: string; generatedAt: string; token: { acquired: boolean; status: number; snippet: string }; results: Answer[]; summary: { total: number; passed: number } }
const lines = (h: Record<string, string>) => Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\n') || 'Nothing', codeWords = (a: Answer) => (a.ok ? 'Answered' : a.status === 403 ? 'Not allowed' : a.status >= 500 ? 'Amazon has trouble' : 'Refused')

export function TechTest() {
  const [open, setOpen] = useState(false), names = useRead<{ items: Profile[] }>(open ? '/advertising/debug/probe-endpoints/profiles' : null), [pick, setPick] = useState(''), [busy, setBusy] = useState(false), [report, setReport] = useState<Report | null>(null), [error, setError] = useState<string | null>(null), [one, setOne] = useState<Answer | null>(null), [copied, setCopied] = useState(false)
  const items = names.data?.items ?? [], id = pick || items[0]?.profileId || '', p = items.find((x) => x.profileId === id)
  const run = async () => { setBusy(true); setError(null); setReport(null); try { setReport(await call<Report>('POST', '/advertising/debug/probe-endpoints', { profileId: id })) } catch (e) { setError(plainWords(e instanceof Error ? e.message : String(e))) } finally { setBusy(false) } }
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setError('The browser did not let Nexus copy.') } }
  return (
    <Card title="Technical test" sub="Asks Amazon about 12 questions and looks if it answers. It only reads." right={open ? <Button size="sm" variant="primary" heldReason={busy ? 'It asks now' : !id ? 'Choose a market first' : null} onClick={() => void run()}><FlaskConical size={13} aria-hidden /> <Swap now={busy ? 'Asks…' : 'Test now'} all={['Asks…', 'Test now']} /></Button> : <Button size="sm" onClick={() => setOpen(true)}><FlaskConical size={13} aria-hidden /> Open the test</Button>}>
      {!open ? <p className="ads-sub">For the day when Nexus gets no numbers and you want to know why: is it Amazon, the login, or Nexus?</p>
        : names.error && !names.data ? <NotRead what="The accounts" onRetry={() => names.again()}>{names.error}</NotRead> : !names.data ? <Skeleton height={120} /> : !items.length ? <Banner tone="info" title="No account with a login" action={<Button size="sm" asChild><AdsLink href="/marketing/ads/settings?tab=connections">Connections</AdsLink></Button>}>Sign in at Amazon first.</Banner>
          : <div className="ads-col ads-gap">
            <div className="ads-row tight"><Listbox size="sm" width={240} ariaLabel="Account of the test" value={id} onChange={(v) => { setPick(v); setReport(null) }} options={items.map((x) => ({ value: x.profileId, label: `${marketName(x.marketplace)}, account ending ${x.profileId.slice(-2)}${x.isActive ? '' : ' (not read)'}` }))} />{p && <Tag>{p.region === 'EU' ? 'Region Europe' : `Region ${p.region}`}</Tag>}{report && <Tag tone={report.token.acquired ? 'positive' : 'danger'}>{report.token.acquired ? 'Login works' : 'Login refused'}</Tag>}</div>
            {error && <Banner tone="danger" title="The test did not run">{error}</Banner>}
            {report && !report.token.acquired && <Banner tone="danger" title="Amazon refuses the login, so nothing was asked" action={<Button size="sm" asChild><AdsLink href="/settings/channels?tab=connect"><KeyRound size={13} aria-hidden /> Sign in again</AdsLink></Button>}>Answer of Amazon: code {report.token.status}, {report.token.snippet}. Your ads at Amazon go on, but Nexus cannot read or change them with this login.</Banner>}
            {report?.token.acquired && <><p className="ads-sub" role="status">{whenCap(report.generatedAt)}: {report.summary.passed} of {report.summary.total} answered.</p><Disclosure summary="The answers" open={report.summary.passed < report.summary.total}><Table narrow label="Answers" columns={['Question', 'Answer', 'Code', 'Time', '']} widths={['42%', '20%', '10%', '14%', '14%']} align={[undefined, undefined, undefined, 'right', 'right']} rows={report.results.map((a) => ({ id: a.id, cells: [a.description, <Tag key="a" tone={a.ok ? 'positive' : a.status === 403 ? 'danger' : 'warning'}>{codeWords(a)}</Tag>, a.status || '–', `${count(a.durationMs)} ms`, <Button key="o" size="sm" onClick={() => setOne(a)} aria-label={`Look at “${a.description}”`}>Look</Button>] }))} /></Disclosure><div className="ads-row"><Button size="sm" onClick={() => void copy(JSON.stringify(report, null, 2))}><Copy size={13} aria-hidden /> {copied ? 'Copied' : 'Copy all for the technician'}</Button></div></>}
          </div>}
      {one && <Modal open size="lg" initialFocus="dialog" onClose={() => setOne(null)} title={`${one.description}: sent and got`} subtitle="For the technician. The key is taken out." footer={<><Button onClick={() => void copy(JSON.stringify(one, null, 2))}><Copy size={13} aria-hidden /> {copied ? 'Copied' : 'Copy'}</Button><span className="ads-grow" /><Button variant="primary" onClick={() => setOne(null)}>Close</Button></>}><Table narrow label="Sent and got" columns={['Part', 'Text']} widths={['24%', '76%']} rows={[['Address', `${one.method} ${one.path}`], ['Sent with', lines(one.requestHeaders)], ['Code and time', `${one.status || 'none'}, ${count(one.durationMs)} ms`], ['Got with', lines(one.responseHeaders)], ['Answer, its start', one.responseSnippet || 'Nothing']].map(([a, b]) => ({ id: a!, cells: [<b key="b">{a}</b>, <span key="t" className="ads-i-raw">{b}</span>] }))} /></Modal>}
    </Card>
  )
}
