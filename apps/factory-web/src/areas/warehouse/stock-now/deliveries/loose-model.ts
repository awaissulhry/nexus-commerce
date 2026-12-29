import { doorUnits, guessKind, sameName, type DoorKind } from '@nexus/factory-domain/inventory/deliveries/own'
import { hideAreasOf, totalOf, UNPLANNED_LIMITS } from '@nexus/factory-domain/inventory/unplanned/rules'
import type { DoorNote, LooseBody, LooseChoices, LooseItem, NoteBody, Uom } from './api'
import { numberOf, typed, unread, type Phrase } from './model'

/**
 * GOODS WITHOUT AN ORDER, what the window keeps: who brought it, what it is, how much, where it goes. Who and what may be names nobody wrote
 * down yet: they are made in the press. A new thing's kind is guessed from its name and its unit from its kind, both seen and changed. Pure.
 */
export interface LooseLine {
  readonly key: string
  /** One of our materials; null: a new one. */
  readonly item: LooseItem | null
  readonly name: string
  /** A new one: what it is. */
  readonly kind: DoorKind | null
  readonly colourId: string
  readonly quantity: string
  readonly uom: Uom | null
  readonly hides: string
  /** Leather, each hide on its own: their areas as typed; null: only the sum. */
  readonly areas: string | null
  /** Null: its usual place. */
  readonly placeId: string | null
}
/** `openOrders`: orders of theirs that still wait for goods here: then these goods may well be the ones of an order. */
export type LooseSupplier = { readonly id: string | null; readonly name: string; readonly openOrders?: readonly { readonly id: string; readonly number: string }[] }
export interface LooseDraft {
  readonly siteId: string
  readonly choices: LooseChoices | null
  readonly supplier: LooseSupplier | null
  readonly lines: readonly LooseLine[]
  readonly paper: string
  readonly word: string
  /** "It is ours": in stock now. Else it waits aside. */
  readonly keep: boolean
  /** What was written at the door that this window was opened from: used up by the press. */
  readonly note: DoorNote | null
}

const blank = { colourId: '', quantity: '', hides: '', areas: null, placeId: null } as const
export const lineOf = (item: LooseItem, key: string): LooseLine => ({ ...blank, key, item, name: item.name, kind: null, uom: item.baseUom, colourId: item.colours.length === 1 ? item.colours[0]!.id : '' })
export function newLine(name: string, key: string): LooseLine {
  const kind = guessKind(name)
  return { ...blank, key, item: null, name: name.trim().replace(/\s+/g, ' '), kind, uom: kind ? doorUnits(kind)[0]! : null }
}
/** Another answer to "What is it?": the unit stays when the new kind is counted in it too. */
export const withKind = (line: LooseLine, kind: DoorKind): LooseLine => ({ ...line, kind, uom: line.uom && doorUnits(kind).includes(line.uom) ? line.uom : doorUnits(kind)[0]! })

export const isLeather = (line: LooseLine): boolean => (line.item ? line.item.tracking === 'HIDE' : line.kind === 'LEATHER')
/** What may be offered as new: a name that is in nobody's list yet. */
export const isNewName = (q: string, known: readonly { readonly name: string }[]): boolean => q.trim() !== '' && !known.some((entry) => sameName(entry.name, q))

/** Each hide on its own: how many and how much together, or why it can not be read. */
export const areasOf = (line: LooseLine) => (line.areas === null ? null : hideAreasOf(line.areas))
export function amountOf(line: LooseLine): { readonly quantity: string | null; readonly hides: number | null } {
  const each = areasOf(line)
  if (each) return each.problem || each.areas.length === 0 ? { quantity: null, hides: null } : { quantity: totalOf(each.areas), hides: each.areas.length }
  const quantity = numberOf(line.quantity)
  return { quantity: quantity === null || Number(quantity) === 0 ? null : quantity, hides: /^[1-9]\d{0,2}$/.test(line.hides.trim()) ? Number(line.hides) : null }
}

/** The place a line goes to when nobody chooses one. */
export const usualPlace = (line: LooseLine, choices: LooseChoices): string | null => (line.item ? line.item.placeId : (choices.usual.find((entry) => entry.kind === line.kind)?.placeId ?? null))

/** What is chosen beforehand once we know who brought it: "it is ours" only when no order of theirs waits here. */
export const keepFor = (supplier: LooseSupplier | null, mayKeep: boolean): boolean => mayKeep && (supplier?.openOrders ?? []).length === 0

/** A new name this person may not add: then the press writes the words down, and who may is asked. */
export const onlyWords = ({ supplier, lines, choices }: Pick<LooseDraft, 'supplier' | 'lines' | 'choices'>): boolean => choices !== null && ((supplier !== null && supplier.id === null && !choices.may.newSupplier) || (lines.some((line) => line.item === null) && !choices.may.newMaterial))

/** The window as a note at the door fills it: what is ours by now is found again (`found`), the rest are new names. */
export function draftOfNote(note: DoorNote, found: { readonly suppliers: LooseChoices['suppliers']; readonly items: LooseChoices['items'] }, comma: boolean): Pick<LooseDraft, 'siteId' | 'supplier' | 'lines' | 'paper' | 'note'> {
  const supplier = found.suppliers.find((entry) => entry.id === note.supplier.id || sameName(entry.name, note.supplier.name))
  return {
    siteId: note.site.id,
    supplier: supplier ?? { id: null, name: note.supplier.name },
    paper: note.paper ?? '',
    note,
    lines: note.lines.map((line, index): LooseLine => {
      const item = found.items.find((entry) => entry.id === line.itemId || sameName(entry.name, line.name))
      const start = item ? lineOf(item, `n${index}`) : newLine(line.name, `n${index}`)
      const kinded = !item && line.kind ? withKind(start, line.kind) : start
      const units = item ? item.uoms : kinded.kind ? doorUnits(kinded.kind) : []
      return { ...kinded, uom: line.uom && units.includes(line.uom) ? line.uom : kinded.uom, colourId: item?.colours.some((colour) => colour.id === line.itemColourId) ? line.itemColourId! : start.colourId, quantity: typed(line.quantity, comma), hides: line.hides === null ? '' : String(line.hides) }
    }),
  }
}

export const noteBody = (draft: LooseDraft): NoteBody => ({
  siteId: draft.siteId,
  supplierName: draft.supplier!.name,
  supplierId: draft.supplier!.id,
  paper: draft.paper.trim() || null,
  word: draft.word.trim() || null,
  lines: draft.lines.map((line) => {
    const { quantity, hides } = amountOf(line)
    return { name: line.name, itemId: line.item?.id ?? null, itemColourId: line.colourId || null, kind: line.item ? null : line.kind, uom: line.uom, quantity: quantity!, hides: isLeather(line) ? hides : null }
  }),
})

/** Why the press waits, or null. */
export function looseHeld({ supplier, lines }: LooseDraft): Phrase | null {
  if (!supplier) return { key: 'loose.held.who' }
  if (lines.length === 0) return { key: 'loose.held.what' }
  for (const line of lines) {
    const thing = { thing: line.name }
    if (!line.item && (!line.kind || !line.uom)) return { key: 'loose.held.kind', params: thing }
    const { quantity, hides } = amountOf(line)
    if (line.areas !== null && quantity === null) return { key: 'loose.held.areas', params: thing }
    if (quantity === null) return unread(line.quantity, { key: 'came.held.number', params: thing }, line.name)
    if (line.item && line.item.colours.length > 0 && !line.colourId) return { key: 'loose.held.colour', params: thing }
    if (isLeather(line) && hides === null) return { key: 'came.held.hides', params: thing }
  }
  return null
}

export function looseBody(draft: LooseDraft): LooseBody {
  return {
    siteId: draft.siteId,
    ...(draft.supplier!.id ? { supplierId: draft.supplier!.id } : { newSupplier: { name: draft.supplier!.name } }),
    keep: draft.keep,
    supplierDdtNumber: draft.paper.trim() || null,
    note: draft.word.trim() || null,
    ...(draft.note ? { doorNoteId: draft.note.id } : {}),
    lines: draft.lines.map((line) => {
      const { quantity, hides } = amountOf(line)
      const leather = isLeather(line)
      const each = areasOf(line)
      return {
        ...(line.item ? { itemId: line.item.id, itemColourId: line.colourId || null } : { newItem: { name: line.name, kind: line.kind!, uom: line.uom! } }),
        quantity: quantity!,
        uom: line.uom!,
        hideCount: leather ? hides : null,
        ...(draft.keep && each ? { hideAreas: each.areas } : {}),
        ...(draft.keep && line.placeId ? { locationId: line.placeId } : {}),
      }
    }),
  }
}

/** How many hides the window lets one line have, and how many lines. */
export const LOOSE_LIMITS = { lines: UNPLANNED_LIMITS.lines } as const

/** Our words for a refusal, by its path; `name`: the supplier typed. */
export function looseRefusal(paths: readonly string[], name: string): Phrase {
  const state = paths.map((path) => /newSupplier\/(BLOCKED|ARCHIVED|NO_SUPPLIER)$/.exec(path)?.[1]).find(Boolean)
  if (state) return { key: `loose.refused.${state}`, params: { name } }
  const thing = paths.map((path) => /newItem\/(OTHER|ARCHIVED|PRODUCT)$/.exec(path)?.[1]).find(Boolean)
  if (thing) return { key: `loose.refused.thing${thing}` }
  if (paths.includes('body/lines')) return { key: 'loose.refused.tooMany' }
  if (paths.some((path) => path.endsWith('/locationId'))) return { key: 'loose.refused.place' }
  if (paths.some((path) => path.endsWith('/hideCount'))) return { key: 'loose.refused.hides' }
  return { key: 'loose.problem' }
}
