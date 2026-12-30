import { inWords, type Issue } from '../../core/errors'
import { parseDecimal } from '../../tax/decimal'
import { parcelMeasureProblems } from '../shipments'
import type { PackagingTypeValues } from './rules'

/**
 * The size of a box that is no box type of the company: a new company has no types yet, and a real box is not always one of the list. The
 * packer types length, width and height once; the next box offers the same size with one tap, and the office is offered to keep it as a box
 * type. Nothing is stored for it: a typed size is what the closed boxes without a type say about themselves.
 */

export interface BoxSize {
  readonly lengthCm: string
  readonly widthCm: string
  readonly heightCm: string
}

/** A size longer than this is a slip of the finger ("4000"). */
export const TYPED_SIZE_MAX_CM = 300
/** The phone offers this many sizes typed before. */
export const TYPED_SIZES_SHOWN = 3

const plain = (value: string): string | null => {
  const number = parseDecimal(value.trim())
  return number === null ? null : String(Number(number.toFixed(2)))
}

/** Why the size cannot be kept: each side above 0, at most 2 decimals, at most 3 metres. */
export function typedSizeProblems(size: BoxSize, at = 'body/size'): Issue[] {
  const problems = parcelMeasureProblems(size, at)
  if (problems.length > 0) return problems
  return (['lengthCm', 'widthCm', 'heightCm'] as const).flatMap((key) => (Number(size[key]) > TYPED_SIZE_MAX_CM ? [{ path: `${at}/${key}`, ...inWords(`Expected at most ${TYPED_SIZE_MAX_CM} centimetres.`, `Al massimo ${TYPED_SIZE_MAX_CM} centimetri.`) }] : []))
}

/** One box is the same however it lies on the table: length and width are read the longer first. */
export function sizeKey(size: BoxSize): string {
  const [length, width, height] = [plain(size.lengthCm), plain(size.widthCm), plain(size.heightCm)]
  const [long, short] = Number(length) >= Number(width) ? [length, width] : [width, length]
  return `${long}x${short}x${height}`
}

/** "40 × 30 × 20", as a person says it. */
export const sizeWords = (size: BoxSize): string => sizeKey(size).split('x').join(' × ')

export interface TypedBox extends BoxSize {
  /** When it was closed or last changed. */
  readonly at: Date
}

export interface TypedSize extends BoxSize {
  readonly boxes: number
  readonly lastAt: Date
}

/** The sizes typed for closed boxes, the newest first, each once; never one that a box type in use has already. */
export function typedSizes(boxes: readonly TypedBox[], types: readonly Pick<PackagingTypeValues, 'innerLengthCm' | 'innerWidthCm' | 'innerHeightCm'>[]): TypedSize[] {
  const known = new Set(types.flatMap((type) => (type.innerLengthCm && type.innerWidthCm && type.innerHeightCm ? [sizeKey({ lengthCm: type.innerLengthCm, widthCm: type.innerWidthCm, heightCm: type.innerHeightCm })] : [])))
  const found = new Map<string, { boxes: number; lastAt: Date }>()
  for (const box of boxes) {
    const key = sizeKey(box)
    if (known.has(key)) continue
    const before = found.get(key)
    found.set(key, { boxes: (before?.boxes ?? 0) + 1, lastAt: before && before.lastAt > box.at ? before.lastAt : box.at })
  }
  return [...found]
    .map(([key, entry]) => {
      const [lengthCm, widthCm, heightCm] = key.split('x') as [string, string, string]
      return { lengthCm, widthCm, heightCm, ...entry }
    })
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime() || b.boxes - a.boxes)
}
