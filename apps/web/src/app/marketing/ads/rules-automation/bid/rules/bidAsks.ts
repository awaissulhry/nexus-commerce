/** How the page Bids says yes or no to the questions of its rules, and takes that back. */
import type { AskCalls, Answered } from '../../_rules/AskTable'
import { askUndoSupported, decideAsks, decideEbay, takeBackEbay, undoAsks } from '../../_rules/ruleApi'
import { queueOfYes } from '../../_rules/waitingModel'
import { saysStopped } from '../../../_parts/press'
import { CHANGED } from '../../../_shared/shown'

const NOT = 'no reason given'
export const bidAsks: AskCalls = {
  noun: 'Keyword', no: 'A no keeps the bid as it is.',
  decide: async (asked, yes, own) => {
    const out: Record<string, Answered> = {}, amazon = asked.filter((l) => !l.ebay), ebay = asked.filter((l) => l.ebay)
    if (amazon.length) {
      const sent = await decideAsks(amazon.map((l) => { const mine = yes ? own(l) : null; return { id: l.id, kind: yes ? 'apply' as const : 'dismiss' as const, ...(mine != null ? { resultBidCents: mine } : {}), ...(yes && l.shown ? { shown: l.shown } : {}) } }))
      for (const l of amazon) {
        const r = sent.ok ? sent.results.find((x) => x.id === l.id) : null, queue = r && yes ? queueOfYes(r) : []
        out[l.id] = !sent.ok ? { ok: false, words: sent.words } : !r ? { ok: false, words: 'No answer for this one' } : r.ok ? { ok: true, words: !yes ? 'No, saved' : r.known ?? (l.brain ? 'Given to the Brain' : 'On its way'), ...(r.known ? { known: true as const } : {}), ...(queue.length ? { queue } : {}) } : r.changed?.unit ? { ok: false, words: CHANGED, changed: r.changed } : saysStopped(r.error) ? { ok: false, words: r.error! } : { ok: false, words: `Refused: ${(r.error ?? NOT).replace(/_/g, ' ')}` }
      }
    }
    if (ebay.length) for (const r of await decideEbay(ebay.map((l) => l.id), yes, Object.fromEntries(ebay.flatMap((l) => (l.seen ? [[l.id, l.seen]] : []))))) out[r.id] = r.changed ? { ok: false, words: CHANGED, changed: r.changed } : { ok: r.ok, words: r.ok ? (yes ? 'Sent to eBay' : 'No, saved') : `Refused: ${r.detail}` }
    return out
  },
  canGoBack: async (went, yes) => { const rule = went.find((l) => !l.ebay)?.group; return yes ? !rule || await askUndoSupported(rule) : !!rule },
  back: async (good, yes) => {
    const out: Record<string, Answered> = {}, amazon = good.filter((l) => !l.ebay)
    if (yes) {
      for (const group of new Set(amazon.map((l) => l.group))) for (const [id, r] of Object.entries(await undoAsks(group, amazon.filter((l) => l.group === group).map((l) => l.id), (id) => amazon.find((l) => l.id === id)?.currency ?? null))) out[id] = { ok: r.ok, words: r.ok ? 'Taken back: it waits again' : r.words, ...(r.go ? { go: r.go } : {}) }
      for (const l of good.filter((x) => x.ebay)) { const r = await takeBackEbay(l.id); out[l.id] = { ok: r.ok, words: r.ok ? 'Taken back' : r.detail } }
      return out
    }
    const sent = await decideAsks(amazon.map((l) => ({ id: l.id, kind: 'restore' as const })))
    for (const l of amazon) { const r = sent.ok ? sent.results.find((x) => x.id === l.id) : null; out[l.id] = r?.ok ? { ok: true, words: 'It waits again' } : { ok: false, words: sent.ok ? r?.error ?? 'Not taken back' : sent.words } }
    return out
  },
}
