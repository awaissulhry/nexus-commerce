/**
 * How a stored rule runs, and what the server said about a save. Pure.
 *
 *   ruleLevel      the level a rule really has: `enabled` and `autonomyLevel`, as the engine reads them
 *   storedBelt     whose turn it is (`actions[0].control`): 'manual' makes a rule ask at any level
 *   scopeForSave   "every market" is `null`: a key left out would keep the old market
 *   refusalFrom    the server's own sentence, or its list of things to repair, never a bare code
 */

export type RuleLevel = 'OFF' | 'OBSERVE' | 'PROPOSE' | 'AUTO'
/** 'manual': each change waits for a person. 'automate': the level alone decides. */
export type RuleControl = 'manual' | 'automate'

interface StoredRule {
  enabled?: unknown
  autonomyLevel?: unknown
  dryRun?: unknown
  actions?: unknown
}

const isLevel = (v: unknown): v is RuleLevel => v === 'OFF' || v === 'OBSERVE' || v === 'PROPOSE' || v === 'AUTO'

/**
 * The level a stored rule is at: switched off is Off, otherwise its `autonomyLevel`. Only a row without a known level
 * (written before the column existed) falls back to `dryRun`, as `resolveAutonomy` does.
 */
export function ruleLevel(rule: StoredRule): RuleLevel {
  if (rule.enabled === false) return 'OFF'
  if (isLevel(rule.autonomyLevel)) return rule.autonomyLevel
  return rule.dryRun === false ? 'AUTO' : 'PROPOSE'
}

/** The stored Manual/Automate belt (`actions[0].control`). 'manual' makes the engine propose at any level. */
export function storedBelt(rule: StoredRule): RuleControl | null {
  const a0 = Array.isArray(rule.actions) ? (rule.actions[0] as { control?: unknown } | undefined) : undefined
  return a0?.control === 'manual' || a0?.control === 'automate' ? a0.control : null
}

/** 'all' is this form's word for "every market"; the server's is `null` (`undefined` would leave the old market). */
export function scopeForSave(scopeMarket: string): string | null {
  return scopeMarket && scopeMarket !== 'all' ? scopeMarket : null
}

/** A save failed when the answer is not 2xx, or a 2xx carries an `error`. */
export function saveFailed(ok: boolean, body: unknown): boolean {
  return !ok || (body != null && typeof body === 'object' && (body as { error?: unknown }).error != null)
}

/** A string a person can read, not a code such as `not_found` or `gate_not_open`. */
const sentenceOf = (v: unknown): string | null => (typeof v === 'string' && /\s/.test(v.trim()) ? v.trim() : null)

/**
 * The server's own words for a refused save. A 409 from the level route and the untranslatable refusal carry
 * `message`; 4b's and 4c's 400s carry `{ error, problems }` with `error` = the problems joined, so more than one
 * problem is shown as a list instead of one run-on line. Only an answer without a sentence gets one written here.
 */
export function refusalFrom(status: number, body: unknown): { sentence: string; problems: string[] } {
  const b = (body != null && typeof body === 'object' ? body : {}) as { error?: unknown; message?: unknown; problems?: unknown }
  const problems = Array.isArray(b.problems) ? b.problems.filter((p): p is string => typeof p === 'string' && p.trim() !== '').map((p) => p.trim()) : []
  const error = sentenceOf(b.error)
  if (problems.length > 1) {
    return { sentence: error && error !== problems.join(' ') ? error : `The server named ${problems.length} things to fix:`, problems }
  }
  if (problems.length === 1) return { sentence: error ?? problems[0], problems: [] }
  const said = sentenceOf(b.message) ?? error
  if (said) return { sentence: said, problems: [] }
  const code = typeof b.error === 'string' && b.error.trim() ? b.error.trim() : null
  if (status === 404) return { sentence: 'This rule no longer exists. It may have been deleted.', problems: [] }
  if (status >= 500) return { sentence: `The server failed while saving (HTTP ${status}${code ? `, ${code}` : ''}). Try again; if it keeps failing, the rule list shows what is stored.`, problems: [] }
  return { sentence: `The server refused the save${status >= 400 ? ` (HTTP ${status})` : ''}${code ? `: ${code}` : ''}.`, problems: [] }
}
