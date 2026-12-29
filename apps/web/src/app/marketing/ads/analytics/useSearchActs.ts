'use client'

/**
 * What a person can do to the searches of Analytics: make a keyword of them (the plan of Keyword harvest), raise their bids (one press
 * for all of them), follow their place (a list of Rank & share), and put them away. The row, the line above the list and the open
 * window read the same state (`_searches/useActs.ts`).
 */
import type { AdsSearchLine, AdsSearchRow } from '@nexus/shared/ads-insight'
import { byPress } from '../_parts/press'
import { HELD } from '../_parts/stopTime'
import { emitAdsChange } from '../rules-automation/_shared/adsBus'
import { sendBids, setKeywordModes } from '../rules-automation/bid/bids/bidsApi'
import { applyHarvest } from '../rules-automation/keyword-harvest/_shared/harvestApi'
import type { PreviewAnswer, PreviewBody } from '../rules-automation/keyword-harvest/_shared/types'
import { ofRequest, stopOne } from '../rules-automation/keyword-harvest/searches/harvestCalls'
import { addWords, dropWords, makeList, readTerms } from '../rules-automation/keyword-tracker/rankApi'
import { wordKey } from '../rules-automation/keyword-tracker/rank'
import { send } from '../rules-automation/_searches/requests'
import { useActs, type Answer, type Back, type RowSaid, type Stop } from '../rules-automation/_searches/useActs'
import { searches } from '../rules-automation/_searches/words'

export type Kind = 'make' | 'raise' | 'follow' | 'away' | 'back'
const WHY = 'Made on the page Analytics', RAISED = 'Analytics: seen too little'
const WORDS = {
  make: { busy: 'Sending…', row: 'On its way', said: (n: number, name: string) => (n === 1 ? `The keyword ${name} is on its way to Amazon.` : `${n} keywords are on their way to Amazon.`) },
  raise: { busy: 'Sending…', row: 'On its way', said: (n: number, name: string) => (n === 1 ? `The new bid of ${name} is on its way to Amazon.` : `The new bids of ${searches(n)} are on their way to Amazon.`) },
  follow: { busy: 'Saving…', row: 'You follow it', said: (n: number, name: string) => `You follow ${n === 1 ? name : searches(n)} now, in Rank & share.` },
  away: { busy: 'Saving…', row: 'Put away', said: (n: number, name: string) => `${n === 1 ? name : searches(n)} ${n === 1 ? 'is' : 'are'} put away. You find ${n === 1 ? 'it' : 'them'} in the view “Not for me”.` },
  back: { busy: 'Saving…', row: 'Back in the list', said: (n: number, name: string) => `${n === 1 ? name : searches(n)} ${n === 1 ? 'stands' : 'stand'} in the list again.` },
} satisfies Record<Kind, { busy: string; row: string; said: (n: number, name: string) => string }>
export const ACT_WORDS = Object.values(WORDS).flatMap((w) => [w.busy, w.row])

const all = (rows: readonly { id: string }[], ok: boolean, words: string): Answer => ({ rows: Object.fromEntries(rows.map((r) => [r.id, { ok, words }])), queued: [], codes: [] })
/** One new bid of one keyword, and whether nobody but the person may change it afterwards. */
export interface NewBid { row: AdsSearchRow; line: AdsSearchLine; cents: number }
export type SearchActs = ReturnType<typeof useSearchActs>
export function useSearchActs({ after }: { after: () => Promise<unknown> }) {
  const t = useActs<AdsSearchRow, Kind>({ words: WORDS, nameOf: (r) => r.word, many: searches, stopOne, late: 'You can take it back in the Change log.', after })

  /** The plan a person saw goes as it is; `moved`: something changed since, so it has to be looked at again. */
  const make = async (rows: readonly AdsSearchRow[], body: PreviewBody, plan: PreviewAnswer): Promise<'sent' | 'moved'> => {
    const no = new Map(plan.blocked.map((b) => [b.candidateId, b.reason])), of = new Map(body.items.map((x, i) => [rows[i]!.id, x.candidateId])), go = rows.filter((r) => !no.has(of.get(r.id)!))
    const out = await applyHarvest({ ...body, planHash: plan.planHash, approve: true, why: WHY })
    if (!out.ok && out.status === 409) return 'moved'
    await t.run('make', rows, async () => { const sent = ofRequest(go, out); return { ...sent, rows: { ...sent.rows, ...Object.fromEntries(rows.filter((r) => !go.includes(r)).map((r) => [r.id, { ok: false, words: no.get(of.get(r.id)!) ?? 'Left out' }])) } } })
    if (out.ok) emitAdsChange('ads.bid.changed')
    return 'sent'
  }

  /** Every bid of one press leaves together. `keep`: from then on only the person changes these bids. */
  const raise = async (bids: readonly NewBid[], keep: boolean): Promise<Record<string, RowSaid>> => {
    const rows = [...new Map(bids.map((b) => [b.row.id, b.row])).values()], lines: Record<string, RowSaid> = {}
    await t.run('raise', rows, async () => {
      const sent = await sendBids(bids.map((b) => ({ targetId: b.line.id, bidCents: b.cents })), RAISED, HELD), of = new Map(sent.map((s) => [s.targetId, s])), out: Answer = { rows: {}, queued: [], codes: [] }
      for (const b of bids) { const s = of.get(b.line.id); lines[b.line.id] = { ok: !!s?.ok, words: s?.ok ? (s.normal ? s.words : 'On its way') : s?.words ?? 'No answer' } }
      for (const r of rows) {
        const mine = bids.filter((b) => b.row.id === r.id).map((b) => ({ said: lines[b.line.id]!, queue: of.get(b.line.id)?.queue })), bad = mine.find((m) => !m.said.ok)
        out.rows[r.id] = mine.some((m) => m.said.ok) ? { ok: true, words: bad ? 'Partly on its way' : mine.every((m) => !m.queue && m.said.words !== 'On its way') ? mine[0]!.said.words : 'On its way' } : { ok: false, words: bad?.said.words ?? 'Refused' }
        out.queued.push(...mine.flatMap((m): Stop[] => (m.queue ? [{ ...m.queue, queueId: m.queue.queueId.includes(':') ? m.queue.queueId : `queue:${m.queue.queueId}`, rows: [r.id] }] : [])))
      }
      out.queued = byPress(out.queued, (x, y) => ({ ...x, rows: [...new Set([...x.rows, ...y.rows])] }))
      if (keep) { const good = bids.filter((b) => lines[b.line.id]!.ok); if (good.length) await setKeywordModes(good.map((b) => ({ targetId: b.line.id, mode: 'MANUAL' as const }))) }
      emitAdsChange('ads.bid.changed')
      return out
    })
    return lines
  }

  /** On a list of Rank & share, or on a new one. Nothing goes to a shop. */
  const follow = async (rows: readonly AdsSearchRow[], list: { id: string } | { make: string }): Promise<void> => {
    let id = 'id' in list ? list.id : null
    const words = rows.map((r) => r.word), back: Back = { label: 'Take back', done: 'Off your list again.', run: async () => {
      const mine = id ? (await readTerms(id).catch(() => [])).filter((x) => words.some((w) => wordKey(w) === wordKey(x.term))).map((x) => x.id) : [], o = mine.length && id ? await dropWords(id, mine) : { ok: true as const, data: null }
      return Object.fromEntries(rows.map((r) => [r.id, { ok: o.ok, words: o.ok ? '' : o.words }]))
    } }
    await t.run('follow', rows, async () => {
      if (!id) { const made = await makeList(rows[0]!.market, (list as { make: string }).make); if (!made.ok) return all(rows, false, made.words); id = made.data.watchlist.id }
      const o = await addWords(id, words, 'page')
      return all(rows, o.ok, o.ok ? 'You follow it' : o.words)
    }, { back })
  }

  const mark = (rows: readonly AdsSearchRow[], away: boolean) => send('/api/advertising/today/marks', { state: away ? 'away' : 'open', items: rows.map((r) => ({ key: `search:${r.id}`, title: r.word.slice(0, 400) })) })
  const putAway = async (rows: readonly AdsSearchRow[], away: boolean): Promise<void> => {
    const back: Back = { label: 'Take back', done: away ? 'In the list again.' : 'Put away again.', run: async () => { const o = await mark(rows, !away); return Object.fromEntries(rows.map((r) => [r.id, { ok: o.ok, words: o.ok ? '' : o.words }])) } }
    await t.run(away ? 'away' : 'back', rows, async () => { const o = await mark(rows, away); return all(rows, o.ok, o.ok ? '' : o.words) }, { back })
  }
  return { ...t, make, raise, follow, putAway }
}
