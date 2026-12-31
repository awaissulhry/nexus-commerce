import { said, inWords, type Issue } from '../../core/errors'
import type { BusinessDate } from '../../core/time'
import { decimalOf, hundredthsOf } from '../measure-link/rules'
import type { MtmLineCode } from './codes'

/**
 * The made-to-measure office (B-W2b-358; SAL-276, SAL-291, SAL-292, SAL-300; design sales.mtm), pure: the values of a revision
 * the office records (against its template's points), when measures are old, the factory review's refusals, whether
 * made-to-measure has started for a style (GATE-MTM: Style.mtmAllowed and its template's rulesOn, both off as built), and a
 * made-to-measure line's findings in words. No money, no person's figure.
 *
 * A revision's values: each ACTIVE point of the template, in its unit (cm or mm: { "chest": { "value": "102.5", "unit": "cm" } }),
 * plus the rider's height (cm) and weight (kg) as the measurement link keeps them (the certificate's made-to-measure route asks
 * the height). A required point must be measured; a value is a number above 0 with at most 4 digits and 2 decimals; a value
 * outside the point's plausible range is asked again in words, and kept once the person says they checked it.
 */

export const MTM_OFFICE_LIMITS = Object.freeze({
  /** Values of one revision (the template's points, height and weight). */
  values: 62,
  rider: 200,
  takenBy: 200,
  place: 200,
  notes: 4000,
  review: 2000,
  noticeRef: 200,
})

/** Measures older than this many months are asked again before a repeat order (design tile "Older than 12 months (re-measure)"). */
export const OLD_AFTER_MONTHS = 12

export const REVIEW_STATUSES = ['WAITING', 'CONFIRMED', 'NEED_MORE'] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]
export const REVIEW_DECISIONS = ['CONFIRM', 'NEED_MORE'] as const
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number]

/** The basics every revision may carry beside the template's points (the link's: height in cm, weight in kg). */
export const BASIC_MEASURES = Object.freeze({ height: 'cm', weight: 'kg' } as const)

// ---- the values of a revision -------------------------------------------------------------------------------------------

/** One point of the template as the office form reads it (MeasurementPoint). */
export interface MeasuredPoint {
  readonly code: string
  readonly name: string
  /** The point's unit (Uom): CM or MM for a body measure. */
  readonly uom: string
  readonly required: boolean
  /** The plausible range in the point's unit, as plain decimals; null: no bound. */
  readonly minValue: string | null
  readonly maxValue: string | null
  readonly status: 'ACTIVE' | 'ARCHIVED'
}

export interface MeasuredValues {
  readonly measurements: Record<string, { value: string; unit: string }>
  readonly problems: Issue[]
  /** The points outside their plausible range the person confirmed. */
  readonly outside: string[]
}

const unitOf = (uom: string): string => uom.toLowerCase()

/** The values typed for a revision, checked against the template's points (see the file's head). */
export function measuredValuesOf(values: Readonly<Record<string, string>>, points: readonly MeasuredPoint[], confirmedOutside: readonly string[] = []): MeasuredValues {
  const measurements: Record<string, { value: string; unit: string }> = {}
  const problems: Issue[] = []
  const outside: string[] = []
  const active = points.filter((point) => point.status === 'ACTIVE')
  const known = new Set([...active.map((point) => point.code), ...Object.keys(BASIC_MEASURES)])
  for (const code of Object.keys(values)) {
    if (!known.has(code)) problems.push({ path: `body/measurements/${code}`, ...inWords(points.some((point) => point.code === code) ? 'This point is archived in the template: it is not measured any more.' : 'Not a point of this measurement template.', points.some((point) => point.code === code) ? 'Questo punto è archiviato nel modello delle misure: non si misura più.' : 'Non è un punto di questo modello delle misure.') })
  }
  if (Object.keys(values).length > MTM_OFFICE_LIMITS.values) problems.push({ path: 'body/measurements', ...inWords(`At most ${MTM_OFFICE_LIMITS.values} values.`, `Al massimo ${MTM_OFFICE_LIMITS.values} valori.`) })
  for (const point of active) {
    const typed = values[point.code]?.trim() ?? ''
    if (typed === '') {
      if (point.required) problems.push({ path: `body/measurements/${point.code}`, ...inWords(`${point.name} is measured on every version.`, `${point.name} si misura in ogni versione.`) })
      continue
    }
    const hundredths = hundredthsOf(typed)
    if (hundredths === null || hundredths <= 0) {
      problems.push({ path: `body/measurements/${point.code}`, ...inWords('A number above 0 with at most 4 digits and 2 decimals ("102.5").', 'Un numero sopra 0, con al massimo 4 cifre e 2 decimali (102,5).') })
      continue
    }
    const unit = unitOf(point.uom)
    const min = hundredthsOf(point.minValue)
    const max = hundredthsOf(point.maxValue)
    if ((min !== null && hundredths < min) || (max !== null && hundredths > max)) {
      if (!confirmedOutside.includes(point.code)) {
        const range = `${point.minValue ?? '…'}–${point.maxValue ?? '…'} ${unit}`
        problems.push({ path: `body/measurements/${point.code}`, ...inWords(`${point.name} ${decimalOf(hundredths)} ${unit} is outside ${range}: check it, then confirm it (confirmedOutside).`, `${point.name} ${decimalOf(hundredths)} ${unit} è fuori da ${range}: controllalo, poi confermalo.`) })
        continue
      }
      outside.push(point.code)
    }
    measurements[point.code] = { value: decimalOf(hundredths), unit }
  }
  for (const [code, unit] of Object.entries(BASIC_MEASURES)) {
    if (active.some((point) => point.code === code)) continue
    const typed = values[code]?.trim() ?? ''
    if (typed === '') continue
    const hundredths = hundredthsOf(typed)
    if (hundredths === null || hundredths <= 0) problems.push({ path: `body/measurements/${code}`, ...inWords('A number above 0 with at most 4 digits and 2 decimals ("178").', 'Un numero sopra 0, con al massimo 4 cifre e 2 decimali (178).') })
    else measurements[code] = { value: decimalOf(hundredths), unit }
  }
  return { measurements, problems, outside }
}

/** The stored values outside their point's plausible range (the review shows them: kept because the person checked them). */
export function outsidePoints(measurements: Readonly<Record<string, { readonly value: string; readonly unit: string }>>, points: readonly MeasuredPoint[]): string[] {
  return points.flatMap((point) => {
    const value = hundredthsOf(measurements[point.code]?.value)
    if (value === null) return []
    const min = hundredthsOf(point.minValue)
    const max = hundredthsOf(point.maxValue)
    return (min !== null && value < min) || (max !== null && value > max) ? [point.code] : []
  })
}

// ---- old measures ---------------------------------------------------------------------------------------------------------

/** A business date `months` months later (the last day of a shorter month). */
export function addMonths(day: BusinessDate, months: number): BusinessDate {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const total = year * 12 + (month - 1) + months
  const toYear = Math.floor(total / 12)
  const toMonth = (total % 12) + 1
  const last = new Date(Date.UTC(toYear, toMonth, 0)).getUTCDate()
  return `${String(toYear).padStart(4, '0')}-${String(toMonth).padStart(2, '0')}-${String(Math.min(date, last)).padStart(2, '0')}`
}

/** Whole months from `from` to `to` (0 when `to` is earlier). */
export function monthsBetween(from: BusinessDate, to: BusinessDate): number {
  if (to <= from) return 0
  let months = 0
  while (addMonths(from, months + 1) <= to) months += 1
  return months
}

/** Measures taken on `takenOn` are old on `today` (OLD_AFTER_MONTHS or more). */
export const isOld = (takenOn: BusinessDate, today: BusinessDate): boolean => addMonths(takenOn, OLD_AFTER_MONTHS) <= today

// ---- the factory review ---------------------------------------------------------------------------------------------------

export interface ReviewFacts {
  readonly status: ReviewStatus
  readonly revision: number
  /** The rider's newest revision of the garment type. */
  readonly latestRevision: number
  readonly measuredByUserId: string | null
  readonly takenAt: Date
  readonly submittedAt: Date | null
  readonly reviewedAt: Date | null
}

const dayText = (at: Date): string => at.toISOString().slice(0, 16).replace('T', ' ')

/**
 * Why the review cannot be made now (409, in words), or null. The database refuses the same (MeasurementProfile_review_check):
 * a CONFIRMED review never changes, never back to WAITING, nobody confirms measures they took themselves (Owner answer Q3),
 * never before the rider was measured or the revision was sent; and here: only the rider's newest revision is reviewed.
 */
export function reviewRefusal(facts: ReviewFacts, decision: ReviewDecision, actorId: string, now: Date, /** Nobody else could confirm them (approvals/alone, door MEASURES). */ alone = false): string | null {
  if (facts.status === 'CONFIRMED') return said(`Version ${facts.revision} is confirmed: its review does not change (a change is a new version).`, `La versione ${facts.revision} è confermata: il suo controllo non cambia (per cambiare fai una versione nuova).`)
  if (facts.revision !== facts.latestRevision) return said(`Version ${facts.revision} is not the newest (version ${facts.latestRevision} is): review the newest.`, `La versione ${facts.revision} non è la più nuova (è la ${facts.latestRevision}): controlla la più nuova.`)
  if (!alone && decision === 'CONFIRM' && facts.measuredByUserId !== null && facts.measuredByUserId === actorId) return said('You measured this version: someone else confirms it (nobody confirms their own measures).', 'Questa versione l’hai misurata tu: la conferma un’altra persona (nessuno conferma le proprie misure).')
  if (now.getTime() < facts.takenAt.getTime()) return said(`This version was measured at ${dayText(facts.takenAt)} UTC: it is reviewed after that.`, `Questa versione è stata misurata alle ${dayText(facts.takenAt)} UTC: si controlla dopo.`)
  if (facts.submittedAt !== null && now.getTime() < facts.submittedAt.getTime()) return said(`This version is sent at ${dayText(facts.submittedAt)} UTC: it is reviewed once it has been sent.`, `Questa versione è inviata alle ${dayText(facts.submittedAt)} UTC: si controlla dopo l’invio.`)
  if (facts.reviewedAt !== null && now.getTime() < facts.reviewedAt.getTime()) return said('This version is reviewed again no earlier than its last review.', 'Questa versione si controlla di nuovo solo dopo il suo ultimo controllo.')
  return null
}

/** The review's words: required to ask for more (they reach the rider or dealer), optional design notes to confirm. */
export function reviewNoteProblems(decision: ReviewDecision, note: string | null | undefined): Issue[] {
  const text = note?.trim() ?? ''
  if (decision === 'NEED_MORE' && text === '') return [{ path: 'body/note', ...inWords('Say what more is needed: the rider or dealer reads it.', 'Scrivi che cosa serve ancora: lo legge la persona o il rivenditore.') }]
  if (text.length > MTM_OFFICE_LIMITS.review) return [{ path: 'body/note', ...inWords(`At most ${MTM_OFFICE_LIMITS.review} characters.`, `Al massimo ${MTM_OFFICE_LIMITS.review} caratteri.`) }]
  return []
}

// ---- made-to-measure started (GATE-MTM, PRD-017) ------------------------------------------------------------------------------

export interface StartFacts {
  readonly style: { readonly code: string; readonly mtmAllowed: boolean }
  /** The style's measurement template; null: none. */
  readonly template: { readonly code: string; readonly rulesOn: boolean } | null
  /** The profile's garment type, when a profile is named. */
  readonly garmentType?: string | null | undefined
}

/**
 * Why a made-to-measure unit of the style cannot be quoted or ordered (in words), or null: the style flagged made to measure
 * (PRD-017, the database's QuoteLine_mtm_style too), a template, the template's rules on (made-to-measure started per template,
 * GATE-MTM: the Owner's switch, product.mtm.switch), and the rider measured for that template's garment type.
 */
export function notStartedProblem(facts: StartFacts): string | null {
  if (!facts.style.mtmAllowed) return said(`${facts.style.code} is not made to measure: a person flags the style first (PRD-017).`, `${facts.style.code} non è su misura: prima qualcuno lo segna come su misura sul prodotto.`)
  if (!facts.template) return said(`${facts.style.code} has no measurement template: choose the template its made-to-measure units are measured with.`, `${facts.style.code} non ha un modello di misure: scegli quello con cui si misurano i suoi capi.`)
  if (!facts.template.rulesOn) return said(`Made-to-measure has not started for measurement template ${facts.template.code}: its rules stay off until the Owner starts them (GATE-MTM).`, `Il su misura non è ancora partito per il modello di misure ${facts.template.code}: le regole restano spente finché il titolare non le accende.`)
  if (facts.garmentType && facts.garmentType !== facts.template.code) return said(`The rider was measured for ${facts.garmentType}, not for ${facts.template.code} (the template of ${facts.style.code}).`, `La persona è stata misurata per ${facts.garmentType}, non per ${facts.template.code} (il modello di misure di ${facts.style.code}).`)
  return null
}

/** The two start rules a person may pass, in both languages (null: another one stops it, or none). */
export function notStartedSaid(facts: StartFacts): { readonly en: string; readonly it: string } | null {
  if (!facts.style.mtmAllowed) return { en: `${facts.style.code} is not made to measure yet: going on makes it so.`, it: `${facts.style.code} non è ancora su misura: andando avanti lo diventa.` }
  if (facts.template && !facts.template.rulesOn) return { en: `The rules for made to measure are still off for the measures of ${facts.template.code}: nobody checks the values.`, it: `Le regole del su misura sono ancora spente per le misure di ${facts.template.code}: nessuno controlla i valori.` }
  return null
}

/**
 * owr-s4-ov6a (design/finish-audit-2026-12-03 BLOCKS A32; the override kit): which start rule stops the unit (null: none), in
 * notStartedProblem's order. STYLE_NOT_MTM ("flag it in the same step") and RULES_OFF (GATE-MTM off: a warning) pass with a reason for
 * product.mtm.switch; NO_TEMPLATE and OTHER_GARMENT stay stops (nothing to measure against / the rider measured for another garment).
 */
export const NOT_STARTED_CODES = ['STYLE_NOT_MTM', 'NO_TEMPLATE', 'RULES_OFF', 'OTHER_GARMENT'] as const
export type NotStartedCode = (typeof NOT_STARTED_CODES)[number]
export const NOT_STARTED_PASSABLE: ReadonlySet<NotStartedCode> = new Set<NotStartedCode>(['STYLE_NOT_MTM', 'RULES_OFF'])

export function notStartedCode(facts: StartFacts): NotStartedCode | null {
  if (!facts.style.mtmAllowed) return 'STYLE_NOT_MTM'
  if (!facts.template) return 'NO_TEMPLATE'
  if (!facts.template.rulesOn) return 'RULES_OFF'
  if (facts.garmentType && facts.garmentType !== facts.template.code) return 'OTHER_GARMENT'
  return null
}

// ---- a made-to-measure line's findings ------------------------------------------------------------------------------------------

export interface UnitFacts extends StartFacts {
  readonly kind: 'QUOTE' | 'ORDER'
  readonly seq: number
  /** The line as the person knows it ("line 20, SEED-JKT-01 BLK"). */
  readonly label: string
  readonly profile: { readonly riderName: string; readonly garmentType: string; readonly revision: number; readonly latestRevision: number; readonly reviewStatus: ReviewStatus; readonly takenOn: BusinessDate }
  /** The one check's (B-W2b-248) blocking findings other than the style's: rules, alterations, the certificate. */
  readonly blocks: readonly string[]
  /** The same in Italian, in the same order. */
  readonly blocksIt?: readonly string[] | undefined
  /** What of the measures was not compared with the certificate, in words; null: everything was. */
  readonly notCompared?: string | null | undefined
  readonly today: BusinessDate
}

export interface UnitFinding {
  readonly code: MtmLineCode
  readonly severity: 'BLOCKS' | 'WARNING'
  readonly message: string
  /** What is outside the certified measures, in Italian (MTM_OUTSIDE_RANGE). */
  readonly it?: string
  /** owr-s4-ov6a (A32): MTM_NOT_STARTED's own start rule. */
  readonly notStarted?: NotStartedCode
}

/** The findings of one made-to-measure line, the BLOCKS first (see ./codes.ts). */
export function unitFindings(unit: UnitFacts): UnitFinding[] {
  const out: UnitFinding[] = []
  const notStarted = notStartedProblem({ ...unit, garmentType: unit.profile.garmentType })
  if (notStarted) out.push({ code: 'MTM_NOT_STARTED', severity: 'BLOCKS', message: `${unit.label}: ${notStarted}`, notStarted: notStartedCode({ ...unit, garmentType: unit.profile.garmentType })! })
  if (unit.blocks.length > 0) out.push({ code: 'MTM_OUTSIDE_RANGE', severity: 'BLOCKS', ...inWords(`${unit.label}: outside the certified range of the basic model, a pattern maker reviews it (${unit.blocks.join(' ')})`, `${unit.label}: è fuori dalle misure certificate del modello base, prima lo guarda un modellista.`), ...(unit.blocksIt ? { it: unit.blocksIt.join(' ') } : {}) })
  const { profile } = unit
  if (profile.reviewStatus !== 'CONFIRMED') {
    const order = unit.kind === 'QUOTE' ? 'its order waits for the review' : 'the order waits for the review'
    out.push({
      code: 'MTM_NOT_CONFIRMED',
      severity: 'WARNING',
      ...inWords(profile.reviewStatus === 'NEED_MORE' ? `${unit.label}: the factory asked for more measures of version ${profile.revision}; ${order}.` : `${unit.label}: version ${profile.revision} waits for the factory review; ${order}.`, profile.reviewStatus === 'NEED_MORE' ? `${unit.label}: la fabbrica ha chiesto altre misure della versione ${profile.revision}.` : `${unit.label}: la versione ${profile.revision} aspetta il controllo della fabbrica.`),
    })
  }
  if (profile.revision < profile.latestRevision) out.push({ code: 'MTM_NOT_LATEST', severity: 'WARNING', ...inWords(`${unit.label}: made to version ${profile.revision}; the rider has version ${profile.latestRevision} now.`, `${unit.label}: si fa con la versione ${profile.revision}, ma la persona ha adesso la versione ${profile.latestRevision}.`) })
  if (unit.notCompared) out.push({ code: 'MTM_NOT_COMPARED', severity: 'WARNING', message: `${unit.label}: ${unit.notCompared.charAt(0).toLowerCase()}${unit.notCompared.slice(1)}` })
  if (isOld(profile.takenOn, unit.today)) out.push({ code: 'MTM_OLD_MEASURES', severity: 'WARNING', ...inWords(`${unit.label}: measured on ${profile.takenOn}, ${monthsBetween(profile.takenOn, unit.today)} months ago: ask for a new measure.`, `${unit.label}: misurato il ${profile.takenOn}, ${monthsBetween(profile.takenOn, unit.today)} mesi fa. Chiedi una misura nuova.`) })
  return out
}
