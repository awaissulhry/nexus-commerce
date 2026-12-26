/**
 * Saves what a person changed on a month, request by request, and says for each change what happened. A month budget, a helper,
 * the days and the limits stay in Nexus: nothing waits for a shop, and "Take back" writes the old values again.
 */
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { call } from '../../rules-automation/dayparting/_data/api'
import type { Results } from '../../_parts/money/Review'
import type { MonthSave, MonthWrite } from '../_model/month'

export interface Saved { results: Results; /** Writes the old values again, only of what was saved. */ back: () => Promise<Results>; ok: number; bad: number }
const said = (body: unknown): string | null => { const e = (body as { error?: unknown; message?: unknown } | null); return typeof e?.error === 'string' && e.error ? e.error : null }

async function write(w: MonthWrite): Promise<{ ok: boolean; words: string; body: unknown }> {
  const a = await call(w.method, w.path, w.body), no = said(a.body)
  return a.ok && !no ? { ok: true, words: '', body: a.body } : { ok: false, words: no ?? (a.error || 'Nexus did not take it'), body: a.body }
}
export async function sendSaves(saves: readonly MonthSave[], words = 'Saved'): Promise<Saved> {
  const results: Results = {}, went: Array<{ save: MonthSave; answer: unknown }> = []
  for (const save of saves) {
    const a = await write(save.send)
    if (a.ok) went.push({ save, answer: a.body })
    for (const key of save.keys) results[key] = a.ok ? { ok: true, words } : { ok: false, words: `Not saved: ${a.words}` }
  }
  if (went.length) emitAdsChange('ads.budget.changed')
  const all = Object.values(results)
  return {
    results, ok: all.filter((r) => r.ok).length, bad: all.filter((r) => !r.ok).length,
    back: async () => {
      const out: Results = {}
      for (const { save, answer } of went) { const a = await write(save.back(answer)); for (const key of save.keys) out[key] = a.ok ? { ok: true, words: 'As before', verb: 'taken back' } : { ok: false, words: `Not taken back: ${a.words}` } }
      emitAdsChange('ads.budget.changed')
      return out
    },
  }
}
