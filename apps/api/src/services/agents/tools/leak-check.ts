/**
 * The leak check: may these words, that Claude wrote, go to THIS buyer? Asked before anything is queued, and once more right before it runs.
 * Used by every tool of Claude that writes to a buyer (buyer-answer.tools.ts, `send-customer-message`).
 *
 * Claude reads many chats in one talk. So the words are refused when they hold something that does not belong to this buyer:
 *   the number of an order, the tracking number of a parcel, an e-mail address, a phone number or the street of ANOTHER buyer of this business;
 *   a key or a password, or an inner id of Nexus;
 *   what a product costs us, or what we earn with it.
 * A text for many buyers (no order, no chat) may hold no buyer's data at all.
 *
 * The refusal says what is wrong and never repeats a tracking number, an address, a phone number, a street or a key: it is stored with the run.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { likeEscaped } from '../../../lib/like-pattern.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { ebayBuyerOf } from '../../messages/thread-rules.js'
import { usableEmail } from '../../messages/thread-store.js'
import { readNumbersForBuyers } from '../../orders/number-for-buyer.js'
import { shipToOf } from '../../orders/ship-to.js'

const NOTHING = 'Nothing was queued.'

// ── Keys, and our own money ─────────────────────────────────────────

const KEYS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*(?:KEY|CERTIFICATE)/, /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bshp(?:at|ss|ca|pa)_[A-Za-z0-9]{16,}/, /\bre_[A-Za-z0-9_]{16,}/, /\bwhsec_[A-Za-z0-9+/=]{16,}/,
  /\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}/, /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/, /\bAtz[ar]\|/, /\bamzn1\.(?:oa2|application|sp)[\w.-]+/, /\bv\^1\.1#/, /\bEAA[A-Za-z0-9]{30,}/, /\bAIza[\w-]{30,}/,
  /\bbearer\s+[A-Za-z0-9._~+/-]{16,}/i, /(?<![\p{L}\d])(?:api[ _-]?key|secret|password|passwort|kennwort|mot de passe|contraseña|access token)\s*[:=]\s*\S{6,}/iu,
]
/** The ids Nexus gives its own rows: no buyer knows one, and none belongs in a message. */
const INNER_ID = /(?<![\p{L}\d])c(?=[a-z\d]{0,23}\d)[a-z\d]{24}(?![\p{L}\d])/u

const words = (list: string) => new RegExp(`(?<![\\p{L}\\d])(?:${list})(?![\\p{L}\\d])`, 'iu')
/** What only we may know about a price. "At our cost" and "a nostro costo" mean that we pay: they pass. */
const OUR_MONEY = words([
  '(?<!at )our costs?', 'cost price', 'landed costs?', 'unit costs?', 'cost of goods', 'cogs', 'mark-?up', '(?:profit|gross|net|our|sales) margins?', 'our profits?', 'supplier(?:[\'’]s)? price', 'break-?even',
  '(?<!a )nostr[oi] cost[oi]', 'prezzo di costo', 'costo (?:d[\'’]|di )acquisto', 'costo (?:unitario|industriale|del venduto)', 'ricarico', 'margine (?:lordo|netto|operativo|di (?:guadagno|profitto|contribuzione))', 'nostr[oi] (?:margin[ei]|guadagn[oi])', 'prezzo (?:del |al )?fornitore',
  'einkaufspreise?', 'ek-?preise?', 'selbstkosten(?:preis)?', 'gestehungskosten', '(?:gewinn|handels)spanne', 'gewinnmarge', 'deckungsbeitrag', 'rohertrag', 'unser(?:e|er|en)? (?:marge|gewinnspanne|gewinn)', 'lieferantenpreis',
  'prix de revient', 'prix coûtant', 'coûts? d[\'’]achat', 'coût de revient', 'nos? marges?', 'notre (?:marge|bénéfice)', 'marge (?:brute|nette|commerciale|bénéficiaire)', 'taux de marge', 'prix (?:du )?fournisseur',
  'precio de cost[eo]', 'cost[eo] de compra', 'cost[eo] unitario', '(?<!a )nuestros? cost[eo]s?', 'nuestro (?:margen|beneficio)', 'margen (?:bruto|neto|comercial|de (?:beneficio|ganancia))', 'precio (?:del? )?proveedor',
].join('|'))
const EARN = 'margin|margine|marge|margen|profit|profitto|guadagno|gewinn|bénéfice|beneficio|ganancia'
const SUM = '\\d[\\d.,]*\\s?(?:%|€|eur|euro|£|gbp|\\$|usd)|[€£$]\\s?\\d'
/** "marge: 35 %": the word alone also means room ("un margine di 2 cm"), so it needs the money beside it. */
const EARN_IN_MONEY = new RegExp(`(?<![\\p{L}\\d])(?:(?:${EARN})(?![\\p{L}\\d])[^.\\n]{0,25}?(?:${SUM})|(?:${SUM})[^.\\n\\d]{0,12}(?:${EARN})(?![\\p{L}\\d]))`, 'iu')

/** PURE. What no buyer at all may read; null = nothing of it. */
export function secretIn(text: string): string | null {
  if (KEYS.some((key) => key.test(text))) return `Your words hold a key or a password. Take it out. ${NOTHING}`
  if (INNER_ID.test(text)) return `Your words hold an inner number of Nexus. A buyer cannot use it: take it out. ${NOTHING}`
  const money = OUR_MONEY.exec(text) ?? EARN_IN_MONEY.exec(text)
  return money ? `Your words speak about what a product costs us or what we earn (“${money[0].slice(0, 40)}”). A buyer never reads that: say it another way. ${NOTHING}` : null
}

// ── Whose number, address, phone, street ────────────────────────────

const CHANNEL_NUMBER = /(?<![\d-])(?:\d{3}-\d{7}-\d{7}|\d{2}-\d{5}-\d{5})(?![\d-])/g
const TOKEN = /#?[\p{L}\d][\p{L}\d-]{2,39}/gu
const ORDER_WORD = /(?:order|ordine|ordini|bestell\p{L}*|auftrag\p{L}*|commande|pedido|numero|número|numéro|number|nummer|nr|n°|no\.?|n\.)\s*(?:n[°.r]*|no\.?|#|:)?\s*$/iu
const MAIL = /(?<![^\s@<>()[\],;:"'])[^\s@<>()[\],;:"']+@[^\s@<>()[\],;:"']+\.[^\s@<>()[\],;:"'.]{2,}/g
const PHONE = /(?<![\p{L}\d])\+?\(?\d[\d\s()./-]{6,20}\d(?![\p{L}\d])/gu
/** A word and a house number beside it, in either order: only then the streets are read. */
const HOUSE = /\p{L}{3,}[.,]?\s*,?\s*(?:n[.°r]*\s*)?\d{1,4}(?!\d)|(?<!\d)\d{1,4}\s?[a-z]?\s*,?\s+\p{L}{3,}/u

const digits = (value: string) => value.replace(/\D/g, '')
/** Two spellings of one phone ("+39 333 …", "0333 …") end alike. */
const phoneEnd = (value: string | null | undefined): string | null => { const all = digits(value ?? ''); return all.length >= 8 ? all.slice(-9) : null }
const plainNumber = (value: string) => value.trim().replace(/^#/, '').toLowerCase()
/** " via roma 12 ": one spelling of a line, with a space at both ends, so that "Via Roma 1" is not found in "Via Roma 12". */
const plainLine = (value: string) => ` ${value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
/** Long enough to be a street and with a house number: "Via 1" finds everybody. */
const isStreet = (line: string) => line.trim().length >= 7 && /\d/.test(line) && /\p{L}{3}/u.test(line)

/** PURE. The numbers in a text that may be the number of an order. `sure` = Amazon's or eBay's own shape: it needs no look into the orders. */
export function orderNumbersIn(text: string): { sure: string[]; maybe: string[] } {
  const sure = [...new Set(text.match(CHANNEL_NUMBER) ?? [])]
  const maybe = [...text.matchAll(TOKEN)].filter(({ 0: token, index }) => {
    const count = digits(token).length
    if (count < 3 || sure.includes(token)) return false
    // "2026", "taglia 52", "1200 D": an ordinary number. One after "#" or "order", a long one, or one with a hyphen may be an order's.
    return token.startsWith('#') || count >= 7 || (token.includes('-') && count >= 4) || ORDER_WORD.test(text.slice(Math.max(0, index - 24), index))
  }).map(([token]) => token)
  return { sure, maybe: [...new Set(maybe)] }
}

const PARCEL_LONGEST = 40
/** Groups of letters and digits with up to three blanks or signs between them (every blank and hyphen a program writes): "1Z 999 AA1 01 2345 6784". */
const GROUPS = /[A-Za-z\d]+(?:[\s\u200b-\u2015\u2060\u2212._/()-]{1,3}[A-Za-z\d]+)*/g
const plainParcel = (value: string) => value.replace(/[^A-Za-z\d]/g, '').toUpperCase()
/**
 * PURE. What in a text may be the tracking number of a parcel: 8 signs or more, six of them digits, as one word or written in groups. Every piece of
 * a row of groups is one, because a price or a date may stand beside it. They are only compared with real numbers, so a wrong one costs nothing.
 */
export function parcelNumbersIn(text: string): string[] {
  const found = new Set<string>()
  for (const [run] of text.matchAll(GROUPS)) {
    const parts = run.split(/[^A-Za-z\d]+/)
    for (let from = 0; from < parts.length; from++) {
      let joined = ''
      for (let to = from; to < parts.length; to++) {
        // A word of the sentence ends the number; "RR", "AA1" and "DE" are parts of one.
        if (!/\d/.test(parts[to]) && parts[to].length > 3) break
        joined += parts[to]
        if (joined.length > PARCEL_LONGEST) break
        if (joined.length >= 8 && digits(joined).length >= 6) found.add(joined.toUpperCase())
      }
    }
  }
  return [...found]
}

interface Own { orderIds: string[]; parcels: Set<string>; numbers: Set<string>; mails: Set<string>; phones: Set<string>; lines: Set<string> }
const OWN_ORDER = {
  id: true, channel: true, channelOrderId: true, customerEmail: true, shippingAddress: true, shippingAddressOverride: true,
  shipments: { select: { trackingNumber: true } }, mcfShipments: { select: { trackingNumber: true } }, returns: { select: { id: true, returnTrackingNumber: true } }, items: { select: { ebayMetadata: true } },
} as const

/** What belongs to this buyer (their orders here, and what stands on them) and to the business itself: it may stand in the text. */
async function ownOf(who: { orderId?: string | null; threadId?: string | null }): Promise<Own> {
  const own: Own = { orderIds: [], parcels: new Set(), numbers: new Set(), mails: new Set(), phones: new Set(), lines: new Set() }
  const addMail = (value: string | null | undefined) => { for (const mail of (value ?? '').match(MAIL) ?? []) own.mails.add(mail.toLowerCase()) }
  const addPhone = (value: string | null | undefined) => { const end = phoneEnd(value); if (end) own.phones.add(end) }
  const [thread, business, houses, boxes] = await Promise.all([
    who.threadId ? prisma.buyerThread.findUnique({ where: { id: who.threadId }, select: { channel: true, orderId: true, replyTo: true, externalListingId: true } }) : null,
    prisma.brandSettings.findFirst({ orderBy: { createdAt: 'asc' }, select: { contactEmail: true, contactPhone: true, addressLines: true } }),
    prisma.warehouse.findMany({ select: { addressLine1: true, pickupPhone: true } }),
    prisma.messageSource.findMany({ select: { address: true, sendingAddress: true } }),
  ])
  for (const mail of [business?.contactEmail, process.env.NEXUS_ISSUER_EMAIL, process.env.NEXUS_SUPPORT_INBOX, ...boxes.flatMap((box) => [box.address, box.sendingAddress])]) addMail(mail)
  for (const phone of [business?.contactPhone, ...houses.map((house) => house.pickupPhone)]) addPhone(phone)
  for (const line of [...(business?.addressLines ?? []), ...houses.map((house) => house.addressLine1)]) if (line) own.lines.add(plainLine(line))
  if (thread?.externalListingId) own.numbers.add(plainNumber(thread.externalListingId))

  const askedId = who.orderId ?? thread?.orderId ?? null
  // The parcel of an exchange has an order of its own (ReturnSwap): its buyer is the one of the order the piece came back from.
  const back = askedId ? (await prisma.order.findUnique({ where: { id: askedId }, select: { replacesReturnId: true } }))?.replacesReturnId : null
  const orderId = (back && (await prisma.return.findUnique({ where: { id: back }, select: { orderId: true } }))?.orderId) || askedId
  const order = orderId ? await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, customerEmail: true, customerId: true, ebayMetadata: true, customer: { select: { email: true } } } }) : null
  const mail = usableEmail(order?.customerEmail) ?? (thread && ['SHOPIFY', 'WOOCOMMERCE', 'MANUAL', 'ETSY', 'AMAZON'].includes(thread.channel) ? usableEmail(thread.replyTo) : null)
  const ebayName = order ? ebayBuyerOf(order) : thread?.channel === 'EBAY' ? thread.replyTo : null
  addMail(mail)
  addMail(thread?.replyTo)
  // A stand-in customer ("none") joins people who have nothing to do with each other: only one with a real address counts.
  const customerId = usableEmail(order?.customer?.email) ? order!.customerId : null
  const same = [
    ...(order ? [{ id: order.id }] : []), ...(askedId && askedId !== orderId ? [{ id: askedId }] : []), ...(customerId ? [{ customerId }] : []),
    // An `equals` without case is an ILIKE: "_" would stand for any sign and make another buyer "the same".
    ...(mail ? [{ customerEmail: { equals: likeEscaped(mail), mode: 'insensitive' as const } }] : []),
    ...(ebayName ? [{ channel: 'EBAY' as const, ebayMetadata: { path: ['buyer', 'username'], equals: ebayName } }] : []),
  ]
  if (!same.length) return own
  const theirs = await prisma.order.findMany({ where: { OR: same }, take: 500, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: OWN_ORDER })
  const cameBack = theirs.flatMap((one) => one.returns.map((r) => r.id)), seen = new Set(theirs.map((one) => one.id))
  const swaps = cameBack.length ? await prisma.returnSwap.findMany({ where: { returnId: { in: cameBack }, newOrderId: { not: null } }, select: { newOrderId: true } }) : []
  const more = swaps.map((swap) => swap.newOrderId!).filter((id) => !seen.has(id))
  const exchanges = more.length ? await prisma.order.findMany({ where: { id: { in: more } }, select: OWN_ORDER }) : []
  const orders = [...theirs, ...exchanges]
  const known = await readNumbersForBuyers(orders.map((one) => ({ id: one.id, channel: String(one.channel), channelOrderId: one.channelOrderId })))
  for (const one of orders) {
    own.orderIds.push(one.id)
    const numbers = [one.channelOrderId, known.get(one.id), ...one.shipments.map((s) => s.trackingNumber), ...one.items.map((item) => (item.ebayMetadata as { legacyItemId?: unknown } | null)?.legacyItemId)]
    for (const number of numbers) if (typeof number === 'string' || typeof number === 'number') own.numbers.add(plainNumber(String(number)))
    for (const number of [...one.shipments, ...one.mcfShipments].map((s) => s.trackingNumber).concat(one.returns.map((r) => r.returnTrackingNumber))) if (number) own.parcels.add(plainParcel(number))
    addMail(one.customerEmail)
    // The address we typed, and the one the channel sent.
    for (const to of [shipToOf(one), shipToOf({ shippingAddress: one.shippingAddress })]) {
      addPhone(to.phone)
      for (const line of [to.line1, to.line2]) if (line) own.lines.add(plainLine(line))
    }
  }
  return own
}

async function otherOrder(text: string, own: Own): Promise<string | null> {
  const { sure, maybe } = orderNumbersIn(text)
  const stranger = sure.find((number) => !own.numbers.has(plainNumber(number)))
  if (stranger) return stranger
  const asked = [...new Set(maybe.filter((token) => !own.numbers.has(plainNumber(token))).flatMap((token) => [token, token.replace(/^#/, '')]))]
  if (!asked.length) return null
  const ws = workspaceIdForQuery()
  const [hit] = await prisma.$queryRaw<{ number: string }[]>`
    SELECT "channelOrderId" AS number FROM "Order" WHERE "workspaceId" = ${ws} AND "channelOrderId" = ANY(${asked}::text[]) AND NOT (id = ANY(${own.orderIds}::text[]))
    UNION ALL SELECT "shopifyMetadata"->>'name' FROM "Order" WHERE "workspaceId" = ${ws} AND channel = 'SHOPIFY' AND ltrim("shopifyMetadata"->>'name', '#') = ANY(${asked}::text[]) AND NOT (id = ANY(${own.orderIds}::text[]))
    LIMIT 1`
  return hit?.number ?? null
}

/** Rows of the last 400 days are enough where a number was typed with spaces or small letters: a buyer never gets an older one. */
const TYPED_DAYS = 400
/**
 * Two looks. First the numbers as carriers write them, over the index of each table. Only when that finds nothing: the few that a person typed with
 * spaces, hyphens or small letters, in the parcels of the last months. A shipment without an order goes to no buyer; a return without one came from some buyer.
 */
async function otherParcel(text: string, own: Own): Promise<boolean> {
  const asked = parcelNumbersIn(text).filter((number) => !own.parcels.has(number))
  if (!asked.length) return false
  const ws = workspaceIdForQuery(), since = new Date(Date.now() - TYPED_DAYS * 86_400_000)
  const look = async (is: (column: Prisma.Sql) => Prisma.Sql, newer: Prisma.Sql): Promise<boolean> => (await prisma.$queryRaw<{ one: number }[]>`
    SELECT 1 AS one FROM "Shipment" WHERE ${is(Prisma.sql`"trackingNumber"`)} AND "workspaceId" = ${ws} AND "orderId" IS NOT NULL AND NOT ("orderId" = ANY(${own.orderIds}::text[])) ${newer}
    UNION ALL SELECT 1 FROM "Return" WHERE ${is(Prisma.sql`"returnTrackingNumber"`)} AND "workspaceId" = ${ws} AND ("orderId" IS NULL OR NOT ("orderId" = ANY(${own.orderIds}::text[]))) ${newer}
    UNION ALL SELECT 1 FROM "MCFShipment" WHERE ${is(Prisma.sql`"trackingNumber"`)} AND "workspaceId" = ${ws} AND NOT ("orderId" = ANY(${own.orderIds}::text[])) LIMIT 1`).length > 0
  return await look((column) => Prisma.sql`${column} = ANY(${asked}::text[])`, Prisma.empty)
    || look((column) => Prisma.sql`${column} ~ '[^A-Z0-9]' AND upper(regexp_replace(${column}, '[^A-Za-z0-9]', '', 'g')) = ANY(${asked}::text[])`, Prisma.sql`AND "createdAt" >= ${since}::timestamp`)
}

async function otherMail(text: string, own: Own): Promise<boolean> {
  const found = [...new Set((text.match(MAIL) ?? []).map((mail) => mail.toLowerCase()))].filter((mail) => !own.mails.has(mail))
  if (!found.length) return false
  // Amazon's masked address stands for one buyer, whoever it is.
  if (found.some((mail) => /@(?:[\w-]+\.)*marketplace\.amazon\./.test(mail))) return true
  const ws = workspaceIdForQuery()
  const [hit] = await prisma.$queryRaw<{ one: number }[]>`
    SELECT 1 AS one FROM "Order" WHERE "workspaceId" = ${ws} AND lower("customerEmail") = ANY(${found}::text[])
    UNION ALL SELECT 1 FROM "Customer" WHERE "workspaceId" = ${ws} AND lower(email) = ANY(${found}::text[])
    UNION ALL SELECT 1 FROM "BuyerThread" WHERE "workspaceId" = ${ws} AND lower("replyTo") = ANY(${found}::text[]) LIMIT 1`
  return !!hit
}

async function otherPhone(text: string, own: Own): Promise<boolean> {
  const found = [...new Set((text.replace(CHANNEL_NUMBER, ' ').match(PHONE) ?? []).flatMap((phone) => {
    const all = digits(phone)
    return all.length >= 8 && all.length <= 15 && !own.numbers.has(all) ? [phoneEnd(phone)!] : []
  }))].filter((end) => !own.phones.has(end))
  if (!found.length) return false
  const ws = workspaceIdForQuery()
  const [hit] = await prisma.$queryRaw<{ one: number }[]>`
    SELECT 1 AS one FROM "Order" o, LATERAL (VALUES (o."shippingAddress"->>'phone'), (o."shippingAddress"->>'Phone'), (o."shippingAddress"->>'telephone'), (o."shippingAddressOverride"->>'phone')) AS p(phone)
     WHERE o."workspaceId" = ${ws} AND NOT (o.id = ANY(${own.orderIds}::text[])) AND right(regexp_replace(p.phone, '[^0-9]', '', 'g'), 9) = ANY(${found}::text[])
    UNION ALL SELECT 1 FROM "CustomerAddress" WHERE "workspaceId" = ${ws} AND right(regexp_replace(phone, '[^0-9]', '', 'g'), 9) = ANY(${found}::text[]) LIMIT 1`
  return !!hit
}

async function otherStreet(text: string, own: Own): Promise<boolean> {
  if (!HOUSE.test(text)) return false
  const said = plainLine(text)
  // Only lines with a house number that stands in the text are read; the words are compared here, in one spelling.
  const houses = [...new Set(said.match(/(?<!\d)\d{1,4}(?!\d)/g) ?? [])]
  if (!houses.length) return false
  const house = `(^|[^0-9])(${houses.join('|')})([^0-9]|$)`
  const ws = workspaceIdForQuery()
  const rows = await prisma.$queryRaw<{ line: string }[]>`
    SELECT DISTINCT a.line FROM "Order" o, LATERAL (VALUES (o."shippingAddress"->>'line1'), (o."shippingAddress"->>'addressLine1'), (o."shippingAddress"->>'AddressLine1'), (o."shippingAddress"->>'address1'), (o."shippingAddress"->>'street'), (o."shippingAddressOverride"->>'addressLine1')) AS a(line)
     WHERE o."workspaceId" = ${ws} AND NOT (o.id = ANY(${own.orderIds}::text[])) AND a.line ~ ${house}
    UNION SELECT line1 FROM "CustomerAddress" WHERE "workspaceId" = ${ws} AND line1 ~ ${house}`
  return rows.some(({ line }) => { const plain = plainLine(line); return isStreet(plain) && !own.lines.has(plain) && said.includes(plain) })
}

/**
 * Why these words may not go to this buyer, in one or two plain sentences; null = they may. Without `about` the text goes to many buyers (or
 * is a pattern for them): then no buyer's data at all may stand in it. READ ONLY.
 */
export async function leakIn(texts: readonly (string | null | undefined)[], about: { orderId?: string | null; threadId?: string | null } = {}): Promise<string | null> {
  const given = texts.filter((text): text is string => !!text?.trim())
  const secret = given.map(secretIn).find(Boolean)
  if (secret) return secret
  const text = given.join('\n')
  if (!/[\d@]/.test(text)) return null
  const many = !about.orderId && !about.threadId
  const own = await ownOf(about)
  const whose = many ? 'a buyer, and this text goes to many' : 'another buyer'
  const number = await otherOrder(text, own)
  if (number) return many
    ? `Your words name the order ${number}, and this text goes to many buyers. Take the number out. ${NOTHING}`
    : `Your words name the order ${number}: it is not an order of this buyer. Read the chat again and take the number out. ${NOTHING}`
  if (await otherParcel(text, own)) return `Your words hold the tracking number of a parcel of ${whose}. Take it out. ${NOTHING}`
  if (await otherMail(text, own)) return `Your words hold the e-mail address of ${whose}. Take it out. ${NOTHING}`
  if (await otherPhone(text, own)) return `Your words hold the phone number of ${whose}. Take it out. ${NOTHING}`
  if (await otherStreet(text, own)) return `Your words hold the street of ${whose}. Take it out. ${NOTHING}`
  return null
}
