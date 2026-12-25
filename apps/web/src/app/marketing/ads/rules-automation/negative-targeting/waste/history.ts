/** What happened to a search, a keyword, a stop or a word, line by line in the words of the page, and which line can be taken back. Pure. */
import { dayWords } from '../../bid/_shared/format'
import { plainWords } from '../../../_shared/serverWords'
import type { HistoryItem, RowKind } from './wasteTypes'

export interface Line { key: string; at: string; label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; detail: string | null; /** Null: it can be taken back. Else why not; '' when there is nothing to say. */ held: string | null; item: HistoryItem }

const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase())
/** The server's words about a block, in the words of the page. */
export const said = (text: string): string => plainWords(text).replace(/\bnegative (exact|phrase|product)\b/gi, 'block').replace(/\bnegatives\b/gi, 'blocks').replace(/\bnegative\b/gi, 'block').replace(/\bnegated\b/gi, 'blocked').replace(/\bprotected term\b/gi, 'protected word').replace(/\bsearch terms\b/gi, 'searches').replace(/\bsearch term\b/gi, 'search').replace(/\bUndo\b/g, 'way back').replace(/\bundo\b/g, 'take back').replace(/\.\s*$/, '')
const who = (by: { id: string; name: string }): string => { const n = by.name?.trim() ?? ''; return !n || /^unknown$/i.test(n) ? 'Somebody' : /^(nexus )?brain/i.test(n) ? 'The Brain' : by.id && !['You', 'Claude', 'Harvest', 'Amazon'].includes(n) && !/^user:/.test(by.id) && !['harvest', 'claude', 'you', 'unknown', 'amazon'].includes(by.id) ? `“${n}”` : n }
const SKIP = /^Skipped until ([^;:]+?)\s*[;:]\s*(.*)$/s
function did(it: Pick<HistoryItem, 'action' | 'kind' | 'why'>): string {
  const own = it.kind !== 'TERM'
  switch (it.action) {
    case 'paused': return 'paused it'
    case 'kept': return 'keeps it paused'
    case 'released': return 'let rules switch it on again'
    case 'turned_on': return 'switched it on'
    case 'negated': return 'blocked it'
    case 'removed': return 'took its block away'
    case 'skipped': { const m = SKIP.exec((it.why ?? '').trim()); return m ? `skipped it until ${m[1]}` : 'skipped it' }
    case 'refused': return /not turned on/i.test(it.why ?? '') ? 'could not switch it on: you keep it paused' : own ? 'could not pause it' : 'could not block it'
    default: return String(it.action).replace(/_/g, ' ')
  }
}
const SENT: Readonly<Record<string, string>> = { WAITING: 'It waits for a yes', SENT: 'Sent to Amazon', LIVE: 'Amazon said yes', UNDONE: 'Taken back since', FAILED: 'Amazon did not take it', CANCELLED: 'Stopped before it went' }
export function lineOf(it: HistoryItem, i: number): Line {
  const bad = it.action === 'refused' || it.delivery === 'FAILED' || it.delivery === 'REFUSED', skip = it.action === 'skipped' ? SKIP.exec((it.why ?? '').trim()) : null
  // Who skipped it stands in the first line already.
  const why = it.action === 'skipped' ? skip?.[2]?.trim().replace(/^by [^.;]+[.;]?\s*/i, '') || null : /not turned on/i.test(it.why ?? '') ? null : it.why, place = it.campaign?.name ? `${it.campaign.name}${it.adGroup ? ` › ${it.adGroup.name}` : ''}` : null
  return {
    key: `${i}:${it.changeId ?? it.changeSetId ?? it.at}`, at: it.at, label: `${who(it.by)} ${did(it)}`, item: it,
    tone: bad ? 'danger' : it.delivery === 'WAITING' ? 'warning' : it.action === 'negated' || it.action === 'paused' || it.action === 'kept' ? 'success' : it.action === 'skipped' ? 'neutral' : 'info',
    detail: [why ? cap(said(why)) : null, bad ? null : it.action === 'skipped' ? 'Only in Nexus' : SENT[it.delivery] ?? null, place].filter(Boolean).join('. ') || null,
    held: it.undo.available ? null : it.action === 'skipped' || bad ? '' : said(it.undo.why || ''),
  }
}
export const linesOf = (items: readonly HistoryItem[]): Line[] => [...items].sort((a, b) => b.at.localeCompare(a.at)).map(lineOf)
/** A skip that still holds is ended as a skip: it has no change to take back. */
export const isSkip = (it: HistoryItem): boolean => it.action === 'skipped' && !!it.rowId
export const lastSaid = (c: { action: string; at: string; by: { id: string; name: string } }, kind: RowKind): { value: string; hint: string } => ({ value: `${who(c.by)} ${did({ action: c.action as HistoryItem['action'], kind, why: null })}`, hint: dayWords(c.at) })
