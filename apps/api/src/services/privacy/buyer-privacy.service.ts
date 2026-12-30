/**
 * Settings › Data and privacy › Requests of buyers.
 *
 *   look     who it is, what we hold (counted, place by place), what may go and what must stay
 *   file     the same as a page to print (in the language of the order) or as a file for a computer
 *   forget   what may go, goes: through the SAME code as Shopify's "customers/redact" (their chats lose the person, their answer to
 *            advertising is deleted). Orders, returns, invoices and the card of the buyer stay: Nexus has no code that masks them, and the
 *            law keeps most of them for years. The page says so; it never says "everything is deleted".
 *
 * `proof` names exactly the rows that a person saw. When they changed since, or when a press comes a second time, nothing runs.
 */
import { createHash } from 'node:crypto'
import type { MessageLanguage } from '@nexus/shared/message-language'
import prisma from '../../db.js'
import { emailSha256 } from '../../lib/customer-email-hash.js'
import { logger } from '../../utils/logger.js'
import { writeSettingsAudit } from '../../utils/settings-audit.js'
import { resolveBusinessIdentity } from '../business-identity.service.js'
import { forgetWordsOf } from '../agents/buyer-text.js'
import { purgeThread } from '../messages/thread-store.js'
import { orderKeepDays, orderKeepUntil, withLastPaper } from '../orders/order-retention.js'
import { buyerLanguageOf } from '../outside/buyer-language.js'
import { redactShopifyMarketingConsent } from '../shopify/marketing-consent.service.js'
import { FILE_WORDS } from './buyer-file-words.js'
import { findBuyer, TooMany, type Asked, type OrderChoice, type Person } from './buyer-person.js'
import { NOT_READ, PLACES, type Line, type PlaceId } from './buyer-places.js'

export const DELETE_WORD = 'DELETE'
export interface Goes { chats: number; messages: number; files: number; consents: number; /** Which rows these are. */ proof: string }
export interface Look {
  state: 'one'; names: string[]; emails: string[]
  /** Their page in Orders › Buyers: notes and tax data are taken out there. */
  buyerId: string | null
  places: Array<{ id: PlaceId; count: number }>
  goes: Goes
  /** Chats that are clean but keep Amazon's masked answer address for some days. It goes by itself. */
  later: number
  /** The day the last order may go, and whether an invoice holds it. Null without orders. */
  keepUntil: { day: string; paper: boolean } | null
}
export type LookAnswer = Look | { state: 'none' } | { state: 'choose'; orders: OrderChoice[] }
export class PrivacyRefusal extends Error { constructor(readonly statusCode: 400 | 404 | 409, message: string) { super(message); this.name = 'PrivacyRefusal' } }

/** A chat still holds the person until it was cleaned after their last word. */
const stillHolds = (chat: { purgedAt: Date | null; lastInAt: Date | null }) => !chat.purgedAt || (!!chat.lastInAt && chat.lastInAt > chat.purgedAt)

async function whatGoes(p: Person): Promise<{ goes: Goes; later: number; chatIds: string[]; consentAt: string[] }> {
  const hashes = p.emails.flatMap((email) => emailSha256(email) ?? [])
  const [chats, consents] = await Promise.all([
    prisma.buyerThread.findMany({ where: { id: { in: p.chatIds } }, orderBy: { id: 'asc' }, select: { id: true, purgedAt: true, lastInAt: true, replyTo: true } }),
    prisma.shopifyMarketingConsent.findMany({ where: { emailSha256: { in: hashes } }, orderBy: { id: 'asc' }, select: { id: true, connectionId: true } }),
  ])
  const open = chats.filter(stillHolds), chatIds = open.map((chat) => chat.id)
  const [messages, files] = await Promise.all([prisma.buyerMessage.count({ where: { threadId: { in: chatIds } } }), prisma.buyerMessageFile.count({ where: { message: { threadId: { in: chatIds } } } })])
  const proof = createHash('sha256').update(JSON.stringify([open.map((chat) => [chat.id, chat.lastInAt]), messages, files, consents.map((c) => c.id)])).digest('hex')
  return { goes: { chats: open.length, messages, files, consents: consents.length, proof }, later: chats.filter((chat) => !stillHolds(chat) && chat.replyTo).length, chatIds, consentAt: [...new Set(consents.map((c) => c.connectionId))] }
}

async function countPlaces(p: Person): Promise<Look['places']> {
  const out: Look['places'] = []
  // One after the other: a page that somebody opens once a month must not take ten connections.
  for (const place of PLACES) out.push({ id: place.id, count: await place.count(p) })
  return out
}

async function keepUntil(p: Person): Promise<Look['keepUntil']> {
  if (!p.orderIds.length) return null
  const orders = await withLastPaper(await prisma.order.findMany({ where: { id: { in: p.orderIds } }, select: { id: true, purchaseDate: true, createdAt: true } })), keep = await orderKeepDays()
  const last = orders.map((order) => orderKeepUntil(order, keep)).reduce((a, b) => (b.until > a.until ? b : a))
  return { day: last.until.toISOString(), paper: last.paper }
}

async function person(asked: Asked): Promise<Exclude<Awaited<ReturnType<typeof findBuyer>>, never>> {
  try { return await findBuyer(asked) } catch (error) { if (error instanceof TooMany) throw new PrivacyRefusal(409, error.message); throw error }
}
const onePerson = async (asked: Asked): Promise<Person> => {
  const found = await person(asked)
  if (found.state === 'one') return found.person
  throw new PrivacyRefusal(found.state === 'none' ? 404 : 409, found.state === 'none' ? 'Nexus holds nothing under this.' : 'More than one order has this number. Choose one.')
}

export async function lookAtBuyer(asked: Asked): Promise<LookAnswer> {
  const found = await person(asked)
  if (found.state !== 'one') return found
  const p = found.person, places = await countPlaces(p)
  if (places.every((one) => one.count === 0)) return { state: 'none' }
  const { goes, later } = await whatGoes(p), card = await prisma.customer.findFirst({ where: { id: { in: p.customerIds }, joinedIntoId: null }, select: { id: true } })
  return { state: 'one', names: p.names, emails: p.emails, buyerId: card?.id ?? null, places, goes, later, keepUntil: await keepUntil(p) }
}

// ── The file for the buyer ──────────────────────────────────────────

const esc = (value: string) => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
interface ChatLine { mine: boolean; at: Date; text: string; files: string[] }

export async function buyerFile(asked: Asked, format: 'print' | 'json', now = new Date()): Promise<{ name: string; mime: string; body: string }> {
  const p = await onePerson(asked)
  const filled: Array<{ id: PlaceId; rows: Array<{ row: unknown; lines: Line[] }> }> = []
  for (const place of PLACES) { const rows = await place.rows(p); if (rows.length) filled.push({ id: place.id, rows }) }
  if (!filled.length) throw new PrivacyRefusal(404, 'Nexus holds nothing under this.')
  const [identity, policy, last] = await Promise.all([
    resolveBusinessIdentity(), prisma.dataRetentionPolicy.findFirst({ select: { policies: true } }),
    prisma.order.findFirst({ where: { id: { in: p.orderIds } }, orderBy: { createdAt: 'desc' }, select: { marketplace: true, shippingAddress: true, shippingAddressOverride: true } }),
  ])
  const days = Number((policy?.policies as Record<string, unknown> | null)?.webhookEvents) || 90
  const shop = identity.ok ? identity.identity : null, language: MessageLanguage = last ? buyerLanguageOf(last) : 'en', stamp = now.toISOString().slice(0, 10)
  await writeSettingsAudit({ key: 'buyer-privacy', action: 'create', before: null, after: { places: filled.length, rows: filled.reduce((sum, one) => sum + one.rows.length, 0) }, metadata: { event: 'buyer_file_made', format } })
  if (format === 'json') {
    const body = { madeAt: now.toISOString(), shop: shop?.brandName ?? null, searchedBy: { emails: p.emails, ebayNames: p.ebayNames }, data: Object.fromEntries(filled.map(({ id, rows }) => [id, rows.map((one) => one.row)])), notInThisFile: NOT_READ.map(({ id }) => { const words = FILE_WORDS.en.notRead[id as keyof typeof FILE_WORDS.en.notRead]; return typeof words === 'function' ? words(days) : words }) }
    return { name: `buyer-data-${stamp}.json`, mime: 'application/json; charset=utf-8', body: JSON.stringify(body, (_key, value) => (typeof value === 'bigint' ? value.toString() : value), 2) }
  }
  const w = FILE_WORDS[language]
  const day = (at: Date) => new Intl.DateTimeFormat(w.dates, { timeZone: 'Europe/Rome', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(at)
  const shown = (value: unknown): string => {
    if (value === null || value === undefined || value === '') return ''
    if (value instanceof Date) return esc(day(value))
    if (Array.isArray(value)) return value.map(shown).filter(Boolean).join(', ')
    if (typeof value === 'object') return Object.values(value).map(shown).filter(Boolean).join(', ')
    return esc(String(value)).replace(/\n/g, '<br>')
  }
  const chat = (lines: ChatLine[]) => `<ol>${lines.map((m) => `<li><b>${m.mine ? w.you : w.we}</b>, ${esc(day(m.at))}<br>${shown(m.text)}${m.files.length ? `<br><small>${w.lines.files}: ${shown(m.files)}</small>` : ''}</li>`).join('')}</ol>`
  const section = ({ id, rows }: (typeof filled)[number]) => `<section><h2>${esc(w.places[id])} <small>${rows.length}</small></h2>${rows.map(({ lines }) => `<dl>${lines.map(([key, value]) => { const html = key === 'chat' ? chat(value as ChatLine[]) : shown(value); return html ? `<dt>${esc(w.lines[key] ?? key)}</dt><dd>${html}</dd>` : '' }).join('')}</dl>`).join('')}</section>`
  const notRead = NOT_READ.map(({ id }) => { const words = w.notRead[id as keyof typeof w.notRead]; return `<li>${esc(typeof words === 'function' ? words(days) : words)}</li>` }).join('')
  const title = w.title(shop?.brandName ?? '')
  return {
    name: `buyer-data-${stamp}.html`, mime: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{font:14px/1.5 system-ui,sans-serif;color:#111;max-width:760px;margin:32px auto;padding:0 16px;overflow-wrap:anywhere}h1{font-size:24px}h2{font-size:17px;margin:28px 0 8px;border-bottom:1px solid #ccc}h2 small{color:#666;font-weight:400}dl{display:grid;grid-template-columns:minmax(110px,170px) minmax(0,1fr);gap:2px 12px;margin:0 0 12px;padding:8px 0;border-bottom:1px solid #eee;break-inside:avoid}dt{color:#555}dd{margin:0}ol{margin:0;padding-left:18px}</style></head><body><h1>${esc(title)}</h1><p>${esc(w.intro(day(now)))}</p><p>${esc(w.found)}: ${shown([...p.emails, ...p.ebayNames])}</p>${filled.map(section).join('')}<section><h2>${esc(w.elsewhere)}</h2><ul>${notRead}</ul></section><p>${esc(w.machine)}</p>${shop ? `<p>${esc(w.ask(shop.supportEmail))}</p>` : ''}</body></html>`,
  }
}

// ── What may go, goes ───────────────────────────────────────────────

export interface Forgotten { done: { chats: number; messages: number; files: number; consents: number }; /** Chats whose files the store did not give back for deletion: press again. */ failed: number; left: Goes; later: number }

export async function forgetBuyer(input: Asked & { proof?: unknown; word?: unknown }): Promise<Forgotten> {
  if (input.word !== DELETE_WORD) throw new PrivacyRefusal(400, `Type ${DELETE_WORD} first.`)
  const p = await onePerson(input), { goes, chatIds, consentAt } = await whatGoes(p)
  if (goes.chats + goes.consents === 0) throw new PrivacyRefusal(409, 'Nothing is left that may go. It was deleted before.')
  if (input.proof !== goes.proof) throw new PrivacyRefusal(409, 'Something changed since you looked. Look again, then press again.')
  let failed = 0, consents = 0
  await forgetWordsOf(p.chatIds, p.orderIds)
  for (const id of chatIds) {
    try { await purgeThread(id) } catch (error) { failed++; logger.error('[buyer-privacy] a chat could not be cleaned', { threadId: id, error: error instanceof Error ? error.message : String(error) }) }
  }
  for (const connectionId of consentAt) for (const email of p.emails) consents += await redactShopifyMarketingConsent({ customer: { email } }, { connectionId })
  const after = await whatGoes(p)
  const done = { chats: goes.chats - after.goes.chats, messages: goes.messages - after.goes.messages, files: goes.files - after.goes.files, consents }
  // The history says that it was done and how much, never for whom.
  if (done.chats + done.consents > 0) await writeSettingsAudit({ key: 'buyer-privacy', action: 'delete', before: goesCounts(goes), after: goesCounts(after.goes), metadata: { event: 'buyer_forgotten', failed } })
  return { done, failed, left: after.goes, later: after.later }
}
const goesCounts = ({ chats, messages, files, consents }: Goes) => ({ chats, messages, files, consents })
