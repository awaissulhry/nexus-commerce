'use client'

/** The list "Waiting for you": a yes or a no for each question, and the way back of both. */
import { useRef, useState } from 'react'
import { Banner } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { Card, Go, Table } from '../_manager/parts'
import { noteChange } from '../_manager/read'
import { noteIn, post } from '../_manager/send'
import { newPress, pressIn, sendPress, stopAll, STOPPED_WORDS } from '../../_parts/press'
import { useStopClock } from '../../_parts/stopChange'
import { stopSays, type Queued } from '../../_parts/stopTime'
import { CHANGED, changedSaid, mustRead, type Changed } from '../../_shared/shown'
import { afterAnswer, inPlace, keeper, linesNow, sameCard, type How, type Newer } from '../../_shared/waitingList'
import { askWith, type Ask_ } from './waiting'
import { askSendAnyway, confirmed, type OwnLimitLine } from '../../_shared/sendAnyway'
import { limitsWords, plainWords, serverWords } from '../../_shared/serverWords'

type Answered = { said: 'yes' | 'no'; words: string; /** Until its time is over it can be stopped, with all of its press. */ queued?: Queued; /** What the server adds. */ note?: string; back?: () => Promise<string | null> } | { said: 'wait' } | { said: 'bad'; words: string; /** Its card is another one: read the list again. */ read?: true; /** It moved since the page was read: this is what it is now. */ changed?: Changed | { now: string; next: string; stamp?: string } }
type Body = Record<string, unknown>
type Line = Body & { needsConfirmation?: { limits?: OwnLimitLine[] }; id?: string; ok?: boolean; refused?: boolean; error?: string; blocked?: string; changed?: Changed; detail?: string }
const reasonOf = (status: number, b: Body) => (status < 300 && b.ok !== false && !b.refused ? null : serverWords(b.reason ?? b.blocked ?? b.error ?? b.message, { currency: 'EUR', status }))
/** One write; null when it worked. */
async function tell(method: string, path: string, body?: Body): Promise<{ why: string | null; body: Body }> {
  try { const { status, body: b } = await post({ method, path: `/api${path}`, ...(body ? { body } : {}) }); noteChange(); return { why: reasonOf(status, b as Body), body: b as Body } } catch { return { why: 'No answer from Nexus', body: {} } }
}
const only = async (p: ReturnType<typeof tell>) => (await p).why
const NO = 'No answer from Nexus. Look at the list again before you say it once more'

interface Part { path: string; bodyOf: (ids: readonly string[]) => Body; ids: readonly string[] }
interface Pressed { said: Map<string, Answered>; /** Past a limit of the person: nothing was sent for these. */ past: Array<{ id: string; limits: OwnLimitLine[] }> }
/** One press, however many questions it answers. It waits the 20 seconds of a person, and one "Stop" takes all of it back. */
async function pressYes({ path, bodyOf, ids }: Part, test: boolean, over: boolean): Promise<Pressed> {
  const body = over ? confirmed(bodyOf(ids)) : bodyOf(ids), all = (a: Answered): Pressed => ({ said: new Map(ids.map((id) => [id, a])), past: [] })
  try {
    const { status, body: b, known } = await sendPress(`/api/advertising${path}`, body, newPress())
    noteChange()
    if (known) return all(!known.ok ? { said: 'bad', words: known.words } : { said: 'yes', words: 'On its way', ...(known.queue ? { queued: known.queue } : {}) })
    const said = (b ?? {}) as Body, went = pressIn(said), note = noteIn(said), lines = Array.isArray(said.results) ? (said.results as Line[]) : null
    if (went?.stopped) return all({ said: 'bad', words: went.why ?? STOPPED_WORDS })
    if (!lines && ids.length > 1) return all({ said: 'bad', words: reasonOf(status, said) ?? NO })
    const lineOf = (id: string) => (lines ? lines.find((l) => l.id === id) : (said as Line)), limits = (id: string) => lineOf(id)?.needsConfirmation?.limits ?? []
    const past = over ? [] : ids.flatMap((id) => (limits(id).length ? [{ id, limits: limits(id) }] : []))
    return { past, said: new Map(ids.map((id): [string, Answered] => {
      if (limits(id).length) return [id, { said: 'bad', words: limitsWords(limits(id).map((l) => l.reason), { currency: 'EUR' }) }]
      const line = lineOf(id), why = line ? reasonOf(lines ? 200 : status, line) : NO
      const waits = !!went?.stopAt && !test && (Array.isArray(line?.queued) ? line.queued.length > 0 : !lines)
      return [id, line?.changed && !mustRead(line.changed) ? { said: 'bad', words: CHANGED, changed: line.changed } : why ? { said: 'bad', words: why, ...(mustRead(line?.changed) ? { read: true as const } : {}) } : { said: 'yes', words: test ? 'Saved' : 'On its way', ...(note ? { note } : {}), ...(waits ? { queued: { queueId: went.pressId, pressId: went.pressId, stopAt: went.stopAt! } } : {}) }]
    })) }
  } catch { return all({ said: 'bad', words: NO }) }
}
/**
 * A yes of a person to what rules and guards ask, a press for each of the two. What goes past a limit of the person is asked once for all of them
 * ("Send anyway", the same question as everywhere), when every press has its answer: so the question names all that went already, and can stop it.
 * `beside`: what goes at once beside them (eBay).
 */
async function yesTo(parts: readonly Part[], test: boolean, beside: Promise<Map<string, Answered>> = Promise.resolve(new Map())): Promise<Map<string, Answered>> {
  const [first, other] = await Promise.all([Promise.all(parts.map((p) => pressYes(p, test, false))), beside]), out = new Map([...first.flatMap((f) => [...f.said]), ...other]), past = first.flatMap((f) => f.past)
  if (!past.length) return out
  const went = [...out].flatMap(([id, a]) => (a.said === 'yes' && a.queued ? [{ id, queued: a.queued }] : [])), atOnce = [...other.values()].filter((a) => a.said === 'yes').length
  const yes = await askSendAnyway(past.flatMap((p) => p.limits), past.length, { n: went.length + atOnce, queued: went.map((w) => w.queued), stopped: (was = () => true) => { for (const { id, queued } of went) if (was(queued)) out.set(id, { said: 'bad', words: STOPPED_WORDS }) } })
  if (yes) for (const x of await Promise.all(parts.flatMap((p, i) => (first[i]!.past.length ? [pressYes({ ...p, ids: first[i]!.past.map((x) => x.id) }, test, true)] : [])))) for (const [id, a] of x.said) out.set(id, a)
  return out
}

export async function answer(a: Ask_, yes: boolean, test: boolean): Promise<Answered> {
  const id = encodeURIComponent(a.id)
  if (a.from === 'ebay') {
    const { why, body } = await tell('POST', '/ebay-ads/automation/proposals/decide', { ids: [a.id], decision: yes ? 'approve' : 'reject', ...(yes && a.seen ? { shown: { [a.id]: a.seen } } : {}) }), one = ((body.results ?? []) as Line[])[0]
    if (one?.changed) return { said: 'bad', words: CHANGED, changed: one.changed as unknown as { now: string; next: string; stamp?: string } }
    const bad = why ?? (one?.ok === false ? serverWords(one.error ?? one.blocked ?? one.detail, { currency: 'EUR', shop: 'eBay' }) : null)
    return bad ? { said: 'bad', words: bad } : yes ? { said: 'yes', words: 'Done', back: () => only(tell('POST', `/ebay-ads/automation/proposals/${id}/rollback`, {})) } : { said: 'no', words: 'No' }
  }
  const path = a.from === 'guard' ? `/ai-decisions/${id}/` : `/suggestions/${id}/`
  if (yes) return (await yesTo([{ path: `${path}${a.from === 'guard' ? 'approve' : 'apply'}`, bodyOf: () => (a.shown ? { shown: a.shown } : {}), ids: [a.id] }], test)).get(a.id)!
  const why = await only(tell('POST', `/advertising${path}dismiss`))
  return why ? { said: 'bad', words: why } : { said: 'no', words: 'No', ...(a.from === 'guard' ? {} : { back: () => only(tell('POST', `/advertising${path}restore`)) }) }
}
/** "Yes to all": the questions of the rules are one press, and those of the guards another; eBay answers for each one. */
export async function yesToAll(asks: readonly Ask_[], test: boolean): Promise<Map<string, Answered>> {
  const of = (from: Ask_['from']) => asks.filter((a) => a.from === from).map((a) => a.id), rules = of('rule'), guards = of('guard'), shown = new Map(asks.map((a) => [a.id, a.shown]))
  const parts: Part[] = [
    ...(rules.length ? [{ path: '/suggestions/bulk', bodyOf: (ids: readonly string[]): Body => ({ ops: ids.map((id) => ({ id, kind: 'apply', shown: shown.get(id) })) }), ids: rules }] : []),
    ...(guards.length ? [{ path: '/ai-decisions/bulk', bodyOf: (ids: readonly string[]): Body => ({ ops: ids.map((id) => ({ id, kind: 'approve' })) }), ids: guards }] : []),
  ]
  return yesTo(parts, test, (async () => { const out = new Map<string, Answered>(); for (const a of asks) if (a.from === 'ebay') out.set(a.id, await answer(a, true, test)); return out })())
}

const stopWord = (n: number) => (n > 1 ? `Stop all ${n}` : 'Stop')

/** eBay: the same question, whatever stands there now. A rule: the same value of now, on the same card. */
const HOW: How<Ask_> = {
  same: (a, n) => (a.from === 'ebay' ? n.seen?.stamp === a.seen?.stamp && n.seen?.next === a.seen?.next : n.now === a.now && sameCard(n.shown?.stamp, a.shown?.stamp)), take: (a, n) => ({ ...a, now: n.now, next: n.next, shown: n.shown, seen: n.seen }),
}
const kept = keeper<Ask_>()
export function Waiting({ asks: read, all, of, test, held, more, under, onChanged, onRead }: { asks: Ask_[]; /** Reads them again. */ onRead: () => void; /** Under the list: the way to the others. */ under?: React.ReactNode; /** How many there are in all. */ all: number; /** "this campaign" */ of: string; test: boolean; held: string | null; more?: React.ReactNode; onChanged: () => void }) {
  const [said, setSaid] = useState<Record<string, Answered | undefined>>({}), [note, setNote] = useState<string | null>(null), [newer, setNewer] = useState<Newer<Ask_>>(kept.now), before = useRef<Ask_[]>([])
  const rows = inPlace(linesNow(read, newer, HOW), before.current, (id) => !!said[id]), asks = rows.map((r) => r.line), gone = new Set(rows.flatMap((r) => (r.gone && said[r.line.id]?.said === 'bad' ? [r.line.id] : []))); before.current = asks
  /** What moved is drawn with the numbers of the answer. Anything else that was refused: is it asked at all any more? The list is read again. */
  const moved = (of: readonly Ask_[], got: ReadonlyMap<string, Answered>) => { const is = (a: Ask_) => { const g = got.get(a.id); return g?.said === 'bad' ? g : null }, n = afterAnswer(of, (a) => askWith(a, is(a)?.changed)); setNewer(kept.add(n.newer)); if (of.some((a) => is(a) && !n.newer[a.id])) onRead() }
  const go = async (a: Ask_, yes: boolean) => { setSaid((s) => ({ ...s, [a.id]: { said: 'wait' } })); const got = await answer(a, yes, test); moved([a], new Map([[a.id, got]])); setSaid((s) => ({ ...s, [a.id]: got })); if (got.said !== 'bad' || got.read) onChanged() }
  const undo = async (a: Ask_, back: () => Promise<string | null>) => { setSaid((s) => ({ ...s, [a.id]: { said: 'wait' } })); const why = await back(); setNote(why); setSaid((s) => ({ ...s, [a.id]: undefined })); onRead(); onChanged() }
  // What waits: a press is stopped as one, so "Stop" stands beside each of its questions, and all of them wait again after it.
  const waits = Object.entries(said).flatMap(([id, a]) => (a?.said === 'yes' && a.queued ? [{ id, ...a.queued }] : [])), now = useStopClock(waits)
  const stop = async (q: Queued) => {
    const mine = waits.filter((w) => w.pressId === q.pressId).map((w) => w.id), was = said, all = (a: Answered | undefined) => setSaid((s) => ({ ...s, ...Object.fromEntries(mine.map((id) => [id, a])) }))
    all({ said: 'wait' })
    const out = [...(await stopAll([q])).values()][0]
    noteChange(); setNote(out?.ok ? null : plainWords(out?.words) || NO)
    if (out?.ok) { all(undefined); onRead(); onChanged() } else setSaid((s) => ({ ...s, ...Object.fromEntries(mine.map((id) => { const a = was[id]; return [id, a?.said === 'yes' && !out?.again ? { ...a, queued: undefined } : a] })) }))
  }
  // One press for all that stand here and have no answer yet.
  const open = asks.filter((a) => !a.held && !gone.has(a.id) && (!said[a.id] || said[a.id]!.said === 'bad')), shut = asks.length > 0 && asks.every((a) => a.held) ? asks[0]!.held! : null, [allBusy, setAllBusy] = useState(false)
  const yesAll = async () => { setAllBusy(true); setSaid((s) => ({ ...s, ...Object.fromEntries(open.map((a) => [a.id, { said: 'wait' as const }])) })); const got = await yesToAll(open, test); moved(open, got); setSaid((s) => ({ ...s, ...Object.fromEntries(got) })); setAllBusy(false); onChanged() }
  const where = asks.some((a) => a.where) && of !== 'this campaign', late = asks.filter((a) => { const x = said[a.id]; return !gone.has(a.id) && x?.said === 'bad' && !!x.changed }).length
  return (
    <Card title="Waiting for you" sub={asks.length ? `${all === 1 ? 'One change' : `${all} changes`} for ${of}.${asks[0]!.from !== 'ebay' && !test ? ` After a yes: ${stopSays().replace(/^You/, 'you')}` : asks[0]!.from === 'ebay' && !test ? ' A yes goes to eBay at once: there is no stop, only a way back.' : ''}` : undefined} right={<span className="am-row am-tight">{asks.length > 1 && <Go size="sm" variant="tonal" busy={allBusy} heldReason={held ?? shut ?? (open.length ? null : 'All have an answer')} onClick={() => void yesAll()}>Yes to {open.length === all ? 'all ' : 'these '}{open.length || ''}</Go>}{more}</span>}>
      {note && <Banner tone="danger" title="It did not go back">{note}</Banner>}
      {late > 0 && asks.length > 1 && <p className="am-small am-warnword" role="status">{changedSaid(late, asks.length)}: the new numbers stand in the list.</p>}
      {!asks.length ? <p className="am-sub">Nothing waits: no rule asks you something about {of} now.</p> : (
        <Table min={720} label="Waiting for you" density="roomy" stackOnPhone columns={['What', 'Why', 'Now', 'New', '']} widths={['26%', '32%', '11%', '12%', '19%']} align={[undefined, 'left', 'right', 'right', 'right']}
          rows={asks.map((a) => { const at = said[a.id]; return { id: a.id, cells: [
            <span key="w" className="am-two"><b>{a.what}</b>{where && a.where && <em>{a.where}</em>}</span>,
            <span key="y" className="am-col"><span className="am-sub">{a.why}</span>{a.warn && <span className="am-small am-warnword">{a.warn}</span>}{at?.said === 'yes' && at.note && <span className="am-small am-warnword">{at.note}</span>}{at?.said === 'bad' && <span className="am-small am-warnword">{at.changed ? at.words : `Not done: ${at.words}`}</span>}</span>,
            a.now, <b key="n">{a.next}</b>,
            at && (at.said === 'yes' || at.said === 'no') ? <span key="a" className="am-ends"><Tag tone={at.said === 'yes' ? 'positive' : 'neutral'}>{at.words}</Tag>{at.back && <Button size="xs" onClick={() => void undo(a, at.back!)}>{at.said === 'no' ? 'Undo' : 'Take back'}</Button>}{at.queued && <Go size="xs" data-none={at.queued.stopAt <= now || undefined} onClick={() => void stop(at.queued!)} aria-label={`Stop: ${a.what}`}>{stopWord(waits.filter((w) => w.pressId === at.queued!.pressId).length)}</Go>}</span>
              : gone.has(a.id) ? <span key="a" className="am-ends"><Tag>Not asked any more</Tag></span>
              : <span key="a" className="am-ends"><Go size="sm" busy={at?.said === 'wait'} heldReason={held} onClick={() => void go(a, false)} aria-label={`No: ${a.what}`}>No</Go><Go size="sm" variant="tonal" busy={at?.said === 'wait'} heldReason={held ?? a.held ?? null} onClick={() => void go(a, true)} aria-label={`Yes: ${a.what}`}>Yes</Go></span>,
          ] } })} />
      )}
      {under && <div className="am-row">{under}</div>}
    </Card>
  )
}
