import { saidAlways, inWords } from '../../core/errors'
/**
 * Incidents, near misses and hazards (B-W2b-125; QHS-265 "report in three taps", QHS-268 "the INAIL reporting deadline
 * tracker", QHS-270 "injury details as protected data"; design plant.incidents SCR-210, floor.incident SCR-230), pure. The
 * tables are factory-db health.prisma's Incident, IncidentPerson, IncidentAction, InailFiling and ProtectedView (B-W2b-91);
 * its guards hold the same rules for every login. The law is named in words only where the plan names it: D.Lgs. 81/2008
 * art. 18 c.1 r (the INAIL communication: an absence of at least one day beyond the day of the event, a statistical
 * communication; over three days, the insurance report; both within 48 hours of receiving the medical certificate; filed on
 * the INAIL portal by hand) and GDPR art. 9 (the people involved and their injuries). No deadline here that the plan does
 * not give: the reminders before the 48 hours are this module's own, not the law's. B-W2b-GF2 (Owner G505 A): a fatal or
 * presumed fatal accident is a filing of its own (FATAL), due 24 hours after the accident by any means (DPR 1124/1965
 * art. 53), with no certificate.
 */

export const INCIDENT_KINDS = ['INJURY', 'NEAR_MISS', 'HAZARD'] as const
export type IncidentKind = (typeof INCIDENT_KINDS)[number]
/** Only these may be sent without a name (the plan: "a hazard or near miss may stay unnamed"). */
export const ANONYMOUS_KINDS: readonly IncidentKind[] = Object.freeze(['NEAR_MISS', 'HAZARD'])

/** FATAL: fatal, or a life in danger (its report to INAIL runs from the accident, 24 hours). */
export const INCIDENT_SEVERITIES = ['NONE', 'FIRST_AID', 'LOST_DAYS', 'FATAL'] as const
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number]

export const INCIDENT_STATUSES = ['OPEN', 'CLOSED', 'CANCELLED'] as const
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number]

export const REPORTED_VIA = ['FLOOR', 'OFFICE'] as const
export type ReportedVia = (typeof REPORTED_VIA)[number]

export const INVOLVEMENTS = ['INJURED', 'INVOLVED'] as const
export type Involvement = (typeof INVOLVEMENTS)[number]

/** factory-db IncidentBodyPart (the INAIL report's "sede della lesione" in general words). */
export const BODY_PARTS = ['HEAD', 'EYE', 'FACE', 'NECK', 'SHOULDER', 'ARM', 'ELBOW', 'WRIST', 'HAND', 'FINGER', 'BACK', 'CHEST', 'ABDOMEN', 'HIP', 'LEG', 'KNEE', 'ANKLE', 'FOOT', 'TOE', 'MULTIPLE'] as const
export type BodyPart = (typeof BODY_PARTS)[number]
export const BODY_SIDES = ['LEFT', 'RIGHT', 'BOTH'] as const
export type BodySide = (typeof BODY_SIDES)[number]
/** factory-db IncidentInjuryNature (the INAIL report's "natura della lesione" in general words). */
export const INJURY_NATURES = ['CUT', 'PUNCTURE', 'CRUSH', 'BRUISE', 'BURN', 'CHEMICAL_BURN', 'FRACTURE', 'SPRAIN', 'STRAIN', 'FOREIGN_BODY', 'ELECTRIC_SHOCK', 'AMPUTATION', 'OTHER'] as const
export type InjuryNature = (typeof INJURY_NATURES)[number]

export const ACTION_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const
export type ActionStatus = (typeof ACTION_STATUSES)[number]
/** What an action is made into in one step (design "Make a job", "Add to improvement plan", "Plan training"). */
export const ACTION_LINKS = ['MAINTENANCE_JOB', 'RISK_MEASURE', 'TRAINING_SESSION'] as const
export type ActionLink = (typeof ACTION_LINKS)[number]

// B-W2b-GF2 (Owner G505 A): FATAL, a fatal or presumed fatal accident, reported within 24 hours of it (DPR 1124/1965 art. 53).
export const FILING_TYPES = ['STATISTICAL', 'INSURANCE', 'FATAL'] as const
export type FilingType = (typeof FILING_TYPES)[number]
export const FILING_STATUSES = ['WAITING_CERTIFICATE', 'DUE', 'FILED', 'NOT_NEEDED'] as const
export type FilingStatus = (typeof FILING_STATUSES)[number]
/** The design's states (plant.incidents "Filing": Not needed / Waiting certificate / Due / Overdue / Filed): OVERDUE is a DUE past its deadline. */
export const FILING_STATES = ['NOT_NEEDED', 'WAITING_CERTIFICATE', 'DUE', 'OVERDUE', 'FILED'] as const
export type FilingState = (typeof FILING_STATES)[number]

export const INCIDENT_LAW = 'D.Lgs. 81/2008 art. 18 c.1 r'
export const PROTECTED_LAW = 'GDPR art. 9'

/** The INAIL rule (design plant.incidents "What the law asks"; D.Lgs. 81/2008 art. 18 c.1 r). */
export const INAIL_RULE = Object.freeze({
  /** An absence of at least this many days beyond the day of the event: a statistical communication. */
  statisticalFromDays: 1,
  /** An absence of more than this many days: the insurance report. */
  insuranceAboveDays: 3,
  /** Both within this many hours of receiving the medical certificate. */
  hoursAfterCertificate: 48,
  /** B-W2b-GF2: a fatal or presumed fatal accident, within this many hours of the accident, by any means (DPR 1124/1965 art. 53). */
  hoursAfterFatalAccident: 24,
})
export const FILING_WINDOW_MS = INAIL_RULE.hoursAfterCertificate * 3_600_000
/** B-W2b-GF2: the law of the fatal accident's report. */
export const FATAL_LAW = 'DPR 1124/1965 art. 53'

/** The rule in plain words, as the Authority notice tab shows it (it, en). */
export const INAIL_RULE_WORDS = Object.freeze({
  en: [
    'An absence of at least one day beyond the day of the event: a statistical communication to INAIL.',
    'An absence of more than three days: the insurance report to INAIL.',
    'Both within 48 hours of receiving the medical certificate, filed by hand on the INAIL portal; Nexus records the filing.',
    'A fatal or presumed fatal accident: reported to INAIL within 24 hours of the accident, by any means that proves it was sent (DPR 1124/1965 art. 53); no certificate is waited for.',
  ],
  it: [
    'Assenza di almeno un giorno oltre quello dell’evento: comunicazione a fini statistici all’INAIL.',
    'Assenza di oltre tre giorni: denuncia a fini assicurativi all’INAIL.',
    'Entrambe entro 48 ore dalla ricezione del certificato medico, inviate a mano sul portale INAIL; Nexus registra l’invio.',
    'Infortunio mortale o con pericolo di morte: denuncia all’INAIL entro 24 ore dall’infortunio, con qualsiasi mezzo che ne provi l’invio (DPR 1124/1965 art. 53); non si attende il certificato.',
  ],
})

export const INCIDENT_LIMITS = Object.freeze({
  what: 2000,
  place: 500,
  immediateAction: 500,
  outsideName: 200,
  title: 300,
  evidence: 2000,
  reason: 500,
  certificate: 100,
  protocol: 100,
  absenceDays: 3650,
  /** People named in one report. */
  people: 20,
  /** Photos a tablet adds to its report, and the minutes after the report it may add them (then the office does). */
  floorPhotos: 4,
  floorPhotoMinutes: 30,
  /** How far back a tablet sees its report's "seen by safety" (days). */
  floorReadDays: 7,
  /** Rows of one list page, and incidents of one "Show people". */
  page: 200,
  peopleList: 100,
})

// ---- the report --------------------------------------------------------------------------------------------------------

/** Where it happened: an area, a station, a machine of the site, or a place in words; at least one (the guard's rule). */
export interface Where {
  readonly areaId?: string | null | undefined
  readonly stationId?: string | null | undefined
  readonly machineId?: string | null | undefined
  readonly place?: string | null | undefined
}

export const hasWhere = (where: Where): boolean => Boolean(where.areaId || where.stationId || where.machineId || (where.place ?? '').trim())

export interface PersonInput {
  readonly involvement: Involvement
  readonly employeeId?: string | null | undefined
  readonly outsideName?: string | null | undefined
  /** Somebody of the factory without a staff record here, or not named yet: `outsideName` holds the name. */
  readonly colleague?: boolean | undefined
  readonly bodyParts?: readonly BodyPart[] | undefined
  readonly bodySide?: BodySide | null | undefined
  readonly nature?: InjuryNature | null | undefined
  readonly firstAidGiven?: boolean | undefined
  readonly sentToHospital?: boolean | undefined
}

/** An injury's shape (the guard's rules in words; [] = fine): each part once, a side with parts, someone only involved not hurt. */
export function injuryProblems(person: Omit<PersonInput, 'employeeId' | 'outsideName'>, path = 'people/0'): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = []
  const parts = person.bodyParts ?? []
  if (new Set(parts).size !== parts.length) problems.push({ path: `${path}/bodyParts`, ...inWords('Each body part once.', 'Ogni parte del corpo una volta sola.') })
  if (person.bodySide && parts.length === 0) problems.push({ path: `${path}/bodySide`, ...inWords('A side goes with the body parts hurt.', 'Il lato va insieme alle parti del corpo ferite.') })
  if (person.involvement === 'INVOLVED' && (parts.length > 0 || person.nature || person.firstAidGiven || person.sentToHospital)) {
    problems.push({ path: `${path}/involvement`, ...inWords('Someone only involved was not hurt: no injury, first aid or hospital is recorded.', 'Chi era solo coinvolto non si è fatto male: non si registrano ferite, primo soccorso o ospedale.') })
  }
  return problems
}

/** A colleague whose name the reporter does not know or a site that keeps no names: written so, never as somebody from outside. The screens say it in the reader's language. */
export const UNNAMED_COLLEAGUE = 'A colleague'

/** A person's shape: a person of the company or someone from outside by name, exactly one, and the injury's shape. */
export function personProblems(person: PersonInput, path = 'people/0'): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = []
  const outside = (person.outsideName ?? '').trim()
  if (Boolean(person.employeeId) === Boolean(outside)) problems.push({ path: `${path}/employeeId`, ...inWords('Name a person of the company or someone from outside by name, one of the two.', 'Indica una persona dell’azienda o il nome di una persona esterna, uno dei due.') })
  if (outside.length > INCIDENT_LIMITS.outsideName) problems.push({ path: `${path}/outsideName`, ...inWords(`At most ${INCIDENT_LIMITS.outsideName} characters.`, `Al massimo ${INCIDENT_LIMITS.outsideName} caratteri.`) })
  return [...problems, ...injuryProblems(person, path)]
}

export const INCIDENT_REFUSALS = [
  'ANONYMOUS_INJURY',
  'ANONYMOUS_NAMES_NOBODY',
  'ANONYMOUS_FROM_OFFICE',
  'ANONYMOUS_NOT_QUEUED',
  'WHERE_MISSING',
  'WHERE_OTHER_SITE',
  'OCCURRED_IN_FUTURE',
  'INJURED_NOT_INJURY',
  'PERSON_OTHER_COMPANY',
  'PERSON_TWICE',
  'NOT_OPEN',
  'NOT_CLOSED',
  'STAYS_INJURY',
  'ACTIONS_OPEN',
  'FILING_WAITING',
  'REQUEST_OTHER_SITE',
  'ACTION_NOT_OPEN',
  'MADE_ALREADY',
  'NO_MACHINE',
  'NO_ASSESSMENT',
  'COURSE_NOT_ACTIVE',
  'TRAINER_NOT_ACTIVE',
  'FILING_NOT_EMPLOYEE',
  'NO_FILING_NEEDED',
  'FILING_EXISTS',
  'FILING_FILED',
  'FILING_NOT_NEEDED_NOW',
  'CERTIFICATE_MISSING',
  'CERTIFICATE_IN_FUTURE',
  'CERTIFICATE_BEFORE_EVENT',
  'FILED_BEFORE_CERTIFICATE',
  'FILED_IN_FUTURE',
  'PERSON_HAS_FILING',
  // B-W2b-GF2: the fatal accident's report.
  'FATAL_NO_CERTIFICATE',
  'FATAL_IS_INJURY',
  'LOST_DAYS_IS_INJURY',
  // What the accident still owes INAIL holds the close (./owed.ts, each question its own words).
  'NO_SEVERITY',
  'OWES_NOBODY',
  'OWES_WHOSE',
  'OWES_DAYS',
  'OWES_NORMAL',
  'FILED_BEFORE_EVENT',
  'PHOTOS_FULL',
  'PHOTO_WINDOW',
  // The call for a hurt person it came from: one report of a call.
  'CALL_HAS_REPORT',
  'HAS_OTHER_CALL',
  'CALL_OPEN',
  // A report that was refused on its way from the floor: it became a report, or was put away, once.
  'REFUSED_REPORT_DONE',
  // Somebody who was hurt is still "a colleague, not named yet".
  'PERSON_NOT_NAMED',
  // Cancelling is for a mistake: never for what INAIL holds, nor for what is written as serious.
  'CANCEL_INAIL_HAS_IT',
  'CANCEL_SERIOUS',
] as const
export type IncidentRefusalCode = (typeof INCIDENT_REFUSALS)[number]
export interface IncidentRefusal {
  readonly code: IncidentRefusalCode
  readonly message: string
  readonly field?: string
}

/** The words of each refusal (the API's 409 `refusal/<CODE>`; the screens show their own words per code). */
export const REFUSAL_WORDS: Readonly<Record<IncidentRefusalCode, string>> = Object.freeze({
  ANONYMOUS_INJURY: saidAlways('An injury is reported with a name: only a near miss or a hazard may be sent without one.', 'Un infortunio si segnala con il nome: senza nome si manda solo un mancato infortunio o un pericolo.'),
  ANONYMOUS_NAMES_NOBODY: saidAlways('A report without your name names nobody: leave the people out, or send it with your name.', 'Una segnalazione senza il tuo nome non nomina nessuno: togli le persone, o mandala con il tuo nome.'),
  ANONYMOUS_FROM_OFFICE: saidAlways('From the office a report carries your name; a tablet can send a near miss or a hazard without one.', 'Dall’ufficio una segnalazione porta il tuo nome; da un tablet si può mandare senza nome un mancato infortunio o un pericolo.'),
  ANONYMOUS_NOT_QUEUED: saidAlways('A report without your name is sent at once, never kept in the tablet’s queue (the queue records the tablet): send it when the network is back.', 'Una segnalazione senza il tuo nome parte subito, non resta mai in attesa sul tablet (l’attesa registra il tablet): mandala quando torna la rete.'),
  WHERE_MISSING: saidAlways('Say where it happened: this station, an area, a machine or a place in words.', 'Scrivi dove è successo: questa postazione, un reparto, una macchina o un posto a parole.'),
  WHERE_OTHER_SITE: saidAlways('The area, station or machine is one of this site’s.', 'Il reparto, la postazione o la macchina è di questo stabilimento.'),
  OCCURRED_IN_FUTURE: saidAlways('It happened at the latest now.', 'È successo al più tardi adesso.'),
  INJURED_NOT_INJURY: saidAlways('An injured person is reported in an injury: choose Injury, or name the person as involved.', 'Una persona ferita si segnala in un infortunio: scegli Infortunio, o indica la persona come coinvolta.'),
  PERSON_OTHER_COMPANY: saidAlways('The person works for another company: name them as someone from outside, or a person of this company.', 'La persona lavora per un’altra società: indicala come esterna, o indica una persona di questa società.'),
  PERSON_TWICE: saidAlways('This person is in the incident already.', 'Questa persona c’è già in questo infortunio.'),
  NOT_OPEN: saidAlways('This incident is closed or cancelled: reopen it first (a cancelled one no longer changes).', 'Questo infortunio è chiuso o annullato: prima riaprilo (uno annullato non cambia più).'),
  NOT_CLOSED: saidAlways('Only a closed incident is reopened.', 'Si riapre solo un infortunio chiuso.'),
  STAYS_INJURY: saidAlways('It stays an injury while a person is injured in it.', 'Resta un infortunio finché c’è una persona ferita.'),
  ACTIONS_OPEN: saidAlways('It stays open while an action is open: finish or cancel the actions first.', 'Resta aperto finché c’è un’azione aperta: prima finisci o annulla le azioni.'),
  FILING_WAITING: saidAlways('It stays open while an INAIL filing waits for its certificate or its filing: record it, or mark it not needed.', 'Resta aperto finché una denuncia INAIL aspetta il certificato o l’invio: registralo, o segnala come non necessaria.'),
  REQUEST_OTHER_SITE: saidAlways('The machine request is one of this site’s.', 'La segnalazione della macchina è di questo stabilimento.'),
  ACTION_NOT_OPEN: saidAlways('This action is done or cancelled; it no longer changes.', 'Questa azione è fatta o annullata; non cambia più.'),
  MADE_ALREADY: saidAlways('This action was made into its linked record already; that never changes.', 'Da questa azione è già nato il suo documento collegato; questo non cambia mai.'),
  NO_MACHINE: saidAlways('A maintenance job is for a machine: name the machine (the incident names none).', 'Un intervento di manutenzione è per una macchina: indica la macchina (l’infortunio non ne indica una).'),
  NO_ASSESSMENT: saidAlways('A measure belongs to a risk assessment of the incident’s site: the site has no active one (Plant › Risk assessment), or name one of its.', 'Una misura è di una valutazione dei rischi dello stabilimento dell’infortunio: lo stabilimento non ne ha una attiva, o indicane una delle sue.'),
  COURSE_NOT_ACTIVE: saidAlways('The course is an active course of the whole group or of the incident’s company.', 'Il corso è un corso attivo del gruppo o della società dell’infortunio.'),
  TRAINER_NOT_ACTIVE: saidAlways('The trainer is a person of the company who works there now, or an outside trainer by name.', 'Il docente è una persona che lavora ora nella società, o un docente esterno per nome.'),
  FILING_NOT_EMPLOYEE: saidAlways('An INAIL filing is for an injured person of the company in an injury (not someone from outside, not someone only involved).', 'Una denuncia INAIL è per una persona della società ferita in un infortunio (non un esterno, non chi è solo coinvolto).'),
  NO_FILING_NEEDED: saidAlways('An absence of less than one day beyond the day of the event needs no INAIL filing.', 'Un’assenza di meno di un giorno oltre quello dell’evento non chiede una denuncia INAIL.'),
  FILING_EXISTS: saidAlways('This person has a filing of that type already: change that one.', 'Questa persona ha già una denuncia di quel tipo: cambia quella.'),
  FILING_FILED: saidAlways('This filing was recorded as filed; it no longer changes.', 'Questa denuncia è registrata come inviata; non cambia più.'),
  FILING_NOT_NEEDED_NOW: saidAlways('Only a filing marked not needed is needed again.', 'Solo una denuncia segnata come non necessaria può tornare necessaria.'),
  CERTIFICATE_MISSING: saidAlways('Record when the medical certificate was received first: it starts the 48-hour clock.', 'Prima registra quando è arrivato il certificato medico: da lì partono le 48 ore.'),
  CERTIFICATE_IN_FUTURE: saidAlways('The certificate was received at the latest now.', 'Il certificato è arrivato al più tardi adesso.'),
  CERTIFICATE_BEFORE_EVENT: saidAlways('The certificate was received after the incident happened.', 'Il certificato è arrivato dopo l’infortunio.'),
  FILED_BEFORE_CERTIFICATE: saidAlways('A filing is sent after the certificate was received.', 'Una denuncia si invia dopo l’arrivo del certificato.'),
  FILED_IN_FUTURE: saidAlways('It was filed at the latest now.', 'È stata inviata al più tardi adesso.'),
  PERSON_HAS_FILING: saidAlways('This person has an INAIL filing: they stay in the incident (mark the filing not needed if it was a mistake).', 'Questa persona ha una denuncia INAIL: resta nell’infortunio (se è stato un errore, segna la denuncia come non necessaria).'),
  FATAL_NO_CERTIFICATE: saidAlways('A fatal accident is reported within 24 hours of the accident, not of a certificate: it takes no certificate and no absence.', 'Un infortunio mortale si denuncia entro 24 ore dall’infortunio, non dal certificato: non prende certificato né assenza.'),
  OWES_NOBODY: saidAlways('It stays open while nobody is written as hurt: write who, or say another severity.', 'Resta aperto finché nessuno è scritto come ferito: scrivi chi, o indica un’altra gravità.'),
  OWES_WHOSE: saidAlways('It stays open while nobody wrote whose report to INAIL it is: write it, or say another severity.', 'Resta aperto finché non è scritto di chi è la denuncia all’INAIL: scrivilo, o indica un’altra gravità.'),
  OWES_DAYS: saidAlways('It stays open while a hurt person has no answer: write how many days they stay away (0 is an answer), or say another severity.', 'Resta aperto finché manca la risposta per una persona ferita: scrivi quanti giorni sta a casa (0 è una risposta), o indica un’altra gravità.'),
  OWES_NORMAL: saidAlways('It stays open while nobody said if INAIL gets the normal report too: write it, or say that it is not needed.', 'Resta aperto finché non si sa se l’INAIL riceve anche la denuncia normale: scrivila, o di’ che non serve.'),
  FATAL_IS_INJURY: saidAlways('Only an injury can be fatal: say first that a person was hurt.', 'Solo un infortunio può essere mortale: prima di’ che una persona si è fatta male.'),
  LOST_DAYS_IS_INJURY: saidAlways('Only an injury can have lost days: keep it an injury, or change how serious it is first.', 'Solo un infortunio può avere giorni persi: lascialo come infortunio, o prima cambia la gravità.'),
  FILED_BEFORE_EVENT: saidAlways('A filing is sent after the incident happened.', 'Una denuncia si invia dopo l’infortunio.'),
  PHOTOS_FULL: saidAlways('A report from a tablet takes up to 4 photos; the office adds more.', 'Una segnalazione da un tablet prende fino a 4 foto; altre le aggiunge l’ufficio.'),
  PHOTO_WINDOW: saidAlways('A tablet adds photos within 30 minutes of its report; later the office adds them.', 'Un tablet aggiunge foto entro 30 minuti dalla sua segnalazione; dopo le aggiunge l’ufficio.'),
  CALL_HAS_REPORT: saidAlways('This call has its report already.', 'Questa chiamata ha già il suo rapporto.'),
  HAS_OTHER_CALL: saidAlways('This report came from another call.', 'Questo rapporto viene da un’altra chiamata.'),
  CALL_OPEN: saidAlways('The call is still open: first somebody goes there.', 'La chiamata è ancora aperta: prima qualcuno ci va.'),
  REFUSED_REPORT_DONE: saidAlways('Somebody was here before you: this report was made already, or put away.', 'Qualcuno è arrivato prima di te: questo rapporto è già fatto, o messo via.'),
  PERSON_NOT_NAMED: saidAlways('It stays open while somebody who was hurt is not named: say who it was first.', 'Resta aperto finché una persona ferita non ha un nome: prima di’ chi era.'),
  NO_SEVERITY: saidAlways('It stays open while nobody said how serious it is: say it in the report first.', 'Resta aperto finché nessuno ha detto quanto è grave: prima dillo nel rapporto.'),
  CANCEL_INAIL_HAS_IT: saidAlways('INAIL has a report of it, so it is no mistake: close it instead.', 'L’INAIL ne ha una denuncia, quindi non è un errore: chiudilo.'),
  CANCEL_SERIOUS: saidAlways('It is written as lost days or as fatal. If it was written twice or by mistake, change how serious it is first; then cancel it.', 'È scritto con giorni persi o come mortale. Se è scritto due volte o per errore, prima cambia la gravità; poi annullalo.'),
})

export const refusalOf = (code: IncidentRefusalCode, field?: string): IncidentRefusal => ({ code, message: REFUSAL_WORDS[code], ...(field ? { field } : {}) })

export interface ReportFacts {
  readonly kind: IncidentKind
  readonly anonymous: boolean
  readonly via: ReportedVia
  readonly queued?: boolean
  readonly people: readonly Pick<PersonInput, 'involvement' | 'employeeId'>[]
  readonly where: Where
  readonly occurredAt: Date
  readonly now: Date
}

/** A report sent without a name (null: fine): a near miss or a hazard from a tablet, naming nobody, sent at once. */
export function anonymousRefusal(facts: Pick<ReportFacts, 'kind' | 'anonymous' | 'via' | 'queued'> & { readonly people: readonly unknown[] }): IncidentRefusal | null {
  if (!facts.anonymous) return null
  if (facts.via === 'OFFICE') return refusalOf('ANONYMOUS_FROM_OFFICE', 'anonymous')
  if (!ANONYMOUS_KINDS.includes(facts.kind)) return refusalOf('ANONYMOUS_INJURY', 'kind')
  if (facts.people.length > 0) return refusalOf('ANONYMOUS_NAMES_NOBODY', 'people')
  if (facts.queued) return refusalOf('ANONYMOUS_NOT_QUEUED', 'anonymous')
  return null
}

/** A report's rules before it is written (null: it may be sent). */
export function reportRefusal(facts: ReportFacts): IncidentRefusal | null {
  const anonymous = anonymousRefusal(facts)
  if (anonymous) return anonymous
  if (!hasWhere(facts.where)) return refusalOf('WHERE_MISSING', 'where')
  if (facts.occurredAt.getTime() > facts.now.getTime()) return refusalOf('OCCURRED_IN_FUTURE', 'occurredAt')
  if (facts.kind !== 'INJURY' && facts.people.some((person) => person.involvement === 'INJURED')) return refusalOf('INJURED_NOT_INJURY', 'people')
  const employees = facts.people.map((person) => person.employeeId).filter((id): id is string => Boolean(id))
  if (new Set(employees).size !== employees.length) return refusalOf('PERSON_TWICE', 'people')
  return null
}

/** What a tablet's three-tap report says when nothing was typed (the guard asks words): the tile's words. */
export const FLOOR_WHAT: Readonly<Record<IncidentKind, { readonly en: string; readonly it: string }>> = Object.freeze({
  INJURY: { en: 'Someone was hurt (reported from a tablet).', it: 'Una persona si è fatta male (segnalato da tablet).' },
  NEAR_MISS: { en: 'A near miss (reported from a tablet).', it: 'Un quasi incidente (segnalato da tablet).' },
  HAZARD: { en: 'A hazard (reported from a tablet).', it: 'Un pericolo (segnalato da tablet).' },
})

export const whatOf = (kind: IncidentKind, typed: string | null | undefined, language: 'en' | 'it'): string => {
  const words = (typed ?? '').trim()
  return words === '' ? FLOOR_WHAT[kind][language] : words
}

/** The tiles' words (design floor.incident "What happened?": Incident (someone hurt) · Near miss · Hazard). */
export const KIND_WORDS: Readonly<Record<IncidentKind, { readonly en: string; readonly it: string }>> = Object.freeze({
  INJURY: { en: 'Incident (someone hurt)', it: 'Infortunio (qualcuno si è fatto male)' },
  NEAR_MISS: { en: 'Near miss', it: 'Quasi incidente' },
  HAZARD: { en: 'Hazard', it: 'Pericolo' },
})

// ---- closing -----------------------------------------------------------------------------------------------------------

/**
 * Close (null: it may close). The guard holds the same of the actions, the filings and the names. An injury says how serious it is, for every
 * other question hangs on that word; `unnamed`: people who were hurt and are not named yet; `question`: what is still owed to INAIL (./owed.ts).
 */
export function closeRefusal(facts: OverFacts & { readonly kind: IncidentKind; readonly unnamed?: number; readonly question?: 'NOBODY' | 'WHOSE' | 'DAYS' | 'NORMAL' | null }): IncidentRefusal | null {
  const waits = waitsRefusal(facts)
  if (waits) return waits
  if (facts.kind === 'INJURY' && facts.severity === null) return refusalOf('NO_SEVERITY')
  if ((facts.unnamed ?? 0) > 0) return refusalOf('PERSON_NOT_NAMED')
  if (facts.question) return refusalOf(`OWES_${facts.question}`)
  return null
}

/**
 * Cancel (null: it may go): a report written twice or by mistake, with the reason. It is final and takes every bell and every row of Today away,
 * so it is no way round the close: never while INAIL holds a report of it (`filed`), nor while it is written as lost days or fatal.
 */
export function cancelRefusal(facts: OverFacts & { readonly filed: number }): IncidentRefusal | null {
  const waits = waitsRefusal(facts)
  if (waits) return waits
  if (facts.filed > 0) return refusalOf('CANCEL_INAIL_HAS_IT')
  return facts.severity === 'LOST_DAYS' || facts.severity === 'FATAL' ? refusalOf('CANCEL_SERIOUS') : null
}

export interface OverFacts {
  readonly status: IncidentStatus
  readonly actionsOpen: number
  readonly filingsWaiting: number
  readonly severity: IncidentSeverity | null
}

/** What holds both: it is over already, an action is open, or a filing waits. */
function waitsRefusal(facts: OverFacts): IncidentRefusal | null {
  if (facts.status !== 'OPEN') return refusalOf('NOT_OPEN')
  if (facts.actionsOpen > 0) return refusalOf('ACTIONS_OPEN')
  return facts.filingsWaiting > 0 ? refusalOf('FILING_WAITING') : null
}

/** Lost days and a fatal accident are of an injury: a near miss with lost days would close without a word to INAIL. */
export const severityOfKind = (kind: IncidentKind, severity: IncidentSeverity | null): 'FATAL_IS_INJURY' | 'LOST_DAYS_IS_INJURY' | null =>
  kind === 'INJURY' ? null : severity === 'FATAL' ? 'FATAL_IS_INJURY' : severity === 'LOST_DAYS' ? 'LOST_DAYS_IS_INJURY' : null

/** "First aid", "nobody hurt" or no word yet, and still somebody went to hospital: the two do not fit together. It is asked once, and holds nothing. */
export const severityDoubtful = (severity: IncidentSeverity | null): boolean => severity === null || severity === 'NONE' || severity === 'FIRST_AID'

// ---- INAIL filings -----------------------------------------------------------------------------------------------------

/** The filing an absence calls for (null: none): over three days the insurance report, from one day the statistical one. */
export function filingTypeFor(absenceDays: number): FilingType | null {
  if (absenceDays > INAIL_RULE.insuranceAboveDays) return 'INSURANCE'
  if (absenceDays >= INAIL_RULE.statisticalFromDays) return 'STATISTICAL'
  return null
}

/**
 * The filings to add for an absence, given the types the person has already: the type it calls for when the person has
 * none of it. A statistical one whose absence grows past three days gets the insurance report too (B-W2b-91: the module
 * decides from the days); the statistical one stays as it is (the plan gives no rule that one replaces the other: the
 * person marks it not needed when that is so).
 */
export function filingsToAdd(absenceDays: number, existing: readonly FilingType[]): FilingType[] {
  const wanted = filingTypeFor(absenceDays)
  return wanted && !existing.includes(wanted) ? [wanted] : []
}

/** The deadline: 48 hours after the certificate was received, to the millisecond (the guard's rule). */
export const dueAtOf = (certificateReceivedAt: Date): Date => new Date(certificateReceivedAt.getTime() + FILING_WINDOW_MS)

/** B-W2b-GF2: a fatal accident's deadline, 24 hours after the incident happened, to the millisecond (the guard's rule). */
export const fatalDueAtOf = (occurredAt: Date): Date => new Date(occurredAt.getTime() + INAIL_RULE.hoursAfterFatalAccident * 3_600_000)

/** The state the screen shows: a DUE filing past its deadline is OVERDUE (shown, never refused). */
export function filingStateOf(filing: { readonly status: FilingStatus; readonly dueAt: Date | null }, now: Date): FilingState {
  if (filing.status === 'DUE' && filing.dueAt !== null && filing.dueAt.getTime() < now.getTime()) return 'OVERDUE'
  return filing.status
}

export interface Countdown {
  readonly dueAt: string
  /** Whole minutes left (negative: late by that much). */
  readonly minutesLeft: number
  /** Whole hours left, rounded down (negative when late). */
  readonly hoursLeft: number
  /** Under 24 hours and not late yet: the critical banner. */
  readonly under24h: boolean
  readonly late: boolean
}

/** The countdown to a deadline at a time (the screen keeps counting from dueAt; the server's now names its start). */
export function countdownOf(dueAt: Date, now: Date): Countdown {
  const ms = dueAt.getTime() - now.getTime()
  const minutesLeft = ms >= 0 ? Math.floor(ms / 60_000) : -Math.ceil(-ms / 60_000)
  return { dueAt: dueAt.toISOString(), minutesLeft, hoursLeft: ms >= 0 ? Math.floor(ms / 3_600_000) : -Math.ceil(-ms / 3_600_000), under24h: ms >= 0 && ms < 24 * 3_600_000, late: ms < 0 }
}

/**
 * The reminders of a DUE filing (the module's own, not the law's): 24 hours before the deadline (the plan: "an INAIL deadline
 * under 24 hours is never missed"), 4 hours before, and at the deadline (late). Kept with the date timers (platform/timers):
 * the scheduler fires each within a minute, the fan-out tells the people who keep the filings. A stage whose time has passed
 * when the certificate is recorded is folded into the latest passed one, which fires at once: never two at the same minute.
 */
export const INAIL_TIMER_KIND = 'INAIL_FILING_DUE'
export const INAIL_REMINDER_HOURS = [24, 4, 0] as const

/** The same stages while a fatal accident has no report of anybody: kept with the accident itself, for there is no filing to keep them. */
export const FATAL_OPEN_TIMER_KIND = 'INAIL_FATAL_OPEN'

export function reminderPlan(dueAt: Date, now: Date, kind: string = INAIL_TIMER_KIND): { readonly timerKey: string; readonly fireAt: Date; readonly hoursBefore: number }[] {
  const stages = INAIL_REMINDER_HOURS.map((hours) => ({ hours, at: new Date(dueAt.getTime() - hours * 3_600_000) }))
  const passed = stages.filter((stage) => stage.at.getTime() <= now.getTime())
  const latestPassed = passed.length > 0 ? passed[passed.length - 1]! : null
  return stages
    .filter((stage) => stage.at.getTime() > now.getTime() || stage === latestPassed)
    .map((stage) => ({ timerKey: stage.hours === 0 ? kind : `${kind}:-${stage.hours}h`, fireAt: stage.at.getTime() > now.getTime() ? stage.at : now, hoursBefore: stage.hours }))
}

/** The hours before the deadline a reminder's key stands for (24, 4 or 0), or null when it is not one of these. */
export function reminderHoursOf(timerKey: string, kind: string = INAIL_TIMER_KIND): number | null {
  if (timerKey === kind) return 0
  const match = new RegExp(`^${kind}:-([0-9]+)h$`).exec(timerKey)
  if (!match) return null
  const hours = Number(match[1])
  return (INAIL_REMINDER_HOURS as readonly number[]).includes(hours) ? hours : null
}

/** A certificate's time (null: fine): at the latest now, after the incident happened. */
export function certificateRefusal(receivedAt: Date, facts: { readonly occurredAt: Date; readonly now: Date }): IncidentRefusal | null {
  if (receivedAt.getTime() > facts.now.getTime()) return refusalOf('CERTIFICATE_IN_FUTURE', 'certificateReceivedAt')
  if (receivedAt.getTime() < facts.occurredAt.getTime()) return refusalOf('CERTIFICATE_BEFORE_EVENT', 'certificateReceivedAt')
  return null
}

/**
 * Recording the filing (null: fine): after the certificate, at the latest now, with INAIL's protocol number. B-W2b-GF2: a
 * fatal accident's report has no certificate; it is sent after the incident happened.
 */
export function fileRefusal(filing: { readonly status: FilingStatus; readonly certificateReceivedAt: Date | null; readonly type?: FilingType; readonly occurredAt?: Date }, filedAt: Date, now: Date): IncidentRefusal | null {
  if (filing.status === 'FILED') return refusalOf('FILING_FILED')
  if (filing.type === 'FATAL') {
    if (filedAt.getTime() > now.getTime()) return refusalOf('FILED_IN_FUTURE', 'filedAt')
    if (filing.occurredAt && filedAt.getTime() < filing.occurredAt.getTime()) return refusalOf('FILED_BEFORE_EVENT', 'filedAt')
    return null
  }
  if (filing.certificateReceivedAt === null) return refusalOf('CERTIFICATE_MISSING', 'certificateReceivedAt')
  if (filedAt.getTime() > now.getTime()) return refusalOf('FILED_IN_FUTURE', 'filedAt')
  if (filedAt.getTime() < filing.certificateReceivedAt.getTime()) return refusalOf('FILED_BEFORE_CERTIFICATE', 'filedAt')
  return null
}

/** A floor photo (null: fine): up to four, within 30 minutes of the report. */
export function floorPhotoRefusal(facts: { readonly reportedAt: Date; readonly photos: number; readonly now: Date }): IncidentRefusal | null {
  if (facts.now.getTime() - facts.reportedAt.getTime() > INCIDENT_LIMITS.floorPhotoMinutes * 60_000) return refusalOf('PHOTO_WINDOW')
  if (facts.photos >= INCIDENT_LIMITS.floorPhotos) return refusalOf('PHOTOS_FULL')
  return null
}

// ---- a machine locked as unsafe opens a hazard report ------------------------------------------------------------------

/**
 * The hazard report a machine lock opens when the site asks for one (B-W2b-96's seam: maintenance_request.locked with
 * `hazardReport`, the site's PlantSettings.hazardReportOnLock): its words in the company's language.
 */
export function lockHazardWords(locale: string, assetNumber: string, problem: string | null): { readonly what: string; readonly immediateAction: string } {
  const italian = !locale.toLowerCase().startsWith('en')
  const words = (problem ?? '').trim()
  return italian
    ? { what: `Macchina ${assetNumber} bloccata perché non sicura${words ? `: ${words}` : ''}.`, immediateAction: 'Macchina bloccata (non usare) finché un tecnico non la dichiara sicura.' }
    : { what: `Machine ${assetNumber} was locked as unsafe${words ? `: ${words}` : ''}.`, immediateAction: 'Machine locked as unsafe (do not use) until a technician signs it safe.' }
}
