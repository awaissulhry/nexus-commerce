'use client'

/**
 * What a person can do to the searches of Rank & share: one bid for all their lines, a yes or a no to a bid that waits, and
 * watching a word. The row says it at once; the line above the list says how long it can be stopped (`_searches/useActs.ts`).
 *
 * The server keeps a press of bids as a question that got its yes. When the press is stopped the question waits again: that is
 * right for one that waited before, but nobody asked for one that was only the press itself, so that one is taken away.
 */
import { useCallback, useRef } from 'react'
import { emitAdsChange } from '../_shared/adsBus'
import { useActs, type Answer, type Back, type Stop } from '../_searches/useActs'
import { plural } from '../_searches/words'
import { stopChange } from '../../_parts/stopChange'
import type { Row } from './rank'
import { addWords, applyAsk, dropWords, readTerms, sayNo, setBids, takeNoBack, type BidsSent } from './rankApi'
import { wordKey } from './rank'

export type Kind = 'bids' | 'later' | 'yes' | 'no' | 'watch' | 'unwatch'
const words = (n: number) => plural(n, 'word')
const WORDS = {
  bids: { busy: 'Sending…', row: 'On its way', said: (_: number, name: string) => `The bids of ${name} are on their way to Amazon.` },
  yes: { busy: 'Sending…', row: 'On its way', said: (_: number, name: string) => `Yes: the bids of ${name} are on their way to Amazon.` },
  later: { busy: 'Saving…', row: 'Waits for you', said: (_: number, name: string) => `The new bids of ${name} wait for your yes. Nothing was sent.` },
  no: { busy: 'Saving…', row: 'No, saved', said: (_: number, name: string) => `No: the bids of ${name} stay as they are.` },
  watch: { busy: 'Saving…', row: 'You watch it', said: (n: number, name: string) => (n === 1 ? `You watch ${name} now.` : `You watch ${words(n)} now.`) },
  unwatch: { busy: 'Saving…', row: 'Not watched', said: (n: number, name: string) => (n === 1 ? `${name} is off your list.` : `${words(n)} are off your list.`) },
} satisfies Record<Kind, { busy: string; row: string; said: (n: number, name: string) => string }>
export const ACT_WORDS = Object.values(WORDS).flatMap((w) => [w.busy, w.row])

const all = (rows: readonly Row[], ok: boolean, say: string): Answer => ({ rows: Object.fromEntries(rows.map((r) => [r.id, { ok, words: say }])), queued: [], codes: [] })
export type RankTasks = ReturnType<typeof useRankTasks>
export function useRankTasks({ after }: { after: () => Promise<unknown> }) {
  const own = useRef(new Set<string>()), again = useRef(after); again.current = after
  const t = useActs<Row, Kind>({ words: WORDS, nameOf: (r) => r.q, many: words, stopOne: stopChange, late: 'You can take it back in the window of the word, under “History”.', after })
  const told = (r: Row, out: BidsSent, mine: boolean): Answer => {
    const stop: Stop | null = out.stop && { ...out.stop, rows: [r.id] }
    if (mine && out.said.ok && out.proposalId && stop) own.current.add(`${stop.queueId}|${out.proposalId}`)
    if (out.said.ok) emitAdsChange('ads.bid.changed')
    return { rows: { [r.id]: out.said }, queued: stop ? [stop] : [], codes: [], ...(out.known ? { known: true as const } : {}) }
  }
  /** One bid for all lines of a search, now. The window shows each line. */
  const setAll = async (r: Row, cents: number, sleeping: boolean): Promise<BidsSent> => {
    let out: BidsSent | null = null
    await t.run('bids', [r], async () => { out = await setBids(r.market, r.q, cents, sleeping); return told(r, out, true) })
    return out!
  }
  const yes = async (r: Row): Promise<BidsSent> => { let out: BidsSent | null = null; await t.run('yes', [r], async () => { out = await applyAsk(r.ask!.id); return told(r, out, false) }); return out! }
  const no = (r: Row) => {
    const id = r.ask!.id, back: Back = { label: 'Take back', done: 'It waits for your yes again.', run: async () => { const o = await takeNoBack(id); return { [r.id]: { ok: o.ok, words: o.ok ? '' : o.words } } } }
    return t.run('no', [r], async () => { const o = await sayNo(id); return all([r], o.ok, o.ok ? 'No, saved' : o.words) }, { back })
  }
  /** Words on a list, or off it. Nothing goes to a shop; each way has its way back. */
  const onList = async (rows: readonly Row[], list: string, on: boolean): Promise<{ ok: boolean; words: string }> => {
    if (on) { const o = await addWords(list, rows.map((r) => r.q), 'page'); return { ok: o.ok, words: o.ok ? '' : o.words } }
    const ids = await readTerms(list).then((terms) => terms.filter((x) => rows.some((r) => r.id === wordKey(x.term))).map((x) => x.id), () => null)
    if (!ids) return { ok: false, words: 'The list could not be read' }
    const o = ids.length ? await dropWords(list, ids) : { ok: true as const }
    return { ok: o.ok, words: o.ok ? '' : (o as { words: string }).words }
  }
  const watch = (rows: readonly Row[], list: string, on: boolean) => {
    const back: Back = { label: 'Take back', done: on ? 'Off your list again.' : 'On your list again.', run: async () => { const o = await onList(rows, list, !on); return Object.fromEntries(rows.map((r) => [r.id, o])) } }
    return t.run(on ? 'watch' : 'unwatch', rows, async () => { const o = await onList(rows, list, on); return all(rows, o.ok, o.words) }, { back })
  }
  const stopThem = t.stop, stop = useCallback(async (list: readonly Stop[]) => {
    await stopThem(list)
    const mine = [...own.current].filter((x) => list.some((q) => x.startsWith(`${q.queueId}|`)))
    if (!mine.length) return
    // A stop that came too late leaves the question answered: the server then refuses this no, and that is right.
    await Promise.all(mine.map((x) => sayNo(x.slice(x.lastIndexOf('|') + 1))))
    for (const x of mine) own.current.delete(x)
    await again.current()
  }, [stopThem])
  return { ...t, stop, setAll, yes, no, watch }
}
