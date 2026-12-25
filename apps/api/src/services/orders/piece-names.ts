/**
 * What a piece is called on a paper, in the language of the paper: the product's own title in that language, else its family's,
 * with colour and size behind it when the title does not say them already. Read only; one query for all lines.
 */
import type { Prisma } from '@prisma/client'
import { variationBag } from '../pim/shared-variation-values.js'
import { variantLabel } from '../supply/inbound-line-product.js'

/** `name`: in the asked language, null when nobody wrote one; `any`: that, or the name the product has in Nexus. */
export interface PieceName { name: string | null; any: string | null }

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const key = (words: string) => words.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
/** "Giacca Storm" + "Nero · M" → "Giacca Storm · Nero · M"; "Giacca Storm Nero M" stays. */
export function withVariant(title: string, variant: string | null): string {
  const said = key(title).split(/[^\p{L}\p{N}]+/u)
  const missing = (variant ?? '').split(' · ').filter((part) => part && !key(part).split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((word) => said.includes(word)))
  return [title, ...missing].join(' · ')
}

/** `plain`: the title alone. Colour and size are kept in one language, so they do not belong behind a title in another. */
export async function pieceNames(db: Pick<Prisma.TransactionClient, 'product'>, productIds: ReadonlyArray<string | null | undefined>, language: string, { plain = false } = {}): Promise<Map<string, PieceName>> {
  const ids = [...new Set(productIds.filter((id): id is string => !!id))]
  if (!ids.length) return new Map()
  const names = { where: { language }, select: { name: true } } as const
  const rows = await db.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, categoryAttributes: true, variantAttributes: true, translations: names, parent: { select: { translations: names } } } })
  return new Map(rows.map((p) => {
    const variant = plain ? null : variantLabel(variationBag(p))
    const say = (title: string | null) => title && withVariant(title, variant)
    const name = say(text(p.translations[0]?.name) ?? text(p.parent?.translations[0]?.name))
    return [p.id, { name, any: name ?? say(text(p.name)) }]
  }))
}
