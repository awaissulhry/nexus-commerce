/**
 * The four ways a rule runs, as this page shows them, and what the server is asked for when one is picked.
 *
 *   Off      the rule is stored and does nothing            level OFF
 *   Watch    it notes what it would do                      level OBSERVE
 *   Ask me   each change waits for a person                 level PROPOSE
 *   Auto     it changes by itself                           level AUTO, only when the server's own checks are passed
 *
 * The first action of a rule made here also says whose turn it is: 'manual' asks at any level, so "Watch" and "Auto" need
 * 'automate'. That word alone never lets a rule change anything: the level does.
 */
import { ruleLevel, storedBelt, type RuleControl, type RuleLevel } from '../_shared/ruleBuilderSave'

export type Mode = 'OFF' | 'WATCH' | 'ASK' | 'AUTO'
export const MODES: readonly Mode[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
export const MODE_WORD: Record<Mode, string> = { OFF: 'Off', WATCH: 'Watch', ASK: 'Ask me', AUTO: 'Auto' }
export const MODE_SAYS: Record<Mode, string> = { OFF: 'saved, not running', WATCH: 'watches and changes nothing', ASK: 'asks you before each change', AUTO: 'changes by itself' }
export const LEVEL_OF: Record<Mode, RuleLevel> = { OFF: 'OFF', WATCH: 'OBSERVE', ASK: 'PROPOSE', AUTO: 'AUTO' }
const MODE_OF: Record<RuleLevel, Mode> = { OFF: 'OFF', OBSERVE: 'WATCH', PROPOSE: 'ASK', AUTO: 'AUTO' }

/** How a stored rule runs today. On Auto or on Watch with 'manual' it asks: so it is "Ask me", the same word as in the lists. */
export function modeOf(rule: Parameters<typeof ruleLevel>[0]): Mode {
  const mode = MODE_OF[ruleLevel(rule)]
  return mode !== 'OFF' && storedBelt(rule) === 'manual' ? 'ASK' : mode
}
export const beltFor = (mode: Mode): RuleControl | null => (mode === 'WATCH' || mode === 'AUTO' ? 'automate' : mode === 'ASK' ? 'manual' : null)

/** The mode to ask the server for after the save; null = nothing to ask. A new rule is born off, and never asks for Auto. */
export const modeToSend = (chosen: Mode, was: Mode | null): Mode | null => (was == null ? (chosen === 'OFF' ? null : chosen === 'AUTO' ? 'ASK' : chosen) : chosen === was ? null : chosen)

/** GET /advertising/automation-rules/:id/gate-status */
export interface Gate { gateOpen: boolean; daysInDryRun: number; observationDaysRequired: number; checks: Array<{ id: string; label: string; detail: string; passed: boolean }> }
const PROOF = ['OBSERVATION_WINDOW', 'HAS_EVALUATIONS', 'HAS_MATCHES']
const count = (g: Gate, id: string): number => Number(/^\d+/.exec(g.checks.find((c) => c.id === id)?.detail ?? '')?.[0] ?? 0)

export interface AutoState { open: boolean; says: string | null; /** 0 to 100: how far it is on its way; null when it cannot come there as it is. */ progress: number | null; ready: boolean }
export const AUTO_RULE = 'Does it by itself. Opens when the rule is 14 days old, with 10 checks and 1 find. Watch and Ask me both count.'
/**
 * May "Auto" be picked, and why not. The server decides again when the page is saved; the page never opens it on its own.
 * `held`: a negative rule that always asks, in its own words. `only`: what comes first for one that may.
 */
export function autoState(o: { was: Mode | null; gate: Gate | null | 'notRead'; held?: string | null; only?: string }): AutoState {
  const s = stateOf(o)
  return o.only && !o.held && !s.open ? { ...s, says: `${o.only} ${(s.says ?? AUTO_RULE).replace(/^Does it by itself\. /, '')}` } : s
}
function stateOf(o: { was: Mode | null; gate: Gate | null | 'notRead'; held?: string | null }): AutoState {
  if (o.held) return { open: false, says: o.held, progress: null, ready: false }
  if (o.was === 'AUTO') return { open: true, says: 'Does it by itself, inside its limits. It is on Auto now.', progress: 100, ready: true }
  if (o.was == null) return { open: false, says: null, progress: 0, ready: false }
  if (o.gate === 'notRead') return { open: false, says: 'Nexus could not read how far this rule is, so Auto stays closed for now.', progress: 0, ready: false }
  if (!o.gate) return { open: false, says: null, progress: 0, ready: false }
  const g = o.gate, days = Math.min(g.daysInDryRun, 9999), checks = count(g, 'HAS_EVALUATIONS'), finds = count(g, 'HAS_MATCHES')
  const progress = Math.round((Math.min(1, days / g.observationDaysRequired) + Math.min(1, checks / 10) + Math.min(1, finds)) / 3 * 100)
  if (g.gateOpen) return { open: true, says: 'Does it by itself, inside its limits. This rule passed the test: it is old enough, and it found something.', progress: 100, ready: true }
  const proof = g.checks.every((c) => c.passed || !PROOF.includes(c.id))
  if (!proof) return { open: false, says: `${AUTO_RULE.replace(' Watch and Ask me both count.', '')} Now: ${days} ${days === 1 ? 'day' : 'days'}, ${checks} ${checks === 1 ? 'check' : 'checks'}, ${finds} ${finds === 1 ? 'find' : 'finds'}.`, progress, ready: false }
  const enabled = g.checks.find((c) => c.id === 'RULE_ENABLED')?.passed !== false
  return { open: false, says: enabled ? 'The rule passed its test, but Nexus may not change anything at Amazon from here yet.' : 'The rule passed its test, but it is off. Save it on Ask me first.', progress, ready: true }
}
