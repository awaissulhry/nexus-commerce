import { NO_STEPS_PATH } from './release-overrides'
import { bothOf, inWords, type Issue } from '../../core/errors'
import type { BusinessDate } from '../../core/time'
import { NOT_COUNTED_WORDS, type UnusableReason } from '../../planning/usable'
import { decimalOf, decimalText } from '../../product/units/units'
import type { BomGap, MissingWorkCentre } from './spec'
import { withUnit } from '../../product/units/words'

/**
 * The release check of a work order (B-W1-38; plan A1 §2.5 "Work order": release needs the style revision RELEASED,
 * the frozen spec written, material available or a planner override with a reason, and a
 * certificate covering style, colour and size for PPE; design 02 "Release check": every failed condition in plain
 * words), pure. One function answers both the record's checklist and the release command, so the screen never says a
 * release would pass that the command refuses. The API loads the facts (in the release's transaction for the release).
 *
 *   REVISION        a RELEASED revision of the work order's own style is chosen (the style's current one is named
 *                   when the chosen one is not)
 *   LABEL_TEMPLATE  the revision names a garment label template, and it is ACTIVE (it is frozen with the revision)
 *   CERTIFICATE     PPE of category II or III: a VALID certificate covers the style in every cell's colourway and
 *                   size on the day (the certificate gate); not PPE or category I: not required
 *   WORK_CENTRES    every kind of work the routing needs has an ACTIVE work centre on the site
 *   BOM             every cell's size and colourway is in the revision's BOM
 *   CELLS           at least one cell, every size in the style's range
 *   MATERIAL        for each material and colour: what the work order still needs (planned less already issued to
 *                   it) is covered by the site's usable stock (a RELEASED lot, with Cr VI PASS when the leather needs
 *                   the test; stock without a lot) less what the site's other released work orders still need of it;
 *                   a shortage passes only with the planner's override and its reason (OVERRIDDEN)
 *   BATCH_NUMBER    the company has an active batch number series (the number is given at the release, MES-076)
 *
 * Automatic blockers (MES-004, holds) are W2a; the release is by hand (PLAN D1).
 *   HOLDS           (B-W2a-46, ./blockers) no ACTIVE quality hold names the work order and it is not ON_HOLD; MATERIAL
 *                   then also reads the plan's readiness (a shortage expected in time passes)
 */

// B-W2a-46: HOLDS (./blockers).
// owr-s2-f15dep (the Owner's word 2026-12-03, "Follow the prototype": rec.js:458 only a hold or a basket problem stops an order; an open
// deposit waits on the customer, rec.js:519): no DEPOSIT check — production never waits for the deposit (the money stays: sales/deposits).
export const RELEASE_CHECKS = ['REVISION', 'LABEL_TEMPLATE', 'CERTIFICATE', 'WORK_CENTRES', 'BOM', 'CELLS', 'MATERIAL', 'BATCH_NUMBER', 'HOLDS'] as const
export type ReleaseCheckCode = (typeof RELEASE_CHECKS)[number]

export const CHECK_STATES = ['OK', 'BLOCKED', 'NOT_REQUIRED', 'OVERRIDDEN'] as const
export type CheckState = (typeof CHECK_STATES)[number]

export interface ReleaseCheck {
  readonly code: ReleaseCheckCode
  readonly state: CheckState
  /** One sentence for the person: what holds, or what is in place. */
  readonly message: string
  /** Each problem (BLOCKED) or each passed shortage (OVERRIDDEN), with where it is. */
  readonly problems: readonly Issue[]
}

const ok = (code: ReleaseCheckCode, message: string): ReleaseCheck => ({ code, state: 'OK', message, problems: [] })
const blocked = (code: ReleaseCheckCode, message: string, problems: readonly Issue[] = []): ReleaseCheck => ({
  code,
  state: 'BLOCKED',
  message,
  problems: problems.length > 0 ? problems : [{ path: `checks/${code}`, message }],
})

// ---- revision and label -------------------------------------------------------------------------------------------

export interface RevisionFacts {
  readonly id: string
  readonly revision: number
  readonly status: string
  readonly styleId: string
  /** When it went into use; null: never (a draft, also one that was thrown away). */
  readonly releasedAt?: Date | null | undefined
}

/** What the check of a DRAFT version says, in Italian: the window that asks "go on anyway?" says the reader's own. */
export const draftVersionIt = (revision: number, current: number | null): string =>
  `La versione ${revision} è ancora una bozza: un ordine di lavoro parte solo con una versione rilasciata. ${current === null ? 'Il prodotto non ha una versione rilasciata: prima rilasciane una.' : `La versione rilasciata del prodotto ora è la ${current}: sceglila nell’ordine di lavoro.`}`

export function revisionCheck(styleId: string, revision: RevisionFacts | null, current: Pick<RevisionFacts, 'id' | 'revision'> | null): ReleaseCheck {
  const hint = current ? ` The style's released version now is ${current.revision}: choose it on the work order.` : ' The style has no released version: release one in Product › Styles first.'
  if (!revision) return blocked('REVISION', `No released version of the style is chosen.${hint}`)
  if (revision.styleId !== styleId) return blocked('REVISION', `Version ${revision.revision} is another style's.${hint}`)
  if (revision.status !== 'RELEASED') {
    const message = `Version ${revision.revision} is ${revision.status}; a work order is released only with a RELEASED version.${hint}`
    // owr-ov-b3 (BLOCKS B9): a DRAFT has its own path — "Release revision N and start" may release it first (work-orders/release-overrides).
    if (revision.status === 'DRAFT') return blocked('REVISION', message, [{ path: 'checks/REVISION/draft', message }])
    // A version that was in use before: whole and never changed. An order that keeps it (the customer said yes to it, its first pieces left)
    // is made to it with a tick (work-orders/release-overrides OLD_VERSION).
    if (revision.releasedAt) {
      const words = {
        en: `This order is made to version ${revision.revision}.${current ? ` In use now is version ${current.revision}.` : ''}`,
        it: `Questo ordine si fa secondo la versione ${revision.revision}.${current ? ` In uso ora c’è la versione ${current.revision}.` : ''}`,
      }
      return blocked('REVISION', message, [{ path: 'checks/REVISION/old', message: words.en, words }])
    }
    return blocked('REVISION', message)
  }
  return ok('REVISION', `Version ${revision.revision} is released; the release freezes it.`)
}

export interface LabelFacts {
  readonly id: string
  readonly code: string
  readonly revision: number
  readonly status: string
  /** Why it can never print for these garments (compliance/labels labelRoomOf): too narrow for their number, in both languages; null or left out: it can. */
  readonly noRoom?: NonNullable<Issue['words']> | null
}

/** What the label check knows of the product: whether each garment carries its own serial, and the label the product has of its own. */
export interface LabelProduct {
  readonly serial: boolean
  /** The ACTIVE label made for the product after this revision was released without one (a released revision is frozen); null: none. */
  readonly own: LabelFacts | null
}
/** A garment with its own serial number carries it on its label: without a label it can never be released, so the work does not start. */
export const LABEL_NUMBER_PATH = 'checks/LABEL_TEMPLATE/number'
/** The label is there and can never print what these garments carry on it: the work does not start with it. */
export const LABEL_ROOM_PATH = 'checks/LABEL_TEMPLATE/room'
const withoutRoom = (words: NonNullable<Issue['words']>): ReleaseCheck => blocked('LABEL_TEMPLATE', words.en, [{ path: LABEL_ROOM_PATH, message: words.en, words }])

export function labelCheck(revision: Pick<RevisionFacts, 'revision'> | null, label: LabelFacts | null, product: LabelProduct = { serial: false, own: null }): ReleaseCheck {
  if (!revision) return blocked('LABEL_TEMPLATE', 'No version is chosen, so no garment label template either.')
  if (!label && product.own?.noRoom) return withoutRoom(product.own.noRoom)
  if (!label && product.own) return ok('LABEL_TEMPLATE', `Version ${revision.revision} names no garment label template: the product's own label ${product.own.code} v${product.own.revision} is used.`)
  if (!label && product.serial) {
    const message = `Each garment of this product carries its own serial number, and the number is on its garment label. Version ${revision.revision} names no label: make it before the work starts.`
    return blocked('LABEL_TEMPLATE', message, [{ path: LABEL_NUMBER_PATH, message }])
  }
  if (!label) {
    // owr-ov-b2 (BLOCKS B10): its own path — a stop the release may pass with a reason (work-orders/release-overrides NO_LABEL).
    const message = `Version ${revision.revision} names no garment label template: set one on the version before it is released (Product › Labels).`
    return blocked('LABEL_TEMPLATE', message, [{ path: 'checks/LABEL_TEMPLATE/none', message }])
  }
  if (label.status !== 'ACTIVE') {
    const message = `Garment label template ${label.code} v${label.revision} is ${label.status}; the release needs it ACTIVE.`
    // owr-ov-bmig (BLOCKS B10): a RETIRED one has its own path — passed with a reason (LABEL_RETIRED; the database lets it then).
    return label.status === 'RETIRED' ? blocked('LABEL_TEMPLATE', message, [{ path: 'checks/LABEL_TEMPLATE/retired', message }]) : blocked('LABEL_TEMPLATE', message)
  }
  if (label.noRoom) return withoutRoom(label.noRoom)
  return ok('LABEL_TEMPLATE', `Garment label template ${label.code} v${label.revision} is active.`)
}

// ---- certificate ----------------------------------------------------------------------------------------------------

/** The certificate gate's answer for one cell (apps/factory-api compliance/certificates certificateGateFor). */
export interface CellGate {
  readonly cellId: string
  /** "BLK 52". */
  readonly label: string
  readonly outcome: 'covered' | 'not_required' | 'refused'
  readonly certificateNumber: string | null
  readonly validTo: BusinessDate | null
  /** Why it is refused, in words. */
  readonly reasons: readonly string[]
  /** The gate's message when not required. */
  readonly message: string | null
}

export function certificateCheck(cells: readonly CellGate[]): ReleaseCheck {
  if (cells.length === 0) return blocked('CERTIFICATE', 'There are no cells to check against a certificate.')
  if (cells.every((cell) => cell.outcome === 'not_required')) {
    return { code: 'CERTIFICATE', state: 'NOT_REQUIRED', message: cells[0]!.message ?? 'No certificate is needed for this style.', problems: [] }
  }
  const refused = cells.filter((cell) => cell.outcome === 'refused')
  if (refused.length > 0) {
    return blocked(
      'CERTIFICATE',
      `No valid certificate covers ${refused.map((cell) => cell.label).join(', ')} today (Reg. (EU) 2016/425): ${refused.length} of ${cells.length} cell(s).`,
      refused.map((cell) => ({ path: `cells/${cell.cellId}/certificate`, ...inWords(`${cell.label}: ${cell.reasons.join(' ') || 'not covered.'}`, `${cell.label}: ${cell.reasons.map((reason) => bothOf(reason)?.it ?? reason).join(' ') || 'non è coperta.'}`) })),
    )
  }
  const numbers = [...new Set(cells.flatMap((cell) => (cell.certificateNumber ? [`${cell.certificateNumber}${cell.validTo ? ` (valid to ${cell.validTo})` : ''}`] : [])))]
  return ok('CERTIFICATE', `Certificate ${numbers.join(', ')} covers every cell's colourway and size.`)
}

// ---- site, BOM, cells -----------------------------------------------------------------------------------------------

export function workCentreCheck(siteCode: string, steps: number, missing: readonly MissingWorkCentre[]): ReleaseCheck {
  if (steps === 0) {
    const message = "The version's routing has no step: the floor would have nothing to scan."
    // owr-ov-bmig (BLOCKS B12): its own path — passed with a reason (NO_WORK_CENTRE: the work order goes with no operation).
    return blocked('WORK_CENTRES', message, [{ path: NO_STEPS_PATH, message }])
  }
  if (missing.length > 0) {
    return blocked(
      'WORK_CENTRES',
      `Site ${siteCode} has no active work centre for ${missing.map((entry) => entry.kind).join(', ')}: add one, or release a routing the site can make.`,
      missing.map((entry) => ({
        path: `checks/WORK_CENTRES/${entry.kind}`,
        ...inWords(`No active ${entry.kind} work centre on site ${siteCode} for ${entry.steps.map((step) => `step ${step.seq} ${step.code} (${step.name})`).join(', ')}.`, `Nello stabilimento ${siteCode} non c’è un centro di lavoro attivo di questo tipo per ${entry.steps.map((step) => `la fase ${step.seq} ${step.code} (${step.name})`).join(', ')}.`),
      })),
    )
  }
  return ok('WORK_CENTRES', `Every step of the routing has an active work centre on site ${siteCode}.`)
}

export function bomCheck(revision: Pick<RevisionFacts, 'revision'> | null, gaps: readonly BomGap[]): ReleaseCheck {
  if (!revision) return blocked('BOM', 'No version is chosen, so no BOM to plan the materials from.')
  if (gaps.length > 0) {
    return blocked(
      'BOM',
      `Version ${revision.revision}'s BOM does not cover ${gaps.length} cell line(s): a size or colourway added after its release needs a new version.`,
      gaps.map((gap) => ({ path: `cells/${gap.cellId}/bom/${gap.bomLineId}`, message: gap.message })),
    )
  }
  return ok('BOM', `Version ${revision.revision}'s BOM covers every cell.`)
}

export function cellsCheck(cells: readonly { readonly id: string; readonly label: string; readonly inRange: boolean }[]): ReleaseCheck {
  if (cells.length === 0) return blocked('CELLS', 'The work order has no cells: add sizes from its order lines.')
  const outside = cells.filter((cell) => !cell.inRange)
  if (outside.length > 0) {
    return blocked(
      'CELLS',
      `${outside.map((cell) => cell.label).join(', ')} ${outside.length === 1 ? 'is' : 'are'} no longer in the style's size range.`,
      outside.map((cell) => ({ path: `cells/${cell.id}/size`, ...inWords(`${cell.label}: the size is not in the style's size range.`, `${cell.label}: la taglia non è nella gamma taglie del modello.`) })),
    )
  }
  return ok('CELLS', `${cells.length} cell(s) to make.`)
}

// ---- material availability ------------------------------------------------------------------------------------------

/** One material in one colour: what the work order needs and what the site has for it (base unit, decimal text). */
export interface MaterialFacts {
  readonly itemId: string
  readonly itemColourId: string | null
  /** "Leather BLK". */
  readonly label: string
  readonly baseUom: string
  /** Planned for this work order. */
  readonly planned: string
  /** Already issued to it, net of returns (0 for a draft). */
  readonly issued: string
  /** Usable on hand at the site. */
  readonly usable: string
  /** Still to issue to the site's other released work orders. */
  readonly committed: string
  /** On hand at the site but not usable, per reason. */
  readonly held: readonly { readonly reason: UnusableReason; readonly quantity: string }[]
}

export interface MaterialLine extends MaterialFacts {
  /** Planned less issued (never below 0). */
  readonly needed: string
  /** Usable less committed (never below 0). */
  readonly available: string
  /** Needed less available (never below 0). */
  readonly short: string
}

/** Each material with what is needed, available and short. */
export function materialLines(materials: readonly MaterialFacts[]): MaterialLine[] {
  const max0 = (value: ReturnType<typeof decimalOf>) => (value.isNegative() ? decimalOf('0') : value)
  return materials.map((material) => {
    const needed = max0(decimalOf(material.planned).minus(decimalOf(material.issued)))
    const available = max0(decimalOf(material.usable).minus(decimalOf(material.committed)))
    return { ...material, needed: decimalText(needed), available: decimalText(available), short: decimalText(max0(needed.minus(available))) }
  })
}

const isShort = (line: MaterialLine): boolean => decimalOf(line.short).gt(0)

/** The sentence for one short material: the numbers, and the stock that is there but not usable. */
export function shortageMessage(line: MaterialLine): string {
  const held = line.held.filter((entry) => decimalOf(entry.quantity).gt(0))
  const waiting = held.length > 0 ? ` On hand but not usable: ${held.map((entry) => `${withUnit(decimalText(entry.quantity), line.baseUom, 'en')} ${NOT_COUNTED_WORDS[entry.reason]}`).join('; ')}.` : ''
  return (
    `${line.label}: ${withUnit(line.needed, line.baseUom, 'en')} needed, ${line.usable} usable on hand and ${line.committed} promised to other released work orders, ` +
    `so ${withUnit(line.short, line.baseUom, 'en')} short.${waiting}`
  )
}

export function materialCheck(lines: readonly MaterialLine[], override: { readonly reason: string } | null): ReleaseCheck {
  const short = lines.filter(isShort)
  if (short.length === 0) return ok('MATERIAL', lines.length === 0 ? 'The work order plans no material.' : `Usable stock at the site covers every material (${lines.length}).`)
  const problems = short.map((line) => ({ path: `materials/${line.itemId}${line.itemColourId ? `/${line.itemColourId}` : ''}`, message: shortageMessage(line) }))
  const reason = override?.reason.trim() ?? ''
  if (reason !== '') {
    return { code: 'MATERIAL', state: 'OVERRIDDEN', ...inWords(`${short.length} material(s) short, released by the planner's override: ${reason}`, `${short.length === 1 ? 'Manca 1 materiale' : `Mancano ${short.length} materiali`}: rilasciato lo stesso da chi pianifica. Motivo: ${reason}`), problems }
  }
  return blocked('MATERIAL', `${short.length} material(s) short at the site: wait for stock, or release with a planner's override and its reason.`, problems)
}

// ---- batch number ---------------------------------------------------------------------------------------------------

export function batchCheck(hasSeries: boolean): ReleaseCheck {
  return hasSeries
    ? ok('BATCH_NUMBER', 'The batch number is given at the release, from the company\'s batch series, and never changes.')
    : blocked('BATCH_NUMBER', 'The company has no active batch number series: an admin sets one up under Numbering (kind BATCH).')
}

// ---- the checklist --------------------------------------------------------------------------------------------------

export interface ReleaseChecklist {
  readonly checks: readonly ReleaseCheck[]
  readonly releasable: boolean
  /** Every BLOCKED check's problems, as the release's refusal lists them. */
  readonly blockers: readonly Issue[]
}

/** The checks in the order the record shows them; releasable when none is BLOCKED. */
export function releaseChecklist(checks: readonly ReleaseCheck[]): ReleaseChecklist {
  const order = new Map(RELEASE_CHECKS.map((code, index) => [code, index]))
  const sorted = [...checks].sort((a, b) => (order.get(a.code) ?? 0) - (order.get(b.code) ?? 0))
  const blockers = sorted.filter((check) => check.state === 'BLOCKED').flatMap((check) => check.problems)
  return { checks: sorted, releasable: blockers.length === 0, blockers }
}

/** The release's refusal message (409): how many problems, for the work order. */
export function releaseRefusal(number: string, checklist: ReleaseChecklist): string {
  const held = checklist.checks.filter((check) => check.state === 'BLOCKED').map((check) => (check.code === 'REVISION' ? 'version' : check.code.toLowerCase().replace(/_/g, ' ')))
  return `Work order ${number} cannot be released yet: ${checklist.blockers.length} problem(s) to fix first (${held.join(', ')}).`
}
