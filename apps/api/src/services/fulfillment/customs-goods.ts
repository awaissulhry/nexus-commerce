/**
 * What the customs office is told about the pieces of a parcel that leaves the EU (06-8, 06-23): what it is in English, its own
 * weight, its customs number. Until 25 December 2026 the label said our SKU and 0.1 kg for every piece.
 *
 * Nothing is guessed. When a piece has no words, no weight or no number, no label is bought: the person hears what is missing, and
 * types it on the product. Asked in one place, by the label, the price list, the customs check of the pack station and the order.
 */
import prisma from '../../db.js'
import { EU_CUSTOMS_UNION } from '@nexus/shared/outbound-order-window'
import { goodsWords } from '../customs-declaration.service.js'
import { pieceNames } from '../orders/piece-names.js'
import { pieceGrams } from './parcel-weight.js'

/** Carriers print about this many letters. */
const WORDS_MAX = 35
export const CUSTOMS_PRODUCT = {
  sku: true, hsCode: true, countryOfOrigin: true, weightValue: true, weightUnit: true, productType: true,
  parent: { select: { hsCode: true, countryOfOrigin: true, productType: true } },
} as const
type Goods = { hsCode: string | null; countryOfOrigin: string | null; productType: string | null }
export interface CustomsLine { sku: string; productId: string | null; quantity: number; product?: (Goods & { weightValue?: unknown; weightUnit?: string | null; parent?: Goods | null }) | null }
export interface CustomsPiece { sku: string; words: string | null; grams: number | null; hsCode: string | null; originCountry: string | null }
export interface CustomsGap { sku: string; code: 'HS_CODE_MISSING' | 'WEIGHT_MISSING' | 'WORDS_MISSING'; message: string }

export const leavesTheEu = (country: string | null | undefined): boolean => !!country && !EU_CUSTOMS_UNION.has(country)

export async function customsPieces(lines: readonly CustomsLine[]): Promise<CustomsPiece[]> {
  const names = await pieceNames(prisma, lines.map((line) => line.productId), 'en', { plain: true })
  return lines.map((line) => {
    const { product } = line
    const kind = goodsWords(product?.productType ?? product?.parent?.productType)?.split(' / ')[0] ?? null
    const words = kind ?? names.get(line.productId ?? '')?.name ?? null
    return { sku: line.sku, words: words && words.slice(0, WORDS_MAX).trim(), grams: pieceGrams(product), hsCode: product?.hsCode ?? product?.parent?.hsCode ?? null, originCountry: product?.countryOfOrigin ?? product?.parent?.countryOfOrigin ?? null }
  })
}
export function customsGaps(pieces: readonly CustomsPiece[]): CustomsGap[] {
  return pieces.flatMap((piece): CustomsGap[] => [
    ...(piece.hsCode ? [] : [{ sku: piece.sku, code: 'HS_CODE_MISSING' as const, message: `${piece.sku} has no customs number (HS code)` }]),
    ...(piece.grams ? [] : [{ sku: piece.sku, code: 'WEIGHT_MISSING' as const, message: `${piece.sku} has no weight of its own` }]),
    ...(piece.words ? [] : [{ sku: piece.sku, code: 'WORDS_MISSING' as const, message: `Nexus cannot say in English what ${piece.sku} is: choose its type, or write its English title` }]),
  ]).filter((gap, i, all) => all.findIndex((other) => other.message === gap.message) === i)
}
const countryName = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code } catch { return code } }
/** "Customs of Switzerland asks for more: …" — the answer of the label and the reason in the price list. */
export const customsWords = (country: string, gaps: readonly CustomsGap[]): string => `The customs of ${countryName(country)} asks for more. ${gaps.map((gap) => gap.message).join('. ')}. Type it on the product, then buy the label. Nothing was bought.`
