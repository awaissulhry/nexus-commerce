import { inWords, type Issue, said, saidAlways } from '../../core/errors'
import { inBoth, type CheckResult } from '../../core/overrides'

/**
 * The quality release of finished garments, four eyes as a setting, the reversal and goods on hold (B-W1-45; QHS-051,
 * QHS-058, QHS-073, QHS-300, PLT-097; Owner answers Q1 (a), Q3 (a); Reg. (EU) 2016/425 arts. 8, 15; design
 * quality.inspections ins-release, ins-reverse, dec-sod, floor.final): pure rules, figures by hand in release.vitest.test.ts.
 *
 *   the gate       a release of N garments of one cell (colourway × size) from a PASSED inspection passes every check
 *                  at once, or is refused with every open one in words (PLT-097: "says exactly what is missing"): the
 *                  work order is released, in progress or completed; the inspection PASSED; N fits the cell (its
 *                  pieces less what is released, less reversals) and the inspection's lot (its releases, reversed ones
 *                  too: a reworked garment is released again only from a new inspection); a check of ONE basket still
 *                  speaks of that basket as it is now; a serial-tracked cell names
 *                  N of its MADE, unpacked serials; the garment labels are printed (BATCH: the cell's printed labels
 *                  hold every released garment; SERIAL: each serial's label); the certificate gate covers the cell
 *                  today (QHS-051); the DoC and the leaflet of the work order's style revision are on file (PPE, the
 *                  style compliance step's words); no material lot the work order took is on hold (quarantine, blocked,
 *                  rejected, a chromium VI FAIL); the releaser made none of the garments; and, where four eyes apply,
 *                  is not the inspector who signed the result.
 *   four eyes      (Q1 (a)) the inspection's decision is the first signature, the release the second. An inspector who
 *                  made none of the garments releases alone; a second person is needed when the inspection overrode
 *                  its computed result (OVERRIDE), when the cell's customer is listed (CUSTOMER), or for every release
 *                  when the rule is ALWAYS (Q1 (b), a setting). The company's rule wins over the tenant-wide one; the
 *                  listed customers of both apply.
 *   the reversal   garments of one release that no shipment holds (packed or gone) are taken back with a reason's kind
 *                  and a note; a serial-tracked release names exactly those serials, which go to MADE (rework) or VOID
 *                  (scrap). Shipped garments cannot be pulled back here: a PPE register entry follows them.
 *   on hold        (Q3 (a), before the Holds page of W2a) an inspection FAILED, or garments it released were taken back
 *                  since: those garments are on hold until an inspection that judges THEM passes (a check of another
 *                  basket does not: judgedAgain).
 */

export const RELEASE_STATUSES = ['RELEASED', 'IN_PROGRESS', 'COMPLETED'] as const

export const RELEASE_CHECKS = ['WORK_ORDER', 'INSPECTION', 'QUANTITY', 'SERIALS', 'LABELS', 'CERTIFICATE', 'DOCUMENTS', 'LOTS', 'MAKER', 'SECOND_PERSON'] as const
export type ReleaseCheckCode = (typeof RELEASE_CHECKS)[number]
export const CHECK_STATES = ['OK', 'OPEN', 'NOT_NEEDED'] as const
export type CheckState = (typeof CHECK_STATES)[number]

const PRINT_FIRST = saidAlways('Print the garment labels first.', 'Prima stampa le etichette dei capi.')
/** What to do about a change of the certificate that waits for its answer. */
const ANSWER_THE_CHANGE = saidAlways('Compliance answers it on the certificate, at "Renewals": then the label is printed.', 'Risponde la conformità sul certificato, in “Rinnovi”: poi si stampa l’etichetta.')
const CERTIFY_THE_CHANGE = saidAlways('Compliance adds a certificate that covers this version: then the label is printed.', 'La conformità aggiunge un certificato che copre questa versione: poi si stampa l’etichetta.')

export interface ReleaseCheck {
  readonly code: ReleaseCheckCode
  readonly state: CheckState
  /** What is true, in words. */
  readonly message: string
  /** The same for the bench in Italian, of an OPEN check (./checks-it.ts); absent: not said. */
  readonly messageIt?: string
  /** OPEN: ONE thing to do about it; else null. */
  readonly fix: string | null
  /** The same in Italian, where it is known. */
  readonly fixIt?: string
  /**
   * owr-ov-d (BLOCKS D9, D11): an OPEN check a person with the right may pass with a reason — the kit's code
   * (RELEASE_WITHOUT_PASSED_INSPECTION, RELEASE_OVER_CELL); absent: a stop as before (or one releaseStops knows: D13, D15).
   */
  readonly override?: string
  /** The label's check says the same (a change of the certificate waits for its answer): one thing to wait for, not two. */
  readonly saidByLabel?: true
}

export const SECOND_PERSON_REASONS = ['OVERRIDE', 'CUSTOMER', 'ALWAYS'] as const
export type SecondPersonReason = (typeof SECOND_PERSON_REASONS)[number]
export const SECOND_PERSON_WORDS: Readonly<Record<SecondPersonReason, string>> = Object.freeze({
  OVERRIDE: 'the inspection overrode its computed result',
  CUSTOMER: "the customer's garments always need a second person",
  ALWAYS: "the company's rule asks a second person for every final release",
})

export const FOUR_EYES_RULES = ['WHEN_REQUIRED', 'ALWAYS'] as const
export type FourEyesRule = (typeof FOUR_EYES_RULES)[number]
/** Owner answer Q1 (a). */
export const DEFAULT_FOUR_EYES_RULE: FourEyesRule = 'WHEN_REQUIRED'
export const FOUR_EYES_WORDS: Readonly<Record<FourEyesRule, string>> = Object.freeze({
  WHEN_REQUIRED: 'An inspector who made none of the garments releases alone; a second person only for overrides and the listed customers.',
  ALWAYS: "Every final release needs a second person after the inspector's signature.",
})
export type SettingSource = 'COMPANY' | 'TENANT' | 'DEFAULT'

/**
 * B-W2b-118 (QualitySettings.fourEyesConditions, B-W2b-79; design qs-sod "Four-eyes release for"): when a release needs a
 * second person beside "every release" (the rule's ALWAYS): an overridden result (a conditional release is that same
 * record: a PASS over a computed FAIL) and the listed customers' garments.
 */
export const FOUR_EYES_CONDITIONS = ['OVERRIDE', 'CUSTOMER'] as const
export type FourEyesCondition = (typeof FOUR_EYES_CONDITIONS)[number]
export const isFourEyesCondition = (value: string): value is FourEyesCondition => (FOUR_EYES_CONDITIONS as readonly string[]).includes(value)

export interface FourEyesRow {
  readonly releaseFourEyes: FourEyesRule | null
  readonly secondPersonPartyIds: readonly string[]
  /** B-W2b-118: the row's conditions; left out: the column's default (both). */
  readonly fourEyesConditions?: readonly FourEyesCondition[] | null
}

export interface FourEyesInForce {
  readonly rule: FourEyesRule
  readonly source: SettingSource
  /** The customers of the company's list and of the tenant-wide one. */
  readonly partyIds: readonly string[]
  /** B-W2b-118: the conditions in force (fourEyesConditionsInForce). */
  readonly conditions: readonly FourEyesCondition[]
}

/**
 * B-W2b-118: the conditions in force for a company, EXACTLY as factory_quality_release_check reads them
 * (…_quality_problems_w2b_guards): no row at all → both; else the company row's list and the tenant-wide row's together.
 */
export function fourEyesConditionsInForce(company: readonly FourEyesCondition[] | null, tenant: readonly FourEyesCondition[] | null): FourEyesCondition[] {
  if (company === null && tenant === null) return [...FOUR_EYES_CONDITIONS].sort()
  return [...new Set([...(company ?? []), ...(tenant ?? [])])].sort()
}

const conditionsOf = (row: FourEyesRow | null): readonly FourEyesCondition[] | null => (row ? (row.fourEyesConditions ?? FOUR_EYES_CONDITIONS) : null)

/** The rule in force for a company: its own row's rule, else the tenant-wide row's, else the default; both lists. */
export function fourEyesInForce(company: FourEyesRow | null, tenant: FourEyesRow | null): FourEyesInForce {
  const rule = company?.releaseFourEyes ?? tenant?.releaseFourEyes ?? null
  const source: SettingSource = company?.releaseFourEyes ? 'COMPANY' : tenant?.releaseFourEyes ? 'TENANT' : 'DEFAULT'
  return {
    rule: rule ?? DEFAULT_FOUR_EYES_RULE,
    source,
    partyIds: [...new Set([...(company?.secondPersonPartyIds ?? []), ...(tenant?.secondPersonPartyIds ?? [])])].sort(),
    conditions: fourEyesConditionsInForce(conditionsOf(company), conditionsOf(tenant)),
  }
}

/** The words of a check passed by a person who made these garments and is alone in the company (approvals/alone ALONE_WORDS.made says it in the record). */
export const MADE_ALONE_WORDS = saidAlways('You worked on these garments yourself. Nobody else in the company could look at them: the record says so.', 'A questi capi hai lavorato tu. Nella società nessun altro potrebbe controllarli: la registrazione lo dice.')

/** B-W2b-118: the rule in force in words, with its conditions (FOUR_EYES_WORDS is the default's: both conditions). */
export function fourEyesWords(rule: FourEyesRule, conditions: readonly FourEyesCondition[] = FOUR_EYES_CONDITIONS): string {
  if (rule === 'ALWAYS') return FOUR_EYES_WORDS.ALWAYS
  const override = conditions.includes('OVERRIDE')
  const customer = conditions.includes('CUSTOMER')
  if (override && customer) return FOUR_EYES_WORDS.WHEN_REQUIRED
  if (override) return 'An inspector who made none of the garments releases alone; a second person only for overrides.'
  if (customer) return 'An inspector who made none of the garments releases alone; a second person only for the listed customers.'
  return 'An inspector who made none of the garments releases alone.'
}

/** Loosening: ALWAYS → WHEN_REQUIRED, or a customer taken off the list (asks for a reason and a fresh code). */
export function isFourEyesLoosening(before: FourEyesRow, after: FourEyesRow): boolean {
  const beforeRule = before.releaseFourEyes ?? DEFAULT_FOUR_EYES_RULE
  const afterRule = after.releaseFourEyes ?? DEFAULT_FOUR_EYES_RULE
  if (beforeRule === 'ALWAYS' && afterRule !== 'ALWAYS') return true
  const kept = new Set(after.secondPersonPartyIds)
  return before.secondPersonPartyIds.some((partyId) => !kept.has(partyId))
}

/**
 * Why a release of this cell needs a second person (the database writes the same, QualityRelease.secondPersonReasons). owr-ov-d
 * (BLOCKS D9): `unpassed` — released from an inspection that did not pass: OVERRIDE always, whatever the conditions.
 */
export function secondPersonReasons(input: { readonly overridden: boolean; readonly rule: FourEyesRule; readonly customerListed: boolean; readonly conditions?: readonly FourEyesCondition[]; readonly unpassed?: boolean }): SecondPersonReason[] {
  const reasons: SecondPersonReason[] = []
  // B-W2b-118: OVERRIDE and CUSTOMER only while the settings' conditions name them (no conditions given: both, W1's rule).
  const conditions = input.conditions ?? FOUR_EYES_CONDITIONS
  if (input.unpassed === true || (input.overridden && conditions.includes('OVERRIDE'))) reasons.push('OVERRIDE')
  if (input.customerListed && conditions.includes('CUSTOMER')) reasons.push('CUSTOMER')
  if (input.rule === 'ALWAYS') reasons.push('ALWAYS')
  return reasons
}

export const secondPersonText = (reasons: readonly SecondPersonReason[]): string => reasons.map((reason) => SECOND_PERSON_WORDS[reason]).join('; ')

// ---- the release gate ------------------------------------------------------------------------------------------------------

export interface LotOnHold {
  readonly code: string
  readonly qualityStatus: string
  readonly crViStatus: string
}

export interface ReleaseFacts {
  readonly workOrder: { readonly number: string; readonly status: string }
  readonly inspection: {
    readonly label: string
    readonly status: string
    readonly lotSize: number
    readonly releasedFrom: number
    /** Of this colour and size: the garments it looked at (its baskets, as they still stand) and how many of them it released. Absent: opened before inspections named their baskets, and only its number counts. */
    readonly looked?: { readonly garments: number; readonly released: number; /** It names no basket at all: nobody can say what it looked at. */ readonly nothing?: boolean; /** Baskets of it that it looked at went back to be mended since. */ readonly back?: boolean; /** The newest look at them since did not pass. */ readonly failed?: boolean; /** Garments of its baskets that an older look released before they were mended, and nobody took back: that release goes first. */ readonly before?: { readonly garments: number; readonly release: string | null } | undefined } | undefined
    /** A check of ONE basket that no longer speaks of its garments (they went back to be worked on, were checked again, or its release was taken back): the basket. */
    readonly outdated?: string | null | undefined
    /**
     * Why it carries no release, whatever the reason given: the records name its inspector among the makers (MADE; also when they came to
     * after the signature), or nobody signed it yet and they do not name every maker (SENTENCE: a signed check was asked the sentence at
     * its signature, and is not asked again).
     */
    readonly unsound?: 'MADE' | 'SENTENCE' | 'PROTECTS' | null | undefined
  } | null
  readonly cell: {
    readonly label: string
    readonly pieces: number
    readonly netReleased: number
    /**
     * The garments of this colour and size that somebody looked at, each once, over ALL inspections; what is released (less what was taken back) never goes above
     * it. `release`: the newest release that still stands, to take back first when a basket of it was mended and looked at again.
     */
    readonly looked?: { readonly garments: number; readonly release: string | null } | undefined
  }
  /** Garments asked; null: the gate as it stands (a read: how many could be released now). */
  readonly quantity: number | null
  readonly tracking: 'BATCH' | 'SERIAL'
  /** SERIAL: the serials named and what is wrong with them (in words); BATCH: none. */
  readonly serials: { readonly named: number; readonly problems: readonly string[]; readonly available: number }
  /** BATCH: the cell's printed labels (reprints apart); SERIAL: the named serials whose label is printed. */
  readonly labels: { readonly printed: number }
  readonly certificate: {
    readonly allowed: boolean
    readonly words: string
    /** It covers the garment, and what the version changes of it waits for an answer: no label is printed before (compliance/type-changes). Null, absent: nothing waits. */
    readonly waits?: { readonly en: string; readonly it: string; /** The answer was no. */ readonly refused?: boolean } | null
  }
  /** The compliance step's blockers of shipping (DoC, leaflet), in its words; empty: on file (or not PPE). */
  readonly documents: readonly { readonly code: string; readonly message: string; /** The languages it is not on file in; none named: in no language. */ readonly languages?: readonly string[] }[]
  readonly lotsOnHold: readonly LotOnHold[]
  /** The releaser's maker check: null when there is no releaser yet (a read for the record). */
  readonly maker: { readonly made: boolean; readonly words: string } | null
  readonly secondPerson: { readonly reasons: readonly SecondPersonReason[]; readonly releaserIsInspector: boolean | null }
  /**
   * The releaser made garments of the order, or signed the result, and is alone: the garment does not protect, the company switched it on and
   * nobody else could (approvals/alone). A second person promised to a customer is asked for all the same. Left out: not.
   */
  readonly alone?: boolean
}

const ok = (code: ReleaseCheckCode, message: string): ReleaseCheck => ({ code, state: 'OK', message, fix: null })
const open = (code: ReleaseCheckCode, message: string, fix: string, override?: string): ReleaseCheck => ({ code, state: 'OPEN', message, fix, ...(override ? { override } : {}) })

/** owr-ov-d (BLOCKS D9): garments released from an OPEN or FAILED inspection, with a reason; a second person always releases them. */
export const RELEASE_WITHOUT_PASSED = 'RELEASE_WITHOUT_PASSED_INSPECTION'
/** owr-ov-d (BLOCKS D11): overproduction released above the cell's planned pieces, within the inspection's lot, with a reason. */
export const RELEASE_OVER_CELL = 'RELEASE_OVER_CELL'
const notNeeded = (code: ReleaseCheckCode, message: string): ReleaseCheck => ({ code, state: 'NOT_NEEDED', message, fix: null })

/** How many garments of the cell the inspection may still release: the cell's room and the lot's. */
/** Garments of this colour and size that this inspection may still release: never more than its lot, never one that it did not look at, and never one twice. */
function lotRoomOf(inspection: Pick<NonNullable<ReleaseFacts['inspection']>, 'lotSize' | 'releasedFrom' | 'looked'>, cell: ReleaseFacts['cell']): number {
  const own = Math.min(inspection.lotSize - inspection.releasedFrom, inspection.looked ? inspection.looked.garments - inspection.looked.released - (inspection.looked.before?.garments ?? 0) : Number.POSITIVE_INFINITY)
  return Math.max(0, Math.min(own, onceRoomOf(cell)))
}

/** What may still be released of the garments somebody looked at, over all inspections: a garment is released once. */
const onceRoomOf = (cell: ReleaseFacts['cell']): number => (cell.looked ? Math.max(0, cell.looked.garments - cell.netReleased) : Number.POSITIVE_INFINITY)

export function releasable(facts: Pick<ReleaseFacts, 'inspection' | 'cell'>): number {
  const cellRoom = Math.max(0, facts.cell.pieces - facts.cell.netReleased)
  if (!facts.inspection || facts.inspection.status !== 'PASSED' || facts.inspection.outdated || facts.inspection.unsound) return 0
  return Math.min(cellRoom, lotRoomOf(facts.inspection, facts.cell))
}

const INSPECTOR_MADE_FIX = saidAlways('An inspector who made none of the garments checks them again: each basket at its quality step (the team leader sends one that went on back to it), or with a new check of the work order.', 'Li controlla di nuovo un ispettore che non ne ha fatto nessuno: ogni cesto al suo passo di qualità (il capo squadra rimanda indietro quelli già andati avanti), o con un nuovo controllo dell’ordine.')

const WO_IT: Readonly<Record<string, string>> = { RELEASED: 'rilasciato', IN_PROGRESS: 'in lavorazione', COMPLETED: 'completato' }

/** Every check of the release, in a fixed order (OPEN ones refuse it; the record shows them all). */
export function releaseChecks(facts: ReleaseFacts): ReleaseCheck[] {
  const checks: ReleaseCheck[] = []
  const wo = facts.workOrder
  checks.push(
    (RELEASE_STATUSES as readonly string[]).includes(wo.status)
      ? ok('WORK_ORDER', said(`Work order ${wo.number} is ${wo.status.toLowerCase().replace('_', ' ')}.`, `L’ordine di lavoro ${wo.number} è ${WO_IT[wo.status] ?? 'in corso'}.`))
      : open('WORK_ORDER', `Work order ${wo.number} is ${wo.status.toLowerCase().replace('_', ' ')}: its garments are released while it is released, in progress or completed.`, saidAlways('Release the work order first, or reopen the work.', 'Prima rilascia l’ordine di lavoro, o riapri il lavoro.')),
  )
  const inspection = facts.inspection
  checks.push(
    !inspection
      ? open('INSPECTION', 'No final inspection is named.', saidAlways('Inspect the garments first, then release from that inspection.', 'Prima controlla i capi, poi rilasciali da quel controllo.'))
      : inspection.outdated
        ? open('INSPECTION', `${inspection.label} no longer counts for basket ${inspection.outdated}: since it was signed the basket went back, was checked again, or its release was taken back.`, saidAlways('Check the basket again at its quality step: it is released from that new check.', 'Controlla di nuovo il cesto al suo passo di qualità: si rilascia da quel nuovo controllo.'))
        : inspection.status === 'PASSED'
          ? inspection.unsound === 'PROTECTS'
            ? open('INSPECTION', `${inspection.label}: one person made and checked these garments, and they protect the rider.`, saidAlways('A second person checks them again.', 'Li ricontrolla una seconda persona.'))
            : inspection.unsound
            ? open('INSPECTION', `${inspection.label}: the records now name its inspector among those who made garments of work order ${wo.number}.`, INSPECTOR_MADE_FIX)
            : ok('INSPECTION', said(`${inspection.label} PASSED.`, `${inspection.label} superata.`))
          : open(
              'INSPECTION',
              `${inspection.label} is ${inspection.status}: only a PASSED inspection releases garments.`,
              inspection.status === 'OPEN' ? saidAlways('Sign the inspection first.', 'Prima firma il controllo.') : saidAlways('Rework the garments, then inspect them again.', 'Rilavora i capi, poi controllali di nuovo.'),
              // owr-ov-d (BLOCKS D9): an OPEN or FAILED inspection may be released over with a reason; a CANCELLED one never, nor one whose
              // inspector is a maker, or that nobody signed while a maker is not named (the database refuses it, whatever the reason).
              (inspection.status === 'OPEN' || inspection.status === 'FAILED') && !inspection.unsound ? RELEASE_WITHOUT_PASSED : undefined,
            ),
  )

  const cellRoom = Math.max(0, facts.cell.pieces - facts.cell.netReleased)
  const lotRoom = inspection ? lotRoomOf(inspection, facts.cell) : 0
  const asked = facts.quantity
  // owr-ov-d (BLOCKS D9): garments asked are judged against the rooms whatever the inspection's state (the INSPECTION check says that).
  const room = asked === null ? releasable(facts) : inspection ? Math.min(cellRoom, lotRoom) : 0
  const over = asked === null ? null : overOf(asked, cellRoom, lotRoom, inspection)
  if (asked === null) {
    checks.push(room > 0 ? ok('QUANTITY', said(`${room} garment(s) of ${facts.cell.label} can be released from this inspection.`, `Con questa ispezione si possono rilasciare ${room} capi di ${facts.cell.label}.`)) : open('QUANTITY', quantityWords(facts.cell, cellRoom, lotRoom, inspection), quantityFix(facts.cell, cellRoom, lotRoom, inspection)))
  } else if (!Number.isInteger(asked) || asked < 1) {
    checks.push(open('QUANTITY', 'A release is of at least one garment.', saidAlways('Say how many garments to release.', 'Di’ quanti capi rilasciare.')))
  } else if (over) {
    // owr-ov-d (BLOCKS D11): overproduction above the cell's planned pieces, within the lot the inspection judged.
    checks.push(open('QUANTITY', `${facts.cell.label} has ${over.left} garment(s) left to release (its pieces less what is released, less reversals). ${asked} asked: ${over.above} above the planned pieces (overproduction).`, saidAlways('Release fewer garments, or release the overs with a reason.', 'Rilascia meno capi, o rilascia quelli in più con un motivo.'), RELEASE_OVER_CELL))
  } else if (asked > room) {
    checks.push(open('QUANTITY', `${quantityWords(facts.cell, cellRoom, lotRoom, inspection)} ${asked} asked.`, quantityFix(facts.cell, cellRoom, lotRoom, inspection)))
  } else {
    checks.push(ok('QUANTITY', said(`${asked} of the ${room} garment(s) of ${facts.cell.label} that can be released.`, `${asked} dei ${room} capi di ${facts.cell.label} che si possono rilasciare.`)))
  }

  // What the version changes of its certificate waits for an answer: no label is printed before, and a garment with its own number gets it with its label.
  const change = facts.certificate.allowed ? (facts.certificate.waits ?? null) : null
  const answer = change?.refused ? CERTIFY_THE_CHANGE : ANSWER_THE_CHANGE
  const unnumbered = facts.tracking === 'SERIAL' && asked === null && facts.serials.available === 0 && room > 0
  if (facts.tracking === 'SERIAL') {
    const wanted = asked ?? Math.min(room, facts.serials.available)
    if (facts.serials.problems.length > 0) checks.push(open('SERIALS', facts.serials.problems.join(' '), saidAlways('Scan or pick the serials of these garments again.', 'Leggi o scegli di nuovo le matricole di questi capi.')))
    else if (asked !== null && facts.serials.named !== asked) checks.push(open('SERIALS', `Name exactly ${asked} serial(s) of ${facts.cell.label}: ${facts.serials.named} named.`, saidAlways('Name one serial per garment released.', 'Indica una matricola per ogni capo rilasciato.')))
    else if (asked === null && facts.serials.available === 0) checks.push(open('SERIALS', `${facts.cell.label} has no serial ready to release (MADE, not on a shipment).`, change && unnumbered ? answer : PRINT_FIRST))
    else checks.push(ok('SERIALS', said(`${asked === null ? facts.serials.available : wanted} serial(s) of ${facts.cell.label} ready.`, `Matricole pronte di ${facts.cell.label}: ${asked === null ? facts.serials.available : wanted}.`)))
  } else {
    checks.push(notNeeded('SERIALS', said('The style traces its garments by batch: no serial is named.', 'Il modello segue i capi per lotto: nessuna matricola.')))
  }

  const need = facts.cell.netReleased + (asked ?? 1)
  const labels =
    facts.tracking === 'BATCH'
      ? facts.labels.printed >= need
        ? ok('LABELS', said(`${facts.labels.printed} garment label(s) printed for ${facts.cell.label}; ${facts.cell.netReleased} released.`, `Etichette stampate per ${facts.cell.label}: ${facts.labels.printed}; capi rilasciati: ${facts.cell.netReleased}.`))
        : open(
            'LABELS',
            `${facts.cell.label} has ${facts.labels.printed} garment label(s) printed and ${facts.cell.netReleased} garment(s) released: ${asked === null ? 'no more' : `${asked}`} can be released until ${need - facts.labels.printed} more label(s) are printed.`,
            PRINT_FIRST,
          )
      : asked !== null && facts.labels.printed < facts.serials.named
        ? open('LABELS', `${facts.serials.named - facts.labels.printed} of the serials named have no garment label printed.`, PRINT_FIRST)
        : ok('LABELS', said('Each serial has its garment label printed.', 'Ogni matricola ha la sua etichetta stampata.'))
  // The label is missing because it may not be printed: that is the reason, here and at the certificate, before anybody presses. A garment whose label is
  // printed already stands as before.
  const waits = labels.state === 'OPEN' || unnumbered ? change : null
  checks.push(waits ? open('LABELS', waits.en, answer) : labels)

  checks.push(
    waits
      ? { ...open('CERTIFICATE', waits.en, answer), saidByLabel: true }
      : facts.certificate.allowed
        ? ok('CERTIFICATE', facts.certificate.words)
        : open('CERTIFICATE', facts.certificate.words, saidAlways('Ask the compliance lead: the certificate must cover this colourway and size today.', 'Chiedi al responsabile conformità: il certificato deve coprire oggi questo colore e questa taglia.')),
  )
  checks.push(
    facts.documents.length === 0
      ? ok('DOCUMENTS', said('The Declaration of Conformity and the user information are on file (or not needed).', 'La dichiarazione di conformità e la nota informativa ci sono (o non servono).'))
      : open('DOCUMENTS', facts.documents.map((document) => document.message).join(' '), saidAlways("Put the signed DoC and leaflet of the style's version on file (Compliance).", 'Carica la dichiarazione di conformità firmata e la nota informativa di questa versione (Conformità).')),
  )
  checks.push(
    facts.lotsOnHold.length === 0
      ? ok('LOTS', said('No material lot the work order took is on hold.', 'Nessun lotto di materiale usato dall’ordine è bloccato.'))
      : open('LOTS', `Material lot(s) on hold: ${facts.lotsOnHold.map(lotWords).join('; ')}. Garments made from them are not released.`, saidAlways('Ask quality to decide the lot (release it, or reject it and rework the garments).', 'Chiedi alla qualità di decidere il lotto (rilasciarlo, o scartarlo e rilavorare i capi).')),
  )
  checks.push(
    facts.maker === null
      ? notNeeded('MAKER', said('The releaser is checked when they sign: never someone who made the garments.', 'Chi rilascia si controlla alla firma: mai chi ha fatto i capi.'))
      : facts.maker.made && facts.alone
        ? ok('MAKER', MADE_ALONE_WORDS)
      : facts.maker.made
        ? open('MAKER', facts.maker.words, saidAlways('Another inspector, who made none of these garments, releases them.', 'Li rilascia un altro ispettore, che non ne ha fatto nessuno.'))
        : ok('MAKER', facts.maker.words),
  )
  const reasons = facts.secondPerson.reasons
  checks.push(
    reasons.length === 0
      ? notNeeded('SECOND_PERSON', said('An inspector who made none of the garments releases alone.', 'Un ispettore che non ha fatto nessuno dei capi rilascia da solo.'))
      : facts.secondPerson.releaserIsInspector === true && facts.alone && !reasons.includes('CUSTOMER')
        ? ok('SECOND_PERSON', MADE_ALONE_WORDS)
      : facts.secondPerson.releaserIsInspector === true
        ? open('SECOND_PERSON', `You signed the result; a second person must release it: ${secondPersonText(reasons)}.`, saidAlways('Another inspector, who made none of the garments, releases it.', 'Lo rilascia un altro ispettore, che non ha fatto nessuno di questi capi.'))
        : ok('SECOND_PERSON', said(`A second person releases it (${secondPersonText(reasons)}): ${facts.secondPerson.releaserIsInspector === false ? 'not the inspector who signed the result.' : 'someone other than the inspector who signed the result.'}`, 'Lo rilascia una seconda persona, diversa dall’ispettore che ha firmato il risultato.')),
  )
  return checks
}

/**
 * The release that is taken back first, when that is what stops this one: the older release of the very basket that was mended and looked at again;
 * null: there is none, or it stops nothing. Without a basket it speaks of, the newest one that stands (`cell.looked`).
 */
function releasedBefore(cell: ReleaseFacts['cell'], lotRoom: number, inspection: ReleaseFacts['inspection']): { readonly garments: number; readonly released: number; readonly release: string | null } | null {
  const looked = inspection?.looked
  if (!looked || looked.nothing || looked.garments - looked.released <= lotRoom) return null
  if (looked.before) return { garments: looked.garments, released: looked.before.garments, release: looked.before.release }
  return cell.looked && cell.netReleased > 0 && onceRoomOf(cell) === lotRoom ? { garments: cell.looked.garments, released: cell.netReleased, release: cell.looked.release } : null
}

/** Why no more garments of the size can go, as facts: every language says it from here (the English below, the Italian in ./checks-it.ts). */
export type QuantityWhy =
  | { readonly kind: 'BEFORE'; readonly garments: number; readonly released: number; readonly release: string | null; readonly left: number }
  | { readonly kind: 'CELL'; readonly left: number }
  | { readonly kind: 'NOTHING' }
  | { readonly kind: 'LOOKED'; readonly garments: number; readonly left: number }
  /** Every garment of it that this inspection looked at went back since. */
  | { readonly kind: 'BACK' }
  /** The same, and the newest look at them since did not pass. */
  | { readonly kind: 'FAILED' }
  | { readonly kind: 'LOT'; readonly lot: number; readonly left: number }
  /** Looked at and good, but more than was planned (overproduction): a reason passes it. */
  | { readonly kind: 'OVER'; readonly left: number; readonly above: number }

function whyOf(cell: ReleaseFacts['cell'], cellRoom: number, lotRoom: number, inspection: ReleaseFacts['inspection']): Exclude<QuantityWhy, { kind: 'OVER' }> {
  const before = releasedBefore(cell, lotRoom, inspection)
  if (before) return { kind: 'BEFORE', ...before, left: Math.min(cellRoom, lotRoom) }
  if (cellRoom <= lotRoom) return { kind: 'CELL', left: cellRoom }
  const looked = inspection?.looked
  if (looked?.nothing) return { kind: 'NOTHING' }
  if (looked?.back && looked.garments === 0) return { kind: looked.failed ? 'FAILED' : 'BACK' }
  if (inspection && looked && looked.garments - looked.released < inspection.lotSize - inspection.releasedFrom) return { kind: 'LOOKED', garments: looked.garments, left: lotRoom }
  return { kind: 'LOT', lot: inspection?.lotSize ?? 0, left: lotRoom }
}
/** Garments asked above the planned pieces of the size, within the lot the inspection judged; null: they are not. */
const overOf = (asked: number, cellRoom: number, lotRoom: number, inspection: ReleaseFacts['inspection']): Extract<QuantityWhy, { kind: 'OVER' }> | null =>
  inspection && asked <= lotRoom && asked > cellRoom ? { kind: 'OVER', left: cellRoom, above: asked - cellRoom } : null

export function quantityWhy(facts: Pick<ReleaseFacts, 'cell' | 'inspection' | 'quantity'>): QuantityWhy {
  const cellRoom = Math.max(0, facts.cell.pieces - facts.cell.netReleased)
  const lotRoom = facts.inspection ? lotRoomOf(facts.inspection, facts.cell) : 0
  return (facts.quantity === null ? null : overOf(facts.quantity, cellRoom, lotRoom, facts.inspection)) ?? whyOf(facts.cell, cellRoom, lotRoom, facts.inspection)
}

function quantityWords(cell: ReleaseFacts['cell'], cellRoom: number, lotRoom: number, inspection: ReleaseFacts['inspection']): string {
  const { label } = cell
  const why = whyOf(cell, cellRoom, lotRoom, inspection)
  if (why.kind === 'BEFORE') return `${why.garments} garment(s) of ${label} were looked at, and ${why.released} are released already${why.release ? ` (${why.release})` : ''}: ${why.left} more can go. A garment is released once.`
  if (why.kind === 'CELL') return `${label} has ${cellRoom} garment(s) left to release (its pieces less what is released, less reversals).`
  if (why.kind === 'NOTHING') return 'This inspection names no basket, so nobody can say which garments it looked at: it releases nothing.'
  if (why.kind === 'FAILED') return `The last look at ${label} did not pass: mend it first, then look at it again.`
  if (why.kind === 'BACK') return `${label} was sent back after this inspection: look at it again, with a new one.`
  if (why.kind === 'LOOKED') return `This inspection looked at ${why.garments} garment(s) of ${label}; ${lotRoom} of them are left to release.`
  return `The inspection judged a lot of ${why.lot}; ${lotRoom} garment(s) of it are left to release (a reversed garment is released again only from a new inspection).`
}
function quantityFix(cell: ReleaseFacts['cell'], cellRoom: number, lotRoom: number, inspection: ReleaseFacts['inspection']): string {
  const before = releasedBefore(cell, lotRoom, inspection)
  if (before) return said(`Was a basket mended and looked at again? Take its old release${before.release ? ` ${before.release}` : ''} back first, then release it from this inspection.`, `Un cesto è stato riparato e riguardato? Prima annulla il suo vecchio rilascio${before.release ? ` ${before.release}` : ''}, poi rilascialo da questo controllo.`)
  if (inspection?.looked?.nothing) return saidAlways('Open a new final inspection and pick the baskets that you check.', 'Apri un nuovo controllo finale e scegli i cesti che controlli.')
  return cellRoom <= lotRoom ? saidAlways('Release fewer garments.', 'Rilascia meno capi.') : saidAlways('Release fewer, or inspect the rest in a new inspection.', 'Rilasciane meno, o controlla il resto con un nuovo controllo.')
}

const LOT_WORDS: Readonly<Record<string, string>> = Object.freeze({ QUARANTINE: 'in quarantine', BLOCKED: 'blocked', REJECTED: 'rejected' })
export const lotWords = (lot: LotOnHold): string => `${lot.code} ${lot.crViStatus === 'FAIL' ? 'failed chromium VI' : (LOT_WORDS[lot.qualityStatus] ?? lot.qualityStatus.toLowerCase())}`

/** A lot holds the garments made from it: not RELEASED, or a chromium VI FAIL. */
export const lotHolds = (lot: Pick<LotOnHold, 'qualityStatus' | 'crViStatus'>): boolean => lot.qualityStatus !== 'RELEASED' || lot.crViStatus === 'FAIL'

export const openChecks = (checks: readonly ReleaseCheck[]): ReleaseCheck[] => checks.filter((check) => check.state === 'OPEN')

/**
 * owr-ov-d1 (BLOCKS D15): PPE papers — the signed DoC and the user leaflet of the style's frozen revision — not on file: a
 * WARNING of the override kit ("The papers travel", with a reason), one code at the release and when the goods leave. The
 * Owner, 2026-12-04, his case: different drafts, or everything in one PDF. Passed only by compliance.gates.override.
 */
export const PAPERS_NOT_ON_FILE = 'PPE_PAPERS_NOT_ON_FILE'

/**
 * owr-ov-d2 (BLOCKS D13): batch garments whose labels were sewn or printed outside Nexus — fewer labels printed in Nexus than
 * garments released: a WARNING ("Labels applied outside Nexus", with a reason, recorded on the release). A serial's label
 * stays a stop (traceability, BLOCKS D12).
 */
export const LABELS_OUTSIDE = 'GARMENT_LABELS_OUTSIDE'

/**
 * owr-ov-d1 (BLOCKS D15) + owr-ov-d2 (BLOCKS D13) + owr-ov-d (BLOCKS D9, D11): a release's open checks, split — warnings the
 * person may pass with a reason: the papers (DOCUMENTS) when `may.papers` (compliance.gates.override), the garment labels of a
 * BATCH style (`may.labelsOutside`: who may release), an OPEN or FAILED inspection when `may.unpassed`
 * (quality.garments.release.override), overs above the cell's pieces within the lot when `may.overCell`
 * (quality.garments.overs.override); every other open check a stop as before (the lot cap, the serials, the certificate (law),
 * the lots, the makers, four eyes …).
 */
export function releaseStops(
  checks: readonly ReleaseCheck[],
  may: { readonly papers: boolean; readonly labelsOutside: boolean; readonly unpassed?: boolean; readonly overCell?: boolean },
): { readonly stops: ReleaseCheck[]; readonly warnings: CheckResult[] } {
  const open = openChecks(checks)
  const codeOf = (check: ReleaseCheck): string | null => {
    if (check.code === 'DOCUMENTS' && may.papers) return PAPERS_NOT_ON_FILE
    if (check.code === 'LABELS' && may.labelsOutside) return LABELS_OUTSIDE
    if (check.override === RELEASE_WITHOUT_PASSED && may.unpassed === true) return RELEASE_WITHOUT_PASSED
    if (check.override === RELEASE_OVER_CELL && may.overCell === true) return RELEASE_OVER_CELL
    return null
  }
  const passed = open.filter((check) => codeOf(check) !== null)
  return {
    stops: open.filter((check) => !passed.includes(check)),
    warnings: passed.map((check) => ({ code: codeOf(check)!, ...(check.messageIt ? inBoth(check.message, check.messageIt) : { words: check.message }), overridable: true })),
  }
}

/** The 409's issues of a refused release: `checks/<CODE>` with the words, then its fix. */
export function releaseRefusalIssues(checks: readonly ReleaseCheck[]): Issue[] {
  return openChecks(checks).filter((check) => !check.saidByLabel).flatMap((check) => [{ path: `checks/${check.code}`, message: check.message, ...(check.messageIt ? { words: { en: check.message, it: check.messageIt } } : {}) }, { path: `checks/${check.code}/fix`, message: check.fix ?? '' }])
}

/** "Release · 2 checks open" / "Ready to release". */
export function releaseSummary(checks: readonly ReleaseCheck[]): string {
  const count = openChecks(checks).filter((check) => !check.saidByLabel).length
  return count === 0 ? 'Ready to release' : `Release · ${count} check${count === 1 ? '' : 's'} open`
}

// ---- the reversal ----------------------------------------------------------------------------------------------------------

export const REVERSAL_REASONS = ['WRONG_RESULT', 'DEFECT_FOUND_LATER', 'CERTIFICATE_PROBLEM', 'CUSTOMER_COMPLAINT', 'RECALL'] as const
export type ReversalReason = (typeof REVERSAL_REASONS)[number]
export const REVERSAL_REASON_WORDS: Readonly<Record<ReversalReason, string>> = Object.freeze({
  WRONG_RESULT: 'Wrong result recorded',
  DEFECT_FOUND_LATER: 'Defect found later',
  CERTIFICATE_PROBLEM: 'Certificate problem',
  CUSTOMER_COMPLAINT: 'Customer complaint',
  RECALL: 'Recall',
})
export const SERIALS_TO = ['MADE', 'VOID'] as const
export type SerialsTo = (typeof SERIALS_TO)[number]

export interface ReversalFacts {
  /** The release's garments, and those of it taken back already. */
  readonly released: number
  readonly reversed: number
  /** The cell's released garments less reversals, and those on shipments that are not cancelled by state. */
  readonly cell: { readonly netReleased: number; readonly onDraft: number; readonly packed: number; readonly shipped: number }
}

export interface ReversalImpact {
  /** Garments of the release that can be taken back now (no shipment holds them). */
  readonly reversible: number
  readonly onDraft: number
  readonly packed: number
  readonly shipped: number
  readonly words: string
}

/** What a reversal of the release would do (design ins-reverse: in stock → on hold, packed → unpack first, shipped → the register). */
export function reversalImpact(facts: ReversalFacts): ReversalImpact {
  const onShipments = facts.cell.onDraft + facts.cell.packed + facts.cell.shipped
  const reversible = Math.max(0, Math.min(facts.released - facts.reversed, facts.cell.netReleased - onShipments))
  const parts = [`${reversible} in the house → put on hold`]
  if (facts.cell.onDraft + facts.cell.packed > 0) parts.push(`${facts.cell.onDraft + facts.cell.packed} on a shipment not yet gone → remove the line (or cancel the shipment) first`)
  if (facts.cell.shipped > 0) parts.push(`${facts.cell.shipped} shipped → cannot be pulled back here: the PPE register entry follows them`)
  return { reversible, onDraft: facts.cell.onDraft, packed: facts.cell.packed, shipped: facts.cell.shipped, words: `${parts.join(' · ')}.` }
}

/** The reversal asked, every problem at once (the serials' own problems come from the API's read). */
export function reversalProblems(input: { /** The release is of ONE basket: it is taken back whole (every garment of it no shipment holds), and the whole basket is checked again. */ readonly basket?: boolean; readonly quantity: number; readonly impact: ReversalImpact; readonly tracking: 'BATCH' | 'SERIAL'; readonly serialIds: readonly string[]; readonly serialsTo: SerialsTo | null | undefined }): Issue[] {
  const problems: Issue[] = []
  if (!Number.isInteger(input.quantity) || input.quantity < 1) problems.push({ path: 'quantity', ...inWords('A reversal takes back at least one garment.', 'Si riprende almeno un capo.') })
  else if (input.quantity > input.impact.reversible) {
    problems.push({ path: 'quantity', ...inWords(`${input.impact.reversible} garment(s) of this release can be taken back now: ${input.impact.words}`, `Ora si possono riprendere ${input.impact.reversible} capi di questo rilascio.`) })
  }
  else if (input.basket === true && input.quantity < input.impact.reversible) {
    problems.push({ path: 'quantity', ...inWords(`A basket's release is taken back whole: ${input.impact.reversible} garment(s). Its garments are checked together again.`, `Il rilascio di un cesto si riprende intero: ${input.impact.reversible} capi. Poi si controllano di nuovo insieme.`) })
  }
  if (input.tracking === 'SERIAL') {
    if (new Set(input.serialIds).size !== input.serialIds.length) problems.push({ path: 'serialIds', ...inWords('Each serial once.', 'Ogni matricola una volta sola.') })
    if (input.serialIds.length !== input.quantity) problems.push({ path: 'serialIds', ...inWords(`Name exactly ${input.quantity} serial(s): one per garment taken back.`, `Indica esattamente ${input.quantity} matricole: una per ogni capo ripreso.`) })
    if (!input.serialsTo) problems.push({ path: 'serialsTo', ...inWords('Say where the serials go: MADE (rework, then a new inspection) or VOID (scrapped).', 'Indica dove vanno le matricole: di nuovo in lavorazione (e poi un’altra ispezione) oppure scartate.') })
  } else {
    if (input.serialIds.length > 0) problems.push({ path: 'serialIds', ...inWords('The style traces its garments by batch: name no serial.', 'I capi di questo modello si seguono per lotto: non indicare matricole.') })
    if (input.serialsTo) problems.push({ path: 'serialsTo', ...inWords('The style traces its garments by batch: no serial moves.', 'I capi di questo modello si seguono per lotto: nessuna matricola cambia.') })
  }
  return problems
}

// ---- goods on hold (Owner answer Q3 (a)) -------------------------------------------------------------------------------------

/** A decided check, as goods on hold read it: which garments it judged (one basket's, or a lot of the order). */
export interface DecidedCheck {
  readonly id: string
  readonly status: string
  readonly decidedAt: Date
  /** The one basket it judged, and that basket's cell; null: a lot. */
  readonly bundleId: string | null
  readonly workOrderSizeId?: string | null | undefined
  readonly lotSize: number
  /** The baskets a lot looked at, each with its cell; none: nobody said which, and it judged everything that waited. */
  readonly baskets?: readonly { readonly bundleId: string; readonly workOrderSizeId: string | null; readonly garments: number }[] | undefined
}

/** Garments that wait: of one basket, or of a lot (then of a cell, when it is known). */
export interface HeldGarments {
  readonly since: Date
  readonly bundleId: string | null
  readonly workOrderSizeId?: string | null | undefined
  readonly garments: number
  /** The baskets of the lot they came from, where the lot names them: only a check of these answers for them. */
  readonly baskets?: readonly string[] | undefined
}

/**
 * Were these garments judged again since? A check of a lot that names no basket judges everything that waits; one that names its baskets
 * judges those, as a check of ONE basket does: that
 * basket only: it answers for the basket's own garments, and for garments of a lot (nobody knows their baskets) one for one, within
 * their cell. `passed`: only a check that passed lifts a hold; else any decision counts (the newer one says how they stand).
 */
export function judgedAgain(held: HeldGarments, checks: readonly DecidedCheck[], passed = true): boolean {
  const later = checks.filter((check) => check.decidedAt.getTime() > held.since.getTime() && (!passed || check.status === 'PASSED'))
  const judged = (check: DecidedCheck) => (check.bundleId !== null ? [{ bundleId: check.bundleId, workOrderSizeId: check.workOrderSizeId ?? null, garments: check.lotSize }] : (check.baskets ?? []))
  if (later.some((check) => judged(check).length === 0)) return true
  if (held.bundleId !== null) return later.some((check) => judged(check).some((basket) => basket.bundleId === held.bundleId))
  const own = held.baskets ?? []
  if (own.length > 0 && own.every((id) => later.some((check) => judged(check).some((basket) => basket.bundleId === id)))) return true
  const baskets = later.filter((check) => check.status === 'PASSED').flatMap(judged).filter((basket) => (own.length === 0 || own.includes(basket.bundleId)) && (!held.workOrderSizeId || !basket.workOrderSizeId || basket.workOrderSizeId === held.workOrderSizeId))
  // Each basket once: its newest check.
  const garments = new Map(baskets.map((basket) => [basket.bundleId, basket.garments]))
  return held.garments > 0 && [...garments.values()].reduce((sum, count) => sum + count, 0) >= held.garments
}

/**
 * Are the garments of this inspection on hold? It FAILED, or garments it released were taken back since — and nobody judged them again
 * (`judgedAgain`): they wait for rework and a new inspection.
 */
export function inspectionHold(input: { readonly status: string; readonly reversed: number; readonly judgedAgain: boolean }): { readonly onHold: boolean; readonly words: string | null } {
  if (input.judgedAgain) return { onHold: false, words: null }
  if (input.status === 'FAILED') return { onHold: true, words: 'FAILED: its garments are on hold until they are reworked and pass a new inspection.' }
  if (input.status === 'PASSED' && input.reversed > 0) return { onHold: true, words: `${input.reversed} released garment(s) were taken back: on hold until a new inspection passes.` }
  return { onHold: false, words: null }
}
