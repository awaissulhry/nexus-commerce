import { SIZE_CODE } from '@nexus/factory-domain/product/sizes/rules'
import type { ColourLibraryRow } from '../colours/model'
import type { GroupView } from '../options/api'
import type { ProductType } from '../settings/api'
import type { ScaleRow, SizeView } from '../sizes/api'
import type { PpeValue } from '../styles/forms'

/** Product set-up, pure: what one page shows of the four short lists behind a product, and what its small windows send. */
export const SETUP_NS = 'products-set-up'

/** What stands open: one thing of one list, or a new one (`null`). */
export type Form =
  | { readonly kind: 'SIZE'; readonly scale: ScaleRow; readonly size: SizeView; readonly label: string }
  | { readonly kind: 'LIST'; readonly scale: ScaleRow | null; readonly name: string; readonly sizes: string }
  | { readonly kind: 'COLOUR'; readonly colour: ColourLibraryRow | null; readonly name: string; readonly hex: string }
  | { readonly kind: 'CHOICE'; readonly group: GroupView | null; readonly name: string; readonly answers: string; readonly typed: boolean }
  | { readonly kind: 'ANSWER'; readonly group: GroupView; readonly value: GroupView['values'][number]; readonly name: string }
  | { readonly kind: 'KIND'; readonly type: ProductType | null; readonly name: string; readonly base: ProductType['productType']; readonly scaleId: string | null; readonly routeId: string | null; readonly ppe: PpeValue }

/** A code nobody has to type: the name in capitals; taken already: with the next number. */
export function codeOf(name: string, taken: readonly string[]): string {
  const plain = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '') || 'NEW'
  const used = new Set(taken.map((code) => code.toUpperCase()))
  if (!used.has(plain)) return plain
  let number = 2
  while (used.has(`${plain}-${number}`)) number += 1
  return `${plain}-${number}`
}

/** Sizes as somebody types them ("46, 48 50"), from small to large, each once. */
export const sizesOf = (typed: string): string[] => [...new Set(typed.toUpperCase().split(/[\s,;]+/).filter(Boolean))]
export const wrongSizes = (typed: string): string[] => sizesOf(typed).filter((code) => !SIZE_CODE.test(code))

/** Answers as somebody types them: one between two commas, each once. */
export function answersOf(typed: string): string[] {
  const seen = new Set<string>()
  return typed
    .split(/[,;\n]+/)
    .map((one) => one.trim())
    .filter((one) => one !== '' && !seen.has(one.toLowerCase()) && seen.add(one.toLowerCase()) !== undefined)
}

export const hexOf = (typed: string): string | null => {
  const plain = typed.trim().replace(/^#/, '').toUpperCase()
  return /^[0-9A-F]{6}$/.test(plain) ? `#${plain}` : null
}

/** Why the window's one button waits: a key of the page's words; null: it goes. */
export function heldOf(form: Form): string | null {
  if (form.kind === 'SIZE') return null
  if (form.name.trim() === '') return 'held.name'
  if (form.kind === 'LIST' && !form.scale) return sizesOf(form.sizes).length === 0 ? 'held.sizes' : wrongSizes(form.sizes).length > 0 ? 'held.wrongSize' : null
  if (form.kind === 'COLOUR') return hexOf(form.hex) === null ? 'held.hex' : null
  if (form.kind === 'CHOICE' && !form.group && !form.typed) return answersOf(form.answers).length === 0 ? 'held.answers' : null
  if (form.kind === 'KIND' && (form.ppe.ppeCategory === 'CATEGORY_II' || form.ppe.ppeCategory === 'CATEGORY_III') && !form.ppe.ppeStandard) return 'held.standard'
  return null
}

/** The class a kind gives to a new product, as its row says it: null: none written. */
export const classOf = (type: ProductType): { readonly key: string; readonly params?: Readonly<Record<string, string>> } | null => {
  const category = type.effective.defaults.defaultPpeCategory.value
  const level = type.effective.defaults.defaultPpeClass.value
  if (category === null) return null
  if (category === 'NOT_PPE') return { key: 'kind.plain' }
  return level ? { key: 'kind.protectiveClass', params: { level } } : { key: 'kind.protective' }
}

/** A kind as its window opens: what its products really take, also what comes from the kind above it. `null`: a new one. */
export function kindForm(type: ProductType | null): Extract<Form, { kind: 'KIND' }> {
  const usual = type?.effective.defaults
  return {
    kind: 'KIND',
    type,
    name: type?.name ?? '',
    base: type?.productType ?? 'SUIT',
    scaleId: usual?.defaultSizeScaleId.value ?? null,
    routeId: type?.route?.inUse?.id ?? null,
    // Nobody chose it yet: no answer stands there, and none is sent.
    ppe: { ppeCategory: usual?.defaultPpeCategory.value ?? null, ppeStandard: usual?.defaultPpeStandard.value ?? null, ppeClass: usual?.defaultPpeClass.value ?? null },
  }
}

/** Only what the person changed on a kind: a value that comes from the kind above it is never written on this one by a press that did not touch it. */
export function kindPatch(form: Extract<Form, { kind: 'KIND' }>): { name?: string; defaultSizeScaleId?: string | null; routeTemplateId?: string | null; defaultPpeCategory?: PpeValue['ppeCategory']; defaultPpeStandard?: string | null; defaultPpeClass?: string | null } {
  const was = kindForm(form.type)
  const ppe = form.ppe.ppeCategory !== was.ppe.ppeCategory || form.ppe.ppeStandard !== was.ppe.ppeStandard || form.ppe.ppeClass !== was.ppe.ppeClass
  const isNew = form.type === null
  return {
    ...(isNew || form.name.trim() !== was.name ? { name: form.name.trim() } : {}),
    ...(isNew || form.scaleId !== was.scaleId ? { defaultSizeScaleId: form.scaleId } : {}),
    ...(isNew || form.routeId !== was.routeId ? { routeTemplateId: form.routeId } : {}),
    ...(isNew || ppe ? { defaultPpeCategory: form.ppe.ppeCategory, defaultPpeStandard: form.ppe.ppeStandard, defaultPpeClass: form.ppe.ppeClass } : {}),
  }
}

/** The first ones of a list; the rest behind "n more". */
export const FIRST = Object.freeze({ colours: 12, choices: 4, kinds: 4 })
