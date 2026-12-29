import { said } from '../../core/errors'
import type { ItemTracking } from '../../product/materials/rules'
import type { GarmentTracking } from '../serials/rules'
import { stepBefore } from '../../product/routing/parallel'
import {
  countsTotal,
  nextStep,
  operationLabel,
  scannedOperations,
  sewnOperationOf,
  standingKey,
  totalOf,
  type Counts,
  type ScanFact,
  type ScanOperation,
  type ScanRefusal,
  type ScanRefusalCode,
} from '../scans/rules'

/**
 * Checks before a scan counts (B-W2b-46; MES-070, MES-097, MES-098, MES-114; design floor.operation "Checks before it
 * counts", "Scan what you used" and the pop-up "Team leader override"; EN 1621-1/-2 protectors traced per garment), pure.
 * The API (apps/factory-api modules/production/guards, hooked into the scans' report through scans/hooks/guards.ts) reads
 * the facts inside the report's command, under the scans' locks, and writes the record of what it found.
 *
 *   quantity    MES-097: more garments at an operation than the operation before it passed (its standing report's good;
 *               the bundle's garments at the first), or, when a skipped operation is reported late, fewer good than the
 *               operation after it already took. The site's rule (ProductionSettings.quantityGuard): STRICT (the default)
 *               holds the scan for a team leader's override, WARN lets it count and tells the team leader, FREE lets it
 *               count. More than the bundle's own garments is never taken (MORE_THAN_BUNDLE; the database caps it too).
 *   skipped     MES-098: a required (scanned) operation before this one has no standing report for the bundle. The site's
 *               rule (skippedOperationRule): WARN (the default) lets it count and tells the team leader; STRICT holds it
 *               (W1's refusal, not final: the earlier scan may still be in another tablet's queue); FREE lets it count.
 *               The garments the earlier operations passed are then the last reported one's (or the bundle's).
 *               An unplanned operation (B-W2b-82, ../scans/rules) is no required step: it is never skipped, never the
 *               operation "before" another one, and neither check applies at it: it counts up to the bundle's own garments.
 *   parallel    B-W2b-88 (MES-025): operations of one parallel group count as ONE step: no skip finding between siblings
 *               (one is never "before" another); a report after the group is checked against every operation of it (each
 *               one not reported is skipped; what reached it is the lowest good of those reported), and a late report
 *               inside a group against the step after the group.
 *   wrong       MES-070: the bundle's work order is allocated to another line than the station's (WorkOrder.lineId, the
 *               allocation board), and that line has a station of the operation's kind: held for a team leader's
 *               override (no site rule: always STRICT). "Not at this station" (another kind of work), "not next"
 *               (skipped) and "on hold" are W1's OTHER_KIND / NO_OPERATION_HERE, the skipped check above and W2a's
 *               ON_HOLD.
 *   override    a team leader signs on the tablet with their PIN and a reason tile: never on their own scan, only with
 *               the floor right production.scan.override. It lifts the held checks of that one report; the record keeps
 *               what was overridden, by whom and why (one record; never a list of people).
 *   components  MES-114: where a garment is traced per garment (the style's garmentTracking SERIAL), the sewn operation
 *               (the last scanned SEWING or ASSEMBLY one) asks the lots of the cell's PPE components traced by lot (EN
 *               1621 protectors): every garment that goes on from it (good and rework) carries one lot of each. Any
 *               operation may record lots of the cell's lot-traced materials. A wrong item, an unknown lot, a lot not
 *               released or a count that does not cover the garments is refused; no override (PPE traceability).
 *               B-W2b-88: a BOM line may name the routing step that uses it (BomLine.routingSeq): its component is then
 *               asked at THAT operation (not at the sewn one) and may be recorded only there; a line that names no step
 *               keeps the rule above. A scan asks only its own components.
 * Every finding and refusal is in words with ONE fix; none names a person (Statuto dei Lavoratori art. 4).
 */

export const FLOOR_RULE_MODES = ['FREE', 'WARN', 'STRICT'] as const
export type FloorRuleMode = (typeof FLOOR_RULE_MODES)[number]

/** A site's floor checks (ProductionSettings.quantityGuard / skippedOperationRule; B-W2b-12). */
export interface GuardSettings {
  readonly quantityGuard: FloorRuleMode
  readonly skippedOperationRule: FloorRuleMode
}

/** The schema's defaults, also for a site without floor rules. */
export const DEFAULT_GUARD_SETTINGS: GuardSettings = Object.freeze({ quantityGuard: 'STRICT', skippedOperationRule: 'WARN' })

export function guardSettingsOf(row: { readonly quantityGuard: string; readonly skippedOperationRule: string } | null | undefined): GuardSettings {
  if (!row) return DEFAULT_GUARD_SETTINGS
  const mode = (value: string, fallback: FloorRuleMode): FloorRuleMode => ((FLOOR_RULE_MODES as readonly string[]).includes(value) ? (value as FloorRuleMode) : fallback)
  return { quantityGuard: mode(row.quantityGuard, DEFAULT_GUARD_SETTINGS.quantityGuard), skippedOperationRule: mode(row.skippedOperationRule, DEFAULT_GUARD_SETTINGS.skippedOperationRule) }
}

export const GUARD_KINDS = ['QUANTITY', 'SKIPPED_OPERATION', 'WRONG_BUNDLE'] as const
export type GuardKind = (typeof GUARD_KINDS)[number]

/** The refusal codes this module adds to the scans' list (production/scans/rules SCAN_REFUSALS, its B-W2b-46 block). */
export const GUARD_REFUSALS = [
  'WRONG_BUNDLE',
  'COMPONENTS_MISSING',
  'WRONG_COMPONENT',
  'UNKNOWN_LOT',
  'LOT_NOT_RELEASED',
  'COMPONENT_COUNT',
  'OVERRIDE_PIN_WRONG',
  'OVERRIDE_NOT_LEAD',
  'OVERRIDE_SELF',
  'OVERRIDE_NOTE_MISSING',
] as const satisfies readonly ScanRefusalCode[]

/**
 * The refusals of a report a team leader may override on the tablet (the floor's operation screen offers "Team leader
 * override" for these, B-W2b-69): the held checks. W1's codes keep W1's words; WRONG_BUNDLE is new.
 */
export const OVERRIDABLE_REFUSALS = ['PREVIOUS_NOT_REPORTED', 'MORE_THAN_PASSED', 'LESS_THAN_TAKEN', 'WRONG_BUNDLE'] as const satisfies readonly ScanRefusalCode[]

const refusal = (code: ScanRefusalCode, message: string, fix: string, final = true): ScanRefusal => ({ code, message, fix, final })
const garments = (count: number) => `${count} garment${count === 1 ? '' : 's'}`
const OVERRIDE_FIX = 'ask your team leader to override it with their PIN and a reason'
/** W1's fix of a held check, and the override (only where the check holds: STRICT). */
const withOverride = (fix: string, mode: 'WARN' | 'STRICT'): string => (mode === 'STRICT' ? `${fix} A team leader may override it with their PIN and a reason.` : fix)

// ---- what the earlier operations passed -----------------------------------------------------------------------------------------

export interface PassedTo {
  /** The scanned operation right before this one (of a parallel group before it, the last), or null at the first. */
  readonly previous: ScanOperation | null
  /**
   * The nearest earlier scanned step with a standing report, whose good the bundle carries (of a parallel group, its
   * reported operation with the lowest good), or null.
   */
  readonly from: ScanOperation | null
  /** The garments that reached this operation: `from`'s standing good, or the bundle's garments. */
  readonly passed: number
  /** The scanned operations between `from` and this one with no standing report (in that group too), in routing order. */
  readonly skipped: readonly ScanOperation[]
}

/**
 * What reached the operation for the bundle, walking back step by step through the scanned operations to the last
 * reported one (B-W2b-88: a parallel group is one step; its siblings are never before this operation).
 */
export function passedTo(operations: readonly ScanOperation[], operation: Pick<ScanOperation, 'seq' | 'unplanned' | 'parallelGroup'>, bundleQuantity: number, standing: ReadonlyMap<string, ScanFact>, bundleId: string): PassedTo {
  if (operation.unplanned) return { previous: null, from: null, passed: bundleQuantity, skipped: [] }
  const scanned = scannedOperations(operations)
  const skipped: ScanOperation[] = []
  let previous: ScanOperation | null = null
  let cursor: Pick<ScanOperation, 'seq' | 'parallelGroup'> = operation
  for (let step = stepBefore(scanned, cursor); step.length > 0; step = stepBefore(scanned, cursor)) {
    previous ??= step.at(-1)!
    const reported = step.filter((candidate) => standing.has(standingKey(bundleId, candidate.id)))
    if (reported.length > 0) {
      let from = reported[0]!
      for (const candidate of reported) if (standing.get(standingKey(bundleId, candidate.id))!.goodQuantity <= standing.get(standingKey(bundleId, from.id))!.goodQuantity) from = candidate
      const missing = step.filter((candidate) => !reported.includes(candidate))
      return { previous, from, passed: standing.get(standingKey(bundleId, from.id))!.goodQuantity, skipped: [...missing, ...skipped] }
    }
    skipped.unshift(...step)
    cursor = step[0]!
  }
  return { previous, from: null, passed: bundleQuantity, skipped }
}

// ---- the findings ------------------------------------------------------------------------------------------------------------------

export interface GuardLine {
  readonly id: string
  readonly code: string
}

export interface GuardFacts {
  readonly operations: readonly ScanOperation[]
  /** The operation the report is for (W1's reportDecision chose it). */
  readonly operation: ScanOperation
  readonly bundleId: string
  /** The bundle's code and its live garments (bundles/flow: a split parent counts at most its live garments). */
  readonly bundle: { readonly code: string; readonly quantity: number }
  readonly workOrder: { readonly number: string }
  /** The bundle's standing scans as the flow reads them (rework back in it, a child in its parent's place). */
  readonly standing: ReadonlyMap<string, ScanFact>
  readonly counts: Counts
  readonly settings: GuardSettings
  /** The station's line and the work order's (allocated) line, when known; `lineHasKind`: the work order's line has an active station of the operation's kind. */
  readonly lines: { readonly station: { readonly code: string; readonly line: GuardLine | null } | null; readonly workOrder: GuardLine | null; readonly lineHasKind: boolean }
  /**
   * owb-fl2 (the basket's place, factory-domain production/baskets): the basket came INTO this operation by a hand move (its
   * place is this step by a move). Then nothing before it is "skipped" and no earlier report caps it: the bundle's own
   * garments reached it, so the STRICT quantity guard does not hold its next report. Left out: false (as before).
   */
  readonly movedInto?: boolean | undefined
}

export interface GuardFinding {
  readonly kind: GuardKind
  /** STRICT holds the scan for a team leader's override; WARN lets it count and tells the team leader. */
  readonly mode: 'WARN' | 'STRICT'
  readonly refusal: ScanRefusal
  /** The facts for the record: operations by id, garments; never a person. */
  readonly detail: Readonly<Record<string, string | number | readonly string[] | null>>
}

export interface GuardResult {
  readonly passed: PassedTo
  /** What the report may count before the quantity rule: the garments that reached the operation. */
  readonly cap: number
  readonly findings: readonly GuardFinding[]
}

const counted = (mode: FloorRuleMode): mode is 'WARN' | 'STRICT' => mode !== 'FREE'

/** The checks of one report at its operation (after W1's operation, kind, already-reported and bundle-size checks). */
export function guardFindings(facts: GuardFacts): GuardResult {
  const passed: PassedTo = facts.movedInto === true ? { previous: null, from: null, passed: facts.bundle.quantity, skipped: [] } : passedTo(facts.operations, facts.operation, facts.bundle.quantity, facts.standing, facts.bundleId)
  const total = countsTotal(facts.counts)
  const findings: GuardFinding[] = []
  const { quantityGuard, skippedOperationRule } = facts.settings

  const { station, workOrder: woLine } = facts.lines
  if (station?.line && woLine && station.line.id !== woLine.id && facts.lines.lineHasKind) {
    findings.push({
      kind: 'WRONG_BUNDLE',
      mode: 'STRICT',
      refusal: refusal('WRONG_BUNDLE', `Bundle ${facts.bundle.code} is for line ${woLine.code} (work order ${facts.workOrder.number}); ${station.code} is on line ${station.line.code}.`, `Take it to line ${woLine.code}, or ${OVERRIDE_FIX}.`),
      detail: { bundleLineId: woLine.id, stationLineId: station.line.id },
    })
  }

  if (passed.skipped.length > 0 && counted(skippedOperationRule)) {
    const [first] = passed.skipped
    const last = passed.skipped.at(-1)!
    // One skipped operation: W1's words (PREVIOUS_NOT_REPORTED); several: all of them.
    const message =
      passed.skipped.length === 1
        ? `${operationLabel(last)} has not passed bundle ${facts.bundle.code} yet.`
        : `${passed.skipped.map(operationLabel).join(', ')} have not passed bundle ${facts.bundle.code} yet.`
    findings.push({
      kind: 'SKIPPED_OPERATION',
      mode: skippedOperationRule,
      refusal: refusal('PREVIOUS_NOT_REPORTED', message, withOverride(`Report it at Op ${first!.seq} first; if it waits in another tablet's queue, this one is sent again by itself.`, skippedOperationRule), false),
      detail: { skippedOperationIds: passed.skipped.map((operation) => operation.id), fromOperationId: passed.from?.id ?? null },
    })
  }

  if (passed.from && total > passed.passed && counted(quantityGuard)) {
    findings.push({
      kind: 'QUANTITY',
      mode: quantityGuard,
      // W1's words (MORE_THAN_PASSED): the operation that passed them and the count.
      refusal: refusal('MORE_THAN_PASSED', said(`${operationLabel(passed.from)} passed ${garments(passed.passed)} of bundle ${facts.bundle.code}; ${total} reported here.`, `${operationLabel(passed.from)} ha passato ${passed.passed} ${passed.passed === 1 ? 'capo' : 'capi'} del cesto ${facts.bundle.code}; qui ne sono registrati ${total}.`), withOverride(`Count again: at most ${passed.passed}, or ask a correction of Op ${passed.from.seq} first.`, quantityGuard)),
      detail: { fromOperationId: passed.from.id, passed: passed.passed, reported: total },
    })
  }

  // B-W2b-88: of a parallel group after it, the operation that took the most.
  let next: ScanOperation | null = null
  let took = 0
  for (const candidate of nextStep(facts.operations, facts.operation.id)) {
    const taken = facts.standing.get(standingKey(facts.bundleId, candidate.id))
    if (taken && totalOf(taken) > took) {
      next = candidate
      took = totalOf(taken)
    }
  }
  if (next && facts.counts.good < took && counted(quantityGuard)) {
    findings.push({
      kind: 'QUANTITY',
      mode: quantityGuard,
      refusal: refusal('LESS_THAN_TAKEN', `${operationLabel(next)} took ${garments(took)} of bundle ${facts.bundle.code} already; ${facts.counts.good} good here is fewer.`, `Count again (at least ${took} good), or ${OVERRIDE_FIX}.`),
      detail: { nextOperationId: next.id, taken: took, good: facts.counts.good },
    })
  }

  return { passed, cap: passed.passed, findings }
}

/** The order in which held checks are named (the refusal's code is the first one's). */
const HOLD_ORDER: readonly ScanRefusalCode[] = ['WRONG_BUNDLE', 'PREVIOUS_NOT_REPORTED', 'MORE_THAN_PASSED', 'LESS_THAN_TAKEN']

/**
 * The refusal that holds the report, or null: the STRICT findings. One: its own words (W1's for W1's codes). Several:
 * every one's words and the override as the fix; final unless every one may pass by itself.
 */
export function heldBy(findings: readonly GuardFinding[]): ScanRefusal | null {
  const strict = findings.filter((finding) => finding.mode === 'STRICT').sort((a, b) => HOLD_ORDER.indexOf(a.refusal.code) - HOLD_ORDER.indexOf(b.refusal.code))
  if (strict.length === 0) return null
  if (strict.length === 1) return strict[0]!.refusal
  return refusal(
    strict[0]!.refusal.code,
    strict.map((finding) => finding.refusal.message).join(' '),
    said(`Ask your team leader to override them with their PIN and a reason, or fix each first.`, 'Chiedi al capo squadra di passarli con il suo PIN e un motivo, o prima sistemali uno per uno.'),
    strict.some((finding) => finding.refusal.final),
  )
}

/** The findings a report records: WARN ones always; STRICT ones only when a team leader overrode them. */
export const kindsOf = (findings: readonly GuardFinding[]): GuardKind[] => [...new Set(findings.map((finding) => finding.kind))].sort()

// ---- the team leader's override ------------------------------------------------------------------------------------------------------

export const OVERRIDE_REASON_CODES = ['COUNTED_AGAIN', 'EARLIER_LATE', 'COVERING_LINE', 'BACK_FROM_REWORK', 'OTHER'] as const
export type OverrideReasonCode = (typeof OVERRIDE_REASON_CODES)[number]

export interface OverrideReason {
  readonly code: OverrideReasonCode
  /** owr-b-64: `ur` — the floor's Urdu (the office reads English and Italian). */
  readonly label: { readonly it: string; readonly en: string; readonly ur: string }
  /** The team leader writes why (a few words) with this tile. */
  readonly needsNote: boolean
}

/**
 * The reason tiles of an override (design operation.override: "a reason tile, then the team leader's PinPad"). A fixed
 * list: the reason lists (reasons.prisma ReasonList) have no OVERRIDE list yet (a schema need, named in the step notes).
 */
export const OVERRIDE_REASONS: readonly OverrideReason[] = Object.freeze([
  { code: 'COUNTED_AGAIN', label: { it: 'Ricontati: i pezzi ci sono', en: 'Counted again: the pieces are here', ur: 'دوبارہ گنے: ٹکڑے یہاں ہیں' }, needsNote: false },
  { code: 'EARLIER_LATE', label: { it: "L'operazione prima si registra dopo", en: 'The earlier operation is recorded later', ur: 'پچھلا کام بعد میں درج ہوگا' }, needsNote: false },
  { code: 'COVERING_LINE', label: { it: "Aiuto un'altra linea", en: 'Helping another line', ur: 'دوسری لائن کی مدد' }, needsNote: false },
  { code: 'BACK_FROM_REWORK', label: { it: 'Pezzi tornati dalla ripresa', en: 'Pieces back from rework', ur: 'ٹکڑے دوبارہ کام سے واپس آئے' }, needsNote: false },
  { code: 'OTHER', label: { it: 'Altro (scrivi perché)', en: 'Other (say why)', ur: 'کچھ اور (وجہ لکھیں)' }, needsNote: true },
])
/** owr-b-64: a tile's words in the person's language (it, ur; else English). */
export const overrideReasonLabel = (reason: { readonly label: { readonly it: string; readonly en: string; readonly ur?: string } }, locale: string): string =>
  locale === 'it' ? reason.label.it : locale === 'ur' ? (reason.label.ur ?? reason.label.en) : reason.label.en

/** The words of an override's reason for the record: the tile's English words, and the note when there is one. */
export function overrideReasonText(code: OverrideReasonCode, note: string | null): string {
  const tile = OVERRIDE_REASONS.find((reason) => reason.code === code)!
  return note ? `${tile.label.en}: ${note}` : tile.label.en
}

export const overridePinWrong = (): ScanRefusal =>
  refusal('OVERRIDE_PIN_WRONG', "The team leader's badge or PIN is wrong, or they are locked for a few minutes after too many wrong PINs.", 'The team leader tries again, or another team leader signs.', false)

/** Why a team leader's override is refused (the PIN is checked first, by the API), or null. */
export function overrideRefusal(facts: { readonly leadId: string; readonly operatorId: string; readonly mayOverride: boolean; readonly reasonCode: OverrideReasonCode; readonly note: string | null }): ScanRefusal | null {
  if (facts.leadId === facts.operatorId) return refusal('OVERRIDE_SELF', 'A team leader never overrides a check of their own scan (four eyes).', 'Ask another team leader to sign.')
  if (!facts.mayOverride) return refusal('OVERRIDE_NOT_LEAD', 'This person may not override floor checks.', 'Ask a team leader of this site to sign.')
  const tile = OVERRIDE_REASONS.find((reason) => reason.code === facts.reasonCode)
  if (tile?.needsNote && !facts.note) return refusal('OVERRIDE_NOTE_MISSING', 'With "Other" the team leader says why in a few words.', 'Write why, then sign again.')
  return null
}

// ---- components and lots at the operation ----------------------------------------------------------------------------------------------

/**
 * B-W2b-88: where the cell's BOM lines of a material are used, seen from the operation of the report: `here` (a line
 * names this operation's routing step), `untied` (a line names no step), `elsewhere` (the operations other lines name).
 */
export interface ComponentUse {
  readonly here: boolean
  readonly untied: boolean
  readonly elsewhere: readonly Pick<ScanOperation, 'seq' | 'name'>[]
}

/** Every line of the material names no step: the rule before B-W2b-88. */
export const UNTIED_USE: ComponentUse = Object.freeze({ here: false, untied: true, elsewhere: Object.freeze([]) })

/** A planned material of the bundle's cell (WorkOrderMaterial → Item). */
export interface ComponentMaterial {
  readonly itemId: string
  readonly code: string
  readonly name: string
  readonly tracking: ItemTracking
  /** A component that is part of the protection (Item.isPpeComponent, or an EN 1621 protector by kind). */
  readonly ppe: boolean
  /** B-W2b-88: where its BOM lines are used, from the report's operation; left out: no line names a step. */
  readonly use?: ComponentUse | undefined
}

/** B-W2b-88: a lot of it may be recorded at the report's operation (a line of it names this operation, or no step). */
export const usableHere = (material: Pick<ComponentMaterial, 'use'>): boolean => {
  const use = material.use ?? UNTIED_USE
  return use.here || use.untied
}

/** A lot the operator scanned for some of the garments, as the database has it (null: no lot of that code at the site). */
export interface ScannedLot {
  readonly code: string
  readonly garments: number
  readonly lot: { readonly id: string; readonly code: string; readonly itemId: string; readonly qualityStatus: string } | null
}

export interface TracedComponent {
  readonly itemId: string
  readonly itemCode: string
  readonly lotId: string
  readonly lotCode: string
  readonly garments: number
}

/**
 * The components the operation asks to scan, for a style traced per garment: the cell's PPE components traced by lot whose
 * BOM line names this operation (B-W2b-88), and at the sewn operation those whose line names no step.
 */
export function componentsAsked(facts: { readonly operations: readonly ScanOperation[]; readonly operation: Pick<ScanOperation, 'id'>; readonly garmentTracking: GarmentTracking; readonly materials: readonly ComponentMaterial[] }): ComponentMaterial[] {
  if (facts.garmentTracking !== 'SERIAL') return []
  const sewn = sewnOperationOf(facts.operations)?.id === facts.operation.id
  return facts.materials
    .filter((material) => {
      if (!material.ppe || material.tracking !== 'LOT') return false
      const use = material.use ?? UNTIED_USE
      return use.here || (use.untied && sewn)
    })
    .sort((a, b) => a.code.localeCompare(b.code))
}

/** The garments that go on from a report (they carry the components on): good and rework. */
export const garmentsGoingOn = (counts: Counts): number => counts.good + counts.rework

/** Whether the scanned lots trace the garments that go on from the operation; the traced lines, or the refusal. */
export function componentDecision(facts: {
  readonly asked: readonly ComponentMaterial[]
  readonly materials: readonly ComponentMaterial[]
  readonly scanned: readonly ScannedLot[]
  readonly garments: number
  readonly operation: Pick<ScanOperation, 'seq' | 'name'>
}): { readonly ok: true; readonly lines: TracedComponent[] } | { readonly ok: false; readonly refusal: ScanRefusal } {
  const merged = new Map<string, ScannedLot>()
  for (const entry of facts.scanned) {
    const key = entry.code.trim().toUpperCase()
    merged.set(key, { ...entry, code: key, garments: (merged.get(key)?.garments ?? 0) + entry.garments })
  }
  const lines: TracedComponent[] = []
  for (const entry of merged.values()) {
    if (!entry.lot) return { ok: false, refusal: refusal('UNKNOWN_LOT', `${entry.code} is not a lot of this site.`, "Scan the lot's label again, or ask your team leader.") }
    const material = facts.materials.find((candidate) => candidate.itemId === entry.lot!.itemId && candidate.tracking === 'LOT')
    if (!material) return { ok: false, refusal: refusal('WRONG_COMPONENT', `Lot ${entry.lot.code} is not a material of this garment traced by lot.`, 'Take it away and scan the lot of the component in your hand.') }
    if (!usableHere(material)) {
      // B-W2b-88: the BOM ties every line of it to other operations: its lots are scanned there.
      const at = (material.use?.elsewhere ?? []).map(operationLabel).join(', ')
      return { ok: false, refusal: refusal('WRONG_COMPONENT', `Lot ${entry.lot.code} is ${material.code} ${material.name}, used at ${at || 'another operation'}, not at Op ${facts.operation.seq} ${facts.operation.name}.`, `Scan it at ${at || 'that operation'}.`) }
    }
    if (entry.lot.qualityStatus !== 'RELEASED') {
      const state = entry.lot.qualityStatus === 'QUARANTINE' ? 'in quarantine' : entry.lot.qualityStatus.toLowerCase()
      return { ok: false, refusal: refusal('LOT_NOT_RELEASED', `Lot ${entry.lot.code} is ${state}: only a released lot goes into a garment.`, 'Use a released lot, or ask quality to release this one; the queue sends it again.', false) }
    }
    lines.push({ itemId: material.itemId, itemCode: material.code, lotId: entry.lot.id, lotCode: entry.lot.code, garments: entry.garments })
  }
  const itemIds = [...new Set([...facts.asked.map((material) => material.itemId), ...lines.map((line) => line.itemId)])]
  for (const itemId of itemIds) {
    const material = facts.materials.find((candidate) => candidate.itemId === itemId)!
    const covered = lines.filter((line) => line.itemId === itemId).reduce((sum, line) => sum + line.garments, 0)
    if (covered === 0 && facts.garments > 0) {
      return { ok: false, refusal: refusal('COMPONENTS_MISSING', `Op ${facts.operation.seq} ${facts.operation.name} traces ${material.code} ${material.name} per garment: no lot of it is scanned.`, `Scan the lot of ${material.code} for the ${garments(facts.garments)}.`) }
    }
    if (covered !== facts.garments) {
      return {
        ok: false,
        refusal: refusal(
          'COMPONENT_COUNT',
          facts.garments === 0 ? `No garment goes on from Op ${facts.operation.seq}: no lot of ${material.code} is traced.` : `The lots of ${material.code} cover ${garments(covered)}; ${garments(facts.garments)} go on from Op ${facts.operation.seq}.`,
          facts.garments === 0 ? 'Remove the lots.' : `Give each lot its garments, ${facts.garments} together.`,
        ),
      }
    }
  }
  lines.sort((a, b) => a.itemCode.localeCompare(b.itemCode) || a.lotCode.localeCompare(b.lotCode))
  return { ok: true, lines }
}
