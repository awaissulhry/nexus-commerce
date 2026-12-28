'use client'

/**
 * The questions of Nexus and what a person says to them. Five reads, each on its own (`today/questions?from=`); the answers
 * (`send.ts`); and what became of each. A question that was answered here stays in its place with its answer until `settle`,
 * so nothing jumps away under a hand.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ADS_TODAY_FROM, type AdsTodayAsk, type AdsTodayAsks, type AdsTodayFrom, type AdsTodayView } from '@nexus/shared/ads-today'
import { getBackendUrl } from '@/lib/backend-url'
import { keywordWords } from '../campaigns/_manager/levels'
import { useRead, type Read } from '../campaigns/_manager/read'
import { newPress, stopAll } from '../_parts/press'
import { useStopClock } from '../_parts/stopChange'
import type { Queued } from '../_parts/stopTime'
import { emitAdsChange, useAdsSync } from '../rules-automation/_shared/adsBus'
import { useCursorBaseline, useCursorPoll } from '../rules-automation/_shared/useCursorPoll'
import { plainWords } from '../_shared/serverWords'
import { alsoQuiet, once } from './ask'
import { afterAnswer, keeper, linesNow } from '../_shared/waitingList'
import { answer, HOW, sayYes, type AskLine, type Say, type Told } from './send'

export interface PlaceAsked { on: boolean; markets: string[] | null }
export type Busy = 'yes' | 'no' | 'quiet' | 'again' | 'wake' | 'done' | 'stop'
/** The last answer to many of them at once, for the bar under the list. */
export interface Big { say: 'yes' | 'no' | 'quiet'; ids: string[] }
export type Waits = Queued & { id: string }
/** The numbers of the answers, for this page and for the page of the AI goals. */
const numbers = keeper<AskLine>()
/** The four aims of an automatic campaign have code names at Amazon; here they stand in words. */
const inWords = (a: AskLine): AskLine => { const name = keywordWords(a.name); return name === a.name ? a : { ...a, name } }
type Cursor = { pending: number; fp: string }
/** Only the lists of what is over have an end of 30 days, and only they can go past it. */
export const questionsPath = (from: AdsTodayFrom, view: AdsTodayView, older: boolean): string => `/advertising/today/questions?from=${from}&view=${view}${older && ['you', 'no', 'old'].includes(view) ? '&older=1' : ''}`

export function useQuestions({ ready, view, older = false, amazon, ebay, test, paused, only }: { /** Also what is older than 30 days (the lists of what is over). */ older?: boolean; /** Only these reads: a page about goals asks for no ideas. */ only?: readonly AdsTodayFrom[]; ready: boolean; /** Test mode: nothing goes to Amazon. */ test: boolean; view: AdsTodayView; amazon: PlaceAsked; ebay: PlaceAsked; /** A window is open: nothing is read under it. */ paused: boolean }) {
  const path = (from: AdsTodayFrom, on: boolean) => (ready && on && (!only || only.includes(from)) ? questionsPath(from, view, older) : null), strict = { strict: true }
  const rule = useRead<AdsTodayAsks>(path('rule', amazon.on), strict), goal = useRead<AdsTodayAsks>(path('goal', amazon.on), strict), idea = useRead<AdsTodayAsks>(path('idea', amazon.on && view !== 'old'), strict), fromEbay = useRead<AdsTodayAsks>(path('ebay', ebay.on), strict), asked = useRead<AdsTodayAsks>(path('asked', view === 'waiting'), strict)
  const reads = useMemo((): Record<AdsTodayFrom, Read<AdsTodayAsks>> => ({ rule, goal, idea, ebay: fromEbay, asked }), [rule, goal, idea, fromEbay, asked]), latest = useRef(reads); latest.current = reads
  const again = useCallback(() => { for (const f of ADS_TODAY_FROM) latest.current[f].again() }, [])
  const parts = ADS_TODAY_FROM.map((from) => ({ from, ...reads[from] })), reading = parts.filter((p) => p.waiting && !p.data), broken = parts.filter((p) => p.error && !p.data)

  const [told, setTold] = useState<ReadonlyMap<string, Told>>(new Map()), [kept, setKept] = useState<ReadonlyMap<string, AdsTodayAsk>>(new Map()), [busy, setBusy] = useState<Busy | null>(null), [big, setBig] = useState<Big | null>(null), [newer, setNewer] = useState(numbers.now)
  /** What was answered well leaves the list; what was refused stays, and may be answered again. */
  const settle = useCallback(() => { setTold(new Map()); setKept(new Map()); setBig(null) }, [])

  const markets = [amazon.on, ebay.on, amazon.markets?.join(), ebay.markets?.join()].join('|')
  const { lines, twins } = useMemo(() => {
    const here = (a: AdsTodayAsk) => { const w = a.channel === 'ebay' ? ebay : amazon; return w.on && (a.market === null || !w.markets || w.markets.includes(a.market)) }
    const read = linesNow(ADS_TODAY_FROM.flatMap((f) => (reads[f].data?.items ?? []).map((a): AskLine => ({ ...a, read: a }))), newer, HOW).map(inWords), ids = new Set(read.map((a) => a.id))
    return once([...read, ...[...kept.values()].filter((a) => !ids.has(a.id))].filter(here))
  }, [reads, kept, newer, markets]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── somebody else, or a rule, changed the list: it waits for "Show them" ──
  const [round, setRound] = useState(0), ownAt = useRef(0), url = `${getBackendUrl()}/api/advertising/suggestions/cursor`, baseline = useCursorBaseline<Cursor>(url, {}, round), poll = useCursorPoll<Cursor>({ url, params: {}, baseline, enabled: view === 'waiting' && amazon.on && !busy && !paused })
  const news = poll.stale ? { more: baseline && poll.cursor ? Math.max(0, poll.cursor.pending - baseline.pending) : 0 } : null
  const mine = useCallback(() => { ownAt.current = Date.now(); emitAdsChange('ads.suggestion.changed'); setRound((n) => n + 1) }, [])
  useAdsSync(['ads.suggestion.changed', 'ads.rule.changed'], () => { if (Date.now() - ownAt.current > 1500) { again(); setRound((n) => n + 1) } }, !!busy || paused)
  const lookAgain = useCallback(() => { settle(); again(); setRound((n) => n + 1) }, [again, settle])

  // ── the answers ──
  const put = (asks: readonly AdsTodayAsk[], tell: ReadonlyMap<string, Told>) => { setKept((k) => new Map([...k, ...asks.map((a) => [a.id, a] as const)])); setTold((t) => new Map([...t, ...tell])) }
  /** The ideas about the same things: the same answer holds for them. */
  const behind = (asks: readonly AdsTodayAsk[], tell: ReadonlyMap<string, Told>) => asks.filter((a) => tell.get(a.id)?.ok).flatMap((a) => twins.get(a.id) ?? [])
  const yes = async (asks: readonly AdsTodayAsk[], own: (a: AdsTodayAsk) => number | null, many = false) => {
    setBusy('yes')
    const tell = await sayYes(asks, own, newPress(), test), also = behind(asks, tell)
    // What moved stays in its place with its new numbers. Another question where one stood: the list is read again.
    const after = afterAnswer(asks, (a) => tell.get(a.id)?.fresh ?? null)
    if (after.moved.length) setNewer(numbers.add(after.newer))
    put(after.lines, tell); if (many) setBig({ say: 'yes', ids: asks.map((a) => a.id) }); setBusy(null)
    if (also.length) void answer('done', also)
    if ([...tell.values()].some((t) => t.read)) again()
    mine()
    return tell
  }
  const say = async (what: Exclude<Say, 'done'>, asks: readonly AdsTodayAsk[], days: number | null = null, many = false) => {
    setBusy(what)
    const tell = await answer(what, asks, days), also = what === 'no' || what === 'quiet' ? behind(asks, tell) : []
    // The other questions about the same keyword or campaign go quiet with it, and say so.
    const same = what === 'quiet' ? alsoQuiet(asks.filter((a) => tell.get(a.id)?.ok), lines.filter((a) => !told.get(a.id)?.ok)) : []
    put([...asks, ...same], new Map([...tell, ...same.map((a): [string, Told] => [a.id, { ok: true, words: 'Quiet' }])])); if (many && (what === 'no' || what === 'quiet')) setBig({ say: what, ids: asks.map((a) => a.id) }); setBusy(null)
    if (also.length) void answer(what, also, days)
    mine()
    return tell
  }
  const forget = (ids: readonly string[]) => setTold((t) => { const n = new Map(t); for (const id of ids) n.delete(id); return n })
  /** A no or "quiet" is taken back: the question waits again. Null when it worked. */
  const undo = async (asks: readonly AdsTodayAsk[]): Promise<string | null> => {
    setBusy('again')
    const hushed = asks.filter((a) => told.get(a.id)?.words === 'Quiet'), said = asks.filter((a) => !hushed.includes(a)), woke = hushed.length ? await answer('wake', hushed) : new Map<string, Told>()
    // A goal that is awake proposes again by itself; the question that stood here is put back too.
    const goals = hushed.filter((a) => a.from === 'goal' && woke.get(a.id)?.ok); if (goals.length) await answer('again', goals)
    const tell = new Map([...woke, ...(said.length ? await answer('again', said) : [])]), also = behind(asks, tell), bad = [...tell.values()].find((t) => !t.ok), same = alsoQuiet(hushed.filter((a) => tell.get(a.id)?.ok), lines)
    if (also.length) await answer('again', also)
    forget([...asks.filter((a) => tell.get(a.id)?.ok), ...same].map((a) => a.id)); setBig(null); setBusy(null); mine()
    return bad?.words ?? null
  }
  /** One Stop for a press. The questions wait again; an idea has no row that does so by itself, so it is told. */
  const stop = async (which: readonly Waits[]): Promise<{ n: number; late: string | null }> => {
    setBusy('stop')
    const out = await stopAll(which), good = which.filter((w) => out.get(w.queueId)?.ok), late = which.map((w) => out.get(w.queueId)).find((o) => o && !o.ok)
    const back = good.flatMap((w) => { const a = kept.get(w.id); return a ? [...(a.from === 'idea' ? [a] : []), ...(twins.get(a.id) ?? [])] : [] })
    if (back.length) await answer('again', back)
    // Nexus could not decide it: "Stop" stays.
    setTold((t) => { const n = new Map(t); for (const w of which) { const o = out.get(w.queueId); if (o?.ok) n.delete(w.id); else n.set(w.id, { ok: true, words: 'On its way', ...(o?.again ? { queued: w } : {}) }) } return n })
    if (!late) setBig(null)
    setBusy(null); mine()
    return { n: good.length, late: late ? plainWords(late.words) : null }
  }
  const queued = useMemo((): Waits[] => [...told].flatMap(([id, t]) => (t.queued ? [{ ...t.queued, id }] : [])), [told]), now = useStopClock(queued)
  useEffect(() => settle(), [view, settle])
  return { lines, reads, parts, reading, broken, told, kept, busy, big, news, now, canStop: queued.filter((w) => w.stopAt > now), settle, again, lookAgain, yes, say, undo, stop, put, mine }
}
export type Questions = ReturnType<typeof useQuestions>
