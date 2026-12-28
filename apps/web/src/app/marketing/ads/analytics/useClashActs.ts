'use client'

/** "Stop the second" and "Leave it so". A stop is one request of the person, for one search or for all clear ones: one press, one "Stop it". */
import type { AdsClash } from '@nexus/shared/ads-insight'
import { emitAdsChange } from '../rules-automation/_shared/adsBus'
import { requested, send, stopWith, takeBackApproval } from '../rules-automation/_searches/requests'
import { useActs, type Answer, type Back } from '../rules-automation/_searches/useActs'
import { searches } from '../rules-automation/_searches/words'
import type { How } from './clash'

export type ClashKind = 'stop' | 'leave' | 'again'
export interface StopOf { c: AdsClash; stay: string; how: How }
interface StopAnswer { said: Array<{ id: string; ok: boolean; why?: string }>; changeSetId: string | null; executeAfter: string | null; approve: { ok: boolean; error?: string; code?: string } | null }
const ROUTE = '/api/advertising/insight/clashes'
const WORDS = {
  stop: { busy: 'Sending…', row: 'The second one stops', said: (n: number, name: string) => `The second campaign stops in ${n === 1 ? name : searches(n)}.` },
  leave: { busy: 'Saving…', row: 'Left as it is', said: (n: number, name: string) => `${n === 1 ? name : searches(n)} ${n === 1 ? 'stays' : 'stay'} as ${n === 1 ? 'it is' : 'they are'}. Nexus does not count ${n === 1 ? 'it' : 'them'} any more.` },
  again: { busy: 'Saving…', row: 'Counted again', said: (n: number, name: string) => `${n === 1 ? name : searches(n)} ${n === 1 ? 'counts' : 'count'} again.` },
} satisfies Record<ClashKind, { busy: string; row: string; said: (n: number, name: string) => string }>
const drop = async (id: string) => { const back = await takeBackApproval(id); return back.ok ? send(`${ROUTE}/drop`, { approvalId: id }) : back }
const all = (rows: readonly AdsClash[], ok: boolean, words: string): Answer => ({ rows: Object.fromEntries(rows.map((r) => [r.id, { ok, words }])), queued: [], codes: [] })

export type ClashActs = ReturnType<typeof useClashActs>
export function useClashActs({ after }: { after: () => Promise<unknown> }) {
  const t = useActs<AdsClash, ClashKind>({ words: WORDS, nameOf: (c) => c.word, many: searches, stopOne: stopWith(drop), late: 'You can take it back in the Change log.', after })
  const stopSecond = (list: readonly StopOf[]) => t.run('stop', list.map((x) => x.c), async () => {
    const items = list.map((x) => ({ id: x.c.id, stay: x.stay, how: x.how })), out = await send<StopAnswer>(`${ROUTE}/stop`, { items }, `clash-stop:${JSON.stringify(items)}`), rows = list.map((x) => x.c)
    if (!out.ok) return all(rows, false, out.words)
    const { said, changeSetId, approve, executeAfter } = out.data, r = changeSetId ? requested('own', changeSetId, { ok: !!approve?.ok, executeAfter, error: approve?.error, code: approve?.code }) : null, good = said.filter((s) => s.ok).map((s) => s.id)
    emitAdsChange('ads.bid.changed')
    return { rows: Object.fromEntries(rows.map((c) => { const s = said.find((x) => x.id === c.id); return [c.id, s?.ok ? r?.said ?? { ok: true, words: 'Done' } : { ok: false, words: s?.why ?? 'No answer' }] })), queued: (r?.queued ?? []).map((q) => ({ ...q, rows: good })), codes: [] }
  })
  const mark = (rows: readonly AdsClash[], left: boolean) => send('/api/advertising/today/marks', { state: left ? 'left' : 'open', items: rows.map((c) => ({ key: `clash:${c.id}`, title: c.word.slice(0, 400) })) })
  const leave = (rows: readonly AdsClash[], left: boolean) => {
    const back: Back = { label: 'Take back', done: left ? 'Counted again.' : 'Left as it is again.', run: async () => { const o = await mark(rows, !left); return Object.fromEntries(rows.map((r) => [r.id, { ok: o.ok, words: o.ok ? '' : o.words }])) } }
    return t.run(left ? 'leave' : 'again', rows, async () => { const o = await mark(rows, left); return all(rows, o.ok, o.ok ? '' : o.words) }, { back })
  }
  return { ...t, stopSecond, leave }
}
