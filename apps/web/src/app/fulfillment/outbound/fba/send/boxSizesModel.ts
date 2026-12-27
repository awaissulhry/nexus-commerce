/** Cartons › the business's own box sizes (FW-29, board F51): the Box select and its dialog. Pure and tested. */
import { FBA_BOX_RULES } from '@nexus/shared/fba-cartons'
import { BOX_SIZE_NAME_MAX, boxSizeProblem, type BoxSizeFields, type BoxSizeView, type FbaMixedBox } from '@nexus/shared/fba-send'

import { amountError, typedAmount } from '@/lib/typed-money'
import { errorSentence } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'

const num = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { maximumFractionDigits: 1 })
/** "60 × 40 × 40 cm". */
export const boxWords = (box: FbaMixedBox) => `${num(box.lengthCm)} × ${num(box.widthCm)} × ${num(box.heightCm)} cm`

export const BOX_COPY = {
  select: 'Box for the loose units',
  own: 'This draft’s box',
  manage: 'Box sizes…',
  reading: 'Reading the box sizes…',
  readAgain: 'Read the box sizes again',
  title: 'Box sizes',
  sub: 'Your own boxes. A send keeps the size it was given: a change here does not change it.',
  which: 'Box',
  add: 'Add a new box',
  example: 'Our box M',
  save: 'Save and use',
  cancel: 'Cancel',
  keep: 'Keep it',
  remove: 'Delete',
  removeOne: (name: string) => `Delete ${name}`,
  removeAsk: (name: string) => `Delete ${name}?`,
  removeText: 'It leaves the list. Sends that use this size keep it.',
} as const

const DRAFT = 'draft'
const KEYS = ['lengthCm', 'widthCm', 'heightCm', 'emptyKg', 'maxKg'] as const

export const boxOf = (b: FbaMixedBox): FbaMixedBox => ({ lengthCm: b.lengthCm, widthCm: b.widthCm, heightCm: b.heightCm, emptyKg: b.emptyKg, maxKg: b.maxKg })
const same = (a: FbaMixedBox, b: FbaMixedBox) => KEYS.every((k) => a[k] === b[k])

export function readBoxSizes(status: number, body: unknown): { ok: true; sizes: BoxSizeView[] } | { ok: false; message: string } {
  const sizes = status >= 200 && status < 300 && body && typeof body === 'object' ? (body as { sizes?: unknown }).sizes : null
  return Array.isArray(sizes) ? { ok: true, sizes: sizes as BoxSizeView[] } : { ok: false, message: errorSentence(body, status, 'The box sizes could not be read') }
}

/** The size the draft's box is, else 'draft' (typed by hand, or a size changed or deleted since). */
export const chosenBox = (sizes: readonly BoxSizeView[], box: FbaMixedBox): string => sizes.find((x) => same(x, box))?.id ?? DRAFT

/** "Our box M · 55 × 40 × 40 cm"; the draft's own box first when it is none of them (`box` null = the sizes only). */
export function boxOptions(sizes: readonly BoxSizeView[], box: FbaMixedBox | null): Array<{ value: string; label: string }> {
  const own = box && chosenBox(sizes, box) === DRAFT ? [{ value: DRAFT, label: `${BOX_COPY.own} · ${boxWords(box)}` }] : []
  return [...own, ...sizes.map((x) => ({ value: x.id, label: `${x.name} · ${boxWords(x)}` }))]
}

export type BoxSizeForm = Record<'name' | (typeof KEYS)[number], string>

/** The dialog's fields: the size being changed, or a new one that starts from the draft's box. */
export function boxSizeForm(size: BoxSizeView | null, box: FbaMixedBox): BoxSizeForm {
  const from = size ?? box
  return {
    name: size?.name ?? '', lengthCm: String(from.lengthCm), widthCm: String(from.widthCm), heightCm: String(from.heightCm), emptyKg: String(from.emptyKg), maxKg: String(from.maxKg),
  }
}

/** NaN for an empty field, no number, or one that reads two ways ("1.200"). */
const parsed = (t: string) => typedAmount(t) ?? Number.NaN

/** "1.200 can be 1200 or 1,2": both numbers are said; anything else gets the field's own limit. */
const askAgain = (text: string, limit: string): string => amountError(text, limit) ?? limit

/** Each field's problem, and the body when every field is fine. The server checks the same limits. */
export function boxSizeCheck(f: BoxSizeForm): { errors: Partial<Record<keyof BoxSizeForm, string>>; body: BoxSizeFields | null } {
  const errors: Partial<Record<keyof BoxSizeForm, string>> = {}
  const body: BoxSizeFields = {
    name: f.name.trim(), lengthCm: parsed(f.lengthCm), widthCm: parsed(f.widthCm), heightCm: parsed(f.heightCm), emptyKg: parsed(f.emptyKg), maxKg: parsed(f.maxKg),
  }
  if (!body.name) errors.name = 'Give the box a name'
  else if (body.name.length > BOX_SIZE_NAME_MAX) errors.name = `At most ${BOX_SIZE_NAME_MAX} characters`
  for (const key of ['lengthCm', 'widthCm', 'heightCm'] as const) {
    if (!(body[key] > 0 && body[key] <= FBA_BOX_RULES.maxSideCm)) errors[key] = askAgain(f[key], `Above 0, at most ${FBA_BOX_RULES.maxSideCm} cm`)
  }
  if (!(body.emptyKg >= 0 && body.emptyKg < FBA_BOX_RULES.maxKg)) errors.emptyKg = askAgain(f.emptyKg, `0 or more, below ${FBA_BOX_RULES.maxKg} kg`)
  if (!(body.maxKg > 0 && body.maxKg <= FBA_BOX_RULES.maxKg)) errors.maxKg = askAgain(f.maxKg, `Above 0, at most ${FBA_BOX_RULES.maxKg} kg`)
  else if (!errors.emptyKg && body.maxKg <= body.emptyKg) errors.maxKg = 'More than the empty box'
  return Object.keys(errors).length || boxSizeProblem(body) ? { errors, body: null } : { errors, body }
}
