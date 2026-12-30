import { saidAlways, inWords, type Issue } from '../../core/errors'
import { businessDate, type BusinessDate } from '../../core/time'

/**
 * Retention rules per record type and their sweeps (B-W2b-405; PLT-204; GDPR art. 5(1)(e); c.c. art. 2220; design admin.privacy
 * "Retention rules": record type, keep for, then, legal reason, last sweep; "Shortening needs the Owner (fresh code)"). The lists
 * are the factory-db enums, value for value (the API's PG test holds it).
 *
 * GATE-PRIVACY: the periods wait for the Owner's privacy consultant. A rule is made with a made-up period (UNVERIFIED) and only
 * REPORTS what it would do until a person switches it on (RetentionRule.applyOn, with a fresh code); the database refuses an
 * APPLY sweep of a rule nobody switched on. The append-only ledgers are never swept and never purged (the Owner's decision of
 * 15 November 2026).
 */

export const RETENTION_ACTIONS = ['DELETE', 'ANONYMISE', 'ARCHIVE'] as const
export type RetentionAction = (typeof RETENTION_ACTIONS)[number]

export const SWEEP_MODES = ['REPORT', 'APPLY'] as const
export type SweepMode = (typeof SWEEP_MODES)[number]

export const SWEEP_STATUSES = ['RUNNING', 'DONE', 'FAILED'] as const
export type SweepStatus = (typeof SWEEP_STATUSES)[number]

export const ERASURE_METHODS = ['ANONYMISED', 'DELETED', 'KEPT'] as const
export type ErasureMethod = (typeof ERASURE_METHODS)[number]

export const RULE_LIMITS = Object.freeze({ minMonths: 1, maxMonths: 1200, legalReason: 1000, perSweep: 5000 })

/** The rule's unique key: `retention:<Model>:<company id | all>` (the database checks it). */
export const ruleKey = (recordType: string, companyId: string | null): string => `retention:${recordType}:${companyId ?? 'all'}`

/** A sweep's mode: APPLY only while the rule is switched on (GATE-PRIVACY), else REPORT. */
export const sweepModeOf = (rule: { readonly applyOn: boolean }): SweepMode => (rule.applyOn ? 'APPLY' : 'REPORT')

/**
 * The sweep's cut-off: the business day (Europe/Rome) of the start less the months, a month end clamped (31 March less one
 * month is 28 or 29 February), exactly as the database's check. Records counted from before this day are due.
 */
export function cutoffOf(startedAt: Date, months: number): BusinessDate {
  const [year, month, day] = businessDate(startedAt).split('-').map(Number) as [number, number, number]
  const total = year * 12 + (month - 1) - months
  const y = Math.floor(total / 12)
  const m = total - y * 12
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  const pad = (value: number, length: number) => String(value).padStart(length, '0')
  return `${pad(y, 4)}-${pad(m + 1, 2)}-${pad(Math.min(day, last), 2)}`
}

/** "12 months", "10 years", "2 years and 6 months": the period in words (English; the web words it in its language). */
export function periodWords(months: number): string {
  const years = Math.floor(months / 12)
  const rest = months % 12
  const y = years === 0 ? '' : `${years} ${years === 1 ? 'year' : 'years'}`
  const m = rest === 0 ? '' : `${rest} ${rest === 1 ? 'month' : 'months'}`
  return y && m ? `${y} and ${m}` : y || m
}

export interface RuleInput {
  /** The record type, where it has a least time of its own (LEAST_KEEP_MONTHS). */
  readonly recordType?: string
  readonly keepMonths: number
  readonly thenAction: string
  readonly legalReason: string
}

/**
 * The least time of a record type, where the law has one: the proof of an answer (who pressed, from where) belongs to the paper it decided and is
 * kept as long as that paper (c.c. art. 2220: ten years). No rule is shorter; the database refuses it too (factory_retention_rule_guard).
 */
export const LEAST_KEEP_MONTHS = Object.freeze({ ApprovalRequest: 120, LinkEvidence: 120 } as const)
export const LEAST_KEEP_WORDS = saidAlways('The law keeps such a proof for ten years. Ask your adviser before it is shorter.', 'La legge conserva questa prova per dieci anni. Prima di accorciarla chiedi al tuo consulente.')
/** The fewest months a rule of this record type may say. */
export const leastMonthsOf = (recordType: string | undefined): number => (recordType !== undefined && Object.hasOwn(LEAST_KEEP_MONTHS, recordType) ? LEAST_KEEP_MONTHS[recordType as keyof typeof LEAST_KEEP_MONTHS] : RULE_LIMITS.minMonths)

/** A rule's own mistakes, in words: 1-1200 whole months, never under the law's time, an action the type takes, a legal reason of 3-1000 characters. */
export function ruleProblems(input: RuleInput, actions: readonly RetentionAction[]): Issue[] {
  const problems: Issue[] = []
  if (!Number.isInteger(input.keepMonths) || input.keepMonths < RULE_LIMITS.minMonths || input.keepMonths > RULE_LIMITS.maxMonths) {
    problems.push({ path: 'keepMonths', ...inWords(`Keep it for whole months, from ${RULE_LIMITS.minMonths} to ${RULE_LIMITS.maxMonths} (100 years).`, `Tienilo per mesi interi, da ${RULE_LIMITS.minMonths} a ${RULE_LIMITS.maxMonths} (100 anni).`) })
  } else if (input.keepMonths < leastMonthsOf(input.recordType)) {
    problems.push({ path: 'keepMonths', message: LEAST_KEEP_WORDS })
  }
  if (!actions.includes(input.thenAction as RetentionAction)) {
    problems.push({ path: 'thenAction', ...inWords(actions.length === 0 ? 'This record type is kept: no sweep may delete, anonymise or archive it.' : `This record type can only be: ${actions.map((action) => ACTION_WORDS[action]).join(', ')}.`, actions.length === 0 ? 'Questi dati si tengono: nessuna pulizia li può eliminare, rendere anonimi o archiviare.' : 'Per questi dati questa azione non va bene: scegline un’altra dall’elenco.') })
  }
  const reason = input.legalReason.trim()
  if (reason.length < 3) problems.push({ path: 'legalReason', ...inWords('Say the legal reason for the period (3 characters or more), e.g. c.c. art. 2220: 10 years.', 'Scrivi il motivo di legge del periodo (almeno 3 caratteri), per esempio c.c. art. 2220: 10 anni.') })
  else if (reason.length > RULE_LIMITS.legalReason) problems.push({ path: 'legalReason', ...inWords(`The legal reason is at most ${RULE_LIMITS.legalReason} characters.`, `Il motivo di legge ha al massimo ${RULE_LIMITS.legalReason} caratteri.`) })
  return problems
}

/** Shortening a period (or switching a rule on) asks the Owner's fresh code (the design's "Shortening needs the Owner"). */
export const isShortening = (before: number, after: number): boolean => after < before

export const ACTION_WORDS: Readonly<Record<RetentionAction, string>> = Object.freeze({
  DELETE: 'delete',
  ANONYMISE: 'anonymise',
  ARCHIVE: 'archive',
})

/**
 * Why a sweep left a due record as it was: a code each, with its words. HELD records count in `heldCount`; nothing about them
 * changed.
 */
export const SWEEP_HELD = ['NEVER_DELETED', 'ARCHIVE_STAYS', 'NOT_YET'] as const
export type SweepHeld = (typeof SWEEP_HELD)[number]

export const SWEEP_HELD_WORDS: Readonly<Record<SweepHeld, string>> = Object.freeze({
  NEVER_DELETED: 'The database never deletes this record (an export expires, its file goes): the rule can only report it.',
  ARCHIVE_STAYS: 'Archived where it is: nothing is erased (the fiscal archive keeps the document and its file for the law).',
  NOT_YET: 'Not yet: the database keeps it a little longer (a closed error item 30 days, a job run 7 days).',
})

/**
 * The ledgers the database keeps append-only: never swept and never purged after a period (the Owner's decision of 15 November
 * 2026, answering B-W2b-405's question). An erasure request still blanks the person's details inside an audit row (B-W2b-F54);
 * the row stays.
 */
export const APPEND_ONLY_LEDGERS = ['AuditLog', 'ReadLog', 'SecurityEvent', 'StepUpAttempt'] as const
export type AppendOnlyLedger = (typeof APPEND_ONLY_LEDGERS)[number]

export const LEDGER_WORDS: Readonly<Record<AppendOnlyLedger, string>> = Object.freeze({
  AuditLog: 'Every change to a record, who made it and when (append-only).',
  ReadLog: 'Who opened or downloaded a sensitive record (append-only).',
  SecurityEvent: 'Sign-ins, failed sign-ins, lockouts, role changes and exports (append-only).',
  StepUpAttempt: 'Every try of a fresh code (append-only).',
})

export const LEDGER_KEPT_WORDS = "Kept for good: the database keeps it append-only and it is never purged after a period (the Owner's decision of 15 November 2026)."

/** Records the privacy pack keeps for good: the requests and their answers, the rules and their sweeps, what an erasure did. */
export const KEPT_FOR_GOOD = ['DataRequest', 'ErasureRecord', 'RetentionRule', 'RetentionSweep'] as const

/**
 * The purges that already run on their own dates (the one-off purges of W2b-3 and W2b-5, each by its own scheduled job):
 * listed beside the rules so the screen shows every way personal data leaves, not editable here (their periods are the
 * Owner's answers or a security rule; their jobs keep running).
 */
export const DATED_PURGES = Object.freeze([
  { key: 'measurementPhotos', job: 'sales.measurementPhotos', recordType: 'StoredFile', what: 'Body photos sent with measurements by link, the made-to-measure office photos and the fitting photos', when: '90 days after the garment ships (each photo on its own delete date), hourly; the measurements stay in the profile', why: "Owner answer 3 of W2b-3 (GDPR art. 5(1)(c), (e))" },
  { key: 'portalCodes', job: 'portal.purgeCodes', recordType: 'PortalSignInCode', what: 'Portal sign-in and step-up codes', when: 'a day after they expired, hourly', why: 'GDPR art. 5(1)(e); kept a day for the security log of a recent sign-in' },
  { key: 'linkDrafts', job: 'links.purgeDrafts', recordType: 'LinkDraft', what: 'Drafts of link forms (measurements, claims, questionnaires)', when: '7 days after their link expired, hourly', why: 'GDPR art. 5(1)(e)' },
  { key: 'largeUploads', job: 'files.expireLargeUploads', recordType: 'FileUploadSession', what: 'Uploads in parts never finished', when: 'when their upload window ends, hourly', why: 'GDPR art. 5(1)(e)' },
  { key: 'exportFiles', job: 'exports.expire', recordType: 'ExportJob', what: 'The files of exports', when: 'when the export expires, hourly (the export row stays)', why: 'GDPR art. 5(1)(e)' },
  // B-W2b-GF1 (G274): the access request's package (requests.ts PACKAGE_KEEP_DAYS).
  { key: 'accessPackages', job: 'privacy.purgePackages', recordType: 'StoredFile', what: "A person's data package (the copy an access request collected)", when: '30 days after it was made, hourly (the request and its record of what was sent stay)', why: 'GDPR art. 5(1)(e): never kept as a second copy of the person\'s data' },
  // 2026-12-22: shipping/packing/box-photo BOX_PHOTO_KEEP_MONTHS.
  { key: 'boxPhotos', job: 'shipping.purgeBoxPhotos', recordType: 'StoredFile', what: 'Photos packers took of closed boxes (the label shows the receiver)', when: '12 months after they were made, hourly (not one the office shared with the customer, nor while a complaint, a return or a carrier problem is open and 30 days after)', why: 'GDPR art. 5(1)(e); kept as long as somebody may say what was in the box' },
  { key: 'callRings', job: 'production.forgetRings', recordType: 'CallRing', what: "Which person's phone rang for which call for help, and when it showed it", when: '90 days after it rang, every night (the call itself stays)', why: 'GDPR art. 5(1)(e): needed to look at an accident and to find a phone that does not ring' },
  { key: 'keptAnswers', job: 'commands.keptAnswersAway', recordType: 'IdempotencyReceipt', what: 'What a screen was answered after a press (kept so that a press that comes twice is done once)', when: '30 days after the press, every night; the answers to the system itself stay', why: 'GDPR art. 5(1)(e): the answer holds names and addresses' },
] as const)

/** Why a sweep failed: a code each (RetentionSweep.failures), with its words. */
export const SWEEP_FAILURES = ['UNKNOWN_TYPE', 'DB_REFUSED', 'STOPPED'] as const
export type SweepFailure = (typeof SWEEP_FAILURES)[number]

export const SWEEP_FAILURE_WORDS: Readonly<Record<SweepFailure, string>> = Object.freeze({
  UNKNOWN_TYPE: 'The sweep knows nothing of this record type: it can only report the rule. Ask for the type to be added.',
  DB_REFUSED: 'The database refused the change: nothing of this sweep was applied. It is tried again at the next sweep.',
  STOPPED: 'The sweep stopped before it ended: nothing of it was applied. It is tried again at the next sweep.',
})

/** Why a rule action cannot be taken now: a code each, with its words. */
export const RULE_HELD = ['SWITCHED_OFF', 'ACTIVE', 'APPLYING', 'NOT_APPLYING', 'UNKNOWN_TYPE', 'NO_ACTION'] as const
export type RuleHeld = (typeof RULE_HELD)[number]

export const RULE_HELD_WORDS: Readonly<Record<RuleHeld, string>> = Object.freeze({
  SWITCHED_OFF: saidAlways('The rule is switched off: switch it on again first.', 'La regola è spenta: prima riaccendila.'),
  ACTIVE: saidAlways('The rule is on already.', 'La regola è già accesa.'),
  APPLYING: saidAlways('The sweep already applies this rule.', 'La pulizia applica già questa regola.'),
  NOT_APPLYING: saidAlways('The sweep only reports this rule (it is not switched on to apply).', 'La pulizia di questa regola fa solo un rapporto (non è accesa per applicarla).'),
  UNKNOWN_TYPE: saidAlways('The sweep knows nothing of this record type: the rule can only report.', 'La pulizia non conosce questi dati: la regola può solo fare un rapporto.'),
  NO_ACTION: saidAlways('No sweep may delete, anonymise or archive this record type: the rule can only report.', 'Nessuna pulizia può eliminare, rendere anonimi o archiviare questi dati: la regola può solo fare un rapporto.'),
})

/**
 * B-TH-053 (threads plan TH-3, L2-G20): the period the Owner picked for a record type (2026-11-17: "your recommendations for
 * all"), UNVERIFIED until the privacy consultant confirms it: a rule for it starts from this, and only reports until a person
 * switches it on. Inquiry: the prospects of closed requests, 24 months after the close. ApprovalRequest, LinkEvidence: the hashed address and
 * the browser of an answer, ten years, as the papers it decides (c.c. art. 2220).
 */
export const SUGGESTED_KEEP_MONTHS = Object.freeze({ Inquiry: 24, HelpCall: 120, ApprovalRequest: 120, LinkEvidence: 120 } as const)

/** Every period here is made up until the privacy paperwork is signed (GATE-PRIVACY): the screen says UNVERIFIED. */
export const PERIODS_UNVERIFIED = true
export const UNVERIFIED_WORDS = "UNVERIFIED: a made-up period until the Owner's privacy consultant sets it (GATE-PRIVACY). The sweep only reports until a person switches the rule on."
