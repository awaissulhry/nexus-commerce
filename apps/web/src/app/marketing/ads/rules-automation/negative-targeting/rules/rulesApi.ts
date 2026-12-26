/** Every call of the view Rules: the list, a test, a history, the mode, the archive, and the way back of one change. No write throws. */
import { getJson, send, type Sent } from '../../_searches/requests'
import { oneWord, type BidMode } from '../../bid/rules/bidRulesModel'
import type { ArchiveAnswer, WasteRulesAnswer } from './ruleTypes'

const RULES = '/api/advertising/waste/rules'
export const readNegRules = async (market: string | null): Promise<WasteRulesAnswer> => { const a = await getJson<WasteRulesAnswer>(`${RULES}?channel=AMAZON${market ? `&market=${encodeURIComponent(market)}` : ''}`); return { ...a, rules: (a.rules ?? []).map(oneWord) } }
/** Off, Watch, Ask me or Auto for one rule: the server may refuse it, with its reason. */
export async function saveNegMode(id: string, mode: BidMode): Promise<Sent<unknown>> {
  const out = await send<{ results?: Array<{ id: string; ok: boolean; error?: string }> }>(`${RULES}/mode`, { ids: [id], mode }), mine = out.ok ? out.data.results?.find((r) => r.id === id) : null
  return !out.ok ? out : mine?.ok ? { ok: true, data: null } : { ok: false, status: 409, words: mine?.error ?? 'Not changed' }
}
export const archiveNegRule = (id: string) => send<ArchiveAnswer>(`${RULES}/${encodeURIComponent(id)}/archive`, {})
export const unarchiveNegRule = (id: string) => send<ArchiveAnswer>(`${RULES}/${encodeURIComponent(id)}/unarchive`, {})
