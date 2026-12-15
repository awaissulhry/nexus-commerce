/**
 * FBA home › Rules (`?view=rules`, board F02FbaRuleEditor top half; spec P2 §B4, §B6) — the pure part of the view: the
 * automation read (`GET /api/fba/inbound/automation`: the business's chosen level, the server switch, the kill switch,
 * the run time and every rule with its last run), the level card's run line and "Changed" line, the window the address
 * opens (`?rule=new|settings|<id>`), and the Safety card's words from the settings. Framework-free (Node tests).
 */
import { readRules, type Rule } from './ruleEditorModel'
import { FBA_RUN_AT_DEFAULT, serverSwitchWords } from '../fbaLevel'
import { LEVEL_WORDS, asLevel, type Level } from './settingsModel'

export const AUTOMATION_ROUTE = '/api/fba/inbound/automation'

export interface AutomationRead {
  /** The level in force (the lowest of the business's choice and the server switch). */
  level: Level
  /** The business's own choice (the switch a person moves); the level in force when no choice is stored. */
  chosen: Level
  changed: { at: string | null; by: string | null; reason: string | null } | null
  /** The server switch: the highest level the env allows, and why. */
  ceiling: string | null
  ceilingReason: string | null
  kill: boolean
  runAt: string
  nextRunAt: string | null
  rules: Rule[]
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

export function readAutomation(status: number, body: unknown): AutomationRead {
  if (status < 200 || status >= 300 || !isRecord(body)) {
    throw new Error(isRecord(body) && typeof body.error === 'string' ? body.error : `The server answered ${status}.`)
  }
  const level: Level = asLevel(body.level) ?? 'OFF'
  const sw = isRecord(body.switched) ? body.switched : null
  const env = isRecord(body.env) ? body.env : {}
  return {
    level,
    chosen: (sw && asLevel(sw.mode)) || level,
    changed: sw ? { at: str(sw.setAt), by: str(sw.setBy), reason: str(sw.reason) } : null,
    ceiling: str(env.ceiling),
    ceilingReason: str(env.reason),
    kill: body.kill === true,
    runAt: str(body.runAt) ?? FBA_RUN_AT_DEFAULT,
    nextRunAt: str(body.nextRunAt),
    rules: readRules(body.rules),
  }
}

/** The window the address opens: `?rule=new` · `?rule=settings` · `?rule=limits` (FW-21, F33) · `?rule=<id>`; null = none. */
export type RuleWindow = { kind: 'new' } | { kind: 'settings' } | { kind: 'limits' } | { kind: 'rule'; id: string } | null
export function ruleWindowOf(query: string): RuleWindow {
  const raw = new URLSearchParams(query).get('rule')?.trim()
  if (!raw) return null
  if (raw === 'new') return { kind: 'new' }
  if (raw === 'settings') return { kind: 'settings' }
  if (raw === 'limits') return { kind: 'limits' }
  return { kind: 'rule', id: raw }
}

const fmt = (iso: string | null, timeZone: string, withTime = true) => {
  if (!iso) return null
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(at)
  if (!withTime) return day
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(at)
  return `${day} ${time}`
}

/** "12 Dec 17:40 · set to Propose · Seeded: …" — what the stored switch says; null when nobody moved it yet. */
export function changedLine(a: AutomationRead, timeZone: string): string | null {
  if (!a.changed?.at) return null
  const at = fmt(a.changed.at, timeZone)
  return [at, `set to ${LEVEL_WORDS[a.chosen]}`, a.changed.reason].filter(Boolean).join(' · ')
}

/** The server switch ("Daily run on this server"): On unless the env holds every business at Off. */
export const serverRunOn = (a: Pick<AutomationRead, 'ceiling'>) => a.ceiling !== 'OFF'

/** The level in force is lower than the business's choice: say why (server switch or kill switch). */
export function cappedWords(a: AutomationRead): string | null {
  if (a.kill) return 'The kill switch is on: no run, and Run now is held, until the Owner starts the automation again.'
  // R-V4: the server switch in plain words, never the env variable the API's reason names.
  if (a.level !== a.chosen) return `Chosen: ${LEVEL_WORDS[a.chosen]}. In force: ${LEVEL_WORDS[a.level]} — ${serverSwitchWords(a.ceiling) ?? 'the server switch holds it lower'}.`
  return null
}

export const RULES_COPY = {
  start: 'Start automation again',
  defaultsTitle: 'Business defaults',
  editSettings: 'Edit in Settings',
  newRule: 'New rule',
  runNow: 'Run now — watch only',
  edit: 'Open the rule',
  emptyTitle: 'No FBA rules yet',
  emptyText: 'A rule names a market, a From warehouse and which SKUs; it starts Off. Nothing runs until a rule and the business level are switched on.',
} as const
