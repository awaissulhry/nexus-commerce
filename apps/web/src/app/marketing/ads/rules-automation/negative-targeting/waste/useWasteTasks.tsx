'use client'

/**
 * Everything the page Negative targeting changes: stop, take back, yes, no, keep safe, skip, block a word. A press shows in the
 * row at once and in one line above the list, with the seconds in which it can be stopped (`_searches/useActs.ts`). Many rows
 * are one request, so they are one press and one stop.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StepUpModal } from '@/design-system/patterns'
import { emitAdsChange } from '../../_shared/adsBus'
import { answered } from '../../_searches/requests'
import { useActs, type ActOf, type ActWords, type Answer, type Back, type RowSaid } from '../../_searches/useActs'
import { plural, searches } from '../../_searches/words'
import { stopAtOf } from '../../../_parts/stopTime'
import type { WordRow } from '../words/wordsTypes'
import { setState, watchFollowUp } from './followUp'
import { isCard, nameOf, questions, stopItem, unblockItem, type Row } from './rows'
import { isSkip } from './history'
import type { HistoryItem, WasteItem } from './wasteTypes'
import type { StoppedItem } from './stopped'
import { decide, followUp, runNow, stopOne, type SkipSpan } from './wasteApi'
import { askAgain, decideRows, refusedSaid, reopen, sendLook, sendNow, skipIds, takeBackLine, unskipIds, type Look, type Sending } from './wasteCalls'

/** A word that costs money in many searches. */
export interface WordItem { id: string; v: WordRow; /** Why Nexus may not change this market. */ block: string | null }
/** What a press can be about: a row of Wasting, of Stopped, or of Words. */
export type Any = Row | StoppedItem | WordItem
export const nameOfAny = (r: Any): string => ('w' in r ? nameOf(r.w) : 's' in r ? nameOf(r.s) : r.v.word)

export type Kind = 'stop' | 'yes' | 'no' | 'free' | 'unblock' | 'clean' | 'on' | 'loose' | 'keep' | 'safe' | 'skip' | 'unskip' | 'word' | 'back'
export type Act = ActOf<Any, Kind>
const way = (one: string, many: string) => (n: number, x: string) => (n === 1 ? `${x} ${one}` : `${n.toLocaleString('en-GB')} ${many}`)
const WORDS: Record<Kind, ActWords> = {
  stop: { busy: 'Sending…', row: 'On its way', said: way('stops: it is on its way to Amazon.', 'stop: they are on their way to Amazon.') },
  yes: { busy: 'Sending…', row: 'On its way', said: (n, x) => (n === 1 ? `Yes: ${x} is on its way to Amazon.` : `Yes to ${n}: they are on their way to Amazon.`) },
  no: { busy: 'Saving…', row: 'Your no is saved', said: (n, x) => (n === 1 ? `No to ${x}, saved. Nothing goes to the shop.` : `No to ${n}, saved. Nothing goes to the shop.`) },
  free: { busy: 'Sending…', row: 'Two steps', said: (n, x) => `First the protection goes, then ${n === 1 ? `${x} stops` : `${searches(n)} stop`}. Nexus does both, also when you leave this page.` },
  unblock: { busy: 'Sending…', row: 'It opens again', said: way('opens again: its block goes.', 'open again: their blocks go.') },
  clean: { busy: 'Saving…', row: 'Gone from Nexus', said: way('is gone from the list. Amazon never had it.', 'are gone from the list. Amazon never had them.') },
  on: { busy: 'Sending…', row: 'It goes on again', said: way('goes on again.', 'go on again.') },
  loose: { busy: 'Saving…', row: 'Rules may again', said: way('is still paused, and rules may switch it on again.', 'are still paused, and rules may switch them on again.') },
  keep: { busy: 'Saving…', row: 'Kept paused', said: way('is kept paused.', 'are kept paused.') },
  safe: { busy: 'Saving…', row: 'Kept safe, 30 days', said: way('stays safe, and out of this list for 30 days.', 'stay safe, and out of this list for 30 days.') },
  skip: { busy: 'Saving…', row: 'Skipped', said: way('is skipped.', 'are skipped.') },
  unskip: { busy: 'Saving…', row: 'Back in the list', said: way('is back in the list.', 'are back in the list.') },
  back: { busy: 'Taking back…', row: 'Taken back', said: way('goes back to what it was.', 'go back to what they were.') },
  word: { busy: 'Sending…', row: 'On its way', said: (n, x) => (n === 1 ? `The word ${x} is on its way to Amazon.` : `${plural(n, 'word')} are on their way to Amazon.`) },
}
export const actWords = (kind: Kind, days?: SkipSpan): string => (kind === 'skip' && days ? `Skipped, ${days} days` : WORDS[kind].row)

export function useWasteTasks({ after, onLook, late }: {
  /** Read the rows again. */
  after: () => Promise<unknown>
  /** It cannot go without a look: it would also stop something that sold. */
  onLook: (list: Any[]) => void
  /** Where a change that went can be taken back. */
  late: string
}) {
  const [code, setCode] = useState<{ ids: string[]; rows: Any[]; kind: Kind; busy: boolean; error: string | null } | null>(null)
  const a = useActs<Any, Kind>({
    words: WORDS, nameOf: nameOfAny, many: (n) => `${n.toLocaleString('en-GB')} rows`, stopOne, late,
    after: async () => { emitAdsChange('ads.suggestion.changed'); await after() }, onCodes: (ids, rows, kind) => setCode({ ids, rows, kind, busy: false, error: null }),
  }), { acts, news, time, now, can, busy, stopping, clear, copy, stop, tell, undoSaid, dropNews, went } = a
  const run = async (kind: Kind, rows: readonly Any[], send: () => Promise<Answer | 'look'>, more?: { word?: string; back?: Back }) => { const out = await a.run(kind, rows, send, more); if (out === 'look') onLook([...rows]); return out }
  const quiet = (rows: Record<string, RowSaid>): Answer => ({ rows, queued: [], codes: [] })

  // ── both steps of a protection that goes ──
  const alive = useRef(true), watched = useRef(new Set<string>()), stopped = useRef(new Set<string>())
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const watch = useCallback(async (removal: string, stopAt: number, rows: Any[]) => {
    if (watched.current.has(removal)) return
    watched.current.add(removal)
    const id = `follow:${removal}`, end = await watchFollowUp(removal, stopAt, {
      runNow, look: (x) => followUp(x, 'run'), sleep: (ms) => new Promise((done) => window.setTimeout(done, ms)), now: Date.now, over: () => !alive.current || stopped.current.has(id),
      asked: (v) => { const at = stopAtOf(v.changeSet?.executeAfter); void tell('stop', rows, { rows: Object.fromEntries(rows.map((r) => { const x = v.results.find((y) => y.rowId === r.id); return [r.id, x?.sent ? { ok: true, words: 'On its way' } : { ok: false, words: x?.why ? refusedSaid({ code: '', label: x.why }) : 'Not stopped' }] })), queued: at ? [{ queueId: id, stopAt: at, rows: rows.map((r) => r.id) }] : [], codes: [] }) },
    })
    if (!alive.current || end.kind === 'stopped') return
    if (end.kind === 'done' && (end.view.status !== 'SENT' || setState(end.view) === 'dead')) await tell('stop', rows, quiet(Object.fromEntries(rows.map((r) => [r.id, { ok: false, words: `The protection is gone, but the block was not made: ${refusedSaid({ code: '', label: end.view.why ?? end.view.results.find((y) => y.rowId === r.id)?.why ?? 'it did not run' })}` }]))))
    else await after()
  }, [tell, after])
  useEffect(() => { for (const q of news?.queued ?? []) if (q.queueId.startsWith('follow:') && !watched.current.has(q.queueId.slice(7))) void watch(q.queueId.slice(7), q.stopAt, q.rows.flatMap((id) => acts[id]?.row ?? [])) }, [news, acts, watch])
  const stopIt: typeof stop = async (list) => { for (const q of list) stopped.current.add(q.queueId); await stop(list) }

  /** Sends without a window; "look" opens the window when a search that sold would stop too. */
  const sendOne = (kind: Kind, rows: readonly Any[], list: Sending[], more?: { word?: string; back?: Back; always?: boolean }) => run(kind, rows, () => sendNow(list, more?.always), more)
  /** What a window looked at already. */
  const sendSeen = async (kind: Kind, rows: readonly Any[], look: Look, more?: { word?: string }): Promise<{ moved: boolean; answer: Answer }> => {
    let moved = false, answer: Answer = quiet({})
    const { out, answer: said } = await sendLook(look)
    moved = !out.ok && out.status === 409; answer = said
    if (!moved) await tell(kind, rows, answer, more)
    return { moved, answer }
  }
  const decideFor = (rows: readonly Row[], yes: boolean) => run(yes ? 'yes' : 'no', rows, () => decideRows(rows, yes), !yes && rows.every((r) => isCard(r.w)) ? { back: { label: 'Take back', run: () => askAgain(rows), done: rows.length === 1 ? 'Taken back: it waits for you again.' : 'Taken back: they wait for you again.' } } : undefined)
  /** One press on a row: as Nexus says. `always`: it was looked at, or it is only a pause that comes back. */
  const stopRows = (rows: readonly Row[], always = false) => sendOne('stop', rows, rows.map((r) => ({ id: r.id, items: [stopItem(r.w)] })), { always })
  /** Takes the block away that does harm. */
  const unblockFor = (r: Row) => { const item = unblockItem(r.w); return item ? sendOne('unblock', [r], [{ id: r.id, items: [item] }]) : Promise.resolve(null) }
  /** The stops of the view Stopped that end, or change, without a window. */
  const stoppedDo = (kind: Kind, rows: readonly StoppedItem[], item: (r: StoppedItem) => WasteItem) => sendOne(kind, rows, rows.map((r) => ({ id: r.id, items: [item(r)] })), { always: true })
  const skip = (rows: readonly Row[], days: SkipSpan, safe = false) => run(safe ? 'safe' : 'skip', rows, async () => quiet(await skipIds(rows.map((r) => r.id), days, safe)), { ...(safe ? {} : { word: actWords('skip', days) }), back: { label: 'Take back', run: async () => (await unskipIds(rows.map((r) => r.id))).rows, done: rows.length === 1 ? 'Taken back: it is in the list again.' : 'Taken back: they are in the list again.' } })
  const unskip = (rows: readonly Row[]) => { let ended: string[] = []; const ids = rows.map((r) => r.id); return run('unskip', rows, async () => { const o = await unskipIds(ids); ended = o.reopen; return quiet(o.rows) }, { back: { label: 'Take back', run: () => reopen(ids, ended), done: rows.length === 1 ? 'Taken back: it is skipped again.' : 'Taken back: they are skipped again.' } }) }

  /** One line of a history goes back: a skip ends, a change is turned round. */
  const backLine = (row: Any, it: HistoryItem) => run('back', [row], async () => { const one = isSkip(it) ? (await unskipIds([it.rowId!])).rows[it.rowId!] : await takeBackLine(it); return quiet({ [row.id]: one ?? { ok: false, words: 'No answer' } }) })

  // ── the code of an authenticator app, when the server asks for one ──
  const submitCode = async (text: string) => {
    if (!code) return
    setCode({ ...code, busy: true, error: null })
    const id = code.ids[0]!, out = await decide([{ approvalId: id, decide: 'approve', code: text }]), r = out.ok ? out.data.results[0] : null
    if (!r?.ok) { setCode({ ...code, busy: false, error: out.ok ? r?.error ?? 'Not approved' : out.words }); return }
    const asked = code.rows.filter((x): x is Row => 'w' in x), mine = questions(asked).includes(id) ? asked.filter((x) => x.w.waiting?.approvalId === id) : code.rows, rest = code.ids.slice(1), o = answered(r, true)
    setCode(rest.length ? { ...code, ids: rest, busy: false, error: null } : null)
    await tell(code.kind, mine, { rows: Object.fromEntries(mine.map((x) => [x.id, o.said])), queued: o.queued.map((q) => ({ ...q, rows: mine.map((x) => x.id) })), codes: [] })
  }
  const node: ReactNode = code && <StepUpModal open title="The code of your authenticator app" sentence="The server asks for it before this goes to Amazon." confirmLabel="Send" busy={code.busy} error={code.error} onSubmit={(c) => void submitCode(c)} onClose={() => setCode(null)} />

  return useMemo(() => ({ acts, news, time, now, can, busy, stopping, node, clear, copy, stop: stopIt, tell, run, send: sendOne, sendSeen, stopRows, unblockFor, stoppedDo, decide: decideFor, skip, unskip, backLine, lineBack: takeBackLine, undoSaid, dropNews, went }), [acts, news, time, now, busy, stopping, code]) // eslint-disable-line react-hooks/exhaustive-deps
}
export type WasteTasks = ReturnType<typeof useWasteTasks>
