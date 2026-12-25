/**
 * Keyword Harvest page, Rules view (2026-10-11, lane HRULES) — the words and rules of the harvest rules table, pure and
 * tested in Node.
 *
 * The rows are the Bid page's `BidRuleRow` (GET /api/advertising/harvest/rules answers in that shape so one look serves
 * both pages): the brain first (`id: 'brain'`), a rule's honest mode (`set`, what `acts`, what holds it), what it works on
 * and, for a harvest rule, where it harvested INTO in 7 days (`changed7d`, `.keywords`). The generic parts — modes, holds,
 * the lists of links, the draft — are the Bid page's own (`bid/rules/bidRulesModel.ts`, `ruleChanges.ts`), imported, not
 * copied. Here: what differs for a harvest — the words of each mode, the Last 7 d chips (keywords, not bids), the tiles,
 * the rule's harvests (History) and the Owner's D2 caps on Auto.
 *
 * The Owner's words only: Off · Watch · Ask me · Auto; Brain; Rule; Better · Worse · Too early. Labels, numbers and chips.
 */
import { CHANGE_STATE_TONE, CHANGE_STATE_WORD, type ChangeTone } from '../../bid/_shared/delivery'
import {
  MODE_WORD, heldStep, holdReason, holdWord, isBrain, modeRank, plural,
  type BidMode, type BidRuleRow, type Hold, type Part,
} from '../../bid/rules/bidRulesModel'
import type { CandidateDestination, HistoryRow, RulePreviewAnswer, Verdict } from '../_shared/types'
import { backWhy } from '../searches/searchModel'

export type { BidMode, BidRuleRow, Part }

// ── modes ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What each mode does for a HARVEST rule (the hover help of the Mode list and the panel). */
export const HARVEST_MODE_MEANS: Readonly<Record<BidMode, string>> = {
  OFF: 'Does not run.',
  WATCH: 'Shows what it would add.',
  ASK: 'You approve each harvest.',
  AUTO: 'Harvests by itself, inside its caps.',
}

/** The brain's harvest is set per product (its settings), never as one switch here. */
export const BRAIN_HARVEST_LOCK = 'Set per product: the Brain’s product settings'

/** The Auto line of the Mode list: what it does, then its caps. */

/**
 * Why a step cannot be picked for this row (the Bid page's rule, in this page's words), or null. Auto is held up front on
 * the server's `mode.autoLocked` (HCORE sets it for an Off rule too: "Turn on Watch first"), never offered and then refused
 * with server text (functional walk, SHOULD) — in the cell, the rule window and the bulk Mode list alike. A rule set to Auto
 * has no lock, so "Pick Auto again" stays a pick that is sent.
 */
export function harvestHeldStep(row: BidRuleRow, step: string): string | null {
  // The Bid rule (`heldStep`), and also on a rule set to Auto whose new pick the gate would refuse (HCORE: its lock).
  const lock = step === 'AUTO' && row.mode.set === 'AUTO' && !isBrain(row) ? row.mode.autoLocked : null
  const why = lock ? holdReason(lock) : heldStep(row, step)
  if (!why) return null
  return /^Pick Watch or Ask me first/.test(why) ? 'Turn on Watch first' : plainHoldWords(why)
}

/**
 * The bulk "Mode…" list for the ticked rules: a step any of them cannot take is held with the same reason the cell's list
 * gives (audit S21), never offered silently.
 */
export function bulkModeOptions(rows: readonly BidRuleRow[]): Array<{ value: BidMode; label: string; note: string; heldReason?: string }> {
  return (['OFF', 'WATCH', 'ASK', 'AUTO'] as const).map((m) => {
    const held = rows.map((r) => harvestHeldStep(r, m)).find((x) => !!x) ?? null
    return { value: m, label: MODE_WORD[m], note: held ?? HARVEST_MODE_MEANS[m], ...(held ? { heldReason: held } : {}) }
  })
}

// ── plain words for the API's holds and lines (audit §2) ────────────────────────────────────────────────────────────

/** A hold's words without the server's jargon: "79 campaigns locked" → "Can't change 79 campaigns", test mode → test account. */
export function plainHoldWords(text: string): string {
  return text
    .replace(/^Not on the live-change list, bids held by hand, or the account takes no changes(: )?/i, 'Nexus may not change these campaigns$1')
    .replace(/^(\d+) campaigns? locked$/i, 'Can’t change $1 campaigns')
    .replace(/Amazon test mode/i, 'test account')
    .replace(/The server sends ads changes to Amazon's test account, not the live one\./i, 'Changes go to Amazon’s test account, not the live one.')
}

/**
 * A refusal of the mode route in plain words — never server or developer text (functional walk, SHOULD): the deploy
 * switch reads as the test account, the graduation gate as its first runs, "enabled" as turned on.
 */
export function plainRefusal(text: string): string {
  return plainHoldWords(text)
    .replace(/\s*Set [A-Z][A-Z0-9_]*=\S+ on Railway and redeploy\.?/g, ' Changes go to Amazon’s test account, not the live one.')
    .replace(/\bAUTO only after the graduation gate:\s*/i, 'Auto only after its first runs: ')
    .replace(/Rule must be enabled \(toggle it on first\)/i, 'turn it on first')
    .replace(/\b(\d+) evaluations?\b/gi, '$1 runs')
    .trim()
}

/** An approve refused for the approver's code, in one plain line (functional walk, NICE): never "two-factor". */
export function plainApproveError(a: { code?: string; error?: string } | null | undefined): string {
  if (!a) return 'Not approved'
  if (a.code === 'mfa_required' || a.code === 'mfa_invalid' || a.code === 'mfa_not_enrolled' || /two-factor/i.test(a.error ?? '')) return 'Needs the code from your authenticator app'
  return plainRefusal(a.error ?? 'Not approved')
}

/** A hold as the page shows it: plain label and reason; "Auto: test account" reads "Auto off: test account". */
export function plainHold<H extends Hold>(h: H): H {
  const label = plainHoldWords(holdWord(h.label)).replace(/^Auto: /, 'Auto off: ')
  const reason = h.reason ? plainHoldWords(h.reason) : h.reason
  return { ...h, label, ...(reason !== undefined ? { reason } : {}) }
}

/** A rule's one line in the page's words: "If a term converts → harvest by its mapping" → "If a term sells → its mapped ad group". */
export function ruleLine(sentence: string): string {
  return sentence.replace(/\bconverts\b/g, 'sells').replace(/harvest by its mapping/g, 'its mapped ad group')
}

/** A pick that lets the rule add keywords: up to Ask me (once you approve) or Auto (alone). Watch adds nothing. */
export const canAddKeywords = (from: BidMode, to: BidMode): boolean => (to === 'ASK' || to === 'AUTO') && modeRank(to) > modeRank(from)

// ── last 7 days ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Keywords it harvested in 7 days: the keywords it created that landed (`changed7d.keywords`, else its landed writes). */
export const keywords7d = (row: BidRuleRow): number => Math.max(row.changed7d.keywords ?? 0, isBrain(row) ? row.last7d.written : 0)

/** The cell's chips, most telling first: keywords harvested (History), asks made (Waiting), asks applied, refusals. */
export function harvestLast7Parts(row: BidRuleRow): Part[] {
  const l = row.last7d
  const parts: Part[] = []
  const kw = keywords7d(row)
  if (kw > 0) parts.push({ key: 'keywords', text: plural(kw, 'keyword'), tab: 'history' })
  if (l.asks > 0) parts.push({ key: 'asks', text: `${l.asks} asked`, tab: 'waiting' })
  if (l.applied > 0) parts.push({ key: 'applied', text: `${l.applied} applied`, tab: 'history' })
  if (l.refused > 0) parts.push({ key: 'refused', text: `${l.refused} refused`, tone: 'warning' })
  return parts
}

/** The same in one line (tooltip, CSV, quick filter), with the runs. */
export function harvestLast7Text(row: BidRuleRow): string {
  const parts = harvestLast7Parts(row).map((p) => p.text)
  const runs = row.last7d.runs
  if (!parts.length) return runs ? `${plural(runs, 'run')}, nothing harvested` : 'No runs'
  return [...parts, ...(runs ? [plural(runs, 'run')] : [])].join(' · ')
}

// ── preview ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A preview row the brain owns: its campaign's harvests are the brain's (the plan's `lever` hold, "Brain decides"). */
export const isBrainHeld = (h: { kind?: string; label?: string } | null | undefined): boolean => !!h && (h.kind === 'lever' || /^brain/i.test(h.label ?? ''))

/**
 * What the Preview tab shows (audit S12): the rows that are the rule's own, and the brain's terms as ONE line — the
 * server's own count when it sends one (`brainTerms`), else the rows of the sample. A sample cut at `limit` cannot say
 * how many of the rest are the brain's: then `held` stays the server's total and the line says "of the first N".
 */
export function previewView(p: Pick<RulePreviewAnswer, 'sample' | 'held'> & { brainTerms?: number; brainOwned?: BrainOwned | null }, limit = Number.POSITIVE_INFINITY): { rows: RulePreviewAnswer['sample']; brainTerms: number; ofFirst: number | null; held: number; words: string | null } {
  const brainRows = p.sample.filter((s) => isBrainHeld(s.heldBy))
  const rows = p.sample.filter((s) => !isBrainHeld(s.heldBy))
  // The server's own line (S12): the brain's terms are counted apart, neither in the sample nor in `held`.
  if (p.brainOwned) return { rows, brainTerms: p.brainOwned.terms, ofFirst: null, held: p.held, words: brainWords(p.brainOwned.words) }
  if (typeof p.brainTerms === 'number') return { rows, brainTerms: p.brainTerms, ofFirst: null, held: Math.max(0, p.held - p.brainTerms), words: null }
  const cut = p.sample.length >= limit
  return { rows, brainTerms: brainRows.length, ofFirst: cut ? p.sample.length : null, held: cut ? p.held : Math.max(0, p.held - brainRows.length), words: null }
}

/** The rules preview's line about the brain's terms (POST /rules/preview `brainOwned`). */
export interface BrainOwned { terms: number; mode: string; words: string }

/** The server's words with the page's capital: "the brain" → "the Brain". */
const brainWords = (w: string): string => w.replace(/\bthe brain\b/g, 'the Brain')

/** "54 terms belong to the Brain (Watch: it adds nothing)" — what the brain does with them, in its mode's words. */
export function brainTermsLine(n: number, brainMode: BidMode | null, ofFirst: number | null = null): string {
  const what = brainMode === 'WATCH' ? ' (Watch: it adds nothing)' : brainMode === 'OFF' ? ' (Off: nobody adds them)' : brainMode === 'ASK' ? ' (Ask me: it asks you)' : brainMode === 'AUTO' ? ' (Auto: it adds them)' : ''
  if (ofFirst != null) return `${n} of the first ${ofFirst} terms belong to the Brain${what}`
  return `${plural(n, 'term')} ${n === 1 ? 'belongs' : 'belong'} to the Brain${what}`
}

// ── history (a rule's harvests) ─────────────────────────────────────────────────────────────────────────────────────

export const VERDICT_WORD: Readonly<Record<Verdict, string>> = { better: 'Better', worse: 'Worse', 'too-early': 'Too early' }
export const VERDICT_TONE: Readonly<Record<Verdict, ChangeTone>> = { better: 'success', worse: 'danger', 'too-early': 'neutral' }

/** What became of a harvest, in the page's one set of words (`bid/_shared/delivery.ts`), plus the two a harvest adds. */
export function harvestStatusView(status: string): { word: string; tone: ChangeTone } {
  switch (status) {
    case 'DONE': return { word: CHANGE_STATE_WORD.live, tone: CHANGE_STATE_TONE.live }
    case 'WRITING':
    case 'CAMPAIGN_BUILT': return { word: CHANGE_STATE_WORD.sent, tone: CHANGE_STATE_TONE.sent }
    case 'HALF_DONE': return { word: 'Part live', tone: 'warning' }
    case 'UNDO_PROPOSED': return { word: 'Undo waits', tone: 'warning' }
    case 'UNDONE': return { word: CHANGE_STATE_WORD.undone, tone: CHANGE_STATE_TONE.undone }
    case 'REFUSED':
    case 'FAILED': return { word: CHANGE_STATE_WORD.failed, tone: CHANGE_STATE_TONE.failed }
    default: return { word: status ? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ') : '—', tone: 'neutral' }
  }
}

/**
 * Whether its keyword runs: the keyword's own state when the API sends it, else the undo's words ("its keyword is not
 * running"). A harvest that is placed but whose keyword no longer runs is never called Live (audit M3).
 */
export function keywordRuns(r: Pick<HistoryRow, 'undo' | 'status'> & { keyword?: unknown }): boolean {
  const k = r.keyword as { state?: string | null } | null | undefined
  if (k && typeof k === 'object' && k.state) return k.state === 'ENABLED'
  return !/not running/i.test(r.undo?.why ?? '')
}

/** What became of a harvest as History shows it: the delivery word, "Not running" for a placed one whose keyword stopped. */
export function historyStateView(r: Pick<HistoryRow, 'undo' | 'status'> & { keyword?: unknown }): { word: string; tone: ChangeTone } {
  if ((r.status === 'DONE' || r.status === 'HALF_DONE') && !keywordRuns(r)) return { word: 'Not running', tone: 'neutral' }
  return harvestStatusView(r.status)
}

/** The Undo of one harvest: offered, or why not in Terms' short words ("Already undone"). */
export function harvestUndoView(r: Pick<HistoryRow, 'undo' | 'status'>): { kind: 'undo' } | { kind: 'cant'; reason: string } {
  if (r.undo.available) return { kind: 'undo' }
  if (r.status === 'UNDONE') return { kind: 'cant', reason: 'It is taken back already' }
  return { kind: 'cant', reason: backWhy(r.undo.why) }
}

// ── waiting asks (Terms' own rows and review; re-audit N-M1) ────────────────────────────────────────────────────────

/** Where a candidate would go, in words: "Campaign › Ad group", or "New · <name>" for a campaign to build. */
export function destinationWords(d: CandidateDestination | null | undefined): string {
  if (!d) return '—'
  if (d.kind === 'new') return `New · ${d.plan.name}`
  return [d.campaign.name, d.adGroup.name].filter(Boolean).join(' › ')
}

// ── effect: what became of its harvests ─────────────────────────────────────────────────────────────────────────────

