/**
 * Messages › Automatic — the finished words for one order: the text of its product in the buyer's language with the order
 * in its parts, and the same in English for the team. Used by the draft, by "What the buyer reads" and by the test mail,
 * so all three say the same. READ ONLY.
 */
import type { MessageLanguage } from '@nexus/shared/message-language'
import type { BodySizeMeasures } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { readNumberForBuyer } from '../../orders/number-for-buyer.js'
import { shipToOf } from '../../orders/ship-to.js'
import { sizeStock } from '../size-stock.js'
import { shownName } from '../thread-rules.js'
import type { LineFacts, OrderFacts } from './decide.js'
import type { FactOrder } from './facts.js'
import { colourIn, fillText, firstNameOf, joined, sizeHelp, untilWords, type PartValues } from './rule-text.js'

const MISSING_PART: Record<'NUMBER' | 'PHONE', Record<MessageLanguage, string>> = {
  NUMBER: { it: 'il numero civico', de: 'die Hausnummer', fr: 'le numéro de la rue', es: 'el número de la calle', en: 'the house number' },
  PHONE: { it: 'il numero di telefono per il corriere', de: 'die Telefonnummer für den Fahrer', fr: 'le numéro de téléphone pour le livreur', es: 'el número de teléfono para el repartidor', en: 'the phone number for the driver' },
}

/** A long shop title inside a sentence reads badly: only its first part stays ("Giacca moto Prova da uomo"). */
export function shortName(name: string): string {
  if (name.length <= 45) return name.trim()
  const first = name.split(/\s*[,|(–—:]\s*|\s-\s/)[0].trim()
  return first.length >= 10 ? first : name.trim()
}

/** The product's name in the buyer's language, when the shop has one. */
async function nameIn(lineId: string | null, own: string, language: MessageLanguage): Promise<string> {
  const row = lineId ? await prisma.productTranslation.findFirst({ where: { productId: lineId, language }, select: { name: true } }) : null
  return shortName(row?.name?.trim() || own)
}
/** The product of an order line as a mail names it: the whole product, not "… Nero M", short and in the buyer's language. */
export async function nameForBuyer(product: { id: string; name: string; parentId: string | null; parent: { name: string } | null } | null | undefined, language: MessageLanguage): Promise<string | null> {
  return product ? nameIn(product.parentId ?? product.id, product.parent?.name ?? product.name, language) : null
}

async function bodySizes(productId: string | null): Promise<BodySizeMeasures | null> {
  const view = productId ? await sizeStock({ productId }) : null
  if (!view?.measures.length) return null
  return { measures: view.measures.map((m) => m.key), sizes: view.cells.map((cell, i) => ({ name: cell.size, ...Object.fromEntries(view.measures.flatMap((m) => (m.values[i] ? [[m.key, m.values[i]!]] : []))) })) }
}

export interface ComposeInput { order: FactOrder; facts: Pick<OrderFacts, 'timeZone' | 'addressGap'>; line: LineFacts | null; sizes: readonly string[]; waitUntil: Date | null }

export async function valuesFor(input: ComposeInput, language: MessageLanguage): Promise<Partial<PartValues>> {
  const { order, line } = input
  // eBay shows a nickname as the buyer; the parcel carries the real name. Amazon says no name at all.
  const name = order.channel === 'AMAZON' ? null : order.channel === 'EBAY' ? shipToOf({ ...order, customerName: null }).name : shownName(order.customerName)
  const [product, table, number] = await Promise.all([line ? nameIn(line.lineId, line.name, language) : '', bodySizes(line?.productId ?? null), readNumberForBuyer(order)])
  return {
    'first name': firstNameOf(name), product, colour: colourIn(line?.colour ?? null, language), size: joined(input.sizes, language), 'size help': sizeHelp(table, input.sizes, language),
    'order number': number, 'answer until': input.waitUntil ? untilWords(input.waitUntil, language, input.facts.timeZone) : '', 'missing part': input.facts.addressGap ? MISSING_PART[input.facts.addressGap][language] : '',
  }
}

/** Fills one text for this order. `missing` = parts that could not be filled: the message must not go then. */
export async function compose(input: ComposeInput, text: string, language: MessageLanguage): Promise<{ text: string; missing: string[] }> {
  return fillText(text, await valuesFor(input, language))
}
