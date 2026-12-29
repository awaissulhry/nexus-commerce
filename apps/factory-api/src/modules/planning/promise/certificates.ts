import { decide, type GateLine, type GateMarket, type GateTarget } from '@nexus/factory-domain/compliance/gates/gate'
import { checkOf, type RequirementRow } from '@nexus/factory-domain/compliance/requirements/rules'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { checkerFor, checksAsked, marketOfCountry, readGateStyle, readMarkets, styleLabelTemplateId, type GateStyle } from '../../compliance/gates/facts'
import { gateRequirements } from '../../compliance/requirements/store'
// B-W2b-283 (FU1:01): the markets the style is sold in.
import { soldThereTargets, styleMarketCodes } from '../../product/markets/store'
import type { Reader } from '../store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * Only certified sizes are promised (B-W2b-301; PLN-179; the requirements gate of B-W2b-254; design planning.promise ›
 * calc "Certificate check through the ship date"): the one gate's SHIPMENT question for the style, colourway × size for
 * the market the goods go to, on the day they would ship. A size whose certificate requirement (certificate.coverage,
 * certificate.gloveLevels) blocks shipment that day is not promised, in the gate's own words; another requirement that
 * would hold the shipment is said as a warning. Nothing is recorded (no GateEvent: a promise is a question, not a step),
 * no override counts (an override is per work order or shipment).
 */

export const CERTIFICATE_STATES = ['OK', 'EXPIRING', 'MISSING', 'NOT_NEEDED'] as const
export type CertificateState = (typeof CERTIFICATE_STATES)[number]

export interface SizeCertificate {
  readonly state: CertificateState
  readonly words: string
  /** The covering certificate and the day it ends (EN 17092 valid until …); null: none covers it. */
  readonly certificate: string | null
  readonly validTo: BusinessDate | null
  /** The requirement that refuses it (MISSING). */
  readonly requirementCode: string | null
  /** Another requirement would hold the shipment that day (not a certificate one), in the gate's words. */
  readonly heldAtShipment: string | null
}

export interface CertificateAsk {
  readonly key: string
  readonly colourwayId: string
  readonly colourwayCode: string
  readonly size: string
  /** Made to one person's measures: the certificate is asked for that (compliance/certificates/of-cell). */
  readonly madeToMeasure?: boolean | undefined
  /** The revision of the measures it is cut to. */
  readonly measurementProfileId?: string | null | undefined
}

/** The question of an order's or a quote's line: made to measure, with its record, or in sizes. */
export const unitOfLine = (line: { readonly kind: string; readonly measurementProfileId?: string | null }): Pick<CertificateAsk, 'madeToMeasure' | 'measurementProfileId'> =>
  line.kind === 'MADE_TO_MEASURE' ? { madeToMeasure: true, measurementProfileId: line.measurementProfileId ?? null } : {}

const isCertificate = (line: GateLine): boolean => line.check === 'certificate.coverage' || line.check === 'certificate.gloveLevels'
const refuses = (line: GateLine): boolean => line.blocks && line.state === 'MISSING'
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** The market of a destination country (null: none named, or no market profile names it). */
export async function marketFor(db: Reader, country: string | null): Promise<{ market: GateMarket | null; destination: string | null }> {
  if (!country) return { market: null, destination: null }
  const markets = await readMarkets(db)
  const destination = country.trim().toUpperCase()
  return { market: marketOfCountry(destination, markets), destination }
}

/**
 * gh-s4 (glitch hunt SW-2): what one request already read and answered for the certificate check, so a page that asks many
 * lines (the Promises list: 23 lines took 3.8-5.7 s, the same style's gate facts read again for every line and day) reads
 * each thing once: the tenant's requirements, each style's gate facts (type profile chain, label template, markets), the
 * checker's own reads (`reads`, see readOnce), and each target's answer. A target's answer depends only on the style, its
 * colourway and size, the market, the destination and the day (every check and plug of the gate answers per target), so the
 * same target asked again takes the first answer. Make one per request (`certificateMemo()`), never keep it longer: it holds
 * that request's reads only.
 */
export interface CertificateMemo {
  requirements: RequirementRow[] | null
  readonly styles: Map<string, { readonly style: GateStyle | null; readonly labelTemplateId: string | null; readonly marketCodes: string[] }>
  readonly answers: Map<string, SizeCertificate>
  readonly reads: Map<string, Promise<unknown>>
}
export const certificateMemo = (): CertificateMemo => ({ requirements: null, styles: new Map(), answers: new Map(), reads: new Map() })

/**
 * gh-s4 (glitch hunt SW-2): a reader for the checker's own reads (facts.ts `checkerFor` options.reads: the style's colourways,
 * certificate coverages and levels, documents, label template, operators, maker) that answers the same read (model, method and
 * arguments) a second time in one request from its first answer. They depend on the style and the market only, never on the
 * day (the checker counts the day itself), the gate only reads them, and a promise records nothing: one request, one answer.
 */
function readOnce(db: Reader, cache: Map<string, Promise<unknown>>): Reader {
  return new Proxy(db, {
    get(client, model) {
      const delegate = Reflect.get(client, model) as unknown
      if (typeof model !== 'string' || model.startsWith('$') || !delegate || typeof delegate !== 'object') return delegate
      return new Proxy(delegate, {
        get(target, method) {
          const find = Reflect.get(target, method) as unknown
          if (typeof find !== 'function' || (method !== 'findUnique' && method !== 'findFirst' && method !== 'findMany')) return find
          return (args: unknown) => {
            const key = `${model}.${method} ${JSON.stringify(args, (_name, value: unknown) => (typeof value === 'bigint' ? `${value}n` : value))}`
            if (!cache.has(key)) cache.set(key, Promise.resolve((find as (args: unknown) => unknown).call(target, args)))
            return cache.get(key)!
          }
        },
      })
    },
  })
}

/** Per asked colourway × size: the certificate answer on `day` (one gate question for all of them; gh-s4: `memo` keeps one request's reads and answers). */
export async function certificatesOn(
  db: Reader,
  input: { readonly styleId: string; readonly styleCode: string; readonly asks: readonly CertificateAsk[]; readonly market: GateMarket | null; readonly destination: string | null; readonly day: BusinessDate; readonly now: Date },
  memo: CertificateMemo = certificateMemo(),
): Promise<Map<string, SizeCertificate>> {
  const out = new Map<string, SizeCertificate>()
  if (input.asks.length === 0) return out
  // gh-s4 (glitch hunt SW-2): one gate question for the targets not answered yet in this request (each once).
  const answerKey = (ask: CertificateAsk) => JSON.stringify([input.styleId, input.styleCode, input.market?.code ?? null, input.destination, input.day, input.now.getTime(), ask.colourwayId, ask.colourwayCode, ask.size, ask.madeToMeasure === true, ask.measurementProfileId ?? null])
  const fresh = new Map<string, CertificateAsk>()
  for (const ask of input.asks) if (!memo.answers.has(answerKey(ask)) && !fresh.has(answerKey(ask))) fresh.set(answerKey(ask), ask)
  if (fresh.size > 0) {
    if (!memo.styles.has(input.styleId)) {
      const style = await readGateStyle(db, input.styleId)
      memo.styles.set(input.styleId, style ? { style, labelTemplateId: await styleLabelTemplateId(db, input.styleId), marketCodes: await styleMarketCodes(db, input.styleId) } : { style: null, labelTemplateId: null, marketCodes: [] })
    }
    const { style, labelTemplateId, marketCodes } = memo.styles.get(input.styleId)!
    if (!style) return out
    memo.requirements ??= await gateRequirements(db)
    for (const [key, answer] of await gateAnswers(db, { ...input, asks: [...fresh].map(([key, ask]) => ({ ...ask, key })) }, style, memo.requirements, labelTemplateId, marketCodes, readOnce(db, memo.reads))) memo.answers.set(key, answer)
  }
  for (const ask of input.asks) {
    const answer = memo.answers.get(answerKey(ask))
    if (answer) out.set(ask.key, answer)
  }
  return out
}

/** The gate's SHIPMENT question for these targets (each ask's key unique), its certificate answer per key. */
async function gateAnswers(
  db: Reader,
  input: { readonly styleCode: string; readonly asks: readonly CertificateAsk[]; readonly market: GateMarket | null; readonly destination: string | null; readonly day: BusinessDate; readonly now: Date },
  style: GateStyle,
  requirements: readonly RequirementRow[],
  labelTemplateId: string | null,
  marketCodes: readonly string[],
  reads: Reader,
): Promise<Map<string, SizeCertificate>> {
  const out = new Map<string, SizeCertificate>()
  const asked: GateTarget[] = input.asks.map((ask) => ({ key: ask.key, label: `${ask.colourwayCode} ${sizeShown(ask.size)}`, colourwayId: ask.colourwayId, colourwayCode: ask.colourwayCode, size: ask.size, madeToMeasure: ask.madeToMeasure, measurementProfileId: ask.measurementProfileId, destination: input.destination, market: input.market, sellsThere: false }))
  const targets = soldThereTargets(asked, marketCodes)
  const check = await checkerFor(db, {
    style,
    labelTemplateId,
    day: input.day,
    checks: checksAsked(requirements, checkOf),
    marketCodes: targets.flatMap((target) => (target.market ? [target.market.code] : [])),
    targets,
    subject: null,
    companyId: style.row.companyId,
    reads, // gh-s4 (glitch hunt SW-2)
  })
  const decision = decide({ gate: 'SHIPMENT', subjectWords: `A promise of ${input.styleCode}`, style: style.subject, targets, requirements, check, overrides: [], day: input.day, now: input.now })
  for (const target of targets) {
    const lines = decision.lines.filter((line) => line.target.key === target.key)
    const certificateLines = lines.filter(isCertificate)
    const refusal = decision.refusedTargets.find((entry) => entry.line.target.key === target.key) ?? null
    const missing = certificateLines.find(refuses)
    const covered = certificateLines.find((line) => line.check === 'certificate.coverage' && (line.state === 'OK' || line.state === 'EXPIRING'))
    const notNeeded = certificateLines.length === 0 || certificateLines.every((line) => line.state === 'NOT_NEEDED' || line.state === 'MANUAL')
    const held = refusal && !isCertificate(refusal.line) ? refusal.words : null
    if (missing) {
      const words = decision.refusedTargets.find((entry) => entry.line === missing)?.words ?? missing.message
      out.set(target.key, { state: 'MISSING', words, certificate: null, validTo: null, requirementCode: missing.requirement.code, heldAtShipment: null })
    } else if (covered) {
      out.set(target.key, {
        state: covered.state === 'EXPIRING' ? 'EXPIRING' : 'OK',
        words: covered.message,
        certificate: text(covered.facts.certificate),
        validTo: text(covered.facts.validTo),
        requirementCode: null,
        heldAtShipment: held,
      })
    } else {
      out.set(target.key, { state: notNeeded ? 'NOT_NEEDED' : 'OK', words: certificateLines[0]?.message ?? 'No certificate requirement applies to it.', certificate: null, validTo: null, requirementCode: null, heldAtShipment: held })
    }
  }
  return out
}
