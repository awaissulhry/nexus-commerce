import { inWords, said } from '../../core/errors'
import type { Decimal } from 'decimal.js'
import { isToMeasureOnly } from '../../product/styles/to-measure'
import { isBusinessDate, type BusinessDate } from '../../core/time'
import type { CertificateStatus } from '../certificates/rules'
import { isExpiredOn } from '../certificates/rules'
import { baseGateWords, baseGateWordsIt, baseStanding } from '../certificates-depth/own-brand'
import { comparable, MAIN_POINTS, measureOf, pointCodeOf, pointWords } from './points'
import { sizeShown } from '../../product/sizes/shown'

/**
 * The certificate gate (QHS-051, PRD-284, PRD-288; Reg. (EU) 2016/425 art. 8 and Annex III (l)(m), Annex V; EN 17092):
 * may this garment be labelled, released and placed on the market? A PPE garment of category II or III needs a VALID
 * EU type-examination certificate, inside its validity on the day, with an active coverage of the garment's style that
 * includes its colourway and its size. A made-to-measure unit (one rider, no standard size) needs a coverage that
 * allows made-to-measure units, on a style that allows them, and the rider's body measures inside the body measures of
 * the covered sizes (the certified range of adaptation): every measurement point the covered sizes give a range for
 * (their `bodyMeasures` keys, the measurement point codes) must be measured and fall inside the range of at least one
 * covered size.
 *
 * Pure: the API loads the style, its active coverages with their certificates, the sizes' body measures and the
 * rider's measurements; the gate answers "covered by certificate X", "not required" (not PPE, or category I: no
 * notified body), or "refused" with every reason found, each in words for the person and with a stable code. Labels
 * (B-W1-19, 44), work orders (B-W1-38) and final release (B-W1-45) ask the same question through the API.
 */

/** Reg. 2016/425 Annex I: category I is self-certified (module A); categories II and III need a notified body. */
export const PPE_CATEGORIES = ['NOT_PPE', 'CATEGORY_I', 'CATEGORY_II', 'CATEGORY_III'] as const
export type PpeCategory = (typeof PPE_CATEGORIES)[number]
export const CERTIFIED_CATEGORIES: readonly PpeCategory[] = ['CATEGORY_II', 'CATEGORY_III']

export interface GateStyle {
  readonly id: string
  readonly code: string
  readonly ppeCategory: PpeCategory
  /** The style's size range (codes): a coverage without sizes covers all of them. */
  readonly sizes: readonly string[]
  /** Made-to-measure units may be made from it (Style.mtmAllowed). */
  readonly mtmAllowed: boolean
}

/** One active coverage of the style, with its certificate. */
export interface GateCover {
  readonly coverageId: string
  /** Empty: every colourway of the style. */
  readonly colourwayIds: readonly string[]
  /** Empty: the style's whole size range. */
  readonly sizes: readonly string[]
  readonly allowsMadeToMeasure: boolean
  readonly certificate: {
    readonly id: string
    readonly number: string
    readonly standard: string
    readonly ppeClass: string | null
    readonly notifiedBodyName: string
    readonly notifiedBodyNumber: string
    readonly validFrom: BusinessDate
    readonly validTo: BusinessDate
    readonly status: CertificateStatus
    /**
     * B-W2b-255 (PRD-287): an own-brand certificate's base, the factory's certificate it rests on; the brand's
     * certificate covers nothing on a day its base does not hold ("check both are valid before labelling").
     */
    readonly base?: { readonly number: string; readonly status: CertificateStatus; readonly validFrom: BusinessDate; readonly validTo: BusinessDate } | null
  }
}

/** One body measure range of a size: decimal strings and their unit ("cm"). */
export interface MeasureRange {
  readonly min: string
  readonly max: string
  readonly unit: string
}
/** A range with one end only: the other is not written. */
export interface OpenRange {
  readonly min: string | null
  readonly max: string | null
  readonly unit: string
}
/** A size's body measures by measurement point code (Size.bodyMeasures). */
export type BodyMeasures = Readonly<Record<string, MeasureRange>>
/** A rider's measurements by measurement point code (MeasurementProfile.measurements). */
export type Measurements = Readonly<Record<string, { readonly value: string; readonly unit: string }>>

interface GateBase {
  readonly style: GateStyle
  readonly colourwayId: string
  /** The business date the garment is labelled or released (Europe/Rome). */
  readonly date: BusinessDate
  /** The style's ACTIVE coverages, each with its certificate (any status: the gate says why one does not count). */
  readonly covers: readonly GateCover[]
}

/** A garment in a standard size. */
export interface SizeGateRequest extends GateBase {
  readonly size: string
}

/**
 * A made-to-measure unit: the rider's measurements and the body measures of the style's sizes; null: there is no record of measures to compare,
 * only whether the certificate covers what is made to measure.
 */
export interface MadeToMeasureGateRequest extends GateBase {
  readonly madeToMeasure: {
    readonly measurements: Measurements
    /** The body measures of the style's sizes, by size code (null: the size gives none). */
    readonly sizeMeasures: Readonly<Record<string, BodyMeasures | null>>
    /** The sizes that still say the usual measures of a man, which nobody of the maker looked at: nothing is covered from them. */
    readonly notLookedAt?: readonly string[]
    /** Only what was measured is compared: a measure nobody took says nothing (a garment that is made already; its record is judged where it is taken). */
    readonly onlyMeasured?: true
    /** The places a size names with one end only ("from 102"), by size code: a body its one end does not leave out is neither inside nor outside. */
    readonly openRanges?: Readonly<Record<string, Readonly<Record<string, OpenRange>>>>
  } | null
}

export type GateRequest = SizeGateRequest | MadeToMeasureGateRequest

/** A garment as its work order makes it: in a size, or to one person's measures (its size then says only where the pattern starts). */
export interface CertifiedGarment {
  readonly colourwayId: string
  readonly size: string
  readonly madeToMeasure: boolean
  /** The measures it was cut to beside those of the product's sizes, compared as far as they were taken; null or absent: nothing to compare. */
  readonly measures?: MadeToMeasureGateRequest['madeToMeasure']
}
/**
 * THE question of a garment to its certificate, from a request read for its style, so that a made-to-measure suit is never asked for the size its
 * pattern starts from. The steps ask it through the API's one door (compliance/certificates/of-cell).
 */
export const garmentRequest = ({ style, date, covers }: GateRequest, garment: CertifiedGarment): GateRequest =>
  garment.madeToMeasure ? { style, date, covers, colourwayId: garment.colourwayId, madeToMeasure: garment.measures ? { ...garment.measures, onlyMeasured: true } : null } : { style, date, covers, colourwayId: garment.colourwayId, size: garment.size }

export const GATE_REASON_CODES = [
  'no_certificate',
  'certificate_not_valid',
  'certificate_expired',
  'certificate_not_yet_valid',
  'colourway_not_covered',
  'size_not_covered',
  'style_not_made_to_measure',
  'made_to_measure_not_allowed',
  'body_measures_missing',
  'body_measures_not_looked_at',
  'measurement_missing',
  'measurement_invalid',
  'measurement_outside',
] as const
export type GateReasonCode = (typeof GATE_REASON_CODES)[number]

export interface GateReason {
  readonly code: GateReasonCode
  /** For the person: what is missing or wrong, and where. */
  readonly message: string
  /** The same in Italian; absent: it is said by its code (gates/in-italian.ts). */
  readonly it?: string
  /** The certificate the reason is about (none for the style's own reasons). */
  readonly certificateId?: string
  /** The measurement point it is about (made-to-measure reasons). */
  readonly point?: string
}

export interface CoveringCertificate {
  readonly id: string
  readonly number: string
  readonly standard: string
  readonly ppeClass: string | null
  readonly notifiedBodyName: string
  readonly notifiedBodyNumber: string
  readonly validFrom: BusinessDate
  readonly validTo: BusinessDate
}

export type GateRoute = 'SIZE' | 'MADE_TO_MEASURE'

/** What of a person's measures was compared with the body measures of the covered sizes (a garment that names a record of measures). */
export interface Compared {
  /** The places on the body that the sizes name and nothing was compared at: not taken, or not readable (./points). */
  readonly not: readonly string[]
  /** A main measure was compared: the chest, the bust or the waist; of a glove the hand, of a boot the foot. */
  readonly main: boolean
}

export type GateResult =
  | { readonly allowed: true; readonly outcome: 'covered'; readonly route: GateRoute; readonly coverageId: string; readonly certificate: CoveringCertificate; readonly compared?: Compared | null }
  | { readonly allowed: true; readonly outcome: 'not_required'; readonly route: GateRoute; readonly message: string }
  | { readonly allowed: false; readonly outcome: 'refused'; readonly route: GateRoute; readonly reasons: readonly GateReason[] }

const DECIMAL = /^\d{1,6}(?:\.\d{1,4})?$/
const isMadeToMeasure = (request: GateRequest): request is MadeToMeasureGateRequest => 'madeToMeasure' in request && request.madeToMeasure !== undefined

type SizeRange = { readonly size: string; readonly range: OpenRange }
type SizesOf = Pick<NonNullable<MadeToMeasureGateRequest['madeToMeasure']>, 'sizeMeasures' | 'openRanges'>
/** The ranges per point, over the covered sizes, with both ends or with one; a point is one place on the body, whatever it is called (./points). */
function rangesOf(coveredSizes: readonly string[], { sizeMeasures, openRanges }: SizesOf): Map<string, SizeRange[]> {
  const ranges = new Map<string, SizeRange[]>()
  for (const size of coveredSizes) {
    for (const [name, range] of [...Object.entries(sizeMeasures[size] ?? {}), ...Object.entries(openRanges?.[size] ?? {})]) ranges.set(pointCodeOf(name), [...(ranges.get(pointCodeOf(name)) ?? []), { size, range }])
  }
  return ranges
}
type WholeRange = SizeRange & { readonly range: MeasureRange }
const isWhole = (entry: SizeRange, unit: string): entry is WholeRange => entry.range.min !== null && entry.range.max !== null && DECIMAL.test(entry.range.min) && DECIMAL.test(entry.range.max) && comparable(entry.range.unit, unit)
const rangeText = ({ min, max }: OpenRange): string => (min !== null && max !== null ? `${min}–${max}` : min !== null ? `from ${min}` : `to ${max}`)
/** An end of it that can be read leaves this value out. */
const leavesOut = ({ range }: SizeRange, value: Decimal, unit: string): boolean =>
  comparable(range.unit, unit) && ((range.min !== null && DECIMAL.test(range.min) && value.lt(measureOf(range.min, range.unit))) || (range.max !== null && DECIMAL.test(range.max) && value.gt(measureOf(range.max, range.unit))))
/**
 * One measure at one place: INSIDE a covered size; UNKNOWN when it cannot be read, or when it is inside none and a covered size may hold it (an
 * end is not written, or its unit is another one); OUTSIDE when every covered size that names the place leaves it out.
 */
function placeOf(ranges: readonly SizeRange[], written: string, unit: string): 'INSIDE' | 'UNKNOWN' | 'OUTSIDE' {
  if (!DECIMAL.test(written)) return 'UNKNOWN'
  const value = measureOf(written, unit)
  if (ranges.some((entry) => isWhole(entry, unit) && !leavesOut(entry, value, unit))) return 'INSIDE'
  return ranges.every((entry) => leavesOut(entry, value, unit)) ? 'OUTSIDE' : 'UNKNOWN'
}
const coveredSizesOf = (cover: GateCover, style: GateStyle): readonly string[] => (cover.sizes.length > 0 ? cover.sizes : style.sizes)

/** What was compared for a garment that a coverage covers; null: it names no record, or its product has no sizes to compare it with. */
function comparedOf(cover: GateCover, request: GateRequest): Compared | null {
  if (!isMadeToMeasure(request) || !request.madeToMeasure?.onlyMeasured || isToMeasureOnly(request.style)) return null
  const { measurements } = request.madeToMeasure
  const ranges = rangesOf(coveredSizesOf(cover, request.style), request.madeToMeasure)
  const compared = [...ranges.keys()].filter((point) => {
    const taken = Object.entries(measurements).filter(([name]) => pointCodeOf(name) === point)
    return taken.length > 0 && taken.every(([, { value, unit }]) => placeOf(ranges.get(point)!, value, unit) === 'INSIDE')
  })
  return { not: [...ranges.keys()].filter((point) => !compared.includes(point)).sort(), main: compared.some((point) => MAIN_POINTS.has(point)) }
}

/** The made-to-measure reasons of one coverage: the rider's measures against the covered sizes' body measures. */
function measureReasons(cover: GateCover, coveredSizes: readonly string[], request: MadeToMeasureGateRequest): GateReason[] {
  const certificateId = cover.certificate.id
  if (request.madeToMeasure === null) return []
  const { measurements, notLookedAt, onlyMeasured } = request.madeToMeasure
  const waiting = coveredSizes.filter((size) => (notLookedAt ?? []).includes(size))
  if (waiting.length > 0) {
    return [{ code: 'body_measures_not_looked_at', certificateId, message: `The covered sizes ${waiting.join(', ')} say the usual measures for men: look at them first (Products › Product set-up, under Sizes), so that the certified range of certificate ${cover.certificate.number} is known.`, it: `Le taglie coperte ${waiting.join(', ')} hanno le misure usuali per uomo: prima guardale (Prodotti › Impostazione prodotti, sotto Taglie), così si sa quali misure copre il certificato ${cover.certificate.number}.` }]
  }
  const ranges = rangesOf(coveredSizes, request.madeToMeasure)
  if (ranges.size === 0) {
    if (onlyMeasured) return []
    return [{ code: 'body_measures_missing', certificateId, message: `The covered sizes (${sizeShown(coveredSizes.join(', ')) || 'none'}) give no body measures, so the certified range of certificate ${cover.certificate.number} is not known.`, it: `Le taglie coperte (${sizeShown(coveredSizes.join(', ')) || 'nessuna'}) non hanno le misure del corpo, quindi non si sa quali misure copre il certificato ${cover.certificate.number}.` }]
  }
  const taken = Object.entries(measurements)
  const reasons: GateReason[] = []
  for (const point of [...ranges.keys()].sort()) {
    // The same place may stand in the record under two names: each of them counts.
    const measured = taken.filter(([name]) => pointCodeOf(name) === point)
    if (measured.length === 0) {
      if (onlyMeasured) continue
      reasons.push({ code: 'measurement_missing', certificateId, point, message: `The rider's ${point} is not measured; the certified range is checked on it.`, it: `Manca una misura della persona: ${pointWords(point).it}. Il certificato si controlla su quella.` })
      continue
    }
    for (const [, { value: written, unit }] of measured) {
      const here = ranges.get(point)!
      const place = placeOf(here, written, unit)
      if (place === 'INSIDE') continue
      if (place === 'UNKNOWN') {
        // Nobody can measure the person again at the print: what cannot be compared is said there (comparedOf), and stops nothing.
        if (onlyMeasured) continue
        reasons.push({ code: 'measurement_invalid', certificateId, point, message: `The rider's ${point} (${written} ${unit}) cannot be compared with the sizes' ${point} ranges (${ranges.get(point)![0]!.range.unit}).`, it: `La misura della persona (${pointWords(point).it} ${written} ${unit}) non si può confrontare con quelle delle taglie (${ranges.get(point)![0]!.range.unit}).` })
        continue
      }
      reasons.push({
        code: 'measurement_outside',
        certificateId,
        point,
        // A garment on the floor: the words go to its screen and into a history that is never deleted, so a body has no number in them.
        message: onlyMeasured ? `The person's ${point} is outside what the certificate covers.` : `The rider's ${point} of ${written} ${unit} is outside the body measures of the covered sizes (${here.map(({ size, range }) => `${sizeShown(size)}: ${rangeText(range)} ${range.unit}`).join(', ')}).`,
        it: onlyMeasured ? `Una misura della persona (${pointWords(point).it}) è fuori da quelle che il certificato copre.` : `La misura della persona (${pointWords(point).it} ${written} ${unit}) è fuori da quelle delle taglie coperte (${here.map(({ size, range }) => `${sizeShown(size)}: ${rangeText(range)} ${range.unit}`).join(', ')}).`,
      })
    }
  }
  return reasons
}

/** Why one coverage does not cover the garment (empty: it covers it). */
function coverReasons(cover: GateCover, request: GateRequest): GateReason[] {
  const { certificate } = cover
  const certificateId = certificate.id
  const named = `Certificate ${certificate.number} (${certificate.standard}, notified body ${certificate.notifiedBodyNumber})`
  const namedIt = `Il certificato ${certificate.number} (${certificate.standard}, organismo notificato ${certificate.notifiedBodyNumber})`
  const day = (date: string | null): string => (date === null ? '—' : date.split('-').reverse().join('/'))
  const reasons: GateReason[] = []
  if (certificate.status === 'EXPIRED' || (certificate.status === 'VALID' && isExpiredOn(certificate.validTo, request.date))) {
    reasons.push({ code: 'certificate_expired', certificateId, message: `${named} expired: its last valid day was ${certificate.validTo}.`, it: `${namedIt} è scaduto: l’ultimo giorno valido era il ${day(certificate.validTo)}.` })
  } else if (certificate.status !== 'VALID') {
    const why = { DRAFT: 'is a draft, not registered yet', SUSPENDED: 'is suspended by the notified body', WITHDRAWN: 'was withdrawn' }[certificate.status]
    reasons.push({ code: 'certificate_not_valid', certificateId, message: `${named} ${why}.`, it: `${namedIt} ${{ DRAFT: 'è una bozza, non ancora registrata', SUSPENDED: 'è sospeso dall’organismo notificato', WITHDRAWN: 'è stato ritirato' }[certificate.status]}.` })
  } else if (request.date < certificate.validFrom) {
    reasons.push({ code: 'certificate_not_yet_valid', certificateId, message: `${named} is valid from ${certificate.validFrom}.`, it: `${namedIt} vale dal ${day(certificate.validFrom)}.` })
  } else if (certificate.base) {
    // B-W2b-255: the brand's own certificate holds only while the factory's base certificate does.
    const standing = baseStanding(certificate.base, request.date)
    const words = baseGateWords(named, standing)
    if (words) reasons.push({ code: 'certificate_not_valid', certificateId, message: words, it: baseGateWordsIt(namedIt, standing) ?? words })
  }
  if (cover.colourwayIds.length > 0 && !cover.colourwayIds.includes(request.colourwayId)) {
    reasons.push({ code: 'colourway_not_covered', certificateId, message: `${named} does not cover this colourway of style ${request.style.code}.`, it: `${namedIt} non copre questo colore del modello ${request.style.code}.` })
  }
  const coveredSizes = coveredSizesOf(cover, request.style)
  if (isMadeToMeasure(request)) {
    if (!cover.allowsMadeToMeasure) {
      reasons.push({ code: 'made_to_measure_not_allowed', certificateId, message: `${named} does not cover made-to-measure units of style ${request.style.code}.`, it: `${namedIt} non copre i capi su misura del modello ${request.style.code}.` })
    } else if (!isToMeasureOnly(request.style)) {
      reasons.push(...measureReasons(cover, coveredSizes, request))
    }
  } else if (isToMeasureOnly(request.style)) {
    // It has no size to be covered in: the certificate says itself whether it covers what is made to measure.
    if (!cover.allowsMadeToMeasure) reasons.push({ code: 'made_to_measure_not_allowed', certificateId, message: `${named} does not cover made-to-measure units of style ${request.style.code}.`, it: `${namedIt} non copre i capi su misura del modello ${request.style.code}.` })
  } else if (!coveredSizes.includes(request.size)) {
    reasons.push({ code: 'size_not_covered', certificateId, ...inWords(`${named} does not cover size ${sizeShown(request.size)} of style ${request.style.code} (it covers ${sizeShown(coveredSizes.join(', ')) || 'no size'}).`, `${named} non copre la taglia ${sizeShown(request.size)} del modello ${request.style.code} (copre ${sizeShown(coveredSizes.join(', ')) || 'nessuna taglia'}).`) })
  }
  return reasons
}

/** The gate's answer for one garment (a standard size or a made-to-measure unit) on a business date. */
export function certificateGate(request: GateRequest): GateResult {
  if (!isBusinessDate(request.date)) throw new RangeError(`not a calendar day: ${String(request.date)}`)
  const route: GateRoute = isMadeToMeasure(request) ? 'MADE_TO_MEASURE' : 'SIZE'
  const { style } = request
  if (!CERTIFIED_CATEGORIES.includes(style.ppeCategory)) {
    const message =
      style.ppeCategory === 'NOT_PPE'
        ? said(`Style ${style.code} is not PPE: no certificate is needed.`, `Il modello ${style.code} non è un DPI: non serve nessun certificato.`)
        : said(`Style ${style.code} is category I PPE: it is self-certified, no notified body certificate is needed (Reg. (EU) 2016/425 Annex I).`, `Il modello ${style.code} è un DPI di categoria I: si autocertifica, non serve il certificato di un organismo notificato (Reg. (EU) 2016/425, allegato I).`)
    return { allowed: true, outcome: 'not_required', route, message }
  }

  const reasons: GateReason[] = []
  // A garment that is made already is asked for what its certificate covers; that its product is not marked says its own check (production/work-orders).
  if (isMadeToMeasure(request) && request.madeToMeasure !== null && !request.madeToMeasure.onlyMeasured && !style.mtmAllowed) {
    reasons.push({ code: 'style_not_made_to_measure', ...inWords(`Style ${style.code} is not made to measure.`, `Il modello ${style.code} non si fa su misura.`) })
  }
  if (request.covers.length === 0) {
    reasons.push({ code: 'no_certificate', message: `No certificate covers style ${style.code}: a category II or III PPE garment needs a valid EU type-examination certificate (Reg. (EU) 2016/425).`, it: `Nessun certificato copre il modello ${style.code}: un DPI di categoria II o III ha bisogno di un certificato di esame UE del tipo valido (Reg. (UE) 2016/425).` })
    return { allowed: false, outcome: 'refused', route, reasons }
  }
  const covering: GateCover[] = []
  for (const cover of request.covers) {
    const found = coverReasons(cover, request)
    if (found.length === 0) covering.push(cover)
    else reasons.push(...found)
  }
  if (covering.length === 0 || reasons.some((reason) => reason.code === 'style_not_made_to_measure')) {
    return { allowed: false, outcome: 'refused', route, reasons }
  }
  // Several certificates may cover it (an overlap at renewal): the one valid longest, then by number.
  const [chosen] = [...covering].sort((a, b) =>
    a.certificate.validTo !== b.certificate.validTo ? (a.certificate.validTo < b.certificate.validTo ? 1 : -1) : a.certificate.number.localeCompare(b.certificate.number),
  )
  const compared = comparedOf(chosen!, request)
  const { id, number, standard, ppeClass, notifiedBodyName, notifiedBodyNumber, validFrom, validTo } = chosen!.certificate
  return { allowed: true, outcome: 'covered', route, coverageId: chosen!.coverageId, certificate: { id, number, standard, ppeClass, notifiedBodyName, notifiedBodyNumber, validFrom, validTo }, ...(compared ? { compared } : {}) }
}
