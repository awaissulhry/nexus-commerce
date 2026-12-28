/** Settings › AI — money, services, questions, prompts and voices in words. The costs are in dollars, as the AI services bill them. Pure. */
import { count, plural } from '../../channels/_lib/words'

export const SERVICE: Record<string, string> = { gemini: 'Google Gemini', anthropic: 'Claude (Anthropic)', local: 'A model on your own server' }
export const serviceWord = (name: string): string => SERVICE[name] ?? name
/** A question can cost less than a cent: that is said, never rounded to nothing. */
export const usd = (n: number): string => (n > 0 && n < 0.01 ? 'under $0.01' : `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
export const tokens = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} M` : n >= 1_000 ? `${Math.round(n / 1_000)} K` : count(n))
export interface Named { key: string; label: string; description?: string }
/** The name of a use of AI: the server's own label, else its code in words. */
export const useWords = (key: string | null, names: readonly Named[]): string => (key ? names.find((one) => one.key === key)?.label ?? key.replace(/[._-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : 'Not named')

// ── Spend ──
export interface RollupRow { name: string; calls: number; inputTokens: number; outputTokens: number; costUSD: number }
export interface Summary { byProvider: RollupRow[]; byFeature: RollupRow[]; totals: Omit<RollupRow, 'name'> }
export interface SpendRow { name: string; week: RollupRow | null; month: RollupRow | null }
/** 7 and 30 days beside each other, the dearest first. */
export function spendRows(week: readonly RollupRow[], month: readonly RollupRow[]): SpendRow[] {
  const names = [...new Set([...month, ...week].map((one) => one.name))]
  return names.map((name) => ({ name, week: week.find((one) => one.name === name) ?? null, month: month.find((one) => one.name === name) ?? null })).sort((a, b) => (b.month?.costUSD ?? 0) - (a.month?.costUSD ?? 0) || (b.week?.costUSD ?? 0) - (a.week?.costUSD ?? 0))
}
export interface Posture { killSwitch: boolean; limits: { perCallUSD: number; perWizardUSD: number; perDayUSD: number; perMonthUSD: number }; current: { perDay: number; perDayCalls: number; perMonth: number; perMonthCalls: number }; hitWarn: 'per_day' | 'per_month' | null }
export function limitWords(spent: number, limit: number, warned: boolean): { percent: number | null; words: string; tone: 'success' | 'warning' | 'danger' | undefined } {
  if (limit <= 0) return { percent: null, words: 'No limit is set.', tone: undefined }
  const percent = Math.min(100, Math.round((spent / limit) * 100))
  if (spent > limit) return { percent, words: 'The limit is reached: Nexus asks no AI until this time is over.', tone: 'danger' }
  return warned ? { percent, words: 'Nearly at the limit. When it is reached, Nexus asks no AI.', tone: 'warning' } : { percent, words: `${percent} % of ${usd(limit)}`, tone: 'success' }
}
export interface TopRow { wizardId: string | null; productId: string | null; productSku: string | null; productName: string | null; channels: number; status: string; aiCalls: number; aiCostUSD: number; minutesSaved: number; timeSavedUSD: number; roi: number | null }
const STEP: Record<string, string> = { LIVE: 'On sale', SUBMITTED: 'Sent', FAILED: 'Did not work', DRAFT: 'Not finished', ABANDONED: 'Given up' }
export const stepWords = (status: string): string => STEP[status] ?? status.toLowerCase().replace(/_/g, ' ')

// ── Agents ──
export interface AgentRow { key: string; name: string; description: string; schedule: string | null; enabled: boolean; lastRun: { status: string; ok: boolean; at: string; summary: string | null } | null; pendingCount: number }
export interface RunRow { id: string; agentKey: string; trigger: string; status: string; ok: boolean; costUSD: string | number; errorMessage: string | null; createdAt: string }
export function runState(status: string, ok: boolean): { label: string; tone: 'success' | 'danger' | 'info' | 'neutral' } {
  if (status === 'running') return { label: 'Works now', tone: 'info' }
  if (status === 'done' && ok) return { label: 'Done', tone: 'success' }
  return status === 'failed' || !ok ? { label: 'Did not work', tone: 'danger' } : { label: status, tone: 'neutral' }
}
export const startWords = (trigger: string): string => (trigger === 'schedule' ? 'By its plan' : trigger === 'manual' ? 'By a person' : trigger)

// ── Prompts ──
export const PROMPT_USES: readonly Named[] = [{ key: 'listing-wizard.title', label: 'Titles' }, { key: 'listing-wizard.bullets', label: 'Bullet points' }, { key: 'listing-wizard.description', label: 'Descriptions' }, { key: 'listing-wizard.keywords', label: 'Search words' }]
export interface PromptRow { id: string; feature: string; name: string; description: string | null; body: string; status: string; version: number; language: string | null; marketplace: string | null; callCount: number; lastUsedAt: string | null; acceptedCount: number; editedCount: number; totalEditChars: number }
export const promptState = (status: string): { label: string; tone: 'success' | 'warning' | 'neutral' } => (status === 'ACTIVE' ? { label: 'In use', tone: 'success' } : status === 'DRAFT' ? { label: 'Draft', tone: 'warning' } : { label: 'Put away', tone: 'neutral' })
const answers = (p: PromptRow) => (p.acceptedCount ?? 0) + (p.editedCount ?? 0)
const keptShare = (p: PromptRow) => (answers(p) ? (p.acceptedCount ?? 0) / answers(p) : 0)
const editSize = (p: PromptRow) => (p.editedCount ? (p.totalEditChars ?? 0) / p.editedCount : 0)
/** How often people kept the text as AI wrote it. */
export const keptWords = (p: PromptRow): string | null => (answers(p) ? `${Math.round(keptShare(p) * 100)} % kept as written${p.editedCount ? `, else about ${count(Math.round(editSize(p)))} letters changed` : ''}` : null)
const placeOf = (p: PromptRow) => `${p.feature}|${p.language ?? ''}|${p.marketplace ?? ''}`
/** Two or more in use for the same thing: each gets its share of the questions. The better one first. */
export interface Race { feature: string; best: PromptRow; others: PromptRow[]; why: string }
const ENOUGH = 5
export function racesOf(rows: readonly PromptRow[]): Race[] {
  const groups = new Map<string, PromptRow[]>()
  for (const p of rows) if (p.status === 'ACTIVE') groups.set(placeOf(p), [...(groups.get(placeOf(p)) ?? []), p])
  return [...groups.values()].filter((list) => list.length > 1).map((list) => {
    const known = list.every((p) => answers(p) >= ENOUGH)
    const [best, ...others] = [...list].sort((a, b) => (known ? keptShare(b) - keptShare(a) || editSize(a) - editSize(b) : 0) || b.callCount - a.callCount)
    return { feature: best.feature, best, others, why: known ? `${Math.round(keptShare(best) * 100)} % of its texts were kept as written` : `it was asked most often (${plural(best.callCount, 'time')}); too few texts were judged yet` }
  })
}
export const promptOrder = (a: PromptRow, b: PromptRow): number => { const rank = (p: PromptRow) => (p.status === 'ACTIVE' ? 0 : p.status === 'DRAFT' ? 1 : 2); return a.feature.localeCompare(b.feature) || rank(a) - rank(b) || b.version - a.version }

// ── Voices ──
export interface VoiceRow { id: string; brand: string | null; marketplace: string | null; language: string | null; body: string; notes: string | null; isActive: boolean; updatedAt: string }
export interface VoiceForm { brand: string; marketplace: string; language: string; body: string; notes: string }
export const NEW_VOICE: VoiceForm = { brand: '', marketplace: '', language: '', body: '', notes: '' }
export const voiceForm = (v: VoiceRow): VoiceForm => ({ brand: v.brand ?? '', marketplace: v.marketplace ?? '', language: v.language ?? '', body: v.body, notes: v.notes ?? '' })
/** Why a voice cannot be saved; `row`: the one that is changed. A press without a change sends nothing. */
export const voiceHeld = (f: VoiceForm, row: VoiceRow | null): string | null =>
  !f.body.trim() ? 'Write how it should sound.' : row && JSON.stringify(voiceBody(f)) === JSON.stringify(voiceBody(voiceForm(row))) ? 'Nothing is changed yet.' : null
export const voiceBody = (f: VoiceForm) => ({ brand: f.brand.trim() || null, marketplace: f.marketplace || null, language: f.language || null, body: f.body.trim(), notes: f.notes.trim() || null })
