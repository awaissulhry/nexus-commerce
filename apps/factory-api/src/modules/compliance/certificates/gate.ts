import type { FactoryClient } from '@nexus/factory-db'
import {
  certificateGate,
  type BodyMeasures,
  type Compared,
  type GateCover,
  type GateReason,
  type GateRequest,
  type GateResult,
  type MadeToMeasureGateRequest,
  type Measurements,
  type OpenRange,
  type PpeCategory,
} from '@nexus/factory-domain/compliance/cert-gate/gate'
import type { LabelBodyMeasures } from '@nexus/factory-domain/compliance/labels/render'
import { CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import { inWords, ForbiddenError, NotFoundError, ValidationError, bothOf } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { BodyMeasures as SizeMeasures } from '@nexus/factory-domain/product/sizes/rules'
import { waitsForALook } from '@nexus/factory-domain/product/sizes/usual'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ownDay } from '../../../core/today'
import { dayOf, officeOf, certificatesClock } from './certificates'
import { isUuid } from '@nexus/factory-domain/core/ids'

/**
 * The certificate gate through the API (QHS-051, PRD-284, PRD-288; Reg. (EU) 2016/425): reads what the domain's
 * `certificateGate` needs — the style, its ACTIVE coverages with their certificates, and for a made-to-measure unit the
 * rider's measurement profile and the body measures of the style's sizes — and answers covered, not required, or
 * refused with every reason. `POST /compliance/certificates/gate` asks it for a person. A step that has a garment of a work order
 * (the print, the release, the label, the final check, the shipment) asks ./of-cell, which knows a size from what is made to measure.
 */

export interface GateQuestion {
  readonly styleId: string
  readonly colourwayId: string
  /** A garment in a standard size … */
  readonly size?: string | undefined
  /** … or a made-to-measure unit for this rider's measurement profile. */
  readonly measurementProfileId?: string | undefined
}

export interface GateAnswer {
  readonly allowed: boolean
  readonly outcome: GateResult['outcome']
  readonly route: GateResult['route']
  readonly date: BusinessDate
  readonly styleId: string
  readonly colourwayId: string
  readonly size: string | null
  readonly measurementProfileId: string | null
  readonly certificate: Extract<GateResult, { outcome: 'covered' }>['certificate'] | null
  readonly coverageId: string | null
  readonly message: string | null
  readonly reasons: GateReason[]
  /** A garment that names a record of measures: what of it was compared with the certificate (./of-cell). */
  readonly compared?: Compared | null
}

type Reader = FactoryClient | CommandTx

/** A JSON value as a decimal string, or null (body measures and measurements are stored as decimal strings). */
function decimalText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

const asRecord = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

/** Size.bodyMeasures as the gate reads it: entries that are not a { min, max, unit } range are left out. */
export function bodyMeasuresOf(value: unknown): BodyMeasures | null {
  if (value === null || value === undefined) return null
  const measures: Record<string, { min: string; max: string; unit: string }> = {}
  for (const [point, raw] of Object.entries(asRecord(value))) {
    const range = asRecord(raw)
    const min = decimalText(range.min)
    const max = decimalText(range.max)
    if (min !== null && max !== null && typeof range.unit === 'string') measures[point] = { min, max, unit: range.unit }
  }
  return measures
}

/**
 * Size.bodyMeasures as a label reads it: a range with one end keeps its other end open (null), so that the label can name the end that is
 * missing. The gate above asks whether a body stands inside a range, and only a range with both ends answers that.
 */
export function labelMeasuresOf(value: unknown): LabelBodyMeasures | null {
  if (value === null || value === undefined) return null
  return Object.fromEntries(
    Object.entries(asRecord(value)).flatMap(([point, raw]) => {
      const range = asRecord(raw)
      const [min, max] = [decimalText(range.min), decimalText(range.max)]
      return (min !== null || max !== null) && typeof range.unit === 'string' ? [[point, { min, max, unit: range.unit }] as const] : []
    }),
  )
}

/** The body measures of a style's sizes as the made-to-measure question asks them, and the sizes nobody of the maker looked at yet. */
export async function sizeMeasuresFor(client: Reader, style: { readonly sizeScaleId: string; readonly sizes: readonly string[] }): Promise<{ readonly sizeMeasures: Record<string, BodyMeasures | null>; readonly notLookedAt: string[]; /** The places a size names with one end only, by size. */ readonly openRanges: Record<string, Record<string, OpenRange>> }> {
  const scale = await client.sizeScale.findUnique({ where: { id: style.sizeScaleId }, select: { usualMeasures: true } })
  const sizes = await client.size.findMany({ where: { scaleId: style.sizeScaleId, code: { in: [...style.sizes] } }, select: { code: true, bodyMeasures: true } })
  return {
    sizeMeasures: Object.fromEntries(sizes.map((size) => [size.code, bodyMeasuresOf(size.bodyMeasures)])),
    openRanges: Object.fromEntries(sizes.map((size) => [size.code, Object.fromEntries(Object.entries(labelMeasuresOf(size.bodyMeasures) ?? {}).filter(([, range]) => range.min === null || range.max === null))])),
    notLookedAt: sizes.filter((size) => waitsForALook({ usualMeasures: scale?.usualMeasures ?? false }, { code: size.code, bodyMeasures: labelMeasuresOf(size.bodyMeasures) as SizeMeasures | null })).map((size) => size.code),
  }
}

/** MeasurementProfile.measurements as the gate reads it: an unreadable entry stays, so the gate names it. */
export function measurementsOf(value: unknown): Measurements {
  const measurements: Record<string, { value: string; unit: string }> = {}
  for (const [point, raw] of Object.entries(asRecord(value))) {
    const entry = asRecord(raw)
    measurements[point] = { value: decimalText(entry.value) ?? '', unit: typeof entry.unit === 'string' ? entry.unit : '' }
  }
  return measurements
}

const invalid = (path: string, message: string, it?: string) => new ValidationError('The gate question is not valid.', [{ path: `body/${path}`, ...(it === undefined ? { message } : inWords(message, it)) }], 'La domanda del controllo non è valida.')

/** The gate's request, read with this client (a request's, or a command's transaction). */
export async function gateRequestFor(client: Reader, question: GateQuestion, date: BusinessDate): Promise<{ request: GateRequest; companyId: string | null }> {
  if ((question.size === undefined) === (question.measurementProfileId === undefined)) {
    throw invalid('size', 'Ask about a standard size or a made-to-measure profile: exactly one of size and measurementProfileId.', 'Indica una taglia standard oppure un profilo su misura, uno dei due.')
  }
  const style = await client.style.findUnique({
    where: { id: question.styleId },
    select: { id: true, code: true, companyId: true, ppeCategory: true, sizes: true, mtmAllowed: true, sizeScaleId: true },
  })
  if (!style) throw new NotFoundError('Style not found.')
  const colourway = await client.colourway.findFirst({ where: { id: question.colourwayId, styleId: style.id }, select: { id: true } })
  if (!colourway) throw invalid('colourwayId', 'Not a colourway of the style.', 'Non è un colore del modello.')

  const coverages = await client.certificateCoverage.findMany({
    where: { styleId: style.id, status: 'ACTIVE' },
    select: {
      id: true,
      colourwayIds: true,
      sizes: true,
      allowsMadeToMeasure: true,
      certificate: {
        select: {
          id: true,
          number: true,
          standard: true,
          ppeClass: true,
          notifiedBodyName: true,
          notifiedBodyNumber: true,
          validFrom: true,
          validTo: true,
          status: true,
          // B-W2b-255 (PRD-287): an own-brand certificate holds only while its base (the factory's certificate) does.
          baseCertificate: { select: { number: true, status: true, validFrom: true, validTo: true } },
        },
      },
    },
    orderBy: { id: 'asc' },
  })
  const covers: GateCover[] = coverages.map((coverage) => ({
    coverageId: coverage.id,
    colourwayIds: coverage.colourwayIds,
    sizes: coverage.sizes,
    allowsMadeToMeasure: coverage.allowsMadeToMeasure,
    certificate: (({ baseCertificate, ...certificate }) => ({
      ...certificate,
      validFrom: dayOf(certificate.validFrom),
      validTo: dayOf(certificate.validTo),
      base: baseCertificate ? { number: baseCertificate.number, status: baseCertificate.status, validFrom: dayOf(baseCertificate.validFrom), validTo: dayOf(baseCertificate.validTo) } : null,
    }))(coverage.certificate),
  }))
  const base = {
    style: { id: style.id, code: style.code, ppeCategory: style.ppeCategory as PpeCategory, sizes: style.sizes, mtmAllowed: style.mtmAllowed },
    colourwayId: colourway.id,
    date,
    covers,
  }
  if (question.size !== undefined) return { request: { ...base, size: question.size }, companyId: style.companyId }

  const measures = (await measuresFor(client, style.id, [question.measurementProfileId!])).get(question.measurementProfileId!)
  if (!measures) throw new NotFoundError('Measurement profile not found.')
  return { request: { ...base, madeToMeasure: measures }, companyId: style.companyId }
}

/** The measures of these records beside the body measures of the product's sizes, as the gate compares them; a record that is not there is left out. */
export async function measuresFor(client: Reader, styleId: string, profileIds: readonly string[]): Promise<Map<string, NonNullable<MadeToMeasureGateRequest['madeToMeasure']>>> {
  if (profileIds.length === 0) return new Map()
  const style = await client.style.findUniqueOrThrow({ where: { id: styleId }, select: { sizeScaleId: true, sizes: true } })
  const profiles = await client.measurementProfile.findMany({ where: { id: { in: [...new Set(profileIds)] } }, select: { id: true, measurements: true } })
  const sizes = await sizeMeasuresFor(client, style)
  return new Map(profiles.map((profile) => [profile.id, { measurements: measurementsOf(profile.measurements), ...sizes }]))
}

export function answerOf(question: GateQuestion, date: BusinessDate, result: GateResult): GateAnswer {
  return {
    allowed: result.allowed,
    outcome: result.outcome,
    route: result.route,
    date,
    styleId: question.styleId,
    colourwayId: question.colourwayId,
    size: question.size ?? null,
    measurementProfileId: question.measurementProfileId ?? null,
    certificate: result.outcome === 'covered' ? result.certificate : null,
    coverageId: result.outcome === 'covered' ? result.coverageId : null,
    message: result.outcome === 'not_required' ? result.message : null,
    ...(result.outcome === 'not_required' && bothOf(result.message) ? { messageIt: bothOf(result.message)!.it } : {}),
    reasons: result.outcome === 'refused' ? [...result.reasons] : [],
    ...(result.outcome === 'covered' && result.compared ? { compared: result.compared } : {}),
  }
}

/** An answer as the gate gave it. */
export const resultOf = (answer: GateAnswer): GateResult => {
  const { route } = answer
  if (answer.outcome === 'covered') return { allowed: true, outcome: 'covered', route, coverageId: answer.coverageId!, certificate: answer.certificate! }
  return answer.outcome === 'not_required' ? { allowed: true, outcome: 'not_required', route, message: answer.message! } : { allowed: false, outcome: 'refused', route, reasons: answer.reasons }
}

/** Today at the company of a style (one of every company: the day they share). */
export async function dayOfStyle(client: Reader, styleId: string): Promise<BusinessDate> {
  const style = isUuid(styleId) ? await client.style.findUnique({ where: { id: styleId }, select: { companyId: true } }) : null
  return ownDay(client, style?.companyId, certificatesClock().now())
}

/** The gate's answer with this client, for a module's own command (it checks its own permission first). */
export async function certificateGateFor(client: Reader, question: GateQuestion, date: BusinessDate): Promise<GateAnswer> {
  const { request } = await gateRequestFor(client, question, date)
  return answerOf(question, date, certificateGate(request))
}

/** POST /compliance/certificates/gate: compliance.certificates.view over the style's company. */
export async function checkGate(caller: CommandCaller, question: GateQuestion & { readonly date?: BusinessDate | undefined }): Promise<GateAnswer> {
  const context = officeOf(caller)
  return caller.withClient(async (client) => {
    const date = question.date ?? (await dayOfStyle(client, question.styleId))
    const { request, companyId } = await gateRequestFor(client, question, date)
    if (!can(actorOf(context), CERTIFICATES_VIEW, { companyId })) throw new ForbiddenError()
    return answerOf(question, date, certificateGate(request))
  })
}
