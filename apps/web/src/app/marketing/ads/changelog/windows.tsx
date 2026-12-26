'use client'

/** The windows of the Change log: one look of a rule or plan · a rule that gets a higher step back · a note · the letter of a week. */
import { useEffect, useMemo, useState } from 'react'
import { Mail, Undo2 } from 'lucide-react'
import type { AdsTodayChange, AdsTodayRun, AdsTodayStep } from '@nexus/shared/ads-today'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, DateField, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Input, Skeleton, Textarea } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { whenCap, ymd } from '../campaigns/_manager/format'
import { useChoices, useRead } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { NotRead } from '../_parts/states'
import { Swap } from '../_parts/Swap'
import { Table } from '../_parts/Table'
import { serverWords } from '../_shared/serverWords'
import { askMeToo, runBack, stopIt } from '../_today/back'
import { beforeAfter, MAKER, titleOf, underOf } from '../_today/change'
import { WentTag } from '../_today/changeCols'
import { TakeBack, type WentBack } from '../_today/ChangeWindow'
import { plural } from '../_today/values'
import { runBackWords, runIdOf } from './log'
import { NotDone } from '../_parts/NotDone'
import { LookAndSave } from '../rules-automation/control-room/_room/LookAndSave'
import { SAYS } from '../rules-automation/control-room/_room/model'
import { levelWays } from '../rules-automation/control-room/_room/saves'
import { runsNow } from '../suggestions/step'
import { stepWord } from '../_today/Step'

export const runName = (r: Pick<AdsTodayRun, 'by' | 'maker'>): string => r.by || MAKER[r.maker]
export function RunWindow({ r, held, onClose, onDone }: { r: AdsTodayRun; held: string | null; onClose: () => void; onDone: (what: WentBack | null, words: string) => void }) {
  const read = useRead<{ lines: AdsTodayChange[] }>(r.channel === 'amazon' ? `/advertising/today/run?id=${encodeURIComponent(r.id)}` : null, { strict: true }), lines = read.data?.lines ?? null
  const [sure, setSure] = useState(false), [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null), wait = (lines ?? []).flatMap((l) => (l.back.can === 'stop' ? [l.back.id] : [])), auto = r.maker !== 'claude' ? runName(r) : null
  const back = async () => { setBusy(true); setBad(null); const why = await runBack(runIdOf(r)); if (why) { setBusy(false); setBad(why); return } const no = ask && r.ruleId ? await askMeToo(r.ruleId) : null; setBusy(false); onDone({ n: r.back ?? r.n, rule: auto, asks: ask && !no, ...(no ? { note: `The rule was not set to Ask me: ${no}` } : {}) }, 'back') }
  const stop = async () => { setBusy(true); setBad(null); const { stopped, words } = await stopIt(wait); setBusy(false); if (words) { setBad(`${stopped ? `${stopped} stopped. ` : ''}${words}`); read.again() } else onDone(null, `${plural(stopped, 'change')} stopped before ${stopped === 1 ? 'it was' : 'they were'} sent.`) }
  return (
    <Modal open onClose={onClose} size="xl" title={`${runName(r)}: one look`} subtitle={`${whenCap(r.at)}${r.looked != null ? ` · looked at ${r.looked}` : ''} · ${plural(r.n, 'change')}`}
      footer={<><span className="ads-sub">{r.back ? 'A look of a rule can go back as a whole, for 24 hours.' : wait.length ? `${wait.length} have not left yet.` : `${runBackWords(r)}.`}</span><span className="ads-grow" /><Button onClick={sure ? () => setSure(false) : onClose}>{sure ? 'Cancel' : 'Close'}</Button>
        {wait.length > 0 && !sure && <Button variant={r.back ? 'secondary' : 'primary'} heldReason={held} disabled={busy} onClick={() => void stop()}><Swap now={busy ? 'Stopping…' : `Stop ${wait.length}`} all={['Stopping…']} /></Button>}
        {!!r.back && <Button variant="primary" heldReason={held} disabled={busy} onClick={() => (sure ? void back() : setSure(true))}><Swap icon={<Undo2 size={14} aria-hidden />} now={busy && sure ? 'One moment…' : sure ? `Yes, take back ${r.back}` : `Take back all ${r.back}…`} all={['One moment…', `Take back all ${r.back}…`]} /></Button>}</>}>
      <div className="ads-col ads-gap">
        {bad && <Banner tone="danger" title="Not all of it is done">{bad}</Banner>}
        {sure && <TakeBack whole from="" to="" together={r.back ?? r.n} rule={auto} ask={ask} setAsk={r.ruleId && r.channel === 'amazon' ? setAsk : undefined} />}
        <StageBar label="What became of it" title={plural(r.n, 'change')} percent={false} size="sm" segments={[{ id: 'y', label: 'Arrived', value: r.arrived, tone: 'good' }, { id: 'w', label: 'On their way', value: r.onTheirWay, tone: 'cat-1' }, { id: 'h', label: 'Held back by Nexus', value: r.held, tone: 'warn' }, { id: 'n', label: 'Refused by the shop', value: r.refused, tone: 'bad' }]} />
        {r.channel === 'ebay' ? <p className="ads-sub">Each change of an eBay rule stands in the list of changes, with its own way back.</p> : read.error ? <NotRead what="The changes of this look" onRetry={() => read.again()}>{read.error}</NotRead> : !lines ? <Skeleton height={200} />
          : <Table label="Changes of this look" columns={['What', 'Before', 'After', 'At the shop']} widths={['46%', '18%', '18%', '18%']} align={[undefined, 'right', 'right', undefined]} rows={lines.slice(0, 300).map((l) => { const [a, b] = beforeAfter(l); return { id: l.id, cells: [<span key="n" className="ads-two-line"><b>{titleOf(l)}{l.count > 1 ? `, ${l.count} together` : ''}</b><em>{underOf(l)}</em></span>, a, <b key="b">{b}</b>, <WentTag key="t" c={l} />] } })} />}
      </div>
    </Modal>
  )
}

export function NoteWindow({ held, where, onClose, onSaved }: { held: string | null; where: Record<string, string>; onClose: () => void; onSaved: () => void }) {
  const [note, setNote] = useState(''), [words, setWords] = useState(''), [day, setDay] = useState(ymd(new Date())), [about, setAbout] = useState('all'), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), choices = useChoices(where, true)
  const options = useMemo(() => [{ value: 'all', label: 'All ads' }, ...(choices.data?.products ?? []).map((p) => ({ value: p.id, label: p.name }))], [choices.data])
  const save = async () => { setBusy(true); setNo(null); try { const { status, body } = await post({ method: 'POST', path: '/api/advertising/today/notes', body: { note: note.trim(), ...(words.trim() ? { words: words.trim() } : {}), day, ...(about !== 'all' ? { product: about } : {}) } }); if (status < 300) onSaved(); else setNo(serverWords((body as { error?: string }).error, { status })) } catch { setNo('No answer from Nexus') } finally { setBusy(false) } }
  return (
    <Modal open onClose={onClose} size="md" title="Add a note" subtitle="It stands in this list, and as a flag on the charts of the Ad Manager." footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} heldReason={held ?? (!note.trim() ? 'Write a few words first' : !day || day > ymd(new Date()) ? 'Choose a day that is not in the future' : null)} onClick={() => void save()}><Swap now={busy ? 'Saving…' : 'Save the note'} all={['Saving…']} /></Button></>}>
      <div className="ads-col ads-gap">
        {no && <NotDone title="Not saved" words={no} />}
        <Field label="What happened"><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="New photos for the gloves" /></Field>
        <div className="ads-two"><Field label="Day"><DateField value={day} max={ymd(new Date())} onChange={(v) => setDay(v ?? '')} /></Field><Field label="About" hint={choices.error ? 'The products could not be read' : undefined}><Listbox value={about} onChange={setAbout} searchable={options.length > 8} options={options} ariaLabel="About" /></Field></div>
        <Field label="More words" hint="You can leave it empty"><Textarea rows={3} maxLength={2000} value={words} onChange={(e) => setWords(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

export interface Gates { state: 'off' | 'dry-run' | 'live'; recipientCount: number }
const LETTER: Readonly<Record<Gates['state'], string>> = { off: 'The letter of each Monday is switched off on this server. An admin turns it on there.', 'dry-run': 'Each Monday the letter is made, but mails from Nexus are off on this server: nothing is sent.', live: 'Each Monday morning the letter goes out by itself.' }
/** Who gets the letter each Monday, and is it on? Both are set on the server. */
export function MondayWindow({ gates, onClose }: { gates: Gates | null; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} size="md" title="A letter each Monday" subtitle="The week in short, by e-mail" footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      <div className="ads-col ads-gap">{!gates ? <Skeleton height={80} /> : <><Banner tone={gates.state === 'live' ? 'success' : 'warning'} title={gates.state === 'live' ? 'It is on' : 'It is not sent now'}>{LETTER[gates.state]}</Banner><p>{gates.recipientCount ? `It goes to ${plural(gates.recipientCount, 'address', 'addresses')} that are written down on the server.` : 'No address is written down on the server, so nobody gets it.'}</p><p className="ads-sub">Choosing the people here: Planned. You can read every week on this page, also without the mail.</p></>}</div>
    </Modal>
  )
}
/** Sends the letter of the last finished week now: it goes to people outside of Nexus, so it is asked. */
export function SendWindow({ gates, week, onClose, onSent }: { gates: Gates | null; week: string; onClose: () => void; onSent: (words: string, good: boolean) => void }) {
  const [busy, setBusy] = useState(false), n = gates?.recipientCount ?? 0
  const send = async () => {
    setBusy(true)
    try { const { status, body } = await post({ method: 'POST', path: '/api/advertising/digest/weekly/send', body: { mode: 'previous' } }), b = body as { status?: string; error?: string; detail?: string; reason?: string }; if (status < 300 && b.status === 'SENT') onSent('The letter is sent.', true); else onSent(b.status === 'DRY_RUN' || b.status === 'SKIPPED' || gates?.state !== 'live' ? 'Mails from Nexus are off on this server, or nobody is written down to get it. You can read the letter here.' : serverWords(b.error ?? b.reason ?? b.detail, { status }), false) } catch { onSent('No answer from Nexus. Look into the mailbox before you send it once more.', false) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" title="Send the letter now?" subtitle={`The week of ${week}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} heldReason={n ? null : 'No address is written down on the server'} onClick={() => void send()}><Swap icon={<Mail size={14} aria-hidden />} now={busy ? 'Sending…' : 'Send it'} all={['Sending…']} /></Button></>}>
      <div className="ads-col ads-gap"><p>{n ? `It goes to ${plural(n, 'address', 'addresses')} at once, and cannot be called back.` : 'Nobody would get it.'} It is the letter of Amazon.</p>{gates && gates.state !== 'live' && <Banner tone="warning" title="Mails from Nexus are off on this server">Then nothing is sent, and you see here what the server says.</Banner>}</div>
    </Modal>
  )
}
/** The letter as it would arrive. It is drawn in a frame that may do nothing: no script, no form, no way out of it. */
export function LetterWindow({ onClose }: { onClose: () => void }) {
  const [html, setHtml] = useState<string | null>(null), [bad, setBad] = useState(false), [round, setRound] = useState(0)
  useEffect(() => { let live = true; setBad(false); fetch(`${getBackendUrl()}/api/advertising/digest/weekly/preview?mode=previous`, { cache: 'no-store' }).then(async (r) => { if (!r.ok) throw new Error(String(r.status)); const t = await r.text(); if (live) setHtml(t) }).catch(() => { if (live) setBad(true) }); return () => { live = false } }, [round])
  return (
    <Modal open onClose={onClose} size="xl" title="The letter of the last week" subtitle="As it would arrive by e-mail. It is the letter of Amazon." footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      {bad ? <NotRead what="The letter" onRetry={() => setRound((n) => n + 1)}>The numbers of the week stand on the page.</NotRead> : html === null ? <Skeleton height={360} /> : <iframe title="The letter" className="ads-t-letter" sandbox="" srcDoc={html} />}
    </Modal>
  )
}
/** `to`: the step of before in the list; `next`: how the rule runs with it (one that asks by its own switch asks on). */
export interface Raise { id: string; name: string; to: AdsTodayStep; now: AdsTodayStep; next: AdsTodayStep }
/** A higher step out of the list of switches: from what to what, the tick, the answer, and the way back. */
export function RaiseWindow({ r, onClose, onChanged }: { r: Raise; onClose: () => void; onChanged: () => void }) {
  const check = async () => { const now = await runsNow(r.id); return now === null ? 'The rule could not be read.' : now === r.now ? [] : [{ label: r.name, was: stepWord(r.now), now: stepWord(now) }] }
  return <LookAndSave title={`Set “${r.name}” back to ${stepWord(r.next)}?`} saveLabel="Set it back" doneVerb="set back" summary="It counts from the next look of the rule. You can put it back at any time." ack={r.next === 'AUTO' ? 'I understand: it changes my ads by itself from its next look.' : 'I understand: it may do more than now.'} check={check} onClose={onClose} onChanged={onChanged}
    lines={[{ change: { id: r.id, where: r.name, what: 'Step', now: stepWord(r.now), next: stepWord(r.next), raise: true, note: SAYS[r.next] }, ...levelWays(r.id, r.to) }]} />
}
