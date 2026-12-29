'use client'

/**
 * Everything the view Keywords changes, each with a look before it is saved or sent: new bids (one or many, and the idea of
 * Amazon), one change of the history put back, who may set a bid, the lock of a campaign's bids, a keyword's own goal.
 *
 * New bids say before the press how many go to the shop now and how many wait, and after it what became of each line; past a
 * limit of the person's own the server sends nothing and the page asks "Send anyway" (`_shared/SendAnywayHost`). A keyword
 * the Brain sets goes to "Only you" with the bid, and back with it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Equal, ShoppingCart } from 'lucide-react'
import { Field } from '@/design-system/components'
import { ReviewChangesModal, type ReviewChange, type ReviewConflict, type ReviewResult, type ReviewState } from '@/design-system/patterns'
import { Input, SegmentedControl } from '@/design-system/primitives'
import { stopAll, tookBackIn } from '../../../_parts/press'
import { useStopClock } from '../../../_parts/stopChange'
import { BRAIN_SECONDS, HELD, type Queued } from '../../../_parts/stopTime'
import { emitAdsChange } from '../../_shared/adsBus'
import { currencySymbol, money, moneyText, relWords } from '../_shared/format'
import { plainText } from '../_shared/plain'
import { currenciesOf, MIXED_LIMIT, MIXED_MONEY, tableOrder, type AdjustLine } from './adjustModel'
import { BID_REASON, readCampaignLock, readOneBid, readWhy, saveGoalSetting, sendBids, sendEbayBids, setBidLock, setKeywordModes, undoChanges } from './bidsApi'
import { normalBid, isLeftLow, isLowNow, type BidGridRow } from './bidsModel'
import { brainSaid, changePlan, goesSaid, nextHow, nowOf, sentLine, sentSaid, startDraft, type ChangeDraft, type ChangeHow } from './changeModel'
import { isEbayRow } from './ebayKeywords'
import { GOAL_KEYS, GOAL_LABEL, goalBody, goalChanges, goalHeld, goalRaises, goalValueWords, type GoalValues, type InheritedGoal } from './goalModel'
import type { HistoryLine } from './historyModel'
import type { SuggestedCell } from './suggestedModel'
import { withdrawApproval } from '../../_rules/ruleApi'
import { afterBack, linesStand } from '../../_rules/stands'
import type { Said } from '../../_rules/useRuleTasks'

export type Task =
  | { kind: 'change'; rows: BidGridRow[]; how?: ChangeHow; /** A bid that a link brought, in cents. */ to?: number; /** Send it at once: the button said which bid. The window shows what became of it, and "Stop". */ go?: true }
  | { kind: 'back'; row: BidGridRow; line: HistoryLine }
  | { kind: 'lock'; row: BidGridRow; lock: boolean }
  | { kind: 'may'; items: Array<{ row: BidGridRow; next: 'AUTO' | 'MANUAL' }>; fromList: boolean }
  | { kind: 'goal'; row: BidGridRow; values: GoalValues }
type Results = Record<string, ReviewResult>
type Way = (() => Promise<Results>) | null

export function useBidTasks({ market, canGoal, ideaOf, after, onSaid, clearMay }: {
  market: string | null; canGoal: boolean
  /** The idea of Amazon for a row, as the list has read it. */
  ideaOf: (r: BidGridRow) => SuggestedCell
  after: () => Promise<unknown>; onSaid: (s: Said | null) => void
  /** The saved picks of "Nexus may" leave the draft of the list. */
  clearMay: (ids: string[]) => void
}) {
  const [task, setTask] = useState<Task | null>(null)
  const ask = useCallback((t: Task) => { onSaid(null); setTask(t) }, [onSaid]), close = useCallback(() => setTask(null), [])
  const changed = useCallback(async () => { emitAdsChange('ads.bid.changed'); await after() }, [after])
  const node: ReactNode = !task ? null : task.kind === 'change'
    ? <ChangeBids key={task.rows.map((r) => r.targetId).join()} rows={task.rows} how={task.how} to={task.to} go={task.go} ideaOf={ideaOf} onChanged={changed} onClose={close} />
    : <Look key={task.kind} task={task} market={market} canGoal={canGoal} onChanged={changed} onClose={close} onSaid={onSaid} clearMay={clearMay} />
  return { ask, node, busy: task !== null }
}
export type BidTasks = ReturnType<typeof useBidTasks>

// ── new bids ────────────────────────────────────────────────────────────────────────────────────────────────────────

const HOWS: Array<{ value: ChangeHow; say: (mark: string) => string }> = [{ value: 'set', say: (m) => `Set to ${m}` }, { value: 'raiseBy', say: (m) => `Up by ${m}` }, { value: 'lowerBy', say: (m) => `Down by ${m}` }, { value: 'raisePct', say: () => 'Up by %' }, { value: 'lowerPct', say: () => 'Down by %' }, { value: 'idea', say: () => 'Amazon’s idea' }]
const ICON = { set: Equal, raiseBy: ArrowUp, lowerBy: ArrowDown, raisePct: ArrowUp, lowerPct: ArrowDown, idea: ShoppingCart }
const isDown = (h: ChangeHow) => h === 'lowerBy' || h === 'lowerPct', isMoney = (h: ChangeHow) => h === 'set' || h === 'raiseBy' || h === 'lowerBy'

const BACK_ALREADY = { tone: 'success' as const, line: 'It came back while you looked at it. Nothing was sent.' }
/** A bid that went, and what it takes to stop it or to put the old one back. */
interface Went { id: string; log: string | null; queue?: Queued; kept?: boolean; normal?: boolean; brain?: boolean; ebay?: AdjustLine }

function ChangeBids({ rows: r0, how, to, go, ideaOf, onChanged, onClose }: { rows: BidGridRow[]; how?: ChangeHow; to?: number; go?: true; ideaOf: (r: BidGridRow) => SuggestedCell; onChanged: () => Promise<void>; onClose: () => void }) {
  const [rows, setRows] = useState(r0), [d, setD] = useState<ChangeDraft>(() => startDraft(r0, how, to)), [state, setState] = useState<ReviewState>(r0.length === 1 && !isEbayRow(r0[0]!) ? { phase: 'reading' } : { phase: 'ready' })
  const [went, setWent] = useState<Went[]>([]), [known, setKnown] = useState<number | undefined>(undefined), [undoing, setUndoing] = useState(false), [undone, setUndone] = useState<'stopped' | 'back' | null>(null), [noted, setNoted] = useState(0), [so, setSo] = useState(0)
  const plan = useMemo(() => changePlan(rows, d, ideaOf), [rows, d, ideaOf]), one = rows.length === 1 ? rows[0]! : null
  // One keyword: its bid is read again first; somebody may have changed it a moment ago.
  const readAgain = useCallback(async () => {
    const r = r0[0]!
    if (r0.length !== 1 || isEbayRow(r)) return
    setState({ phase: 'reading' })
    try {
      const f = await readOneBid(r)
      if (!f) throw new Error('This bid could not be read again.')
      const was = normalBid(r), now = normalBid(f), conflicts: ReviewConflict[] = was !== null && now !== null && was !== now ? [{ label: 'The bid', was: money(was, r.currency), now: money(now, r.currency) }] : []
      setRows([{ ...r, bidNow: f.bidNow, bidNormal: f.bidNormal, heldLow: f.heldLow, goingBack: f.goingBack, lowWhy: f.lowWhy, bidWaits: f.bidWaits, owner: f.owner, auto: f.auto ?? r.auto }]); setState({ phase: 'ready', conflicts })
    } catch (e) { setState({ phase: 'failed', error: (e as Error).message }) }
  }, [r0])
  useEffect(() => { void readAgain() }, [readAgain])

  const send = async () => {
    const lines = plan.send
    setState({ phase: 'saving' })
    const results: Results = {}, amazon = lines.filter((l) => !isEbayRow(l.row)), ebay = lines.filter((l) => isEbayRow(l.row)), of = new Map(lines.map((l) => [l.row.targetId, l]))
    const sent = amazon.length ? await sendBids(amazon.map((l) => ({ targetId: l.row.targetId, bidCents: l.next! })), d.how === 'idea' ? BID_REASON.suggested : BID_REASON.change, HELD) : []
    const stopped = sent.filter((s) => s.ok && of.get(s.targetId)?.goesManual && of.get(s.targetId)?.row.auto === 'AUTO').map((s) => s.targetId)
    const held = stopped.length ? await setKeywordModes(stopped.map((targetId) => ({ targetId, mode: 'MANUAL' }))) : {}
    for (const s of sent) {
      const no = held[s.targetId]?.ok === false ? `. The Brain may still change it: ${held[s.targetId]!.words}` : ''
      results[s.targetId] = { ok: s.ok, words: `${sentSaid(s, of.get(s.targetId)!.row.currency)}${no}`, verb: 'sent' }
    }
    if (ebay.length) for (const [id, r] of Object.entries(await sendEbayBids(ebay.map((l) => ({ row: l.row, bidCents: l.next! }))))) results[id] = { ...r, verb: 'sent' }
    setKnown(sent.find((s) => s.known !== undefined)?.known); setSo(sent.filter((s) => s.already).length)
    setWent([
      ...sent.filter((s) => s.ok && !s.already && (s.known === undefined || s.queue)).map((s): Went => ({ id: s.targetId, log: s.actionLogId, queue: s.queue, kept: s.kept, normal: !!s.normal, brain: stopped.includes(s.targetId) && held[s.targetId]?.ok })),
      ...ebay.filter((l) => results[l.row.targetId]?.ok).map((l): Went => ({ id: l.row.targetId, log: null, ebay: l })),
    ])
    setState({ phase: 'done', results }); await onChanged()
  }
  // One press: the bid was read again and is still the one that the button named. Anything else is shown first.
  const [gone, setGone] = useState(false), [isBack, setIsBack] = useState(false)
  useEffect(() => {
    if (!go || gone || state.phase !== 'ready') return
    setGone(true)
    // It came back while the person looked at it: there is nothing to send, and nothing to repair in the form either.
    if (one && !isLowNow(one) && normalBid(one) === to) { setIsBack(true); setState({ phase: 'done', results: { [one.targetId]: { ok: true, words: 'It is back', verb: 'sent' } } }); void onChanged(); return }
    if (!('conflicts' in state && state.conflicts?.length) && !plan.held && plan.send.length === rows.length && rows.every(isLeftLow)) void send()
  }, [go, gone, state, plan]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Stop what still waits, or take back what went; a bid the Brain may set again goes back to the Brain with it. */
  const undo = async (how: 'stopped' | 'back') => {
    if (undoing) return
    setUndoing(true)
    const said: Results = {}, over: string[] = [], late: string[] = [], stops = how === 'stopped' ? await stopAll(went.flatMap((w) => w.queue ?? [])) : null
    // What Nexus had only saved went back with the stop of its press; what did not is asked for by itself.
    const gone = tookBackIn(stops?.values() ?? []), goes = (w: Went) => !(how === 'stopped' && w.queue) && !!w.log && !gone.has(w.log) && (how === 'back' || w.kept || w.normal), backs = await undoChanges(went.flatMap((w) => (goes(w) ? [w.log!] : [])))
    for (const w of went) {
      if (how === 'stopped' && w.queue) {
        const x = stops!.get(w.queue.queueId)!
        said[w.id] = x.ok ? { ok: true, words: x.words, verb: 'stopped' } : { ok: true, words: `On its way. ${x.words}`, verb: 'sent' }
        // Nexus could not decide it: "Stop" stays, it can be pressed again.
        if (!x.again) (x.ok ? over : late).push(w.id)
      } else if (w.log && gone.has(w.log)) { said[w.id] = { ok: true, words: 'Stopped. Nothing was sent', verb: 'stopped' }; over.push(w.id) } else if (goes(w)) {
        const u = backs.get(w.log!)!
        said[w.id] = { ok: u.ok, words: u.ok ? ['Taken back', u.note].filter(Boolean).join('. ') : u.reason ?? 'Not taken back', verb: 'taken back' }
        if (u.ok) over.push(w.id)
      }
    }
    const shop = how === 'back' ? went.flatMap((w) => (w.ebay && w.ebay.now !== null ? [{ row: w.ebay.row, bidCents: w.ebay.now }] : [])) : []
    if (shop.length) for (const [id, x] of Object.entries(await sendEbayBids(shop))) { said[id] = { ok: x.ok, words: x.ok ? 'The old bid is sent to eBay' : x.words, verb: 'taken back' }; if (x.ok) over.push(id) }
    const again = went.filter((w) => w.brain && over.includes(w.id)).map((w) => w.id)
    if (again.length) for (const [id, x] of Object.entries(await setKeywordModes(again.map((targetId) => ({ targetId, mode: 'AUTO' }))))) if (!x.ok) said[id] = { ...said[id]!, words: `${said[id]!.words}. It is still “Only you”: ${x.words}` }
    // What came too late to be stopped can go back now; what was asked to go back is asked once.
    setWent((all) => (how === 'back' ? [] : all.filter((w) => !over.includes(w.id)).map((w) => (late.includes(w.id) ? { ...w, queue: undefined } : w))))
    setUndoing(false); setNoted([...backs.values()].filter((u) => u.ok && u.note).length); setUndone(over.length || late.length || how === 'back' ? how : null); setState((s) => (s.phase === 'done' ? { phase: 'done', results: { ...s.results, ...said } } : s)); await onChanged()
  }

  const done = state.phase === 'done' ? state.results : null, currencies = currenciesOf(rows), mixed = currencies.length > 1, mark = currencies.map(currencySymbol).join('/') || '€', locked = state.phase === 'saving' || !!done, set = (n: Partial<ChangeDraft>) => { if (!locked) setD({ ...d, ...n }) }
  const Icon = ICON[d.how], value = one ? normalBid(one) : null, sameCamp = new Set(rows.map((r) => r.campaign.id)).size === 1, noMoney = mixed && isMoney(d.how), brain = brainSaid(plan.send), hows = rows.every(isEbayRow) ? HOWS.filter((h) => h.value !== 'idea') : HOWS
  const queued = useMemo(() => went.flatMap((w) => w.queue ?? []), [went]), clock = useStopClock(queued), canStop = queued.some((q) => q.stopAt > clock), canBack = went.some((w) => w.log || (w.ebay && w.ebay.now !== null))
  const doneLine = isBack ? BACK_ALREADY : done ? sentLine(Object.values(done), { kept: went.filter((w) => w.kept).length, normal: went.filter((w) => w.normal).length, already: so, undone, left: went.length, queued, now: clock, known, noted }) : undefined
  return (
    <ReviewChangesModal open onClose={onClose} onDone={onClose} size="xl" state={state} title={one ? `Change the bid of “${one.text}”` : `Change ${rows.length} bids`} doneVerb="sent" labels={{ undo: canStop ? 'Stop' : 'Take back', undoing: canStop ? 'Stopping…' : 'Taking back…', note: 'Good to know', what: 'What' }}
      doneLine={doneLine}
      onUndo={!done ? undefined : canStop ? () => void undo('stopped') : canBack ? () => void undo('back') : undefined} undoing={undoing} onRetry={() => void readAgain()}
      summary={done ? undefined : plan.held || !plan.send.length ? 'Nothing goes to the shop before you press Send.' : <>{goesSaid(plan.send)}{brain && ` ${brain}`}</>}
      lead={done ? undefined : <form className="ads-b-form" aria-label="How to change the bid" noValidate onSubmit={(e) => e.preventDefault()}>
        <div className="nds-field-w"><span className="nds-field-lbl" aria-hidden="true">How</span><SegmentedControl size="sm" ariaLabel="How" wrap disabled={locked} value={d.how} onChange={(v) => { if (!locked) setD(nextHow(d, v as ChangeHow)) }} options={hows.map((h) => ({ value: h.value, label: h.say(mark) }))} /></div>
        {d.how === 'idea' ? <p className="ads-sub">The middle of what Amazon says for this keyword. An idea is not a promise: Amazon does not know what you earn.</p> : noMoney ? <p className="ads-sub" role="status">{MIXED_MONEY}.</p> : (
          <div className="vals">
            <Field label={d.how === 'set' ? 'New bid' : 'How much'} error={plan.errors.amount}><Input inputMode="decimal" autoComplete="off" prefix={isMoney(d.how) ? mark : undefined} suffix={isMoney(d.how) ? undefined : '%'} value={d.amount} placeholder={d.how === 'set' ? (value !== null ? (value / 100).toFixed(2) : '0.50') : isMoney(d.how) ? '0.05' : '10'} onChange={(e) => set({ amount: e.target.value })} data-autofocus /></Field>
            {!mixed && <Field label={isDown(d.how) ? 'But not below' : 'But not above'} hint="Empty = no stop" error={plan.errors.limit}><Input inputMode="decimal" autoComplete="off" prefix={mark} value={d.limit} placeholder="No stop" onChange={(e) => set({ limit: e.target.value })} /></Field>}
            <p className="ads-sub"><Icon size={14} aria-hidden /> <span>{d.how === 'set' ? 'Each one gets this bid.' : 'Each one is counted from its own normal bid, also when it is held low now.'} Never under €0.05, never over €1,000.{mixed && ` ${MIXED_LIMIT}.`}</span></p>
          </div>)}
      </form>}
      leadHeld={noMoney ? MIXED_MONEY : plan.held} problems={!done && plan.nothing ? [plan.nothing] : []}
      changes={(done ? plan.lines.filter((l) => l.row.targetId in done) : tableOrder(plan.lines)).map((l): ReviewChange => ({ id: l.row.targetId, where: sameCamp ? l.row.adGroup.name : l.row.campaign.name, what: l.row.text, now: moneyText(nowOf(l), l.row.currency), next: l.next !== null ? money(l.next, l.row.currency) : l.skip ? 'Stays' : '–', note: l.note ?? undefined }))}
      saveLabel={plan.send.length === 1 ? 'Send 1 bid' : `Send ${plan.send.length || ''} bids`.replace('  ', ' ')} onSave={() => void send()} />
  )
}

// ── the other looks ─────────────────────────────────────────────────────────────────────────────────────────────────

const WORD = { AUTO: 'Nexus may', MANUAL: 'Only you' } as const

function Look({ task: t, market, canGoal, onChanged, onClose, onSaid, clearMay }: { task: Exclude<Task, { kind: 'change' }>; market: string | null; canGoal: boolean; onChanged: () => Promise<void>; onClose: () => void; onSaid: (s: Said | null) => void; clearMay: (ids: string[]) => void }) {
  const first = t.kind === 'may' ? t.items[0]!.row : t.row
  const [state, setState] = useState<ReviewState>({ phase: t.kind === 'may' ? 'ready' : 'reading' }), [now, setNow] = useState<{ locked?: boolean; bid?: number; inherited?: InheritedGoal }>({}), [way, setWay] = useState<Way>(null), [undoing, setUndoing] = useState(false), [note, setNote] = useState<ReactNode>(null)
  // A market Nexus only reads: the buttons are held there; a look that opens anyway says why and saves nothing.
  const shut = t.kind === 'may' ? null : first.writeBlock ?? (t.kind === 'goal' ? goalHeld(first, market, canGoal) : null)
  const read = useCallback(async () => {
    if (t.kind === 'may') return
    setState({ phase: 'reading' })
    try {
      if (t.kind === 'lock') { const l = await readCampaignLock(t.row.campaign, t.row.market ?? market); if (!l) throw new Error('The lock of the campaign could not be read again.'); setNow({ locked: l.bidsLocked }); setState({ phase: 'ready' }); return }
      if (t.kind === 'goal') { const w = goalChanges(t.row.goal, t.values).some((c) => c.key === 'targetAcosPct' && t.row.goal?.acosPct == null) ? await readWhy(t.row.targetId).catch(() => null) : null; setNow({ inherited: { targetAcosPct: w?.aimPct ?? null } }); setState({ phase: 'ready' }); return }
      const f = await readOneBid(t.row)
      if (!f) throw new Error('This bid could not be read again.')
      const is = normalBid(f), was = normalBid(t.row)
      setNow({ bid: is ?? undefined }); setState({ phase: 'ready', conflicts: is !== null && was !== null && is !== was ? [{ label: 'The bid', was: money(was, t.row.currency), now: money(is, t.row.currency) }] : [] })
    } catch (e) { setState({ phase: 'failed', error: (e as Error).message }) }
  }, [t, market])
  const started = useRef(false)
  useEffect(() => { if (!started.current) { started.current = true; void read() } }, [read])

  const lines = useMemo((): ReviewChange[] => {
    if (t.kind === 'may') return t.items.map(({ row, next }) => ({ id: row.targetId, where: row.campaign.name, what: row.text, now: WORD[next === 'AUTO' ? 'MANUAL' : 'AUTO'], next: WORD[next], raise: next === 'AUTO', note: row.writeBlock ?? (next === 'MANUAL' && row.owner.kind === 'BRAIN' ? 'The Brain stops for this keyword' : undefined) }))
    if (t.kind === 'lock') return [{ id: t.row.campaign.id, where: t.row.campaign.name, what: 'All bids of the campaign', now: now.locked === undefined ? '…' : now.locked ? 'Locked' : 'Open', next: t.lock ? 'Locked' : 'Open', raise: !t.lock }]
    if (t.kind === 'back') return [{ id: t.row.targetId, where: t.row.campaign.name, what: t.row.text, now: moneyText(now.bid ?? normalBid(t.row), t.row.currency), next: moneyText(t.line.from, t.row.currency), note: `The change was ${relWords(t.line.at)}${isLowNow(t.row) ? '. The bid is held low now: this one waits for the end of the stop' : ''}` }]
    const inh = now.inherited ?? {}
    return goalChanges(t.row.goal, t.values).map((c) => ({ id: c.key, where: t.row.text, what: GOAL_WORD[c.key], now: c.now === null ? 'From the campaign' : goalSaid(c.key, c.now, t.row.currency), next: c.next === null ? 'From the campaign' : goalSaid(c.key, c.next, t.row.currency), raise: goalRaises(c, inh), note: c.key !== 'maxBidCents' && c.now === null && inh[c.key] != null ? `Now ${goalSaid(c.key, inh[c.key]!, t.row.currency)} counts, from the campaign or the product` : undefined }))
  }, [t, now])
  const problems = shut ? [shut] : t.kind === 'lock' && now.locked === t.lock ? [t.lock ? 'Its bids are locked already.' : 'Its bids are not locked.'] : t.kind === 'back' && t.line.from == null ? ['The bid before this change is not known.'] : t.kind === 'goal' && !lines.length ? ['Nothing changed.'] : []

  const end = async (results: Results, words: string, back: Way) => {
    if (Object.values(results).some((r) => !r.ok)) { setWay(() => (Object.values(results).some((r) => r.ok) ? back : null)); setState({ phase: 'done', results }) }
    else { onClose(); onSaid({ tone: 'success', words, ...(back ? { back: async () => { const r = Object.values(await back()), no = r.filter((x) => !x.ok); await onChanged(); return no.length ? { tone: 'warning' as const, words: no.map((x) => x.words).join(' ') } : { tone: 'success' as const, words: 'Taken back. All is as before.' } } } : {}) }) }
    await onChanged()
  }
  const save = async () => {
    setState({ phase: 'saving' })
    if (t.kind === 'may') {
      const items = t.items.filter((i) => !i.row.writeBlock), out = await setKeywordModes(items.map((i) => ({ targetId: i.row.targetId, mode: i.next }))), results: Results = { ...out }, good = items.filter((i) => out[i.row.targetId]?.ok)
      for (const i of t.items) if (i.row.writeBlock) results[i.row.targetId] = { ok: false, words: i.row.writeBlock }
      if (t.fromList) clearMay(good.map((i) => i.row.targetId))
      await end(results, `${good.length === 1 ? `“${good[0]!.row.text}”` : `${good.length} keywords`}: ${good.every((i) => i.next === 'AUTO') ? 'Nexus may set the bid again' : good.every((i) => i.next === 'MANUAL') ? 'only you set the bid now' : 'saved'}.`, async () => setKeywordModes(good.map((i) => ({ targetId: i.row.targetId, mode: i.next === 'AUTO' ? 'MANUAL' : 'AUTO' }))))
    } else if (t.kind === 'lock') {
      const id = t.row.campaign.id, w = await setBidLock(id, t.lock)
      await end({ [id]: { ok: w.ok, words: w.ok ? 'Saved' : w.reason ?? 'Not saved' } }, t.lock ? `All bids of “${t.row.campaign.name}” are locked. You still can change them.` : `The bids of “${t.row.campaign.name}” are open again.`, async () => { const u = await setBidLock(id, !t.lock); return { [id]: { ok: u.ok, words: u.reason ?? '' } } })
    } else if (t.kind === 'back') {
      const id = t.row.targetId, u = t.line.undo.kind === 'undo' ? (await undoChanges([t.line.undo.changeId])).get(t.line.undo.changeId)! : { ok: false, reason: t.line.undo.reason, note: null }
      await end({ [id]: { ok: u.ok, words: u.ok ? 'Taken back' : u.reason ?? 'Not taken back', verb: 'taken back' } }, u.note ? `“${t.row.text}”: ${u.note}.` : isLowNow(t.row) ? `The old bid of “${t.row.text}” is saved. It goes when the stop ends.` : `The old bid of “${t.row.text}” is on its way.`, null)
    } else {
      const todo = goalChanges(t.row.goal, t.values), results: Results = {}, warnings: string[] = [], asked = new Map<string, string>()
      for (const key of GOAL_KEYS) {
        const c = todo.find((x) => x.key === key), body = c && goalBody(t.row, c, market)
        if (!c) continue
        const out = body ? await saveGoalSetting(body) : { ok: false, words: 'The Brain that runs this keyword is not known', warnings: [] }
        results[key] = { ok: out.ok, words: out.words }; warnings.push(...out.warnings)
        if (out.approvalId) asked.set(key, out.approvalId)
      }
      const good = todo.filter((c) => results[c.key]?.ok)
      if (warnings.length) setNote([...new Set(warnings)].join(' '))
      await end(results, [`The goal of “${t.row.text}” is saved in ${BRAIN_SECONDS} seconds. The Brain follows it from its next look, in 15 minutes.`, ...new Set(warnings)].join(' '), async () => {
        const back: Results = {}
        for (const c of good) {
          // Not run yet: it is stopped. Else the value of before is set again.
          const id = asked.get(c.key)
          if (id && await withdrawApproval(id)) { back[c.key] = { ok: true, words: 'Taken back' }; continue }
          const body = goalBody(t.row, { key: c.key, next: c.now }, market), out = body ? await saveGoalSetting(body) : { ok: false, words: 'Not taken back' }; back[c.key] = { ok: out.ok, words: out.words } }
        return back
      })
    }
  }
  const undo = async () => { if (!way || undoing) return; setUndoing(true); const r = await way(); setUndoing(false); setWay(null); setState((s) => (s.phase === 'done' ? { phase: 'done', results: afterBack(s.results, r) } : s)); await onChanged() }
  const n = lines.length
  return (
    <ReviewChangesModal open onClose={onClose} onDone={onClose} changes={lines} state={state} doneLine={state.phase === 'done' ? linesStand(lines, state.results) : undefined} problems={problems} onSave={() => void save()} onRetry={() => void read()} onUndo={way ? () => void undo() : undefined} undoing={undoing} labels={{ undo: 'Take back' }}
      title={t.kind === 'back' ? 'Take back 1 change' : t.kind === 'lock' ? (t.lock ? 'Lock all bids of this campaign?' : 'Open all bids of this campaign?') : t.kind === 'goal' ? `The goal of “${t.row.text}”` : undefined}
      summary={state.phase === 'done' ? note : t.kind === 'back' ? (isLowNow(t.row) ? '1 bid is saved now and goes to Amazon when the stop ends.' : '1 bid goes to Amazon now.') : t.kind === 'lock' ? (t.lock ? 'No rule, plan or Brain changes them. “Min bid” hours and a stop still work, then your old bid comes back. You still can change them. Nothing goes to Amazon now.' : 'Rules, plans and the Brain may change them again. Nothing goes to Amazon now.') : t.kind === 'goal' ? `Saved in Nexus ${BRAIN_SECONDS} seconds after you press. The Brain follows it from its next look, in 15 minutes, and never bids over the highest bid. Nothing goes to Amazon now.` : 'Saved in Nexus. Nothing goes to the shop now.'}
      saveLabel={t.kind === 'back' ? 'Take back 1' : t.kind === 'lock' ? (t.lock ? 'Lock them' : 'Open them') : `Save ${n}`} doneVerb={t.kind === 'back' ? 'taken back' : 'saved'}
      ackLabel={t.kind === 'goal' ? 'I understand: the Brain may spend more on this keyword.' : t.kind === 'lock' ? 'I understand: Nexus may change these bids again.' : n === 1 ? 'I understand: Nexus may change this bid again.' : 'I understand: Nexus may change these bids again.'} />
  )
}
const goalSaid: typeof goalValueWords = (...a) => plainText(goalValueWords(...a))
export const GOAL_WORD = { targetAcosPct: 'ACoS', maxBidCents: 'Highest bid', tosTargetPct: GOAL_LABEL.tosTargetPct } as const
