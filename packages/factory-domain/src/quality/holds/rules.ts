import { italianOf } from '../../core/words-it'
import { inBoth, type CheckResult } from '../../core/overrides'
import { inWords, type Issue, said } from '../../core/errors'
import type { WorkOrderStatus } from '../../production/work-orders/machine'
import type { BusinessDate } from '../../core/time'

/**
 * Quality holds (B-W2a-26; QHS-074 place a hold, MES-008 hold and release a work order or a bundle; design quality.holds
 * qh-place, qh-release, production.workorders wo-hold), pure. apps/factory-api's modules/quality/holds says these rules
 * in words before the database's guards (…_quality_plant_w2a_guards QualityHold_guard and the "…_awaits_quality_hold"
 * triggers; …_production_w2a_guards the work order's gate) would refuse the same:
 *
 *   place    one kind of record (a lot, hide, work order, bundle, garment serial, shipment or parcel), one or more of
 *            them, each named once, all of one site and each in a state a hold can hold; a reason of the HOLD reason
 *            list (its note when the reason asks for one); the record that caused it as a type and an id, or neither
 *            (placed by hand); an owner and an expected release date (today or later); the move to quarantine asked
 *            only for stock (lots, hides), to a QUARANTINE place of the site. A work order that is DRAFT, RELEASED or
 *            IN_PROGRESS also goes ON_HOLD (held from that status, with the reason: the floor refuses its work and says
 *            why); one already ON_HOLD stays so; a COMPLETED one keeps its status (its garments are held).
 *   blocks   what each kind blocks while the hold is ACTIVE (BLOCKS): the database's triggers, in words.
 *   release  ACTIVE; by someone other than who placed it (design: "You placed this hold - another person must release
 *            it"; a setting in the design, with no column yet: always on); for held garments (a work order, its bundles
 *            or serials) by someone who made none of them, or who signs that they did not where the floor records do
 *            not name every maker; the conditions of its source met (a Cr VI result PASS for a lab hold, a passed
 *            inspection after the hold for an inspection's hold). A work order goes back to the status it was held from
 *            once no ACTIVE hold names it.
 */

export const HOLD_SUBJECT_TYPES = ['Lot', 'Hide', 'WorkOrder', 'Bundle', 'GarmentSerial', 'Shipment', 'Parcel'] as const
export type HoldSubjectType = (typeof HOLD_SUBJECT_TYPES)[number]

/** The records a hold may come from (both a type and an id, or neither: placed by hand). */
// B-W2b-114: IncomingInspection (B-W2b-98's gap: rejected or to-sort hides held from the inspection that found them; the
// database keeps no list of source types, so no schema change).
export const HOLD_SOURCE_TYPES = ['Inspection', 'Nonconformance', 'LabResult', 'Certificate', 'QualityReleaseReversal', 'Complaint', 'IncomingInspection',
  // B-W2b-260: a recall or a withdrawal holds what is still here (modules/compliance/recall).
  'RecallAction'] as const
export type HoldSourceType = (typeof HOLD_SOURCE_TYPES)[number]

export const HOLD_STATUSES = ['ACTIVE', 'RELEASED', 'CLOSED'] as const
export type HoldStatus = (typeof HOLD_STATUSES)[number]

export const HOLD_QUARANTINE = ['NOT_NEEDED', 'ASKED', 'MOVED'] as const
export type HoldQuarantine = (typeof HOLD_QUARANTINE)[number]

export const HOLD_LIMITS = Object.freeze({ subjects: 100, note: 2000, reasonNote: 500, holdReason: 200 })

/** The kinds whose stock can be moved to quarantine. */
export const STOCK_SUBJECTS: readonly HoldSubjectType[] = Object.freeze(['Lot', 'Hide'])

/** The kinds of garments a maker check applies to (the database's factory_quality_check_not_maker). */
export const GARMENT_SUBJECTS: readonly HoldSubjectType[] = Object.freeze(['WorkOrder', 'Bundle', 'GarmentSerial'])

const NOUNS: Readonly<Record<HoldSubjectType, readonly [string, string]>> = Object.freeze({
  Lot: ['lot', 'lots'],
  Hide: ['hide', 'hides'],
  WorkOrder: ['work order', 'work orders'],
  Bundle: ['bundle', 'bundles'],
  GarmentSerial: ['garment', 'garments'],
  Shipment: ['shipment', 'shipments'],
  Parcel: ['parcel', 'parcels'],
})
export const subjectNoun = (type: HoldSubjectType, count: number): string => NOUNS[type][count === 1 ? 0 : 1]

/** What a hold of each kind blocks while it is ACTIVE (the database's "…_awaits_quality_hold" triggers). */
export const BLOCKS: Readonly<Record<HoldSubjectType, string>> = Object.freeze({
  Lot: 'issuing and cutting',
  Hide: 'issuing and cutting',
  WorkOrder: 'issuing, cutting, scanning, releasing, packing and shipping',
  Bundle: 'scanning',
  GarmentSerial: 'releasing, packing and shipping',
  Shipment: 'packing and shipping',
  Parcel: 'packing and shipping',
})

/** The preview of the place dialog: "Blocks issuing and cutting of 3 lots (412.0000 DM2)." */
export function holdPreviewWords(type: HoldSubjectType, count: number, quantity: string | null): string {
  return `Blocks ${BLOCKS[type]} of ${count} ${subjectNoun(type, count)}${quantity ? ` (${quantity})` : ''}.`
}

// ---- placing -----------------------------------------------------------------------------------------------------------

/** What a work order's status does when a hold names it. */
export type WorkOrderHoldMove = 'HOLD' | 'ALREADY' | 'KEEP' | 'REFUSED'
export const WORK_ORDER_HOLDABLE: readonly WorkOrderStatus[] = Object.freeze(['DRAFT', 'RELEASED', 'IN_PROGRESS'])

export function workOrderHoldMove(status: WorkOrderStatus): WorkOrderHoldMove {
  if (WORK_ORDER_HOLDABLE.includes(status)) return 'HOLD'
  if (status === 'ON_HOLD') return 'ALREADY'
  if (status === 'COMPLETED') return 'KEEP'
  return 'REFUSED'
}

/** A record of a hold's kind, as the place command reads it. */
export interface SubjectFact {
  readonly id: string
  /** Its code or number ("SEED-LOT-LEA-01", "WO-0142", a serial). */
  readonly label: string
  readonly siteId: string
  /** The state the guard reads: a lot's quality status, a hide's state, a work order's status, a bundle's, a serial's, a shipment's (a parcel: its shipment's). */
  readonly state: string
}

/** Why a record cannot be held now (the guard's states), or null. */
export function unholdableWords(type: HoldSubjectType, subject: Pick<SubjectFact, 'label' | 'state'>): string | null {
  const { label, state } = subject
  switch (type) {
    case 'Lot':
      return state === 'REJECTED' ? `Lot ${label} is rejected: it goes back to the supplier or is scrapped, and is never used.` : null
    case 'Hide':
      return state === 'CONSUMED' || state === 'SCRAPPED' ? `Hide ${label} is ${state === 'CONSUMED' ? 'used up' : 'scrapped'}: there is nothing of it left to hold.` : null
    case 'WorkOrder':
      return state === 'CLOSED' || state === 'CANCELLED' ? `Work order ${label} is ${state}: hold its garments (serials, shipments) instead.` : null
    case 'Bundle':
      return state !== 'ACTIVE' ? `Bundle ${label} is ${state}: only an active bundle is held.` : null
    case 'GarmentSerial':
      return state !== 'MADE' && state !== 'RELEASED' ? `Garment ${label} is ${state}: what has left is the PPE register's (a recall), not a hold's.` : null
    case 'Shipment':
    case 'Parcel':
      return state !== 'DRAFT' && state !== 'PACKED' ? `${type === 'Shipment' ? 'Shipment' : 'The parcel of shipment'} ${label} is ${state}: what has left is the PPE register's (a recall), not a hold's.` : null
  }
}

export interface PlaceDraft {
  readonly subjectType: HoldSubjectType
  readonly subjectIds: readonly string[]
  readonly reasonCode: string
  readonly reasonNote?: string | null | undefined
  readonly sourceType?: string | null | undefined
  readonly sourceId?: string | null | undefined
  readonly expectedReleaseOn?: string | null | undefined
  readonly askQuarantine?: boolean | undefined
  readonly note?: string | null | undefined
}

/** The body's own rules (the records, the reason list and the place are the command's). `today`: the site's date. */
export function placeProblems(draft: PlaceDraft, today: string): Issue[] {
  const problems: Issue[] = []
  if (draft.subjectIds.length === 0) problems.push({ path: 'subjectIds', ...inWords(`Name what to hold: one or more ${subjectNoun(draft.subjectType, 2)}.`, 'Indica che cosa bloccare: almeno uno.') })
  else if (draft.subjectIds.length > HOLD_LIMITS.subjects) problems.push({ path: 'subjectIds', ...inWords(`At most ${HOLD_LIMITS.subjects} records in one hold.`, `Al massimo ${HOLD_LIMITS.subjects} in un blocco.`) })
  else if (new Set(draft.subjectIds).size !== draft.subjectIds.length) problems.push({ path: 'subjectIds', ...inWords('Name each record once.', 'Indicalo una volta sola.') })
  if (((draft.sourceType ?? null) === null) !== ((draft.sourceId ?? null) === null)) problems.push({ path: 'sourceType', ...inWords('Name the record that caused the hold as a type and an id, or neither.', 'Indica il documento all’origine del blocco con il tipo e il codice, oppure niente.') })
  else if (draft.sourceType && !(HOLD_SOURCE_TYPES as readonly string[]).includes(draft.sourceType)) problems.push({ path: 'sourceType', ...inWords('A hold comes from an inspection, an NCR, a lab result, a certificate, a reversed release, a complaint, an incoming inspection or a recall.', 'Un blocco nasce da un’ispezione, una NC, un risultato di laboratorio, un certificato, un rilascio ripreso, un reclamo, un controllo in entrata o un richiamo.') })
  if (draft.expectedReleaseOn && draft.expectedReleaseOn < today) problems.push({ path: 'expectedReleaseOn', ...inWords('The expected release is today or later.', 'La data prevista è oggi o più avanti.') })
  if (draft.askQuarantine && !STOCK_SUBJECTS.includes(draft.subjectType)) problems.push({ path: 'askQuarantine', ...inWords('Only stock (lots, hides) moves to quarantine; a work order, a bundle, garments and shipments stay where they are.', 'Solo la merce di magazzino (lotti, pelli) va in quarantena; ordini di lavoro, cesti, capi e spedizioni restano dove sono.') })
  if ((draft.reasonNote ?? '').length > HOLD_LIMITS.reasonNote) problems.push({ path: 'reasonNote', ...inWords(`At most ${HOLD_LIMITS.reasonNote} characters.`, `Al massimo ${HOLD_LIMITS.reasonNote} caratteri.`) })
  if ((draft.note ?? '').length > HOLD_LIMITS.note) problems.push({ path: 'note', ...inWords(`At most ${HOLD_LIMITS.note} characters.`, `Al massimo ${HOLD_LIMITS.note} caratteri.`) })
  return problems
}

/** The reason a held work order shows on the floor (WorkOrder.holdReason): the reason's words and the note. */
export function workOrderHoldReason(reasonWords: string, note: string | null | undefined): string {
  const text = note?.trim() ? `${reasonWords}: ${note.trim()}` : reasonWords
  return text.length > HOLD_LIMITS.holdReason ? `${text.slice(0, HOLD_LIMITS.holdReason - 1)}…` : text
}

// ---- what a hold blocks, in words (the hooks of scans, issue and packing) ----------------------------------------------

/** "since 21 Nov 2026". */
const dayWords = (day: BusinessDate): string => {
  const date = new Date(`${day}T00:00:00.000Z`)
  return `${date.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

/** An ACTIVE hold of a record, as the hooks read it. */
export interface BlockingHold {
  readonly holdId: string
  readonly subjectType: HoldSubjectType
  /** The held record's code or number. */
  readonly label: string
  /** The reason's words (else its code). */
  readonly reason: string
  /** The reason in Italian, where its list has it. */
  readonly reasonIt?: string | null
  /** The day it was placed, on the clock of its plant. */
  readonly placedOn: BusinessDate
}

/** "Lot LEA-01 is on hold (Quality check, since 21 Nov 2026): it is not issued until quality releases the hold." */
export function blockedWords(hold: BlockingHold, what: string): string {
  const noun = subjectNoun(hold.subjectType, 1)
  return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} ${hold.label} is on hold (${hold.reason}, since ${dayWords(hold.placedOn)}): ${what} until quality releases the hold.`
}

const HELD_IT: Readonly<Record<HoldSubjectType, readonly [string, string]>> = Object.freeze({
  Lot: ['Il lotto', 'fermo'],
  Hide: ['La pelle', 'ferma'],
  WorkOrder: ['L’ordine di lavoro', 'fermo'],
  Bundle: ['Il cesto', 'fermo'],
  GarmentSerial: ['Il capo', 'fermo'],
  Shipment: ['La spedizione', 'ferma'],
  Parcel: ['Il collo', 'fermo'],
})
/** The same in Italian: "Il lotto LEA-01 è fermo (…, dal 21/11/2026): non si preleva finché la Qualità non lo rilascia." */
export function blockedWordsIt(hold: BlockingHold, what: string): string {
  const [noun, held] = HELD_IT[hold.subjectType]
  return `${noun} ${hold.label} è ${held} (${hold.reasonIt ?? hold.reason}, dal ${hold.placedOn.split('-').reverse().join('/')}): ${what} finché la Qualità non toglie il fermo.`
}

/** A work order ON_HOLD (wave 5's columns): "Work order WO-0142 is on hold (Quality check: …): …". */
export function workOrderOnHoldWords(number: string, holdReason: string | null, what: string): string {
  return `Work order ${number} is on hold${holdReason ? ` (${holdReason})` : ''}: ${what} until the hold is lifted.`
}

/** The same in Italian. */
export function workOrderOnHoldWordsIt(number: string, holdReason: string | null, what: string): string {
  return `L’ordine di lavoro ${number} è fermo${holdReason ? ` (${holdReason})` : ''}: ${what} finché non si toglie il fermo.`
}

// ---- releasing ---------------------------------------------------------------------------------------------------------

export const RELEASE_CHECKS = ['ACTIVE', 'NOT_PLACER', 'NOT_MAKER', 'STATEMENT', 'CR_VI', 'REINSPECTION'] as const
export type ReleaseCheckKey = (typeof RELEASE_CHECKS)[number]

/** One line of the release's GateExplainer: ✓ / ✕ and its words. */
export interface ReleaseCheck {
  readonly key: ReleaseCheckKey
  readonly ok: boolean
  readonly words: string
  /** The same in Italian, where it is known. */
  readonly wordsIt?: string
  /** It holds only because this person is alone in the company (approvals/alone). */
  readonly alone?: true
}

export interface ReleaseFacts {
  readonly status: HoldStatus
  readonly subjectType: HoldSubjectType
  /** The releaser is (or is linked to) the person who placed the hold. */
  readonly placedByReleaser: boolean
  /** Held garments only: the work orders whose garments the releaser made (their numbers). */
  readonly madeBy: readonly string[] | null
  /** Held garments only: the floor records of some held work order do not name every maker (the site records the station). */
  readonly makersUnnamed: boolean
  readonly notMakerStatement: boolean
  /** A lab hold: the lots whose Cr VI result is not PASS now, with what it is ("LEA-01 PENDING"). */
  readonly crViOpen: readonly string[] | null
  /** An inspection's hold: the work orders with no inspection PASSED after the hold. */
  readonly reinspectionOpen: readonly string[] | null
  /**
   * B-W2b-17 (design quality.settings qs-sod "A hold is released by someone other than the person who placed it: on /
   * off"): the company's rule lets the person who placed a hold release it too. Absent or false: someone else releases it.
   */
  readonly placerMayRelease?: boolean | undefined
  /**
   * The releaser placed the hold or worked on the held garments, and is alone: nothing of it protects its rider, the company switched it on and
   * nobody else could release it (approvals/alone). Absent or false: a second person does.
   */
  readonly alone?: boolean | undefined
}

/** What must be true to release, each line in words (design qh-release GateExplainer and its four-eyes lines). */
export function releaseChecks(facts: ReleaseFacts): ReleaseCheck[] {
  const checks: ReleaseCheck[] = [
    { key: 'ACTIVE', ok: facts.status === 'ACTIVE', words: facts.status === 'ACTIVE' ? said('The hold is active.', 'Il blocco è attivo.') : said(`The hold is ${facts.status.toLowerCase()} already.`, 'Questo blocco è già tolto o chiuso.') },
    {
      key: 'NOT_PLACER',
      ok: !facts.placedByReleaser || facts.placerMayRelease === true || facts.alone === true,
      ...(facts.placedByReleaser && facts.alone ? { alone: true as const } : {}),
      words: !facts.placedByReleaser
        ? said('Released by someone other than the person who placed it.', 'Lo toglie una persona diversa da chi l’ha messo.')
        : facts.alone === true
          ? said('You placed this hold. Nobody else in the company could release it: the record says so.', 'Questo blocco l’hai messo tu. Nella società nessun altro potrebbe toglierlo: la registrazione lo dice.')
          : facts.placerMayRelease === true
            ? said("You placed this hold; the company's rule lets the person who placed it release it.", 'Questo blocco l’hai messo tu; la regola della società permette a chi l’ha messo di toglierlo.')
            : said('You placed this hold - another person must release it.', 'Questo blocco l’hai messo tu: lo deve togliere un’altra persona.'),
    },
  ]
  if (facts.madeBy !== null) {
    checks.push({
      key: 'NOT_MAKER',
      ok: facts.madeBy.length === 0 || facts.alone === true,
      ...(facts.madeBy.length > 0 && facts.alone ? { alone: true as const } : {}),
      words:
        facts.madeBy.length === 0
          ? said('You made none of the held garments (the floor records).', 'Non hai fatto nessuno dei capi bloccati (lo dicono le registrazioni del reparto).')
          : facts.alone === true
            ? said('You worked on these garments yourself. Nobody else in the company could release the hold: the record says so.', 'A questi capi hai lavorato tu. Nella società nessun altro potrebbe togliere il blocco: la registrazione lo dice.')
            : said(`You made garments of work order ${facts.madeBy.join(', ')}: another person, who made none of them, releases the hold.`, `Hai fatto dei capi dell’ordine di lavoro ${facts.madeBy.join(', ')}: il blocco lo toglie un’altra persona, che non ne ha fatto nessuno.`),
    })
    if (facts.makersUnnamed && !facts.alone) {
      checks.push({
        key: 'STATEMENT',
        ok: facts.notMakerStatement,
        words: facts.notMakerStatement ? said('You signed that you made none of the held garments.', 'Hai firmato che non hai fatto nessuno dei capi bloccati.') : said('The floor records name the station only: sign that you made none of the held garments.', 'Il reparto registra solo la postazione: firma che non hai fatto nessuno dei capi bloccati.'),
      })
    }
  }
  if (facts.crViOpen !== null) {
    checks.push({ key: 'CR_VI', ok: facts.crViOpen.length === 0, words: facts.crViOpen.length === 0 ? said('Cr VI result PASS.', 'Cromo VI superato.') : said(`Cr VI result PASS (now: ${facts.crViOpen.join(', ')}).`, `Serve il cromo VI superato (adesso: ${facts.crViOpen.join(', ')}).`) })
  }
  if (facts.reinspectionOpen !== null) {
    checks.push({
      key: 'REINSPECTION',
      ok: facts.reinspectionOpen.length === 0,
      words: facts.reinspectionOpen.length === 0 ? said('Re-inspection signed (passed after the hold).', 'Nuova ispezione firmata (superata dopo il blocco).') : `Re-inspection signed (now: missing for ${facts.reinspectionOpen.join(', ')}).`,
      ...(facts.reinspectionOpen.length === 0 ? {} : { wordsIt: `Serve una nuova ispezione firmata (adesso manca per ${facts.reinspectionOpen.join(', ')}).` }),
    })
  }
  return checks.map((check) => ({ ...italianOf(check.words), ...check }))
}

export const releasable = (checks: readonly ReleaseCheck[]): boolean => checks.every((check) => check.ok)

/**
 * owr-ov-d2 (BLOCKS D10; the Owner 2026-12-04: "in manufacturing, everything should be able to be overridden"): an inspection
 * hold (a FAILED inspection or a reversal) released WITHOUT the re-inspection — the defects sorted out by hand — is a WARNING
 * passed with the releaser's reason. Every other check of the release stays a stop (four eyes, the maker, the statement, Cr VI).
 */
export const REINSPECTION_OPEN = 'HOLD_REINSPECTION_OPEN'

/** owr-ov-d2 (BLOCKS D10): the checks of a hold's release, split — the re-inspection as a warning, the rest stops. */
export function holdReleaseStops(checks: readonly ReleaseCheck[]): { readonly stops: ReleaseCheck[]; readonly warnings: CheckResult[] } {
  const open = checks.filter((check) => !check.ok)
  return {
    stops: open.filter((check) => check.key !== 'REINSPECTION'),
    warnings: open.filter((check) => check.key === 'REINSPECTION').map((check) => ({ code: REINSPECTION_OPEN, ...inBoth(check.words, check.wordsIt ?? check.words), overridable: true })),
  }
}

/** The first check that holds the release, as the refusal's words. */
export const releaseRefusal = (checks: readonly ReleaseCheck[]): ReleaseCheck | null => checks.find((check) => !check.ok) ?? null

/** What the releaser signs (its SHA-256 is QualityHold.releaseSignatureSha256): the hold, the goods, who, when, the checks. */
export function releaseStatement(input: {
  readonly holdId: string
  readonly subjectType: HoldSubjectType
  readonly subjectIds: readonly string[]
  readonly releasedBy: string
  readonly releasedAt: string
  readonly checks: readonly ReleaseCheck[]
  readonly note: string | null
}): string {
  return [
    `Release of quality hold ${input.holdId}`,
    `${input.subjectType}: ${[...input.subjectIds].sort().join(', ')}`,
    `By ${input.releasedBy} at ${input.releasedAt}`,
    ...input.checks.map((check) => `${check.ok ? 'OK' : 'NOT OK'} ${check.key}: ${check.words}`),
    `Note: ${input.note ?? '-'}`,
  ].join('\n')
}

// ---- the list ----------------------------------------------------------------------------------------------------------

/** Whole days a hold has been placed (a released or closed hold: until it ended). */
export function ageDays(placedAt: string, endedAt: string | null, now: string): number {
  return Math.max(0, Math.floor((Date.parse(endedAt ?? now) - Date.parse(placedAt)) / 86_400_000))
}

/** An ACTIVE hold past its expected release date (`today`: the site's date). */
export const isOverdue = (hold: { readonly status: HoldStatus; readonly expectedReleaseOn: string | null }, today: string): boolean =>
  hold.status === 'ACTIVE' && hold.expectedReleaseOn !== null && hold.expectedReleaseOn < today

export type PlacedByKind = 'USER' | 'WORKER' | 'SYSTEM'
export const placedByKind = (hold: { readonly placedById: string | null; readonly placedByWorkerId: string | null }): PlacedByKind =>
  hold.placedById ? 'USER' : hold.placedByWorkerId ? 'WORKER' : 'SYSTEM'

// ---- W2b follow-ups (B-W2b-17) ---------------------------------------------------------------------------------------

/** Where a setting in force comes from: the company's row, the tenant-wide row, or the default. */
export type HoldSettingSource = 'COMPANY' | 'TENANT' | 'DEFAULT'

/**
 * Who releases a hold (QualitySettings.placerMayRelease, W2b schema wave 2): the company's row wins, else the tenant-wide
 * row, else false (someone other than the placer releases it — B-W2a-26's rule).
 */
export function placerMayReleaseInForce(company: boolean | null | undefined, tenant: boolean | null | undefined): { readonly placerMayRelease: boolean; readonly source: HoldSettingSource } {
  if (company !== null && company !== undefined) return { placerMayRelease: company, source: 'COMPANY' }
  if (tenant !== null && tenant !== undefined) return { placerMayRelease: tenant, source: 'TENANT' }
  return { placerMayRelease: false, source: 'DEFAULT' }
}

/** Letting the placer release is the looser rule (design qs-loosen): it asks for the reason and a fresh code. */
export const isHoldRuleLoosening = (before: boolean, after: boolean): boolean => !before && after

/** A hold's number in words when it has none (holds placed before B-W2b-17 numbered them). */
export const holdLabel = (hold: { readonly number: string | null; readonly id: string }): string => hold.number ?? `hold ${hold.id.slice(0, 8)}`
