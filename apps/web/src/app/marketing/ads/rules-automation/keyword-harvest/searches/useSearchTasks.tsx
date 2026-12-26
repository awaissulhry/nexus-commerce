'use client'

/**
 * Everything the view Searches changes: harvest, yes, no, skip, take back. A press shows its state in the row at once and one
 * line above the list says what went, how long it can be stopped, and what did not go with the reason. The row keeps its place
 * until another list is opened, so nothing jumps under the hand.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { StepUpModal } from '@/design-system/patterns'
import { stopAll } from '../../../_parts/press'
import { useStopClock } from '../../../_parts/stopChange'
import { secondsLeft, stopSays } from '../../../_parts/stopTime'
import { emitAdsChange } from '../../_shared/adsBus'
import { decideWaiting } from '../_shared/harvestApi'
import type { SkipDays } from '../_shared/types'
import { answered, askAgain, decideRows, harvestNow, skipAsBefore, skipRows, stopOne, undoRows, unskipRows, type Answer, type RowSaid, type Stop } from './harvestCalls'
import { afterAnswer, linesNow, type Newer } from '../../../_shared/waitingList'
import { nameOf, NOW, plural, questions, rowNow, searches, SKIPS, type Row } from './searchModel'

export type Kind = 'harvest' | 'yes' | 'no' | 'keep' | 'undo' | 'skip' | 'unskip' | 'bid'
/** What just happened to a row; it covers the row's own state until another list is opened. */
export interface Act { kind: Kind; row: Row; words: string; busy?: boolean; stopAt?: number; /** Only this row hangs on it: its button may stop it. */ stop?: Stop; /** Puts it back when nothing went to the shop. */ back?: boolean }
export interface News { tone: 'success' | 'warning'; words: string; no: string[]; queued: Stop[]; back?: { label: string; run: () => Promise<Record<string, RowSaid>>; done: string } }

const WORDS: Record<Kind, { busy: string; row: string; said: (n: number, name: string) => string }> = {
  harvest: { busy: 'Sending…', row: 'On its way', said: (n, x) => (n === 1 ? `${x} is on its way to Amazon.` : `${searches(n)} are on their way to Amazon.`) },
  yes: { busy: 'Sending…', row: 'On its way', said: (n, x) => (n === 1 ? `Yes: ${x} is on its way to Amazon.` : `Yes to ${searches(n)}: they are on their way to Amazon.`) },
  no: { busy: 'Saving…', row: 'Your no is saved', said: (n, x) => (n === 1 ? `No to ${x}, saved. Nothing goes to the shop.` : `No to ${searches(n)}, saved. Nothing goes to the shop.`) },
  keep: { busy: 'Saving…', row: 'You keep it', said: (n, x) => (n === 1 ? `${x} stays as it is.` : `${searches(n)} stay as they are.`) },
  undo: { busy: 'Sending…', row: 'It goes back', said: (n, x) => (n === 1 ? `${x} goes back: its keyword stops and its blocks open.` : `${plural(n, 'harvest')} go back: the keywords stop and their blocks open.`) },
  skip: { busy: 'Saving…', row: 'Skipped', said: (n, x) => (n === 1 ? `${x} is skipped.` : `${searches(n)} are skipped.`) },
  unskip: { busy: 'Saving…', row: 'Back in the list', said: (n, x) => (n === 1 ? `${x} is back in the list.` : `${searches(n)} are back in the list.`) },
  bid: { busy: 'Sending…', row: 'New bid', said: (_, x) => `The new bid of ${x} is on its way.` },
}
export const actWords = (kind: Kind, days?: SkipDays): string => (kind === 'skip' && days !== undefined ? (days === null ? 'Skipped for good' : `Skipped, ${days} days`) : WORDS[kind].row)

/** "3 refused: …", one reason once. */
const refusals = (rows: readonly Row[], said: Readonly<Record<string, RowSaid>>): string[] => {
  const by = new Map<string, string[]>()
  for (const r of rows) { const s = said[r.id]; if (s && !s.ok) by.set(s.words, [...(by.get(s.words) ?? []), nameOf(r.c)]) }
  return [...by].map(([why, names]) => `${names.length > 2 ? `${names.length} searches` : names.map((n) => `“${n}”`).join(' and ')}: ${why}`)
}

export function useSearchTasks({ after, onLook }: {
  /** Read the rows again. */
  after: () => Promise<unknown>
  /** It cannot go without a look: a new campaign, a limit of your own. */
  onLook: (rows: Row[]) => void
}) {
  const [acts, setActs] = useState<Readonly<Record<string, Act>>>({}), [news, setNews] = useState<News | null>(null), [busy, setBusy] = useState(false), [stopping, setStopping] = useState(false)
  const [code, setCode] = useState<{ ids: string[]; rows: Row[]; kind: Kind; busy: boolean; error: string | null } | null>(null)
  const now = useStopClock(news?.queued ?? []), latest = useRef(after); latest.current = after
  // What moved since the page was read stands in the list as the answer says it is, until the list is read again.
  const [newer, setNewer] = useState<Newer<Row>>({}), rowsOf = useCallback((read: readonly Row[]) => linesNow(read, newer, NOW), [newer])
  const renew = useCallback((rows: readonly Row[], changed: Answer['changed']) => { const n = afterAnswer(rows, (r) => rowNow(r, changed)).newer; if (Object.keys(n).length) setNewer((s) => ({ ...s, ...n })) }, [])

  const put = (rows: readonly Row[], of: (r: Row) => Act | null) => setActs((a) => { const n = { ...a }; for (const r of rows) { const x = of(r); if (x) n[r.id] = x; else delete n[r.id] } return n })
  const changed = useCallback(async () => { emitAdsChange('ads.suggestion.changed'); await latest.current() }, [])
  const clear = useCallback(() => { setActs({}); setNews(null) }, [])
  /** Copies searches, one on a line, and says it; the browser may refuse it. */
  const copy = useCallback(async (terms: readonly string[]) => {
    const ok = await (navigator.clipboard?.writeText(terms.join('\n')) ?? Promise.reject(new Error('none'))).then(() => true, () => false)
const said: News = { tone: ok ? 'success' : 'warning', words: ok ? `${terms.length === 1 ? `“${terms[0]}” is` : `${terms.length} searches are`} copied.` : 'Not copied.', no: ok ? [] : ['Your browser does not allow it here.'], queued: [] }
    // A line with a "Stop" that still works is never taken away.
    setNews((n) => (n?.queued.some((q) => q.stopAt > Date.now()) ? n : said))
  }, [])

  /** The answer of a request, in the rows and in the line above them. */
  const tell = useCallback(async (kind: Kind, rows: readonly Row[], out: Answer, more: { word?: string; back?: News['back'] } = {}) => {
    const good = rows.filter((r) => out.rows[r.id]?.ok), stopOf = new Map(out.queued.flatMap((q) => q.rows.map((id) => [id, q] as const)))
    put(rows, (r) => { if (!out.rows[r.id]?.ok) return null; const q = stopOf.get(r.id); return { kind, row: r, words: more.word ?? WORDS[kind].row, ...(q ? { stopAt: q.stopAt, ...(q.rows.length === 1 ? { stop: q } : {}) } : {}), ...(more.back ? { back: true } : {}) } })
    const no = refusals(rows, out.rows)
    setNews({ tone: no.length ? 'warning' : 'success', words: good.length && out.known ? 'Nexus got it, and nothing was sent twice. The list shows what waits.' : good.length ? WORDS[kind].said(good.length, `“${nameOf(good[0]!.c)}”`) : '', no, queued: out.queued, ...(good.length && more.back ? { back: more.back } : {}) })
    if (out.codes.length) setCode({ ids: out.codes, rows: [...rows], kind, busy: false, error: null })
    await changed()
  }, [changed])

  const run = useCallback(async (kind: Kind, rows: readonly Row[], send: () => Promise<Answer | 'look'>, more?: Parameters<typeof tell>[3]) => {
    if (!rows.length) return
    setNews(null); setBusy(true); put(rows, (r) => ({ kind, row: r, words: WORDS[kind].busy, busy: true }))
    const out = await send()
    setBusy(false)
    if (out === 'look') { put(rows, () => null); onLook([...rows]); return }
    renew(rows, out.changed)
    await tell(kind, rows, out, more)
  }, [onLook, tell, renew])
  const quiet = (rows: Record<string, RowSaid>): Answer => ({ rows, queued: [], codes: [] })

  /** Stops what still waits: all of the line, or what hangs on one row. */
  const stop = useCallback(async (list: readonly Stop[]) => {
    if (stopping || !list.length) return
    setStopping(true)
    const stops = await stopAll(list, stopOne), said = list.map((q) => ({ q, out: stops.get(q.queueId)! })), good = said.filter((x) => x.out.ok), late = said.filter((x) => !x.out.ok), ids = new Set(good.flatMap((x) => x.q.rows))
    setStopping(false)
    setActs((a) => Object.fromEntries(Object.entries(a).filter(([id]) => !ids.has(id))))
    setNews((n) => { const rest = (n?.queued ?? []).filter((q) => !list.includes(q) || !!stops.get(q.queueId)?.again); return { tone: late.length ? 'warning' : 'success', words: good.length ? `${ids.size > 1 ? `${ids.size} stopped` : 'Stopped'}: nothing was sent.` : '', no: [...new Set(late.map((x) => (x.out.again ? x.out.words : `${x.out.words.replace(/\.$/, '')}. You can take it back under “Harvested”.`)))], queued: rest } })
    await changed()
  }, [stopping, changed])

  const undoSaid = async (rows: readonly Row[], back: NonNullable<News['back']>) => {
    setBusy(true)
    const out = await back.run(), no = refusals(rows, out)
    setBusy(false); setActs((a) => Object.fromEntries(Object.entries(a).filter(([id]) => !out[id]?.ok))); setNews({ tone: no.length ? 'warning' : 'success', words: Object.values(out).some((x) => x.ok) ? back.done : '', no, queued: [] })
    await changed()
  }

  const harvest = (rows: readonly Row[]) => run('harvest', rows, () => harvestNow(rows))
  const decide = (rows: readonly Row[], yes: boolean) => {
    const open = rows.filter((r) => r.c.waiting?.kind === 'rule-ask')
    return run(yes ? 'yes' : 'no', rows, () => decideRows(rows, yes), !yes && open.length === rows.length ? { back: { label: 'Take back', run: () => askAgain(rows), done: rows.length === 1 ? 'Taken back: it waits for you again.' : 'Taken back: they wait for you again.' } } : undefined)
  }
  /** A question about a harvest that goes back: keep it, or let it go back. */
  const keep = (rows: readonly Row[]) => run('keep', rows, () => decideRows(rows, false))
  const goBack = (rows: readonly Row[]) => run('undo', rows, async () => {
    const asked = rows.filter((r) => questions([r]).length), own = rows.filter((r) => !asked.includes(r)), out: Answer = { rows: {}, queued: [], codes: [] }
    for (const a of [asked.length ? await decideRows(asked, true) : null, own.length ? await undoRows(own) : null]) if (a) { Object.assign(out.rows, a.rows); out.queued.push(...a.queued); out.codes.push(...a.codes) }
    return out
  })
  const skip = (rows: readonly Row[], days: SkipDays) => run('skip', rows, async () => quiet(await skipRows(rows, days)), { word: actWords('skip', days), back: { label: 'Take back', run: () => unskipRows(rows), done: rows.length === 1 ? 'Taken back: it is in the list again.' : 'Taken back: they are in the list again.' } })
  const unskip = (rows: readonly Row[]) => run('unskip', rows, async () => quiet(await unskipRows(rows)), { back: { label: 'Take back', run: () => skipAsBefore(rows), done: rows.length === 1 ? 'Taken back: it is skipped again.' : 'Taken back: they are skipped again.' } })

  // ── the code of an authenticator app, when the server asks for one ──
  const submitCode = async (text: string) => {
    if (!code) return
    setCode({ ...code, busy: true, error: null })
    const id = code.ids[0]!, out = await decideWaiting([{ approvalId: id, decide: 'approve', code: text }]), r = out.ok ? out.data.results[0] : null
    if (!r?.ok) { setCode({ ...code, busy: false, error: out.ok ? r?.error ?? 'Not approved' : out.words }); return }
    const mine = questions(code.rows).includes(id) ? code.rows.filter((x) => x.c.waiting?.approvalId === id) : code.rows, rest = code.ids.slice(1), a = answered(r, true)
    setCode(rest.length ? { ...code, ids: rest, busy: false, error: null } : null)
    await tell(code.kind, mine, { rows: Object.fromEntries(mine.map((x) => [x.id, a.said])), queued: a.queued.map((q) => ({ ...q, rows: mine.map((x) => x.id) })), codes: [] })
  }
  const node: ReactNode = code && <StepUpModal open title="The code of your authenticator app" sentence="The server asks for it before this goes to Amazon." confirmLabel="Send" busy={code.busy} error={code.error} onSubmit={(c) => void submitCode(c)} onClose={() => setCode(null)} />

  const can = (news?.queued ?? []).filter((q) => q.stopAt > now), went = Object.keys(acts).length
  /** "You can stop them for 14 seconds." */
  const time = can.length ? stopSays(new Set(can.flatMap((q) => q.rows)).size, secondsLeft(Math.max(...can.map((q) => q.stopAt)), now), new Set((news?.queued ?? []).flatMap((q) => q.rows)).size) : null
  return useMemo(() => ({ acts, news, time, now, can, busy, stopping, node, clear, copy, harvest, decide, keep, goBack, skip, unskip, stop, tell, run, undoSaid, rowsOf, renew, dropNews: () => setNews(null), went, SKIPS }), [acts, news, time, now, busy, stopping, code, rowsOf]) // eslint-disable-line react-hooks/exhaustive-deps
}
export type SearchTasks = ReturnType<typeof useSearchTasks>
