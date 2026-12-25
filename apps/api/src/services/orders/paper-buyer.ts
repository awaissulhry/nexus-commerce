/**
 * Who buys, and what each line is called, on every paper for the tax office: invoice, draft, credit note, their XML and the
 * accountant's list. The values are "as of the order", never the address a person changed for the parcel (ship-to.ts).
 *
 *   WHO     typed by a person (`Order.invoiceBuyer`) → the billing address the channel sent → its address of the order.
 *           A company stands with its own name. A nickname, "Amazon customer" or a mail address is no name: without a real one
 *           no number is taken, and the page says so before the press. A company needs its whole address too: its electronic
 *           invoice cannot be made without.
 *   WHAT    the title of the piece in Italian, the language of the paper, beside its SKU
 *
 * Both are kept with the number (`words`), as its sums are, so a paper with a number never changes. A number without `words` is
 * from before and is printed as it always was (printed-buyer.ts), right or wrong.
 *
 * PERSONAL DATA: `invoiceBuyer` and `words` are in a query's answer only when it names them (packages/database/workspace-router.ts).
 */
import { channelLabel } from '@nexus/shared/channel-label'
import { languageOfPlace } from '@nexus/shared/message-language'
import type { Prisma } from '@prisma/client'
import { validatePartitaIva } from '../italian-fiscal-validators.service.js'
import { ebayBuyerOf, marketOf, ownEmail, shownName } from '../messages/thread-rules.js'
import { orderedSkuOf } from './change-size/changes.js'
import { pieceNames } from './piece-names.js'
import { shipToOf } from './ship-to.js'

export interface TypedBuyer { name: string; street: string; postalCode: string; city: string; /** ISO-2. */ country: string }
export type PaperBuyer = { [K in keyof TypedBuyer]: string | null } & { /** The second line of the address. */ street2: string | null; /** Two letters, in Italy only. */ province: string | null; email: string | null }
/** The street as it is printed. */
export const streetOf = (buyer: Pick<PaperBuyer, 'street' | 'street2'>): string => [buyer.street, buyer.street2].filter(Boolean).join(', ')
/** `titles`: by the SKU that stands on the paper. */
export interface PaperWords { buyer: PaperBuyer; titles: Record<string, string> }

export const PAPER_BUYER_SELECT = { channel: true, fiscalKind: true, partitaIva: true, customerName: true, customerEmail: true, shippingAddress: true, shopifyMetadata: true, ebayMetadata: true, invoiceBuyer: true } satisfies Prisma.OrderSelect
export interface BuyerOrder { channel: string; fiscalKind: string | null; partitaIva: string | null; customerName: string | null; customerEmail: string | null; shippingAddress: unknown; shopifyMetadata?: unknown; ebayMetadata?: unknown; invoiceBuyer?: unknown }

type Bag = Record<string, unknown>
const bag = (value: unknown): Bag => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Bag : {})
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const isCompany = (order: Pick<BuyerOrder, 'fiscalKind' | 'partitaIva'>) => order.fiscalKind === 'B2B' || !!order.partitaIva?.trim()

/** The buyer of a new paper. What nobody knows is null, never a stand-in. Pure. */
export function paperBuyerOf(order: BuyerOrder): PaperBuyer {
  const email = order.channel === 'AMAZON' ? null : ownEmail(order.customerEmail)
  const typed = bag(order.invoiceBuyer)
  if (text(typed.name)) return { name: text(typed.name), street: text(typed.street), street2: null, postalCode: text(typed.postalCode), city: text(typed.city), province: null, country: text(typed.country), email }
  const sent = shipToOf({ shippingAddress: order.shippingAddress })
  const billed = shipToOf({ shippingAddress: bag(order.shopifyMetadata).billing_address })
  const from = billed.line1 ? billed : sent
  // eBay's `customerName` is the nickname; the others have the payer there.
  const nickname = order.channel === 'EBAY' ? ebayBuyerOf({ ebayMetadata: order.ebayMetadata }) : null
  const real = (name: string | null) => (name === nickname ? null : shownName(name))
  const person = real(from.name) ?? (order.channel === 'EBAY' ? null : shownName(order.customerName)) ?? real(sent.name)
  const company = from.company ?? sent.company
  return {
    name: (isCompany(order) ? company : null) ?? person ?? company, street: from.line1 ?? from.line2, street2: from.line1 ? from.line2 : null, postalCode: from.postalCode, city: from.city,
    province: from.countryCode === 'IT' && /^[A-Za-z]{2}$/.test(from.state ?? '') ? from.state!.toUpperCase() : null, country: from.countryCode, email,
  }
}

const PART: Record<keyof TypedBuyer, string> = { name: 'name', street: 'street', postalCode: 'postcode', city: 'town', country: 'country' }
/** A postcode in Italy that is not five digits is none. */
export const partsMissing = (buyer: PaperBuyer): string[] => (Object.keys(PART) as (keyof TypedBuyer)[]).filter((key) => !buyer[key] || (key === 'postalCode' && buyer.country === 'IT' && !/^\d{5}$/.test(buyer[key]!))).map((key) => PART[key])
export const listWords = (parts: readonly string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? '')
const PRESS = 'Press “Add buyer” in the order first.'
export const noNameWords = (channel: string): string =>
  channel === 'AMAZON' ? 'Amazon does not give Nexus the name of the buyer. Ask the buyer.' : channel === 'EBAY' ? 'eBay gave only the nickname, not the name of the buyer.' : `${channel === 'MANUAL' ? 'Nobody wrote' : `${channelLabel(channel)} did not say`} the name of the buyer.`

/** Why no invoice can be made for this buyer, and what to do; null = it can. */
export function buyerGap(order: BuyerOrder): string | null {
  const buyer = paperBuyerOf(order)
  if (!buyer.name) return `${noNameWords(order.channel)} ${PRESS}`
  if (!isCompany(order)) return null
  const missing = partsMissing(buyer)
  if (missing.length) return `The ${listWords(missing)} of this company ${missing.length > 1 ? 'are' : 'is'} not known, and its electronic invoice cannot be made without. ${PRESS}`
  return [buyer.name, streetOf(buyer), buyer.city].every((words) => latin(words!) !== null) ? null : `The tax office takes only Latin letters, and this company is written in other ones. ${PRESS}`
}

/** What a person typed for the invoice; the first problem in words. */
export function readTypedBuyer(value: unknown): TypedBuyer | { error: string; field: keyof TypedBuyer } {
  const body = bag(value)
  const said = (key: keyof TypedBuyer) => (text(body[key]) ?? '').replace(/\s+/g, ' ')
  const buyer: TypedBuyer = { name: said('name'), street: said('street'), postalCode: said('postalCode'), city: said('city'), country: said('country').toUpperCase() }
  const field = (Object.keys(PART) as (keyof TypedBuyer)[]).find((key) => !buyer[key])
  if (field) return { error: `Type the ${field === 'name' ? 'name of the person or the company' : PART[field]}.`, field }
  const long = (Object.keys(PART) as (keyof TypedBuyer)[]).find((key) => buyer[key].length > (key === 'name' ? 80 : 60))
  if (long) return { error: `This is too long for an invoice: at most ${long === 'name' ? 80 : 60} signs.`, field: long }
  if (!/^[A-Z]{2}$/.test(buyer.country)) return { error: 'The country has two letters, for example IT or DE.', field: 'country' }
  if (buyer.country === 'IT' && !/^\d{5}$/.test(buyer.postalCode)) return { error: 'A postcode in Italy has 5 digits.', field: 'postalCode' }
  return buyer
}

/** A VAT number as country and code: "DE123456789" → DE; without letters it is Italian when it is a good Italian one, else of the buyer's country. */
export function vatIdOf(vat: string, country: string | null): { country: string; code: string } {
  const bare = vat.replace(/\s/g, '').toUpperCase()
  const letters = /^[A-Z]{2}/.exec(bare)?.[0]
  return letters ? { country: letters, code: bare.slice(2) } : { country: !country || validatePartitaIva(bare) === null ? 'IT' : country, code: bare }
}

// ── The names of the lines ──────────────────────────────────────────────────────────────────────────────────────────

export interface TitledOrder { marketplace: string | null; shippingAddress: unknown; shopifyMetadata?: unknown; etsyMetadata?: unknown; items: ReadonlyArray<{ sku: string; orderedSku: string | null; productId?: string | null; orderedProductId?: string | null; externalLineItemId?: string | null; amazonMetadata?: unknown; ebayMetadata?: unknown }> }

/** The title the channel sent with this line, in the language of its market. */
function sentTitle(order: TitledOrder, item: TitledOrder['items'][number]): string | null {
  const line = item.externalLineItemId ?? ''
  const shop = bag(order.shopifyMetadata).line_items
  return text(bag(item.ebayMetadata).title) ?? text(bag(item.amazonMetadata).Title) ?? text(bag((Array.isArray(shop) ? shop : []).map(bag).find((l) => line && String(l.id) === line)).title) ?? text(bag(bag(bag(order.etsyMetadata).lines)[line]).title)
}

/** The Italian title of every line, by its SKU. Sold on an Italian market: as the order keeps it; else the product's own Italian title. */
async function titlesOf(db: Pick<Prisma.TransactionClient, 'product'>, order: TitledOrder): Promise<Record<string, string>> {
  const italian = languageOfPlace(marketOf(order.marketplace), shipToOf({ shippingAddress: order.shippingAddress }).countryCode) === 'it'
  const idOf = (item: TitledOrder['items'][number]) => item.orderedProductId ?? item.productId
  const products = await pieceNames(db, order.items.map((item) => (italian && sentTitle(order, item) ? null : idOf(item))), 'it')
  return Object.fromEntries(order.items.flatMap((item) => {
    const sent = sentTitle(order, item)
    const title = (italian ? sent : null) ?? products.get(idOf(item) ?? '')?.any ?? sent
    return title ? [[orderedSkuOf(item), title]] : []
  }))
}

/** Who buys and what each line is called, for a new number or for a page without one. */
export const paperWords = async (db: Pick<Prisma.TransactionClient, 'product'>, order: BuyerOrder & TitledOrder): Promise<PaperWords> => ({ buyer: paperBuyerOf(order), titles: await titlesOf(db, order) })
/** The words kept with a number; null for a number from before. */
export const keptWords = (words: unknown): PaperWords | null => (bag(words).buyer && bag(words).titles ? words as PaperWords : null)

// ── The electronic invoice ──────────────────────────────────────────────────────────────────────────────────────────

const LETTERS: Record<string, string> = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i', Œ: 'OE', œ: 'oe', ẞ: 'SS', '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '−': '-', '…': '...', '•': '-', '€': 'EUR', '™': 'TM' }
/** The file of the tax office knows only the letters of Western Europe (Latin-1): others are written with the nearest ones. null = a letter has none. */
export function latin(words: string): string | null {
  let out = ''
  for (const sign of words.normalize('NFC')) {
    if (/[\x20-\x7e\xa0-\xff]/.test(sign)) { out += sign; continue }
    const near = LETTERS[sign] ?? sign.normalize('NFD').replace(/\p{M}/gu, '')
    if (/^[\x20-\x7e\xa0-\xff]*$/.test(near)) out += near
    else if (/\s/.test(sign)) out += ' '
    else if (/\p{L}|\p{N}/u.test(sign)) return null
  }
  return out.replace(/\s+/g, ' ').trim()
}
