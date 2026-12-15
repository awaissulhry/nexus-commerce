/**
 * FBA home › Rules (`?view=rules`, board F02FbaRuleEditor top half; spec P2 §B4, §B6) — the pure part of the view: the
 * automation read (`GET /api/fba/inbound/automation`: the business's chosen level, the server switch, the kill switch,
 * the run time and every rule with its last run), the level card's run line and "Changed" line, the window the address
 * opens (`?rule=new|settings|<id>`), and the Safety card's words from the settings. Framework-free (Node tests).
 */
import { readRules, type Rule } from './ruleEditorModel'
import { FBA_RUN_AT_DEFAULT, serverSwitchWords } from '../fbaLevel'
import { LEVEL_WORDS, asLevel, type FbaSettings, type Level } from './settingsModel'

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

/** The window the address opens: `?rule=new` · `?rule=settings` · `?rule=<id>`; null = none. */
export type RuleWindow = { kind: 'new' } | { kind: 'settings' } | { kind: 'rule'; id: string } | null
export function ruleWindowOf(query: string): RuleWindow {
  const raw = new URLSearchParams(query).get('rule')?.trim()
  if (!raw) return null
  if (raw === 'new') return { kind: 'new' }
  if (raw === 'settings') return { kind: 'settings' }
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

/** The newest finished run of any rule (the level card's "last …"). */
export function lastRunOf(rules: readonly Rule[]): Rule['lastRun'] {
  let best: Rule['lastRun'] = null
  for (const r of rules) {
    const run = r.lastRun
    if (!run?.finishedAt) continue
    if (!best?.finishedAt || run.finishedAt > best.finishedAt) best = run
  }
  return best
}

/**
 * "Runs daily 02:00 Rome · last 14 Dec 02:00 done · next 15 Dec 02:00" — and what is true instead when it does not run:
 * stopped by the kill switch, the level Off, or the server switch Off.
 */
export function runLine(a: AutomationRead, timeZone: string): { text: string; last: { at: string; status: string } | null; next: string | null } {
  const run = lastRunOf(a.rules)
  const last = run?.finishedAt ? { at: fmt(run.finishedAt, timeZone) ?? '—', status: run.status === 'DONE' ? 'done' : run.status.toLowerCase() } : null
  const next = fmt(a.nextRunAt, timeZone)
  const head = a.kill ? 'Stopped by the kill switch' : a.level === 'OFF' ? `No daily run: the level in force is Off` : `Runs daily ${a.runAt} Rome`
  return { text: head, last, next }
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

/** The Safety card (board F02, right): the business's limits in words; "—" where the server has none set. */
export function safetyItems(s: FbaSettings | null): Array<{ label: string; value: string }> {
  return [
    { label: 'Max units a day', value: s ? (s.fbaAutoMaxUnitsPerRun !== null ? `${s.fbaAutoMaxUnitsPerRun} across every proposal of a day` : 'No limit set') : '—' },
    { label: 'Skip the whole run', value: s ? `FBA stock read older than ${s.fbaAutoStaleHours} h, or it failed` : '—' },
    { label: 'Skip one SKU', value: s ? `Inbound at Amazon stuck more than ${s.fbaAutoIgnoreStuckDays} d · Amazon’s inbound older than 48 h` : '—' },
    { label: 'A card nobody decides', value: 'Expires after 3 days; the next run makes a new one' },
    { label: 'Never', value: 'Changes an FBA quantity or calls Amazon' },
    { label: 'Kept', value: 'Run log 90 days' },
  ]
}

export const RULES_COPY = {
  levelTitle: 'Automation level · this business',
  levelSub: "The lower of this and each rule's own level counts. Approve always makes a DRAFT; Send to Amazon stays a person's click.",
  stop: 'Stop automation',
  start: 'Start automation again',
  killOwner: 'Anyone may stop. Only the Owner can start again.',
  serverRun: 'Daily run on this server',
  serverRunWords: 'server switch; Off stops every business',
  changed: 'Changed',
  defaultsTitle: 'Business defaults',
  defaultsSub: 'Every rule starts from these; a rule may change its own days and pack.',
  editSettings: 'Edit in Settings',
  keepBack: 'Keep back for our own shop',
  safetyTitle: 'Safety',
  newRule: 'New rule',
  runNow: 'Run now — watch only',
  edit: 'Open the rule',
  delete: 'Delete rule',
  emptyTitle: 'No FBA rules yet',
  emptyText: 'A rule names a market, a From warehouse and which SKUs; it starts Off. Nothing runs until a rule and the business level are switched on.',
} as const
