'use client'

/** The questions that wait, one line each: a tick, the campaign, why, the number now, the new one in a small box, and what it means. After a yes or a no the last column says what became of each line. */
import { useCallback, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Check, LockKeyhole, Undo2 } from 'lucide-react'
import { Button, Checkbox, Input, Tag, Tooltip } from '@/design-system/primitives'
import { PERSON_SECONDS } from '../../_parts/money/back'
import { MOST_LETTERS } from '../../_parts/money/parts'
import { knownPress, newPress, stopRefused, type PressSaid, type StopSaid } from '../../_parts/money/press'
import { Name, Said, Swap, Table } from '../../_parts/money/Fit'
import { signOf } from '../../_parts/money/format'
import { Steady } from '../../_parts/Steady'
import { emitAdsChange } from '../_shared/adsBus'
import { call } from '../dayparting/_data/api'
import { lostSaid, saysLost } from '../../_shared/lostWords'
import { CHANGED, changedSaid, type Changed } from '../../_shared/shown'
import { afterAnswer, linesNow, type How, type Newer } from '../../_shared/waitingList'
import { countAsks, faultOf, isOwn, lineWith, meansOf, opsOf, shownValue, valueOf, valueText, type AskLine } from './asks'

export interface Decided { yes: boolean; results: Record<string, { ok: boolean; words: string; /** It moved since the page was read: the line has its new numbers. */ moved?: true }>; lines: AskLine[]; back: boolean; /** Over the person's own limits: they go with a second yes. */ over: string[]; /** The presses of this yes: while they wait, one "Stop" takes all of it back. */ presses: string[]; stopped?: boolean; /** Why a stop did not work. */ note?: string }
interface OneAnswer { ok: boolean; error?: string; changed?: Changed; same?: boolean; needsConfirmation?: { limits: ReadonlyArray<{ reason: string }> } }
interface BulkAnswer extends PressSaid { results?: Array<OneAnswer & { id: string }> }
const plain = (e: string | undefined) => (!e ? 'No reason was given' : /automation_halted/.test(e) ? 'Everything is stopped now' : /\s/.test(e) ? e : e.replace(/_/g, ' '))

const HOW: How<AskLine> = { same: (l, n) => n.now === l.now, take: (l, n) => ({ ...l, now: n.now, next: n.next, stamp: n.stamp }) }
export function useAsks(after: () => void) {
  const [no, setNo] = useState<ReadonlySet<string>>(new Set()), [typed, setTyped] = useState<Record<string, string>>({}), [decided, setDecided] = useState<Decided | null>(null), [busy, setBusy] = useState<string | null>(null), [newer, setNewer] = useState<Newer<AskLine>>({}), stands = useRef<unknown>(null)
  /** The lines as they are now: with the numbers of an answer until the list has them too. */
  const now = useCallback((lines: readonly AskLine[]) => { stands.current = lines; return linesNow(lines, lines, newer, HOW) }, [newer])
  /** What moved stays where it stands, with its new numbers and without its tick. */
  const drawn = (lines: readonly AskLine[], r: Record<string, OneAnswer>): AskLine[] => {
    const a = afterAnswer(lines, (l) => lineWith(l, r[l.id]?.changed), stands.current)
    if (a.moved.length) { setNewer((s) => ({ ...s, ...a.newer })); flip(a.moved, false); setTyped((s) => Object.fromEntries(Object.entries(s).filter(([id]) => !a.newer[id]))) }
    return a.lines
  }
  const flip = useCallback((ids: readonly string[], on: boolean) => setNo((s) => { const n = new Set(s); for (const id of ids) { if (on) n.delete(id); else n.add(id) } return n }), [])
  const presses = useRef<string[]>([])
  const send = async (ops: ReadonlyArray<Record<string, unknown>>, yes = false): Promise<Record<string, OneAnswer>> => {
    const out: Record<string, OneAnswer> = {}
    for (let i = 0; i < ops.length; i += 100) {
      const part = ops.slice(i, i + 100), r = await call<BulkAnswer>('POST', 'suggestions/bulk', { ...(yes ? newPress() : {}), ops: part }), by = new Map((r.body?.results ?? []).map((x) => [x.id, x]))
      for (const o of part) { const x = by.get(String(o.id)); out[String(o.id)] = x ?? { ok: false, error: r.ok ? 'No answer for this one' : knownPress(r.body)?.words ?? r.error } }
      if (r.body?.pressId && r.body.stopUntil) presses.current.push(r.body.pressId)
    }
    return out
  }
  const tell = () => { emitAdsChange('ads.suggestion.changed'); after() }
  const said = (lines: readonly AskLine[], yes: boolean, r: Record<string, OneAnswer>): Decided['results'] => Object.fromEntries(lines.map((l) => { const x = r[l.id]!, own = x.needsConfirmation?.limits; return [l.id, x.ok ? { ok: true, words: !yes ? 'No, saved' : x.same ? 'It has this already' : l.brain ? 'Given to the Brain' : 'On its way' } : x.changed?.unit ? { ok: false, moved: true, words: CHANGED } : { ok: false, words: own?.length ? `Over your own limit: ${own.map((o) => o.reason).join('; ')}` : saysLost(x.error ?? '') ? plain(x.error) : `Refused: ${plain(x.error)}` }] }))
  const decide = async (lines: readonly AskLine[], yes: boolean) => {
    setBusy(yes ? 'Sending…' : 'Saving…')
    presses.current = []
    const r = await send(opsOf(lines, yes, typed), yes)
    setDecided({ yes, lines: drawn(lines, r), back: !yes, presses: presses.current, results: said(lines, yes, r), over: lines.filter((l) => r[l.id]!.needsConfirmation).map((l) => l.id) })
    setBusy(null); tell()
  }
  /** The second yes, for what goes over the limits the person set. */
  const allTheSame = async () => {
    const lines = decided!.lines.filter((l) => decided!.over.includes(l.id))
    setBusy('Sending…')
    const r = await send(opsOf(lines, true, typed).map((o) => ({ ...o, confirmOwnLimits: true })), true)
    setDecided({ ...decided!, lines: drawn(decided!.lines, r), over: [], presses: presses.current, results: { ...decided!.results, ...said(lines, true, r) } })
    setBusy(null); tell()
  }
  /** Everything of this yes that still waits goes back: the questions wait again. */
  const stop = async () => {
    setBusy('Stopping…')
    const good = decided!.lines.filter((l) => decided!.results[l.id]?.ok), r = await Promise.all(decided!.presses.map((pressId) => call<StopSaid>('POST', 'mutations/stop', { pressId }))), bad = r.find((x) => !x.ok)
    setDecided({ ...decided!, presses: bad && !['one_has_left', 'nothing_to_stop'].includes(bad.body?.error ?? '') ? decided!.presses : [], note: bad ? stopRefused(bad.body, null, bad.error) : undefined, results: bad ? decided!.results : { ...decided!.results, ...Object.fromEntries(good.map((l) => [l.id, { ok: true, words: 'Stopped: it waits again' }])) }, stopped: !bad })
    setBusy(null); tell()
  }
  /** A no waits again. A yes is a change at the shop: it goes back from the History of the rule. */
  const back = async () => {
    const good = decided!.lines.filter((l) => decided!.results[l.id]?.ok)
    setBusy('Taking back…')
    const r = await send(good.map((l) => ({ id: l.id, kind: 'restore' })))
    setDecided({ ...decided!, back: false, results: { ...decided!.results, ...Object.fromEntries(good.map((l) => [l.id, r[l.id]!.ok ? { ok: true, words: 'It waits again' } : { ok: false, words: plain(r[l.id]!.error) }])) } })
    setBusy(null); tell()
  }
  return { now, no, typed, decided, busy, flip, write: (id: string, t: string) => setTyped((s) => ({ ...s, [id]: t })), decide, allTheSame, stop, back, clear: () => setDecided(null), count: (shown: readonly AskLine[]) => countAsks(shown, no, typed) }
}
export type Asks = ReturnType<typeof useAsks>

export function AskTable({ label, lines, a }: { label: string; lines: readonly AskLine[]; a: Asks }) {
  const done = a.decided, open = lines.filter((l) => !l.held), all = open.length > 0 && open.every((l) => !a.no.has(l.id))
  // All boxes are as wide as the longest number, so they stand under each other.
  const longest = Math.max(0, ...lines.map((l) => valueText(l, {}).length))
  return (<>
    {!done && lines.length > 1 && <div className="ads-row"><Checkbox checked={all} ref={(el) => { if (el) el.indeterminate = !all && open.some((l) => !a.no.has(l.id)) }} onChange={(e) => a.flip(lines.map((l) => l.id), e.target.checked)} label={all ? `All ${lines.length} picked` : `Pick all ${lines.length}`} /></div>}
    <Table label={label} density="roomy" stackOnPhone columns={['Pick', 'Campaign', 'Why', 'Now', 'New', done ? 'What happened' : 'What it means']} widths={['52px', '29%', '25%', '10%', '14%', '19%']} align={[undefined, undefined, undefined, 'right', 'right', undefined]}
      rows={lines.map((l) => {
        const r = done?.results[l.id], bad = faultOf(l, a.typed), own = isOwn(l, a.typed), pick = <Checkbox key="c" checked={!a.no.has(l.id)} disabled={!!done} aria-label={l.held ? `Pick ${l.name} for a no: ${l.held}` : `Pick ${l.name}`} onChange={(e) => a.flip([l.id], e.target.checked)} />
        return { id: l.id, tone: l.held ? 'muted' as const : undefined, cells: [
          l.held && !done ? <Tooltip key="c" label={`${l.held}. A no is possible.`} portal><span className="ads-mr-shut">{pick}<LockKeyhole size={12} aria-hidden /></span></Tooltip> : pick,
          <span key="n" className="ads-two-line"><b><Name full={l.name} href={`/marketing/ads/campaigns/${l.campaign}`} /></b><em>{l.sub}</em></span>,
          <span key="w" className="ads-mr-why">{l.held ? <b>{l.held}</b> : l.why}{l.brain && <Tag tone="info">Brain decides</Tag>}<em>{l.held ? l.why : l.age}</em></span>,
          shownValue(l, l.now),
          l.next != null && !l.held && !done ? <span key="x" className="ads-mr-new" style={{ '--w': `${Math.max(valueText(l, a.typed).length, longest) + 1}ch` } as CSSProperties}><Input size="sm" inputMode="decimal" prefix={l.unit === '€' ? signOf(l.currency) : undefined} suffix={l.unit === '%' ? '%' : undefined} value={valueText(l, a.typed)} aria-invalid={!!bad || undefined} onChange={(e) => { if (e.target.value.length <= MOST_LETTERS) a.write(l.id, e.target.value) }} aria-label={`New for ${l.name}, you may change it${bad ? `. ${bad}` : ''}`} />{own && !bad && <em>Nexus: {shownValue(l, l.next)}</em>}</span>
            : <b key="x">{shownValue(l, done?.yes ? valueOf(l, a.typed) : l.next)}</b>,
          done ? r ? <Said key="r" tone={r.ok ? (done.yes ? 'positive' : 'neutral') : 'danger'}>{r.words}</Said> : <span key="r" className="ads-muted">Still waits</span> : <span key="e" className={bad ? 'ads-m-bad' : l.held ? 'ads-muted' : undefined}>{bad ?? meansOf(l, a.typed)}</span>,
        ] }
      })} />
  </>)
}
/** The footer under the table: how many are picked, the no, the yes; after it what happened. */
export function AskFoot({ shown, a, held, keeps, onDone, more }: { shown: readonly AskLine[]; a: Asks; held: string | null; /** "A no keeps the budget." */ keeps: string; onDone: () => void; more?: ReactNode }) {
  const c = a.count(shown), d = a.decided, why = held ?? a.busy
  if (d) {
    const all = Object.values(d.results), ok = all.filter((r) => r.ok).length, moved = all.filter((r) => r.moved).length, dark = all.filter((r) => !r.ok && !r.moved && saysLost(r.words)).length, bad = all.length - ok - moved - dark
    return <><span className="ads-mr-said" data-bad={bad + dark > 0 || (moved > 0 && !ok) || undefined}>{d.stopped ? <><b>Stopped.</b> Nothing changed, and the questions wait again.</> : dark > 0 && dark === all.length ? <b>{lostSaid(dark, all.length, d.yes)}</b> : d.yes && !ok ? <b>{moved ? `${changedSaid(moved, all.length)}. Nothing was sent.` : 'Nothing went.'}</b> : d.yes ? <><b>{ok} on {ok === 1 ? 'its' : 'their'} way.</b> {d.note ?? (d.presses.length ? `You can stop ${ok === 1 ? 'it' : 'them'} for ${PERSON_SECONDS} seconds.` : 'To take one back, open the History of its rule.')}</> : <><b>{ok} times no, saved.</b> Nothing goes to the shop.</>}{moved > 0 && (ok > 0 ? ` ${changedSaid(moved, all.length)}, and ${moved === 1 ? 'waits with its new number' : 'wait with their new numbers'}.` : ' The new numbers stand in the list: look, and say yes again.')}{dark > 0 && dark < all.length && ` ${lostSaid(dark, all.length, d.yes)}`}{bad > 0 && ` ${d.over.length === bad ? `${bad} ${bad === 1 ? 'goes' : 'go'} over a limit you set` : `${bad} refused`}: the line says why.`}</span><span className="ads-grow" />{d.over.length > 0 && <Button heldReason={held ?? a.busy} onClick={() => void a.allTheSame()}><Swap words={`Send ${d.over.length} all the same`} busy="Sending…" now={!!a.busy} /></Button>}{d.yes && d.presses.length > 0 && !d.stopped && ok > 0 && <Button heldReason={a.busy} onClick={() => void a.stop()}><Undo2 size={14} aria-hidden /> <Swap words="Stop" busy="Stopping…" now={a.busy === 'Stopping…'} /></Button>}{d.back && ok > 0 && <Button heldReason={a.busy} onClick={() => void a.back()}><Undo2 size={14} aria-hidden /> <Swap words="Take back" busy="Taking back…" now={!!a.busy} /></Button>}{moved > 0 && !ok ? <><Button onClick={onDone}>Close</Button><Button variant="primary" onClick={a.clear}>Look again</Button></> : <Button variant="primary" onClick={onDone}>Done</Button>}</>
  }
  return <><span className="ads-sub">{c.can.length} of {shown.length} picked.{c.shut > 0 && ` ${c.shut} cannot get a yes.`}{c.own > 0 && ` ${c.own} with your own number: it does not count for Auto.`} {keeps}</span>{more}<span className="ads-grow" />
    <Button heldReason={why ?? (c.picked.length ? null : 'Pick at least one')} onClick={() => void a.decide(c.picked, false)}>No to <Steady n={c.picked.length} most={shown.length} /></Button>
    <Button variant="primary" heldReason={why ?? (c.bad ? 'One number cannot be sent' : c.can.length ? null : c.picked[0]?.held ?? 'Pick at least one')} onClick={() => void a.decide(c.can, true)}><Check size={14} aria-hidden /> <Swap words={<>Yes to <Steady n={c.can.length} most={shown.length} /></>} busy="Sending…" now={a.busy === 'Sending…'} /></Button></>
}
