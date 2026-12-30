import { said, saidAlways } from '../core/errors'
import type { BusinessDate } from '../core/time'
import { oneDay } from './one-day'
import { ALERT_CHANNELS, KINDS, thresholdOf, type AlertChannel, type AlertSeverity, type RuleKind, type Words } from './kinds'
import { JOB_TOPICS } from '../integration-health/jobs'
import { UPDATE_TROUBLES } from '../integration-health/server-update'

/**
 * Stored alerts and how a rule's evaluation turns into them (B-W2a-33; ANA-036; design home.alerts "Open alerts" with the
 * popup alert, "Rules" with the popup rule), pure. apps/factory-api platform/alerts applies them; the database
 * (alerts.prisma, …_platform_w2a_guards) holds the same shape:
 *
 *   an alert   ONE firing of a rule for one record: born OPEN with nothing done; OPEN → ACKNOWLEDGED → RESOLVED, or
 *              OPEN → RESOLVED; resolved, it changes no more. Assigned (to an office person who may handle it), snoozed
 *              (off the lists until a time, at most 30 days), resolved by a person WITH A NOTE saying what was done
 *              (HANDLED), or by the system when the condition no longer holds (CLEARED). Every one of those is in its
 *              history (AlertEvent, append-only), with the same actor and time.
 *   its key    `<kind>:<record id>`: one unresolved alert per kind and record, whichever rule of the kind raised it
 *              (two rules of a kind that both find a record raise ONE alert: the most specific rule's, a site's before a
 *              company's before the tenant's). The next one after a resolution is a new alert (occurrence + 1), and only
 *              when the rule's cooldown has passed since the last one was raised (at most once per cooldown per record).
 *
 * Nobody is counted: the lists filter by "assigned to me" and "unassigned", never by another person, and no total per
 * person exists (Statuto dei Lavoratori art. 4; Owner answer W1). An alert's facts carry no money.
 */

export const ALERT_STATES = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED'] as const
export type AlertState = (typeof ALERT_STATES)[number]
export const ALERT_RESOLUTIONS = ['HANDLED', 'CLEARED'] as const
export type AlertResolution = (typeof ALERT_RESOLUTIONS)[number]

/** The tiles of home.alerts ("Open for me · Critical · Unassigned · Acknowledged · Resolved today"): saved filters. */
export const ALERT_TILES = ['OPEN_FOR_ME', 'CRITICAL', 'UNASSIGNED', 'ACKNOWLEDGED', 'RESOLVED_TODAY'] as const
export type AlertTile = (typeof ALERT_TILES)[number]

/** What a person may do with an alert (the popup's buttons). */
export const ALERT_VERBS = ['ACKNOWLEDGE', 'ASSIGN', 'SNOOZE', 'RESOLVE'] as const
export type AlertVerb = (typeof ALERT_VERBS)[number]

/** A snooze lasts at most this long. */
export const SNOOZE_MAX_DAYS = 30
export const NOTE_MAX = 1000
/** The most alerts one bulk acknowledge takes. */
export const BULK_MAX = 200

export const ALERT_REFUSALS = {
  RESOLVED: saidAlways('This alert is resolved: it changes no more.', 'Questo avviso è risolto: non cambia più.'),
  ALREADY_ACKNOWLEDGED: saidAlways('This alert is acknowledged already.', 'Questo avviso è già preso in carico.'),
  ALREADY_ASSIGNED: saidAlways('This alert is assigned to this person already.', 'Questo avviso è già di questa persona.'),
  NOT_ASSIGNED: saidAlways('This alert is not assigned to anyone.', 'Questo avviso non è di nessuno.'),
} as const
export type AlertRefusal = keyof typeof ALERT_REFUSALS

export const RULE_REFUSALS = {
  BUILT_IN_KIND: saidAlways('A built-in rule keeps its kind; add a rule to watch something else.', 'Una regola già pronta tiene il suo tipo: per controllare altro aggiungi una regola.'),
  NO_BELL: saidAlways('An alert rule tells through the bell (IN_APP): e-mail alone is not sent before the notification preferences (W2b); people get alerts by e-mail only in the daily digest they turn on.', 'Una regola avvisa nell’app: la sola e-mail non basta. Per e-mail gli avvisi arrivano solo nel riepilogo giornaliero, per chi lo accende.'),
  SITE_NEEDS_COMPANY: saidAlways('A site is named only with its company.', 'Uno stabilimento si sceglie solo con la sua società.'),
} as const
export type RuleRefusal = keyof typeof RULE_REFUSALS

export const isResolved = (alert: { readonly state: string }): boolean => alert.state === 'RESOLVED'
export const isSnoozedNow = (alert: { readonly snoozedUntil: Date | null }, now: Date): boolean => alert.snoozedUntil !== null && alert.snoozedUntil.getTime() > now.getTime()

/** Why a snooze time is refused, or null: it must be later than now and at most 30 days ahead. */
export function snoozeProblem(until: Date, now: Date): string | null {
  if (Number.isNaN(until.getTime()) || until.getTime() <= now.getTime()) return said('Snooze until a time later than now.', 'Rimanda a un’ora più tardi di adesso.')
  if (until.getTime() - now.getTime() > SNOOZE_MAX_DAYS * 86_400_000) return said(`Snooze for at most ${SNOOZE_MAX_DAYS} days.`, `Rimanda al massimo di ${SNOOZE_MAX_DAYS} giorni.`)
  return null
}

/** A resolution's note, trimmed, or the problem: it says what was done. */
export function resolveNote(note: string): { readonly note: string } | { readonly problem: string } {
  const text = note.trim()
  if (text === '') return { problem: said('Say what was done: a resolution needs a note.', 'Scrivi che cosa è stato fatto: per risolvere serve una nota.') }
  if (text.length > NOTE_MAX) return { problem: said(`A note has at most ${NOTE_MAX} characters.`, `Una nota ha al massimo ${NOTE_MAX} caratteri.`) }
  return { note: text }
}

/** The verbs a person who may handle the alert has now (none on a resolved one). */
export function verbsOf(alert: { readonly state: string }, mayHandle: boolean): AlertVerb[] {
  if (!mayHandle || isResolved(alert)) return []
  return alert.state === 'OPEN' ? ['ACKNOWLEDGE', 'ASSIGN', 'SNOOZE', 'RESOLVE'] : ['ASSIGN', 'SNOOZE', 'RESOLVE']
}

export const dedupeKeyOf = (kind: string, recordId: string, subKey?: string | null): string => `${kind}:${recordId}${subKey ? `:${subKey}` : ''}`


// ---- whom an alert is for -------------------------------------------------------------------------------------------------

/** A record's place, as an alert keeps it. */
export interface AlertScope {
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
}

/** A live role assignment, as the API reads it (platform/auth/roles heldRoles). */
export interface HeldRole {
  readonly roleId: string
  /**
   * An Owner stands in for a role nobody holds (platform/alerts/stand-in): these are the people who do hold it. Where one of them reaches the
   * record's place, the Owner does not stand in there. Absent: the person holds the role themselves.
   */
  readonly unless?: readonly HeldRole[]
  readonly scope: { readonly allCompanies: boolean; readonly companyIds: readonly string[]; readonly siteIds: readonly string[]; readonly partyIds: readonly string[] }
}

/** Whether this assignment of the role reaches the record's place (its company, site and party; empty sets: all of them). */
export function roleReaches(held: HeldRole, scope: AlertScope): boolean {
  const { allCompanies, companyIds, siteIds, partyIds } = held.scope
  if (scope.companyId !== null && !allCompanies && !companyIds.includes(scope.companyId)) return false
  if (scope.siteId !== null && siteIds.length > 0 && !siteIds.includes(scope.siteId)) return false
  if (scope.partyId !== null && partyIds.length > 0 && !partyIds.includes(scope.partyId)) return false
  return true
}

const holdsAt = (role: HeldRole, roleId: string, scope: AlertScope): boolean => role.roleId === roleId && roleReaches(role, scope) && !(role.unless ?? []).some((other) => roleReaches(other, scope))

/**
 * Whether a person is among a rule's recipients for this place: they hold its role there, or they are an Owner and nobody holds it there. A rule
 * without a role tells nobody by role.
 */
export const isRecipient = (held: readonly HeldRole[], recipientRoleId: string | null, scope: AlertScope): boolean => recipientRoleId !== null && held.some((role) => holdsAt(role, recipientRoleId, scope))

/** Whether they are told only because nobody has the rule's role at this place: a row says it. */
export const standsIn = (held: readonly HeldRole[], recipientRoleId: string | null, scope: AlertScope): boolean =>
  isRecipient(held, recipientRoleId, scope) && !held.some((role) => role.unless === undefined && holdsAt(role, recipientRoleId!, scope))

/**
 * "Open for me": unresolved, not snoozed now, and mine: assigned to me, or nobody's yet and its rule tells me (I hold its
 * recipient role at the record's place).
 */
export function isForMe(alert: { readonly state: string; readonly snoozedUntil: Date | null; readonly assignedToId: string | null }, me: string, recipient: boolean, now: Date): boolean {
  if (isResolved(alert) || isSnoozedNow(alert, now)) return false
  return alert.assignedToId === me || (alert.assignedToId === null && recipient)
}

// ---- a rule's place ----------------------------------------------------------------------------------------------------------

export interface RulePlace {
  readonly companyId: string | null
  readonly siteId: string | null
}

/**
 * Whether a rule's place covers a record: no company = everywhere; a company = its records (a record of no company, such
 * as a shared certificate, belongs to every company); a site = that site's records, and its company's records of no site
 * (an order, an invoice: they belong to the company).
 */
export function placeCovers(rule: RulePlace, scope: Pick<AlertScope, 'companyId' | 'siteId'>): boolean {
  if (rule.companyId !== null && scope.companyId !== null && scope.companyId !== rule.companyId) return false
  if (rule.siteId !== null && scope.siteId !== null && scope.siteId !== rule.siteId) return false
  return true
}

/** How specific a place is: a site 2, a company 1, everywhere 0. */
export const specificity = (rule: RulePlace): number => (rule.siteId !== null ? 2 : rule.companyId !== null ? 1 : 0)

// ---- an evaluation -------------------------------------------------------------------------------------------------------------

/** A record a rule's evaluation found (what the evaluator of its kind returned for that rule's numbers and place). */
export interface Finding {
  readonly recordType: string
  readonly recordId: string
  readonly label: string
  readonly scope: AlertScope
  readonly subKey?: string | null
  /** Why: the numbers it fired on and what was found (no money; dates as YYYY-MM-DD). */
  readonly facts: Readonly<Record<string, string | number | boolean | null>>
}

/** An enabled rule of the kind, as the evaluation sees it. */
export interface EvaluatedRule extends RulePlace {
  readonly id: string
  readonly severity: AlertSeverity
  readonly cooldownMinutes: number
  readonly createdAt: Date
}

/** An alert of the kind as stored (the key's latest occurrence, resolved or not). */
export interface KeyState {
  readonly alertId: string
  readonly dedupeKey: string
  readonly recordId: string
  readonly occurrence: number
  readonly raisedAt: Date
  readonly resolved: boolean
}

export interface RaisePlan {
  readonly rule: EvaluatedRule
  readonly finding: Finding
  readonly dedupeKey: string
  readonly occurrence: number
}

export interface EvaluationPlan {
  /** New alerts (no unresolved one of the key, and the rule's cooldown passed since the key's last one). */
  readonly raise: readonly RaisePlan[]
  /** Unresolved alerts the system resolves: no enabled rule of the kind finds their record now. */
  readonly clear: readonly string[]
  /** Found again while an alert of the key is unresolved: nothing to do. */
  readonly kept: number
  /** Found, but the key's last alert was raised within the cooldown: not raised again yet. */
  readonly cooling: number
}

/** The rule that raises a record found by several rules of a kind: the most specific place, then the oldest rule. */
function winner(rules: readonly EvaluatedRule[]): EvaluatedRule {
  return [...rules].sort((a, b) => specificity(b) - specificity(a) || a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))[0]!
}

/**
 * One evaluation of a kind: each enabled rule's findings (already for its numbers and place), the latest alert of each
 * key, and whether this pass may raise (a DATE kind's pass only clears: its alerts are raised by their timers). `only`:
 * the records this pass looked at (a recheck after an event); alerts of other records are left alone.
 */
export function planEvaluation(input: {
  readonly kind: string
  readonly findings: ReadonlyMap<string, readonly Finding[]>
  readonly rules: readonly EvaluatedRule[]
  readonly latest: readonly KeyState[]
  readonly now: Date
  readonly raise: boolean
  readonly only?: ReadonlySet<string> | undefined
}): EvaluationPlan {
  const byKey = new Map<string, { finding: Finding; rules: EvaluatedRule[] }>()
  for (const rule of input.rules) {
    for (const finding of input.findings.get(rule.id) ?? []) {
      if (input.only && !input.only.has(finding.recordId)) continue
      const key = dedupeKeyOf(input.kind, finding.recordId, finding.subKey)
      const entry = byKey.get(key) ?? { finding, rules: [] }
      entry.rules.push(rule)
      byKey.set(key, entry)
    }
  }
  const latest = new Map(input.latest.map((state) => [state.dedupeKey, state]))
  const raise: RaisePlan[] = []
  let kept = 0
  let cooling = 0
  if (input.raise) {
    for (const [dedupeKey, { finding, rules }] of [...byKey].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const last = latest.get(dedupeKey)
      if (last && !last.resolved) {
        kept++
        continue
      }
      const rule = winner(rules)
      if (last && input.now.getTime() - last.raisedAt.getTime() < rule.cooldownMinutes * 60_000) {
        cooling++
        continue
      }
      raise.push({ rule, finding, dedupeKey, occurrence: (last?.occurrence ?? 0) + 1 })
    }
  } else {
    kept = [...byKey.keys()].filter((key) => latest.get(key)?.resolved === false).length
  }
  const clear = input.latest
    .filter((state) => !state.resolved && !byKey.has(state.dedupeKey) && (!input.only || input.only.has(state.recordId)))
    .map((state) => state.alertId)
    .sort()
  return { raise, clear, kept, cooling }
}

// ---- words ---------------------------------------------------------------------------------------------------------------

export type Locale = 'en' | 'it'
const pick = (words: Words, locale: Locale): string => words[locale]

/** How often at most, in words: 0 → every time it is found; 60 → at most once an hour; 1440 → at most once a day. */
export function cooldownWords(minutes: number, locale: Locale = 'en'): string {
  const it = locale === 'it'
  if (minutes <= 0) return it ? 'ogni volta che lo trova' : 'every time it is found'
  if (minutes % 1440 === 0) {
    const days = minutes / 1440
    return days === 1 ? (it ? 'al massimo una volta al giorno' : 'at most once a day') : it ? `al massimo una volta ogni ${days} giorni` : `at most once every ${days} days`
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60
    return hours === 1 ? (it ? "al massimo una volta all'ora" : 'at most once an hour') : it ? `al massimo una volta ogni ${hours} ore` : `at most once every ${hours} hours`
  }
  return it ? `al massimo una volta ogni ${minutes} minuti` : `at most once every ${minutes} minutes`
}

const CHANNEL_WORDS: Readonly<Record<AlertChannel, Words>> = Object.freeze({ IN_APP: { en: 'the bell', it: 'la campanella' }, EMAIL: { en: 'e-mail', it: 'e-mail' } })
export const channelsWords = (channels: readonly AlertChannel[], locale: Locale = 'en'): string =>
  ALERT_CHANNELS.filter((channel) => channels.includes(channel))
    .map((channel) => pick(CHANNEL_WORDS[channel], locale))
    .join(locale === 'it' ? ' e ' : ' and ')

/** The "when" of a rule's sentence, from its numbers. */
function whenWords(kind: RuleKind, threshold: Record<string, number | boolean>, locale: Locale): string {
  const it = locale === 'it'
  const n = (key: string): number => Number(threshold[key] ?? 0)
  const working = threshold.workingDays === true
  const days = (count: number) => (it ? `${count} ${working ? 'giorni lavorativi' : count === 1 ? 'giorno' : 'giorni'}` : `${count} ${working ? 'working ' : ''}day${count === 1 ? '' : 's'}`)
  switch (kind) {
    case 'ORDER_LATE_RISK':
      return it ? `Quando un ordine è promesso entro ${days(n('daysBeforePromise'))} e non è pronto, è in ritardo, o il reparto dice che lo sarà` : `When an order is promised within ${days(n('daysBeforePromise'))} and is not ready, is late, or the floor says it will be`
    case 'HOLD_TOO_LONG':
      return it ? `Quando qualcosa resta bloccato più di ${n('hours')} h` : `When goods are on hold longer than ${n('hours')} h`
    case 'MATERIAL_SHORT':
      return it ? 'Quando manca materiale per un ordine di lavoro rilasciato' : 'When material is short for a released work order'
    case 'APPROVAL_OVERDUE':
      return it ? `Quando un'approvazione aspetta più di ${n('hours')} h` : `When an approval waits longer than ${n('hours')} h`
    case 'PO_NOT_CONFIRMED':
      // B-W2a-69: the order's confirm-by time; the days only for an order sent without one.
      return it
        ? `Quando un ordine di acquisto non è confermato entro l'ora chiesta al fornitore (senza un'ora: ${days(n('days'))} dopo l'invio)`
        : `When a purchase order is not confirmed by the time the supplier was asked to answer by (none asked: ${days(n('days'))} after it was sent)`
    case 'CERTIFICATE_EXPIRING':
      return it ? `${days(n('daysBefore'))} prima che un certificato scada` : `${days(n('daysBefore'))} before a certificate expires`
    case 'INVOICE_DEADLINE':
      return it ? `${days(n('daysBefore'))} prima della scadenza per fatturare la merce di un DDT` : `${days(n('daysBefore'))} before the deadline to invoice a DDT's goods`
    case 'INTEGRATION_FAILING':
      return it ? `Quando un collegamento non funziona da più di ${n('hours')} h` : `When a connection has not worked for more than ${n('hours')} h`
    case 'JOB_FAILING':
      return it ? `Quando un lavoro automatico fallisce ${n('fails')} volte di seguito (uno di una volta al giorno: la prima), o non parte per il doppio del suo tempo` : `When work that runs by itself fails ${n('fails')} times in a row (work of once a day: the first time), or does not run for twice its time`
    case 'WORKING_TIME_LIMIT':
      return it ? 'Quando qualcuno si avvicina a un limite di orario o lo supera' : 'When someone comes close to a working-time limit, or passes it'
    // B-W2b-314
    case 'LOW_STOCK':
      return it ? 'Quando un materiale scende sotto il minimo dei suoi parametri di pianificazione' : 'When a material falls below the minimum of its planning parameters'
    // B-W2b-350: the supply alerts.
    case 'PO_CONFIRMED_LATE':
      return it
        ? `Quando il fornitore conferma una riga di un ordine di acquisto almeno ${days(n('days'))} dopo il giorno in cui serve`
        : `When a supplier confirms a purchase order line at least ${days(n('days'))} later than the day it is needed`
    case 'SUPPLIER_STATUS_CHANGED':
      return it
        ? `Quando un fornitore viene approvato con condizioni, sospeso, bloccato o reso inattivo (avviso per ${days(n('days'))})`
        : `When a supplier is approved with conditions, put on hold, blocked or made inactive (an alert for ${days(n('days'))})`
    // B-W2b-385 (NT1:04)
    case 'RETURN_ARRIVED_LATE':
      return it ? 'Quando la merce di un reso arriva dopo la sua scadenza' : 'When the goods of a return arrive after their deadline'
    // B-W2b-409 (LOG-089)
    case 'EXIT_PROOF_MISSING':
      return it
        ? "Quando la prova dell'uscita di un'esportazione manca ancora dopo i giorni della sua dichiarazione"
        : "When an export's proof of exit is still missing after its declaration's days"
    // B-W2b-416 (FIN-050)
    case 'MARGIN_BELOW_FLOOR':
      return it ? "Quando il margine di un ordine, stimato ora o finale, scende sotto il suo margine minimo" : "When an order's margin, as estimated now or final, falls below its margin floor"
    // B-W2b-GB02 (G146)
    case 'STAMP_DUTY_DUE':
      return it ? `${days(n('daysBefore'))} prima della scadenza dell'imposta di bollo di un trimestre non ancora pagata` : `${days(n('daysBefore'))} before a quarter's stamp duty is due and not paid yet`
    // B-TH-012
    case 'REQUEST_NUMBERING_MISSING':
      return it ? 'Quando un\'azienda riceve richieste (portale o indirizzi delle richieste) senza una numerazione delle richieste attiva' : 'When a company receives requests (a portal or inquiry addresses) without an active request numbering'
    // B-TH-071
    case 'PROJECT_STALE':
      return it ? 'Quando un progetto aperto ha superato la data obiettivo e non ha messaggi da 14 giorni (lo si dice al responsabile)' : 'When an open project is past its target date and has had no message for 14 days (its lead is told)'
  }
}

/**
 * A rule as one sentence (design RuleSentence: "When a lot is on hold longer than [24 h] at [Plant 1], tell [Quality] by
 * [bell] at most [once a day]."), with the place's and the role's names as the API read them.
 */
export function ruleSentence(
  rule: { readonly ruleKind: RuleKind; readonly threshold: unknown; readonly channels: readonly AlertChannel[]; readonly cooldownMinutes: number },
  names: { readonly place: string | null; readonly recipient: string | null },
  locale: Locale = 'en',
): string {
  const it = locale === 'it'
  const when = whenWords(rule.ruleKind, thresholdOf(rule.ruleKind, rule.threshold), locale)
  const where = names.place ? (it ? ` a ${names.place}` : ` at ${names.place}`) : ''
  const whom = names.recipient ? (it ? `avvisa ${names.recipient}` : `tell ${names.recipient}`) : it ? 'non avvisa nessuno per ruolo' : 'tell nobody by role'
  return `${when}${where}, ${whom} ${it ? 'con' : 'by'} ${channelsWords(rule.channels, locale)} ${cooldownWords(rule.cooldownMinutes, locale)}.`
}

/** The kind's label in words. */
export const kindLabel = (kind: RuleKind, locale: Locale = 'en'): string => pick(KINDS[kind].label, locale)

// ---- an alert's sentence ---------------------------------------------------------------------------------------------------

/**
 * Every alert sentence, per kind and variant, in English and Italian (a phrase: its key and params; the web may draw the
 * same keys from its own catalogue). Params: {label} the record's label, numbers and dates (YYYY-MM-DD) from the facts.
 */
export const ALERT_TEMPLATES = {
  'alerts.ORDER_LATE_RISK.LATE': { en: 'Order {label} is {days} days late: it was promised for {promiseDate}.', it: "L'ordine {label} è in ritardo di {days} giorni: era promesso per il {promiseDate}." },
  'alerts.ORDER_LATE_RISK.AT_RISK': { en: 'Order {label} is promised for {promiseDate} ({days} days left) and is not ready.', it: "L'ordine {label} è promesso per il {promiseDate} (mancano {days} giorni) e non è pronto." },
  'alerts.ORDER_LATE_RISK.FLOOR_SAYS': { en: 'The floor says order {label} will be {days} days late. It is promised for {promiseDate}.', it: "Il reparto dice che l'ordine {label} sarà in ritardo di {days} giorni. È promesso per il {promiseDate}." },
  'alerts.ORDER_LATE_RISK.FLOOR_SAYS.NO_DAY': { en: 'The floor says order {label} will be {days} days late. It has no promised day.', it: "Il reparto dice che l'ordine {label} sarà in ritardo di {days} giorni. Non ha un giorno promesso." },
  'alerts.HOLD_TOO_LONG': { en: '{label} has been on hold for {hours} hours (the rule says {threshold} h).', it: '{label} è bloccato da {hours} ore (la regola dice {threshold} h).' },
  'alerts.MATERIAL_SHORT': { en: 'Material {item} is short for released work order {label}.', it: "Il materiale {item} manca per l'ordine di lavoro rilasciato {label}." },
  'alerts.APPROVAL_OVERDUE': { en: 'Quote {label} has waited {hours} hours for its approval.', it: 'L\'offerta {label} aspetta la sua approvazione da {hours} ore.' },
  // B-W2b-377: a request of the approval engine (its record in words as the label).
  'alerts.APPROVAL_OVERDUE.TASK': { en: 'The request {label} has waited {hours} hours for its approval.', it: 'La richiesta {label} aspetta la sua approvazione da {hours} ore.' },
  'alerts.PO_NOT_CONFIRMED': { en: 'Purchase order {label} is not confirmed {days} days after it was sent.', it: "L'ordine di acquisto {label} non è confermato {days} giorni dopo l'invio." },
  'alerts.CERTIFICATE_EXPIRING': { en: 'Certificate {label} expires on {dueDate} ({days} days left).', it: 'Il certificato {label} scade il {dueDate} (mancano {days} giorni).' },
  'alerts.INVOICE_DEADLINE': { en: 'The goods of DDT {label} must be invoiced by {dueDate} ({days} days left).', it: 'La merce del DDT {label} va fatturata entro il {dueDate} (mancano {days} giorni).' },
  // B-W2b-24: a connection failing ({label} its name; {hours} since its last success, or since it was set up when none worked).
  'alerts.JOB_FAILING.MAIL': { en: 'Mails and reminders that go by themselves: something was not done, or not all of it. The list of jobs says what and since when.', it: "E-mail e promemoria automatici: qualcosa non è stato fatto, o non del tutto. L'elenco dei processi dice che cosa e da quando." },
  'alerts.JOB_FAILING.MONEY': { en: 'Invoices, payments and costs: something that runs by itself was not done, or not all of it. The list of jobs says what and since when.', it: "Fatture, pagamenti e costi: qualcosa di automatico non è stato fatto, o non del tutto. L'elenco dei processi dice che cosa e da quando." },
  'alerts.JOB_FAILING.GOODS': { en: 'Purchases, stock and shipping: something that runs by itself was not done, or not all of it. The list of jobs says what and since when.', it: "Acquisti, magazzino e spedizioni: qualcosa di automatico non è stato fatto, o non del tutto. L'elenco dei processi dice che cosa e da quando." },
  'alerts.JOB_FAILING.WORK': { en: 'Production, people and checks: something that runs by itself was not done, or not all of it. The list of jobs says what and since when.', it: "Produzione, persone e controlli: qualcosa di automatico non è stato fatto, o non del tutto. L'elenco dei processi dice che cosa e da quando." },
  'alerts.JOB_FAILING.CUSTOMERS': { en: 'Customers and their orders: something that runs by itself was not done, or not all of it. The list of jobs says what and since when.', it: "Clienti e loro ordini: qualcosa di automatico non è stato fatto, o non del tutto. L'elenco dei processi dice che cosa e da quando." },
  'alerts.JOB_FAILING.UPKEEP': { en: 'The nightly upkeep of Nexus: something was not done, or not all of it. The list of jobs says what and since when.', it: "La manutenzione notturna di Nexus: qualcosa non è stato fatto, o non del tutto. L'elenco dei processi dice che cosa e da quando." },
  'alerts.JOB_FAILING.BACKUP': { en: "The nightly copy of the factory was not made, or did not leave this machine. Security & health says when the last one was.", it: "La copia notturna della fabbrica non è stata fatta, o non è uscita da questa macchina. Sicurezza e stato dice quando è stata l'ultima." },
  'alerts.JOB_FAILING.BACKUP.DAMAGED': { en: "The copies of the factory are damaged: perhaps they do not come back. Somebody who knows the server must look.", it: "Le copie della fabbrica sono danneggiate: forse non tornano. Deve guardarci chi conosce il server." },
  'alerts.JOB_FAILING.UPDATE': { en: "A new version of Nexus did not go in. Nothing was changed; the one before it goes on.", it: "Una nuova versione di Nexus non è entrata. Niente è cambiato; quella di prima continua." },
  'alerts.JOB_FAILING.UPDATE.DISK': { en: "A new version of Nexus did not go in: the server's disk is too full ({free} GB free, it needs {need} GB).", it: "Una nuova versione di Nexus non è entrata: il disco del server è troppo pieno ({free} GB liberi, ne servono {need})." },
  'alerts.JOB_FAILING.UPDATE.BACK': { en: "A new version of Nexus did not open. The one before it is back, with its data.", it: "Una nuova versione di Nexus non si è aperta. È tornata quella di prima, con i suoi dati." },
  'alerts.JOB_FAILING.UPDATE.HELP': { en: "After an update not every part of Nexus runs. Somebody who knows the server must look.", it: "Dopo un aggiornamento non tutte le parti di Nexus funzionano. Deve guardarci chi conosce il server." },
  'alerts.JOB_FAILING.UPDATE.CUT': { en: "An update of Nexus was cut in the middle, or waits for an answer at the server. Somebody who knows the server must look.", it: "Un aggiornamento di Nexus si è interrotto a metà, o aspetta una risposta sul server. Deve guardarci chi conosce il server." },
  'alerts.JOB_FAILING.UPDATE.SILENT': { en: "For a day the server has not learnt whether a new version of Nexus waits.", it: "Da un giorno il server non riesce a sapere se c'è una nuova versione di Nexus." },
  'alerts.INTEGRATION_FAILING': { en: 'Connection {label} has not worked for {hours} hours: its last call failed.', it: 'Il collegamento {label} non funziona da {hours} ore: la sua ultima chiamata non è riuscita.' },
  'alerts.INTEGRATION_FAILING.NEVER': { en: 'Connection {label} has never worked: no call has succeeded in the {hours} hours since it was set up.', it: 'Il collegamento {label} non ha mai funzionato: nessuna chiamata è riuscita nelle {hours} ore da quando è stato impostato.' },
  // B-W2b-42: a site and a limit, never a person or a figure ({label} the site's code).
  'alerts.WORKING_TIME_LIMIT': { en: 'Site {label}: someone is close to or over a working-time limit.', it: 'Sede {label}: qualcuno è vicino a un limite di orario o lo ha superato.' },
  'alerts.WORKING_TIME_LIMIT.OVERTIME_YEARLY_CAP': { en: 'Site {label}: someone is close to or over the yearly overtime cap.', it: 'Sede {label}: qualcuno è vicino al limite annuo di straordinario o lo ha superato.' },
  'alerts.WORKING_TIME_LIMIT.DAILY_REST': { en: 'Site {label}: someone is under the minimum rest, or would be before their next shift.', it: 'Sede {label}: qualcuno è sotto il riposo minimo, o lo sarebbe prima del prossimo turno.' },
  'alerts.WORKING_TIME_LIMIT.WEEKLY_AVERAGE': { en: 'Site {label}: someone is close to or over the weekly average of working hours.', it: 'Sede {label}: qualcuno è vicino alla media settimanale di ore di lavoro o la ha superata.' },
  // B-W2b-GF2: weekly rest (art. 9) and night work (art. 13), checked now.
  'alerts.WORKING_TIME_LIMIT.WEEKLY_REST': { en: 'Site {label}: someone had less than the weekly rest, or would have it with the plan.', it: 'Sede {label}: qualcuno ha avuto meno del riposo settimanale, o lo avrebbe con il piano.' },
  'alerts.WORKING_TIME_LIMIT.NIGHT_AVERAGE': { en: 'Site {label}: a night shift is over the night workers\' limit of hours, worked or planned.', it: 'Sede {label}: un turno di notte supera il limite di ore dei lavoratori notturni, lavorato o in piano.' },
  // B-W2b-314: a material below its minimum at a site ({label} "LEA-BLK at A1"; {position} what the site has and expects, {minimum}, {unit}).
  'alerts.LOW_STOCK': { en: '{label} is below its minimum: {position} {unit} against {minimum} {unit}.', it: '{label} è sotto il minimo: {position} {unit} su {minimum} {unit}.' },
  // B-W2b-350: a line confirmed later than needed ({label} the order's number; the worst line's {confirmedDate}, {needDate} and
  // {days} between them; {salesOrder} the customer order it puts at risk first, by its promise).
  'alerts.PO_CONFIRMED_LATE': { en: 'Purchase order {label} is confirmed for {confirmedDate}, {days} days after it is needed ({needDate}).', it: "L'ordine di acquisto {label} è confermato per il {confirmedDate}, {days} giorni dopo il giorno in cui serve ({needDate})." },
  'alerts.PO_CONFIRMED_LATE.AT_RISK': { en: 'Purchase order {label} is confirmed for {confirmedDate}, {days} days after it is needed ({needDate}): it puts customer order {salesOrder} at risk.', it: "L'ordine di acquisto {label} è confermato per il {confirmedDate}, {days} giorni dopo il giorno in cui serve ({needDate}): mette a rischio l'ordine cliente {salesOrder}." },
  // B-W2b-350: a supplier's status ({label} its code and name; {changedOn} the day it changed).
  'alerts.SUPPLIER_STATUS_CHANGED': { en: 'The status of supplier {label} changed on {changedOn}.', it: 'Lo stato del fornitore {label} è cambiato il {changedOn}.' },
  'alerts.SUPPLIER_STATUS_CHANGED.CONDITIONAL': { en: 'Supplier {label} is approved with conditions since {changedOn}.', it: 'Il fornitore {label} è approvato con condizioni dal {changedOn}.' },
  'alerts.SUPPLIER_STATUS_CHANGED.ON_HOLD': { en: 'Supplier {label} is on hold since {changedOn}: no new purchase order until it is approved again.', it: 'Il fornitore {label} è sospeso dal {changedOn}: nessun nuovo ordine di acquisto finché non viene approvato di nuovo.' },
  'alerts.SUPPLIER_STATUS_CHANGED.BLOCKED': { en: 'Supplier {label} is blocked since {changedOn}: no new purchase order.', it: 'Il fornitore {label} è bloccato dal {changedOn}: nessun nuovo ordine di acquisto.' },
  'alerts.SUPPLIER_STATUS_CHANGED.INACTIVE': { en: 'Supplier {label} is inactive since {changedOn}: no new purchase order.', it: 'Il fornitore {label} è inattivo dal {changedOn}: nessun nuovo ordine di acquisto.' },
  'alerts.INVOICE_DEADLINE.LATE': { en: 'The goods of DDT {label} were due to be invoiced by {dueDate}: {days} days late.', it: 'La merce del DDT {label} andava fatturata entro il {dueDate}: {days} giorni di ritardo.' },
  // B-W2b-385 (NT1:04)
  'alerts.RETURN_ARRIVED_LATE': { en: 'Return {label} arrived on {receivedDate}, {days} days after its deadline ({dueDate}).', it: 'Il reso {label} è arrivato il {receivedDate}, {days} giorni dopo la scadenza ({dueDate}).' },
  // B-W2b-409 (LOG-089): {label} the shipment's number, {shippedDate} the day it left, {days} the declaration's days.
  'alerts.EXIT_PROOF_MISSING': { en: 'Shipment {label} left on {shippedDate}: its proof of exit is still missing after {days} days (the export stays VAT-free only with it).', it: "La spedizione {label} è partita il {shippedDate}: la prova dell'uscita manca ancora dopo {days} giorni (senza, l'esportazione non resta non imponibile)." },
  // B-W2b-416 (FIN-050): no figure (the margins page shows them by grain); FINAL once every work order is done; QUOTED when
  // the accepted version was already priced under its floor (a yes let it through).
  'alerts.MARGIN_BELOW_FLOOR': { en: 'The margin of order {label}, as estimated now, is below its margin floor.', it: "Il margine dell'ordine {label}, stimato ora, è sotto il suo margine minimo." },
  'alerts.MARGIN_BELOW_FLOOR.FINAL': { en: 'The final margin of order {label} is below its margin floor.', it: "Il margine finale dell'ordine {label} è sotto il suo margine minimo." },
  'alerts.MARGIN_BELOW_FLOOR.TODAY': { en: 'The margin of order {label} is below its margin floor, counted at what its products cost today.', it: "Il margine dell'ordine {label} è sotto il suo margine minimo, al costo di oggi dei suoi prodotti." },
  'alerts.MARGIN_BELOW_FLOOR.QUOTED': { en: 'The margin of order {label} is below its margin floor: its quote was approved below it.', it: "Il margine dell'ordine {label} è sotto il suo margine minimo: la sua offerta era stata approvata sotto." },
  // B-W2b-GB02 (G146): {label} the quarter ("Q3 2026"), {dueOn} its F24 due day, {days} left (or late), {f24Code} its tax code.
  'alerts.STAMP_DUTY_DUE': { en: 'The stamp duty of {label} is due by {dueOn} ({days} days left): pay it by F24 (tax code {f24Code}) and record the payment.', it: "L'imposta di bollo del {label} scade il {dueOn} (mancano {days} giorni): pagala con F24 (codice tributo {f24Code}) e registra il pagamento." },
  'alerts.STAMP_DUTY_DUE.LATE': { en: 'The stamp duty of {label} was due by {dueOn}: {days} days late. Pay it by F24 (tax code {f24Code}) and record the payment.', it: "L'imposta di bollo del {label} scadeva il {dueOn}: {days} giorni di ritardo. Pagala con F24 (codice tributo {f24Code}) e registra il pagamento." },
  // B-TH-012: {label} the company; the portal's New order is held and a mail to an inquiry address waits until a series is active.
  'alerts.REQUEST_NUMBERING_MISSING': { en: '{label} receives requests but has no active request numbering (INQUIRY): New order in the portal is held and mail to its inquiry addresses waits. Set up the series under numbering.', it: '{label} riceve richieste ma non ha una numerazione delle richieste attiva (INQUIRY): il Nuovo ordine del portale è sospeso e la posta agli indirizzi delle richieste resta in attesa. Impostate la serie nella numerazione.' },
  // B-TH-071: {label} the project; {targetDate} its target date; {days} days without a message.
  'alerts.PROJECT_STALE': { en: '{label} is past its target date ({targetDate}) and has had no message for {days} days: close it or update it.', it: '{label} ha superato la data obiettivo ({targetDate}) e non ha messaggi da {days} giorni: chiudilo o aggiornalo.' },
} as const satisfies Record<string, Words>
export type AlertTemplateKey = keyof typeof ALERT_TEMPLATES

export interface AlertPhrase {
  readonly key: AlertTemplateKey
  readonly params: Readonly<Record<string, string | number>>
}

const dateWords = (value: string, locale: Locale): string => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? (locale === 'it' ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : value) : value)

/**
 * The phrase of an alert from its kind, label and facts (as raised). Glitch hunt V02-P19: given `today` (an open alert read now),
 * an alert that watches a date and has words for both sides of it counts its days from today, not from the day it was raised —
 * an order raised "3 days left" and now past its promise reads "35 days late", as Today's "Overdue 35 days" beside it.
 */
export function alertPhrase(kind: string, label: string, facts: unknown, today?: BusinessDate): AlertPhrase | null {
  const f = (facts && typeof facts === 'object' ? facts : {}) as Record<string, unknown>
  const num = (key: string): number => (typeof f[key] === 'number' ? (f[key] as number) : 0)
  const text = (key: string): string => (typeof f[key] === 'string' ? (f[key] as string) : '')
  const dated = (key: string): boolean => today !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(text(key))
  /** The days from today to the watched date (negative: past it); as raised without `today`. */
  const left = (key: string): number => (today !== undefined && dated(key) ? daysBetween(today, text(key)) : num('daysLeft'))
  switch (kind) {
    case 'ORDER_LATE_RISK': {
      const days = left('promiseDate')
      // The floor's word, while the promised day is not over yet (then it is late, whatever the floor said).
      if (num('floorSays') > 0 && !(dated('promiseDate') && days < 0)) {
        return text('promiseDate')
          ? { key: 'alerts.ORDER_LATE_RISK.FLOOR_SAYS', params: { label, days: num('floorSays'), promiseDate: text('promiseDate') } }
          : { key: 'alerts.ORDER_LATE_RISK.FLOOR_SAYS.NO_DAY', params: { label, days: num('floorSays') } }
      }
      return (dated('promiseDate') ? days < 0 : f.late === true)
        ? { key: 'alerts.ORDER_LATE_RISK.LATE', params: { label, days: Math.abs(days), promiseDate: text('promiseDate') } }
        : { key: 'alerts.ORDER_LATE_RISK.AT_RISK', params: { label, days, promiseDate: text('promiseDate') } }
    }
    case 'HOLD_TOO_LONG':
      return { key: 'alerts.HOLD_TOO_LONG', params: { label, hours: num('hours'), threshold: num('threshold') } }
    case 'MATERIAL_SHORT':
      return { key: 'alerts.MATERIAL_SHORT', params: { label, item: text('item') } }
    case 'APPROVAL_OVERDUE':
      return { key: f.task === true ? 'alerts.APPROVAL_OVERDUE.TASK' : 'alerts.APPROVAL_OVERDUE', params: { label, hours: num('hours') } }
    case 'PO_NOT_CONFIRMED':
      return { key: 'alerts.PO_NOT_CONFIRMED', params: { label, days: num('days') } }
    case 'CERTIFICATE_EXPIRING':
      return { key: 'alerts.CERTIFICATE_EXPIRING', params: { label, dueDate: text('dueDate'), days: num('daysLeft') } }
    case 'INVOICE_DEADLINE': {
      const days = left('dueDate')
      return days < 0 ? { key: 'alerts.INVOICE_DEADLINE.LATE', params: { label, dueDate: text('dueDate'), days: Math.abs(days) } } : { key: 'alerts.INVOICE_DEADLINE', params: { label, dueDate: text('dueDate'), days } }
    }
    case 'INTEGRATION_FAILING':
      return { key: f.never === true ? 'alerts.INTEGRATION_FAILING.NEVER' : 'alerts.INTEGRATION_FAILING', params: { label, hours: num('hours') } }
    case 'JOB_FAILING': {
      const topic = JOB_TOPICS.find((entry) => entry === text('topic')) ?? 'UPKEEP'
      if (topic === 'UPDATE') {
        const code = UPDATE_TROUBLES.find((entry) => entry === text('code'))
        if (code === undefined || code === 'STOPPED') return { key: 'alerts.JOB_FAILING.UPDATE', params: { label } }
        return code === 'DISK' ? { key: 'alerts.JOB_FAILING.UPDATE.DISK', params: { label, free: num('free'), need: num('need') } } : { key: `alerts.JOB_FAILING.UPDATE.${code}`, params: { label } }
      }
      if (topic === 'BACKUP' && text('state') === 'damaged') return { key: 'alerts.JOB_FAILING.BACKUP.DAMAGED', params: { label } }
      return { key: `alerts.JOB_FAILING.${topic}`, params: { label } }
    }
    case 'LOW_STOCK':
      return { key: 'alerts.LOW_STOCK', params: { label, position: text('position'), minimum: text('minimum'), unit: text('unit') } }
    // B-W2b-350
    case 'PO_CONFIRMED_LATE':
      return {
        key: text('salesOrder') ? 'alerts.PO_CONFIRMED_LATE.AT_RISK' : 'alerts.PO_CONFIRMED_LATE',
        params: { label, confirmedDate: text('confirmedDate'), needDate: text('needDate'), days: num('days'), salesOrder: text('salesOrder') },
      }
    case 'SUPPLIER_STATUS_CHANGED': {
      const status = text('status')
      const known = status === 'CONDITIONAL' || status === 'ON_HOLD' || status === 'BLOCKED' || status === 'INACTIVE'
      return { key: known ? `alerts.SUPPLIER_STATUS_CHANGED.${status}` : 'alerts.SUPPLIER_STATUS_CHANGED', params: { label, changedOn: text('changedOn') } }
    }
    // B-W2b-385 (NT1:04)
    case 'RETURN_ARRIVED_LATE':
      return { key: 'alerts.RETURN_ARRIVED_LATE', params: { label, receivedDate: text('receivedDate'), dueDate: text('dueDate'), days: num('daysLate') } }
    // B-W2b-409 (LOG-089)
    case 'EXIT_PROOF_MISSING':
      return { key: 'alerts.EXIT_PROOF_MISSING', params: { label, shippedDate: text('shippedDate'), days: num('days') } }
    // B-W2b-416 (FIN-050)
    case 'MARGIN_BELOW_FLOOR':
      return { key: text('basis') === 'FINAL' ? 'alerts.MARGIN_BELOW_FLOOR.FINAL' : f.costOfToday === true ? 'alerts.MARGIN_BELOW_FLOOR.TODAY' : f.quotedBelow === true ? 'alerts.MARGIN_BELOW_FLOOR.QUOTED' : 'alerts.MARGIN_BELOW_FLOOR', params: { label } }
    // B-W2b-GB02 (G146)
    case 'STAMP_DUTY_DUE': {
      const days = left('dueOn')
      return days < 0
        ? { key: 'alerts.STAMP_DUTY_DUE.LATE', params: { label, dueOn: text('dueOn'), days: Math.abs(days), f24Code: text('f24Code') } }
        : { key: 'alerts.STAMP_DUTY_DUE', params: { label, dueOn: text('dueOn'), days, f24Code: text('f24Code') } }
    }
    // B-TH-012
    case 'REQUEST_NUMBERING_MISSING':
      return { key: 'alerts.REQUEST_NUMBERING_MISSING', params: { label } }
    // B-TH-071
    case 'PROJECT_STALE':
      return { key: 'alerts.PROJECT_STALE', params: { label, targetDate: text('targetDate'), days: num('quietDays') } }
    case 'WORKING_TIME_LIMIT':
      // B-W2b-GF2: WEEKLY_REST and NIGHT_AVERAGE have their own words too.
      return { key: (['OVERTIME_YEARLY_CAP', 'DAILY_REST', 'WEEKLY_AVERAGE', 'WEEKLY_REST', 'NIGHT_AVERAGE'] as const).includes(text('limit') as 'DAILY_REST') ? `alerts.WORKING_TIME_LIMIT.${text('limit') as 'DAILY_REST'}` : 'alerts.WORKING_TIME_LIMIT', params: { label } }
    default:
      return null
  }
}

/** A phrase in a language (an unknown kind: "Alert on {label}"). */
export function phraseText(phrase: AlertPhrase | null, label: string, locale: Locale = 'en'): string {
  if (phrase === null) return locale === 'it' ? `Avviso su ${label}.` : `Alert on ${label}.`
  return oneDay(ALERT_TEMPLATES[phrase.key][locale], phrase.params.days).replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = phrase.params[name]
    if (value === undefined) return whole
    return typeof value === 'string' ? dateWords(value, locale) : String(value)
  })
}

/** Days from a business date to another (negative: earlier). */
export function daysBetween(from: BusinessDate, to: BusinessDate): number {
  const at = (date: BusinessDate) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
  return Math.round((at(to) - at(from)) / 86_400_000)
}
