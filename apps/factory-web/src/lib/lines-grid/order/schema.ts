import { ownHeadOf, unwrittenWordsOf } from '@nexus/factory-domain/sales/orders/line-words'
import { z } from 'zod'
import { choiceSchema, lineShipToReadSchema, lineShipToSchema } from '../../order-draft/schema'
import { materialChoiceOf, type ModelStyle } from '../../order-lines/model'
import { PRODUCT_TYPES, type ProductType } from '../../product-cell/model'
import type { CellFile } from '../../files-cell/model'
import type { OrderAskIn } from './model'

/**
 * Session 2 PR 4 — what both doors read of a confirmed order's lines: a line's state with what the customer asks of it
 * (portal-ordering/grid-schemas `lineStateOut`), and the new lines asked (sales/line-asks/contract `askFields`). The web reads them with its
 * own zod: an older answer has none, and a part this page cannot read is left out.
 */
const words = z.object({ it: z.string(), en: z.string() })
const named = z.object({ id: z.string(), code: z.string(), name: z.string() })

export const lineStateSchema = z.object({
  code: z.enum(['CONFIRMED', 'CHANGE_ASKED', 'COUNTER_OFFER', 'REFUSED', 'TAKEN_OUT']),
  words,
  request: z.object({ id: z.string(), kind: z.string(), status: z.string(), version: z.number() }).nullable(),
  reason: z.string().nullable(),
  asked: z
    .object({
      cancel: z.boolean(),
      sizes: z.array(z.object({ size: z.string(), now: z.number(), asked: z.number() })),
      colourway: named.nullable(),
      note: z.object({ asked: z.string() }).nullable(),
      materialText: z.string().nullable(),
      shipTo: z.object({ asked: lineShipToSchema.nullable(), addressId: z.string().nullable() }).nullable(),
    })
    .nullable(),
})

/** What the grid reads of an order line beside the door's own fields. */
export const gridLineShape = {
  status: lineStateSchema.optional().catch(undefined),
  /** The customer's own note on the line (the line's `note` is the floor's). */
  customerNote: z.string().nullable().optional().catch(undefined),
  materialText: z.string().nullable().optional().catch(undefined),
  sizeText: z.string().nullable().optional().catch(undefined),
  filesCount: z.number().optional().catch(undefined),
  /** null: as the order; the marker: hidden from this reader (N22); absent: this reader is not told. */
  shipTo: lineShipToReadSchema.nullable().optional().catch(undefined),
  shipToAddressId: z.string().nullable().optional().catch(undefined),
}

const fileSide = z.object({ side: z.enum(['CUSTOMER', 'FACTORY']).nullable().optional().catch(undefined), name: z.string().nullable().optional().catch(undefined) })
const askFileShape = {
  id: z.string(),
  askId: z.string(),
  part: z.string(),
  originalName: z.string().nullable(),
  kind: z.string(),
  contentType: z.string(),
  sizeBytes: z.number(),
  status: z.string(),
  version: z.number(),
  createdAt: z.string(),
  locked: z.boolean(),
}
export const askFileSchema = z.object({ ...askFileShape, from: fileSide.optional().catch(undefined), canChange: z.object({ rename: z.boolean(), replace: z.boolean(), remove: z.boolean() }).optional().catch(undefined) })
const removedAskFileSchema = z.object({ ...askFileShape, removedAt: z.string(), removedBy: fileSide.optional().catch(undefined), canPutBack: z.boolean() })

export const askShape = {
  id: z.string(),
  clientKey: z.string().nullable(),
  version: z.number(),
  status: z.enum(['ASKED', 'CONFIRMED', 'REFUSED', 'WITHDRAWN']),
  words,
  kind: z.string(),
  style: named.nullable(),
  colourway: named.nullable(),
  description: z.string().nullable(),
  garmentType: z.string().nullable(),
  colourText: z.string().nullable(),
  size: z.string().nullable(),
  madeToMeasure: z.boolean(),
  pieces: z.number().nullable(),
  choices: z.array(choiceSchema).nullable(),
  note: z.string().nullable(),
  ownValues: z.array(z.object({ columnId: z.string(), value: z.union([z.string(), z.number(), z.boolean()]) })),
  shipTo: lineShipToReadSchema.nullable().optional().catch(undefined), // N22: or the marker
  shipToAddressId: z.string().nullable().optional().catch(undefined),
  againOfId: z.string().nullable(),
  canAskAgain: z.boolean(),
  refuseReason: z.string().nullable(),
  createdAt: z.string(),
  answeredAt: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
  lineId: z.string().nullable(),
  missing: z.array(z.object({ code: z.string(), words })),
  files: z.array(askFileSchema),
  filesCount: z.number(),
  removedFiles: z.array(removedAskFileSchema).optional().catch(undefined),
}
const lineAskSchema = z.object(askShape)
export type LineAsk = z.infer<typeof lineAskSchema>

export const productTypeOf = (word: string | null | undefined): ProductType | null => (word && (PRODUCT_TYPES as readonly string[]).includes(word) ? (word as ProductType) : null)
/** What the page's own product list says of an ask's product (its picture, its kind, whose design it is); null: not in the list. */
export type KnownProduct = { readonly ownLabel: boolean; readonly productType?: string | null; readonly kindName?: string | null; readonly picture?: string | null }

/** What the customer's product list says of a product; null: the list does not have it (or is still read). */
export const knownOf =
  (styles: readonly ModelStyle[]) =>
  (styleId: string): KnownProduct | null => {
    const style = styles.find((entry) => entry.id === styleId)
    return style ? { ownLabel: style.ownLabel, productType: style.productType ?? null, kindName: style.kindName ?? null, picture: style.picture ?? null } : null
  }

type Described = { readonly description: string | null; readonly style: { readonly code: string; readonly name: string } | null; readonly colourway: { readonly name: string } | null }

/**
 * The words a person wrote in a line's description (an older line carries the customer's words there); null where the server filled it
 * itself with the product and its colour ("SUIT-27 Race suit - Red", factory-domain sales/orders/line-words), in whatever language: no note.
 * A line made for a return begins with the server's own words ("Replacement for return #4 line 10: "): what a person wrote behind them is
 * read with them.
 */
export function typedDescriptionOf(line: Described): string | null {
  const words = line.description?.trim() ?? ''
  if (words === '') return null
  if (!line.style) return words
  const { code, name } = line.style
  const said = words.slice(ownHeadOf(words).length)
  const made = said.startsWith(`${code} ${name}`.trim()) || unwrittenWordsOf(said, { code, colour: line.colourway?.name ?? '', names: [name] }) !== null
  return made ? null : words
}

/** May a new note be written in the description itself? Only over a person's own words, never over the server's beginning of a line made for a return. */
export const noteStandsInDescription = (line: Described): boolean => ownHeadOf(line.description ?? '') === '' && typedDescriptionOf(line) !== null

/** A new line asked, as a row of the grid reads one. `material`: the pick of its Material choice. */
export function askInOf(ask: LineAsk, known: KnownProduct | null): OrderAskIn {
  const material = materialChoiceOf(ask.choices)?.picked ?? null
  return {
    id: ask.id,
    version: ask.version,
    status: ask.status,
    said: ask.words,
    size: ask.size,
    pieces: ask.pieces,
    lineId: ask.lineId,
    againOfId: ask.againOfId,
    canAskAgain: ask.canAskAgain,
    refuseReason: ask.refuseReason,
    createdAt: ask.createdAt,
    missing: ask.missing.map((entry) => entry.words),
    choices: ask.choices ?? [],
    product: ask.style ? { id: ask.style.id, name: ask.style.name.trim() || ask.style.code, code: ask.style.code, own: known?.ownLabel ?? null } : null,
    words: ask.style ? null : ask.description,
    kind: productTypeOf(known?.productType ?? ask.garmentType),
    kindName: known?.kindName ?? null,
    picture: known?.picture ?? null,
    colour: ask.colourway ? { id: ask.colourway.id, name: ask.colourway.name || ask.colourway.code } : null,
    colourText: ask.colourText,
    material,
    madeToMeasure: ask.madeToMeasure,
    person: null,
    note: ask.note,
    shipTo: ask.shipTo,
    shipToAddressId: ask.shipToAddressId ?? null,
    filesCount: ask.filesCount,
  }
}

/** The files of an ask as the files window reads them: the live ones, then the ones taken out (Put back where allowed). */
export const askCellFilesOf = (ask: Pick<LineAsk, 'files' | 'removedFiles'>): CellFile[] => [
  ...ask.files.map((file): CellFile => ({ id: file.id, name: file.locked ? null : file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes, status: file.status, personal: file.part === 'SHEET', canChange: file.canChange ?? null })),
  ...(ask.removedFiles ?? []).map((file): CellFile => ({ id: file.id, name: file.locked ? null : file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes, status: file.status, personal: file.part === 'SHEET', removed: true, canChange: { remove: file.canPutBack } })),
]
