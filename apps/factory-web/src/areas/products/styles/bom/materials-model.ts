import { dimensionOf, UOMS } from '@nexus/factory-domain/product/units/units'
import type { BomLine, BomLineInput, BomView, CostSheetView, LeathersView, MaterialView } from '../api'
import type { BomDepthView, BomStructureView } from './depth/api'
import { costCellOf, decimalInput, defaultCostCell, type Grains } from '../model'

/**
 * owb-pd5 steps 5.1 + 5.2 (design § 5zc "Materials"; prototype mat.js prodMaterialsTab, bomOf, needQ, lineCost, matCostOf,
 * openNeed) — the Materials tab's rules, pure: the top line, the main material, what decides when to order (the longest waits),
 * the lines the customer sends, what an order needs (browser arithmetic, nothing saved), what the open orders need, the step to
 * the next size, which sizes a fill keeps, the cost of a line (cost grain only) and the CE re-check. The views draw these.
 */

// ---- the facts of a line --------------------------------------------------------------------------------------------------------

/**
 * pd3 (owb-pd-server § Shape pd3) gives a BOM line `leadTimeDays` (the material's wait, else its preferred source's) and `isMain`
 * (the main material). Absent (an older answer) → null / false (the tab says "—", never 0 days).
 */
// owb-pd8b: pd3 as landed — the BOM line view (factory-domain bomLineView) carries both, optional.
export const waitOf = (line: BomLine): number | null => line.leadTimeDays ?? null
export const isMainLine = (line: BomLine): boolean => line.isMain === true

/**
 * owb-pd8b (pd3 as landed): the BOM's own refusals (409 at `refusal/<CODE>`) — the main material is never taken out nor unmarked
 * (MAIN_REQUIRED), the same material twice at the same place (SAME_MATERIAL). The Materials tab says them in its own words.
 */
export const BOM_REFUSALS = ['MAIN_REQUIRED', 'SAME_MATERIAL'] as const
export type BomRefusal = (typeof BOM_REFUSALS)[number]

/** The BOM rule the last refused write named (the record's refused paths), or null. */
export function bomRefusalOf(paths: readonly string[] | undefined): BomRefusal | null {
  for (const path of paths ?? []) {
    const code = /^refusal\/([A-Z_]+)$/.exec(path)?.[1]
    const hit = BOM_REFUSALS.find((known) => known === code)
    if (hit) return hit
  }
  return null
}

export interface LineFacts {
  id: string
  seq: number
  code: string
  name: string
  kind: BomLine['item']['kind']
  /** The structure's section (its own, else its material kind's); null: the structure is not read yet. */
  section: string | null
  /** The customer that sends it; null: the factory buys it (or not read yet). */
  sentBy: string | null
  wait: number | null
  main: boolean
}

export function lineFactsOf(bom: Pick<BomView, 'lines'>, structure: Pick<BomStructureView, 'lines'> | null, depth: Pick<BomDepthView, 'lines'> | null): LineFacts[] {
  return [...bom.lines]
    .sort((a, b) => a.seq - b.seq)
    .map((line) => {
      const own = structure?.lines.find((entry) => entry.id === line.id) ?? null
      const deep = depth?.lines.find((entry) => entry.id === line.id) ?? null
      return {
        id: line.id,
        seq: line.seq,
        code: line.item.code,
        name: line.item.name,
        kind: line.item.kind,
        section: own?.section ?? null,
        sentBy: deep?.customerSupplied?.name ?? (own?.customerSuppliedByPartyId ? '' : null),
        wait: waitOf(line),
        main: isMainLine(line),
      }
    })
}

/**
 * The top line: how many lines, the product's leathers, how many the customer sends, the longest wait, and (cost grain) one piece's
 * material cost. owr-s4-14b (look SP-7, ONE truth; prototype mat.js:47 the head reads `p.leathers`, the same list Main material presses):
 * `leathers` = the product's main material by the ONE rule (owr-s4-15b: chosenLeatherNamesOf = the leathers read's `mainMaterial`, the
 * rule the release gate counts) — [] none chosen (the head then says "the leather is not chosen yet", as the card says "No leather is
 * chosen yet"); null: not read, or a product that is not protective (the design's head names a leather only for one, mat.js:47).
 */
export interface MaterialsTop {
  lines: number
  leathers: string[] | null
  customerLines: number
  longestWait: number | null
  cost: string | null
}
export function topLineOf(facts: readonly LineFacts[], cost: string | null, leathers: readonly string[] | null = null): MaterialsTop {
  const main = facts.find((line) => line.main && line.kind === 'LEATHER') ?? null
  const waits = facts.map((line) => line.wait).filter((wait): wait is number => wait !== null)
  return { lines: facts.length, leathers: leathers ? [...leathers] : main ? [main.name] : null, customerLines: facts.filter((line) => line.sentBy !== null).length, longestWait: waits.length ? Math.max(...waits) : null, cost }
}

/** Before the work starts: the longest waits (the first decides when to order); a line without a known wait is left out. */
export const longestWaits = (facts: readonly LineFacts[], count = 3): LineFacts[] => facts.filter((line) => line.wait !== null && line.sentBy === null).sort((a, b) => b.wait! - a.wait! || a.seq - b.seq).slice(0, count)

/** The lines the customer sends (no purchase, no cost). */
export const customerSent = (facts: readonly LineFacts[]): LineFacts[] => facts.filter((line) => line.sentBy !== null)

/** The main material (the leathers the customer can pick hang on it); null: none marked yet. */
export const mainOf = (facts: readonly LineFacts[]): LineFacts | null => facts.find((line) => line.main) ?? null

// ---- what an order needs ----------------------------------------------------------------------------------------------------------

/** A decimal as the screens keep it: at most 4 decimals, no trailing zeros. */
const decimal = (value: number): string => String(Number(value.toFixed(4)))

/** One line's quantity for one piece in a size, before waste (the size's own, else the line's one quantity); null: unknown. */
export function qtyAt(line: Pick<BomLine, 'qty' | 'sizeDependent' | 'bySize'>, size: string | null): number | null {
  const entry = size ? line.bySize.find((row) => row.size === size) : undefined
  const text = entry ? entry.qty : line.sizeDependent ? null : line.qty
  if (text === null || text === undefined) return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

/** The need of a line: quantity for one piece × (1 + waste %) × pieces. Null when the size has no quantity (never a 0). */
export function needOf(line: Pick<BomLine, 'qty' | 'wastagePct' | 'sizeDependent' | 'bySize'>, size: string | null, pieces: number): string | null {
  const qty = qtyAt(line, size)
  if (qty === null || !Number.isFinite(pieces) || pieces < 0) return null
  const waste = Number(line.wastagePct)
  return decimal(qty * (1 + (Number.isFinite(waste) ? waste : 0) / 100) * pieces)
}

export interface NeedRow {
  lineId: string
  code: string
  name: string
  uom: BomLine['uom']
  need: string | null
  /** The customer sends it: the order needs it from them. */
  sentBy: string | null
}

/** What an order of `pieces` in `size` needs, per material (waste included). The customer's lines are said as theirs. */
export function orderNeedOf(bom: Pick<BomView, 'lines'>, facts: readonly LineFacts[], size: string | null, pieces: number): NeedRow[] {
  return [...bom.lines]
    .sort((a, b) => a.seq - b.seq)
    .map((line) => ({ lineId: line.id, code: line.item.code, name: line.item.name, uom: line.uom, need: needOf(line, size, pieces), sentBy: facts.find((fact) => fact.id === line.id)?.sentBy ?? null }))
}

/** What the open orders need: their open pieces at the base size (marked as such by the view: sizes are not split here). */
export const openOrdersNeedOf = (bom: Pick<BomView, 'lines' | 'style'>, facts: readonly LineFacts[], openPieces: number): NeedRow[] => orderNeedOf(bom, facts, bom.style.baseSize, openPieces)

/** Pieces typed for "What an order needs": a whole number from 1 to 100 000, else null (held with words). */
export function piecesOf(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d{1,6}$/.test(trimmed)) return null
  const value = Number(trimmed)
  return value >= 1 && value <= 100_000 ? value : null
}

// ---- more for each size up -------------------------------------------------------------------------------------------------------

/** The step to the next size up of a size-dependent line (the next size's quantity − the base's); null: not size-dependent, or unknown. */
export function stepOf(line: Pick<BomLine, 'sizeDependent' | 'bySize'>, sizes: readonly string[], base: string | null): string | null {
  if (!line.sizeDependent || !base) return null
  const at = sizes.indexOf(base)
  const next = at >= 0 ? sizes[at + 1] : undefined
  if (!next) return null
  const low = qtyAt({ qty: '0', sizeDependent: true, bySize: line.bySize }, base)
  const high = qtyAt({ qty: '0', sizeDependent: true, bySize: line.bySize }, next)
  return low === null || high === null ? null : decimal(high - low)
}

/**
 * The sizes a "more for each size up" fill keeps: every size with a quantity of its own except the base (the fill counts from it).
 * Handed to the DS SizeFill as `overrides`: it keeps them unless the person unticks Keep — a fill never overwrites a typed size.
 */
export const typedSizesOf = (line: Pick<BomLine, 'sizes'>, base: string | null): string[] => line.sizes.filter((entry) => entry.size !== base && entry.qty !== '').map((entry) => entry.size)

// ---- cost (cost grain only) -----------------------------------------------------------------------------------------------------

/**
 * The material cost of one piece and of each line, at the cost sheet's default cell (the base size of the first colourway). Null
 * without the cost grain (the API drops the figures anyway) or without a read sheet: the view then shows no amount at all.
 */
export function costsOf(sheet: CostSheetView | null, grains: Pick<Grains, 'cost'>): { currency: string; piece: string | null; byLine: Record<string, string | null> } | null {
  if (!grains.cost || !sheet) return null
  const cell = costCellOf(sheet, defaultCostCell(sheet))
  if (!cell) return null
  const byLine: Record<string, string | null> = {}
  for (const line of cell.material.lines) byLine[line.lineId] = line.amount ?? null
  return { currency: sheet.currency, piece: cell.material.amount ?? null, byLine }
}

// ---- 5.2: the CE re-check ---------------------------------------------------------------------------------------------------------

/**
 * THE MARK (owr-buildc-ce, the lead's point 4: ONE "CE part" rule = certificate coverage): a certificate covers the line's material as a
 * part — the server's `certifiedPart` (factory-api compliance/certificates certifiedItemIds: an ACTIVE item coverage whose certificate
 * is neither DRAFT nor WITHDRAWN), the same rule as the tech pack's "Parts of the certificate". It draws "· CE part" (the Materials table,
 * the tech pack's Materials part) and nothing else. Absent (an older answer) → no mark, never a guess.
 */
export const isCertifiedPart = (line: { readonly certifiedPart?: boolean | undefined }): boolean => line.certifiedPart === true

/**
 * THE WARNING'S RULE (owr-buildc-ce, the lead's decision 2 B — kept on purpose, NOT the mark): a line the CE certificate rests on — a
 * protection line (its section or its material kind) or the CE label line — whether or not a certificate covers it yet. Only
 * `ceRecheckOf` ("CE: check the certificate again") reads it: a protection line that is not covered, or a CE label, is exactly when the
 * certificate must be checked again, so a PPE warning is never lost (law, safety). Never use it for the mark (isCertifiedPart).
 */
export function restsOnCertificate(line: { readonly item: { readonly kind: string; readonly code: string; readonly name: string } }, section: string | null): boolean {
  if (section === 'PROTECTION' || line.item.kind === 'PROTECTOR') return true
  return line.item.kind === 'LABEL' && /\bCE\b/i.test(`${line.item.code} ${line.item.name}`)
}

export interface CeRecheck {
  /** Protection or CE label materials of the released revision the draft no longer has (owr-s5-f5: key `out:<material id>`). */
  takenOut: Array<{ key: string; code: string; name: string }>
  /** Protection or CE label lines of the draft the customer sends (owr-s5-f5: key `cust:<line id>`). */
  customerSends: Array<{ key: string; code: string; name: string; sentBy: string }>
}

/**
 * "CE: check the certificate again" (design § 5zc): the draft takes a protection or CE label material out against the released
 * revision, or sets one to "the customer sends it". Null: nothing to check (or no draft, or nothing released to compare with for
 * the first case). owr-buildc-ce (decision 2 B): on the broad rule `restsOnCertificate`, never the mark's — an uncovered protector
 * still warns.
 */
export function ceRecheckOf(draft: Pick<BomView, 'lines'>, facts: readonly LineFacts[], released: Pick<BomView, 'lines'> | null): CeRecheck | null {
  const sectionOf = (id: string) => facts.find((fact) => fact.id === id)?.section ?? null
  const kept = new Set(draft.lines.map((line) => line.item.id))
  const takenOut = (released?.lines ?? []).filter((line) => restsOnCertificate(line, null) && !kept.has(line.item.id)).map((line) => ({ key: `out:${line.item.id}`, code: line.item.code, name: line.item.name }))
  const customerSends = draft.lines.flatMap((line) => {
    const sentBy = facts.find((fact) => fact.id === line.id)?.sentBy ?? null
    return sentBy !== null && restsOnCertificate(line, sectionOf(line.id)) ? [{ key: `cust:${line.id}`, code: line.item.code, name: line.item.name, sentBy }] : []
  })
  return takenOut.length || customerSends.length ? { takenOut, customerSends } : null
}

/**
 * owr-s5-f5 (PRODUCTS row 8; prototype mat.js:47-48 + :75 `prodCeOk`): the marks of a re-check — what "It is checked" sends — and
 * whether the flag shows: a mark nobody checked yet (the BOM's `ceChecked`: the newest check's marks; null: never checked). A mark
 * checked once stays checked; a new one (another line taken out, another line the customer sends) shows the flag again.
 */
export const ceMarksOf = (ce: CeRecheck): string[] => [...ce.takenOut.map((line) => line.key), ...ce.customerSends.map((line) => line.key)]
export function ceMarkShown(ce: CeRecheck | null, checked: readonly string[] | null | undefined): boolean {
  if (!ce) return false
  const done = new Set(checked ?? [])
  return ceMarksOf(ce).some((mark) => !done.has(mark))
}

// ---- owb-pd-lm15 (look match A6, prototype mat.js prodMaterialsTab "Material list"): the fields typed in the list ------------------

/**
 * A field typed in a line of the material list, as the write it makes: a change of the line's fields (`input`), the quantities of
 * every size (`sizes`, a size-dependent line), why not (`problem`, a key of `products-bom-depth` with its words), or null (nothing
 * changed). For one piece is the quantity at the base size; Each size up writes every size = base + step × its place from the base
 * (a size of 0 or less is refused by name); a step of 0 makes the line one quantity again.
 */
export type LineWrite = { input: BomLineInput } | { sizes: Array<{ size: string; qty: string }> } | { problem: string; params?: Record<string, string | number> } | null

const LIMITS = { qty: 9999, step: 999, waste: 60 } as const

/** Every size of the range from the base quantity and the step; the first size that would be 0 or less refuses it. */
export function sizesFrom(sizes: readonly string[], base: string, baseQty: number, step: number): { sizes: Array<{ size: string; qty: string }> } | { refused: string } {
  const at = sizes.indexOf(base)
  const rows = sizes.map((size, index) => ({ size, qty: baseQty + step * (index - at) }))
  const low = rows.find((row) => row.qty <= 0)
  return low ? { refused: low.size } : { sizes: rows.map((row) => ({ size: row.size, qty: decimal(row.qty) })) }
}

/** For one piece typed: one quantity, or (size-dependent) the base size's with the line's step kept. */
export function onePieceWrite(line: Pick<BomLine, 'qty' | 'sizeDependent' | 'bySize'>, sizes: readonly string[], base: string | null, typed: string): LineWrite {
  const value = decimalInput(typed, 4)
  if (value === undefined || value === null || Number(value) <= 0 || Number(value) > LIMITS.qty) return { problem: 'mat.list.problem.qty', params: { max: LIMITS.qty } }
  if (!line.sizeDependent) return Number(line.qty) === Number(value) ? null : { input: { qty: value } }
  if (!base || !sizes.includes(base)) return { problem: 'mat.list.problem.noBase' }
  if (qtyAt(line, base) === Number(value)) return null
  const step = Number(stepOf(line, sizes, base) ?? '0')
  const plan = sizesFrom(sizes, base, Number(value), step)
  return 'refused' in plan ? { problem: 'mat.list.problem.belowZero', params: { size: plan.refused } } : { sizes: plan.sizes }
}

/** Each size up typed: every size from the base quantity; 0 makes a size-dependent line one quantity again. */
export function stepWrite(line: Pick<BomLine, 'qty' | 'sizeDependent' | 'bySize'>, sizes: readonly string[], base: string | null, typed: string): LineWrite {
  const value = decimalInput(typed, 4)
  if (value === undefined || value === null || Number(value) > LIMITS.step) return { problem: 'mat.list.problem.step', params: { max: LIMITS.step } }
  if (!base || !sizes.includes(base)) return { problem: 'mat.list.problem.noBase' }
  const baseQty = qtyAt(line, base)
  if (baseQty === null) return { problem: 'mat.list.problem.qtyFirst' }
  const step = Number(value)
  const now = line.sizeDependent ? Number(stepOf(line, sizes, base) ?? 'NaN') : 0
  if (step === now) return null
  if (step === 0) return { input: { sizeDependent: false, qty: decimal(baseQty) } }
  const plan = sizesFrom(sizes, base, baseQty, step)
  if ('refused' in plan) return { problem: 'mat.list.problem.belowZero', params: { size: plan.refused } }
  return line.sizeDependent ? { sizes: plan.sizes } : { input: { sizeDependent: true, sizes: plan.sizes } }
}

/** Waste % typed: from 0 to 60 (the API's limit). */
export function wasteWrite(line: Pick<BomLine, 'wastagePct'>, typed: string): LineWrite {
  const value = decimalInput(typed, 4)
  if (value === undefined || value === null || Number(value) > LIMITS.waste) return { problem: 'mat.list.problem.waste', params: { max: LIMITS.waste } }
  return Number(line.wastagePct) === Number(value) ? null : { input: { wastagePct: value } }
}

/** The units a line may be typed in: the material's consumption, base and purchase units and those of the base's kind. */
export function unitsFor(material: Pick<MaterialView, 'baseUom' | 'consumptionUom' | 'purchaseUom'>): BomLine['uom'][] {
  const dimension = dimensionOf(material.baseUom)
  return [...new Set([material.consumptionUom, material.baseUom, material.purchaseUom, ...UOMS.filter((uom) => dimensionOf(uom) === dimension)])] as BomLine['uom'][]
}

/** The material a name typed in "Add a material" names among the found ones: "CODE · Name", the code or the name (any case). */
export function typedMaterial<M extends { code: string; name: string }>(text: string, found: readonly M[] | null): M | null {
  const typed = text.trim().toLowerCase()
  if (!typed || !found) return null
  return found.find((row) => `${row.code} · ${row.name}`.toLowerCase() === typed) ?? found.find((row) => row.code.toLowerCase() === typed) ?? found.find((row) => row.name.toLowerCase() === typed) ?? null
}

/** The one material of the found ones that has these words in its code or name; none or more than one: null (the person picks). */
export function onlyMaterial<M extends { code: string; name: string }>(text: string, found: readonly M[] | null): M | null {
  const words = text.trim().toLowerCase()
  if (words.length < 2) return null
  const rows = (found ?? []).filter((row) => `${row.code} · ${row.name}`.toLowerCase().includes(words))
  return rows.length === 1 ? rows[0]! : null
}

/**
 * The leather chip pressed in Main material, as the write it makes: the main line already takes it (nothing); a line of the list
 * takes it (it becomes the main material); the main line is a leather (it takes this leather instead); else a new line with it,
 * marked main (the add window, its quantity typed there).
 */
export type LeatherPick = { kind: 'none' } | { kind: 'mark'; lineId: string } | { kind: 'swap'; lineId: string } | { kind: 'add' }
export function leatherPick(lines: readonly Pick<BomLine, 'id' | 'isMain' | 'item'>[], leatherId: string): LeatherPick {
  const main = lines.find((line) => line.isMain === true) ?? null
  if (main?.item.id === leatherId) return { kind: 'none' }
  const has = lines.find((line) => line.item.id === leatherId)
  if (has) return { kind: 'mark', lineId: has.id }
  if (main && main.item.kind === 'LEATHER') return { kind: 'swap', lineId: main.id }
  return { kind: 'add' }
}

// ---- owr-s4-6 (C9; prototype mat.js:40, 49 "Main material"): the product's leathers --------------------------------------------

/**
 * The leathers the product is made in (the read's materials) — the main line's leather always among them. owr-s4-15b (look round 3 SP-7 d /
 * W80, the ONE rule of factory-domain product/sheet/paper mainMaterialNamesOf, step 3): with no leathers and no main line, the leather lines
 * of the list ARE its leather (pressed, as the head and the gate name them; a press marks that line as the main material).
 */
export function productLeathersOf(view: Pick<LeathersView, 'leathers'>, lines: readonly Pick<BomLine, 'isMain' | 'item'>[]): string[] {
  const main = lines.find((line) => line.isMain === true)
  const ids = view.leathers.flatMap((leather) => (leather.itemId ? [leather.itemId] : []))
  if (main) return main.item.kind === 'LEATHER' && !ids.includes(main.item.id) ? [main.item.id, ...ids] : ids
  if (view.leathers.length > 0) return ids
  return [...new Set(lines.filter((line) => line.item.kind === 'LEATHER').map((line) => line.item.id))]
}

/** The chips: the library's leathers (the read's choices), then any leather of the product the library no longer offers. */
export function leatherChipsOf(view: Pick<LeathersView, 'leathers' | 'choices'>): { readonly itemId: string; readonly name: string }[] {
  const chips = view.choices.map((choice) => ({ itemId: choice.itemId, name: choice.name }))
  for (const leather of view.leathers) if (leather.itemId && !chips.some((chip) => chip.itemId === leather.itemId)) chips.push({ itemId: leather.itemId, name: leather.name })
  return chips
}

/**
 * A leather chip pressed, as the write it makes. No main line that is a leather yet: today's BOM pick (leatherPick: the main line takes
 * it). Else the product's leathers as ONE set: a chip not pressed adds it; a pressed one takes it out; the main line's leather stays
 * (said, nothing sent — the server's MAIN_TAKEN_OUT).
 */
export type LeatherPress = { kind: 'bom'; pick: LeatherPick } | { kind: 'set'; itemIds: string[] } | { kind: 'mainStays' }
export function leatherPress(view: Pick<LeathersView, 'leathers'>, lines: readonly Pick<BomLine, 'id' | 'isMain' | 'item'>[], itemId: string): LeatherPress {
  const main = lines.find((line) => line.isMain === true)
  if (!main || main.item.kind !== 'LEATHER') return { kind: 'bom', pick: leatherPick(lines, itemId) }
  if (itemId === main.item.id) return { kind: 'mainStays' }
  const ids = productLeathersOf(view, lines)
  return ids.includes(itemId) ? { kind: 'set', itemIds: ids.filter((id) => id !== itemId) } : { kind: 'set', itemIds: [...ids, itemId] }
}

/**
 * owr-s4-14b (look SP-7, ONE truth) → owr-s4-15b (look round 3 SP-7 / W80 / C4, ONE rule for the gate, Materials, the Overview, the sheet
 * and the Tech pack): the product's main material by name — the leathers read's `mainMaterial`, the server's ONE rule (factory-domain
 * product/sheet/paper mainMaterialNamesOf: its leathers, else the main line's material, else the leather lines). null: not read (yet).
 */
export function chosenLeatherNamesOf(view: Pick<LeathersView, 'mainMaterial'> | null): string[] | null {
  return view ? [...view.mainMaterial] : null
}

/** "Kangaroo or Cowhide" — leathers said as the design's head says them (prototype mat.js:47 `p.leathers.join(' or ')`), in the page's language. */
export const leathersWord = (names: readonly string[], locale: 'it' | 'en'): string => new Intl.ListFormat(locale === 'it' ? 'it-IT' : 'en-GB', { type: 'disjunction' }).format(names)

/**
 * owr-s4-14b (look SP-7; prototype mat.js:49 `tog` — a chip is disabled only when the person may not edit the draft): why the leather
 * chips are held, or null. No main line that is a leather yet: a press takes today's BOM pick (leatherPress `bom`: mark, swap or add a
 * line), so only the BOM's own right and the draft decide — the leathers read's "why not" (a shared library group, no main line) is for
 * the leathers' own write and never fades the chips then. With a main leather line the press writes the product's leathers: the read's
 * "why not" holds them.
 */
export function leatherChipsHeld(input: { editable: boolean; busy: boolean; mainIsLeather: boolean; readHeld: string | null }): 'frozen' | 'read' | 'busy' | null {
  if (!input.editable) return 'frozen'
  if (input.mainIsLeather && input.readHeld) return 'read'
  return input.busy ? 'busy' : null
}

/**
 * owr-s4-20c (look round 4 SP-7 / W80, C9: JKT-01's leather line said only "Shell" and kept its ×; design mat.js:20 `main: i === 0 &&
 * PROTECTIVE && /leather/`, :40 the sub line, :46 `edit && !r.main` — the main line has no ×): THE main line of the material list, by 15b's
 * ONE main-material rule (factory-domain product/sheet/paper mainMaterialNamesOf, steps 2-3): the line marked main, else the first leather
 * line of the list (in its order). Null: neither.
 */
export function mainLineIdOf(lines: readonly Pick<BomLine, 'id' | 'seq' | 'isMain' | 'item'>[]): string | null {
  const marked = lines.find((line) => line.isMain === true)
  if (marked) return marked.id
  return [...lines].sort((a, b) => a.seq - b.seq).find((line) => line.item.kind === 'LEATHER')?.id ?? null
}

/**
 * owr-s4-20c (look round 4 SP-7 / W80, C9; design mat.js:40 "<part> · the customer picks: " + p.leathers.join(' or '), else "not chosen
 * yet", only on the main line `r.main`): the main line's sub line ALWAYS says what the customer picks — the product's main
 * material by the ONE rule (the leathers read's `mainMaterial`: "Kangaroo or Cowhide", one leather too), "not chosen yet" when none. Moved
 * from owr-s4-6's "only with two leathers or more" (15b open point 4). Null: not read (yet).
 */
export function customerPicksOf(view: Pick<LeathersView, 'mainMaterial'> | null, locale: 'it' | 'en'): { key: 'mat.list.picks'; params: { names: string } } | { key: 'mat.list.picksNone' } | null {
  if (!view) return null
  if (view.mainMaterial.length === 0) return { key: 'mat.list.picksNone' }
  return { key: 'mat.list.picks', params: { names: new Intl.ListFormat(locale === 'it' ? 'it-IT' : 'en-GB', { type: 'disjunction' }).format(view.mainMaterial) } }
}

// ---- owr-s4-6 (C6; prototype mat.js:40-46; lead 68 answer 2): Wait and Cost typed in the row — the MATERIAL's, for every product ----

export const WAIT_MAX = 365
export const COST_MAX = 99999

/** "Wait, days" typed: a whole number from 0 to 365 (empty clears the material's own); null: the same as now (nothing sent). */
export function waitWriteOf(text: string, now: number | null): { days: number | null } | { problem: string } | null {
  const typed = text.trim()
  if (typed === '') return now === null ? null : { days: null }
  if (!/^\d{1,3}$/.test(typed) || Number(typed) > WAIT_MAX) return { problem: 'mat.list.problem.wait' }
  const days = Number(typed)
  return days === now ? null : { days }
}

/**
 * "Cost, one piece" typed (S4 lead answer 3): the material's price per UNIT (its unit shown beside it; "€ x one piece" stays the hint
 * under it — never divided back from the line), 0 to 99999 with at most 4 decimals, through the material's own price write
 * (product.materials.cost + the cost grain; audited). null: the same as now.
 */
export function costWriteOf(text: string, now: string | null): { standardCost: string } | { problem: string } | null {
  const typed = text.trim().replace(',', '.')
  if (typed === '' && now === null) return null
  if (!/^\d{1,5}(?:\.\d{1,4})?$/.test(typed) || Number(typed) > COST_MAX) return { problem: 'mat.list.problem.cost' }
  const normal = typed.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
  return now !== null && Number(now) === Number(normal) ? null : { standardCost: normal }
}
