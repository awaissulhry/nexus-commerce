/**
 * Which texts of a product nobody has written yet, so a machine may write them.
 *
 * "Empty" is judged in ONE language and as the product shows it: a size that shows the text of its main product has a text,
 * and an Italian title is no German title. A name that is only a placeholder (the SKU, "Untitled product") counts as empty.
 */
import prisma from '../../db.js'
import { normalizeLanguage } from '../pim/content-language.js'
import { resolveProductContent } from './translation-resolver.service.js'

const COLUMN = { title: 'name', description: 'description', bullets: 'bulletPoints', keywords: 'keywords' } as const
export type ContentText = keyof typeof COLUMN

const blank = (value: unknown): boolean => (Array.isArray(value) ? value.every(blank) : String(value ?? '').replace(/<[^>]*>|&nbsp;/g, '').trim() === '')

/** Of `asked`, the texts that are empty now. Read again right before a write: a person may have typed meanwhile. */
export async function emptyContentTexts<T extends ContentText>(product: { id: string; sku: string }, language: string, asked: readonly T[]): Promise<T[]> {
  const content = await resolveProductContent(prisma as never, product.id, language)
  if (!content) return []
  const wanted = normalizeLanguage(language)
  return asked.filter((text) => {
    const field = content.fields?.[COLUMN[text]]
    if (!field || field.effectiveLocale !== wanted || blank(field.value)) return true
    const words = String(field.value).trim()
    return text === 'title' && (words === product.sku || words === 'Untitled product')
  })
}
