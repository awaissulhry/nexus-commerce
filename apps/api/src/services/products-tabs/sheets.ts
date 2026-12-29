/**
 * "Print sheets": a price list of the ticked products, or one sheet for each, for shops, for us, or for everybody. The window draws
 * the pages of `sheetPages`; "Download" and "Send by mail" make the same pages as a PDF on the server.
 */
import prisma from '../../db.js'
import { likeEscaped } from '../../lib/like-pattern.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { envEnabled } from '../../utils/env-flag.js'
import { logger } from '../../utils/logger.js'
import { resolveBusinessIdentity } from '../business-identity.service.js'
import { mailRefusedWords, mailsHeldWords, pressedMailsLeave, sendEmail } from '../email/transport.js'
import type { Actor } from '../pim/family-moves.service.js'
import { SHEET_LANGS, sheetProducts, type SheetLang } from './sheet-data.js'
import { measure, qrOf, sheetPdf } from './sheet-pdf.js'
import { firstLang, sheetPages, titleFor, type SheetAsk, type SheetHouse, type SheetPage } from './sheet-pages.js'

export class SheetError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }
export const MAX_SHEETS = 200
export interface SheetsView { pages: SheetPage[]; products: Array<{ id: string; name: string }>; /** Products without their own words in a language that is printed. */ lacks: Array<{ lang: SheetLang; ids: string[] }>; noCode: number; title: string; mail: { on: boolean; words: string | null } }

const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')
/** What came from the page, checked: a wrong value is refused, never guessed. */
export function sheetAsk(raw: Record<string, unknown>): { ids: string[]; ask: SheetAsk } {
  const ids = Array.isArray(raw.ids) ? [...new Set(raw.ids.filter((x): x is string => typeof x === 'string' && !!x))] : []
  if (!ids.length) throw new SheetError('Tick at least one product.', 400)
  if (ids.length > MAX_SHEETS) throw new SheetError(`One file holds at most ${MAX_SHEETS} products. Tick fewer.`, 400)
  const one = <V extends string>(value: unknown, list: readonly V[], what: string): V => { if (!list.includes(value as V)) throw new SheetError(`Choose ${what}.`, 400); return value as V }
  const percent = Number(raw.percent ?? 40), until = raw.until === null || raw.until === undefined || raw.until === '' ? null : String(raw.until)
  if (!(percent >= 0 && percent < 100)) throw new SheetError('“Price for the shop” is a number from 0 to 99.', 400)
  if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until)))) throw new SheetError('“Good until” is not a day.', 400)
  return { ids, ask: { kind: one(raw.kind, ['LIST', 'SHEET'], 'price list or sheets'), who: one(raw.who, ['SHOPS', 'INSIDE', 'PUBLIC'], 'for whom it is'), lang: one(raw.lang, [...SHEET_LANGS, 'both'] as const, 'a language'), paper: one(raw.paper ?? 'A4', ['A4', 'LETTER', 'A5'], 'a paper'), photo: raw.photo !== false, price: raw.price !== false, codes: raw.codes !== false, papers: raw.papers !== false, percent, until, title: line(raw.title, 80), minOrder: line(raw.minOrder, 30), delivery: line(raw.delivery, 30) } }
}
const SHEETS: Record<SheetLang, string> = { it: 'Schede prodotto', en: 'Product sheets', de: 'Produktblätter', fr: 'Fiches produit', es: 'Fichas de producto' }
const MAIL: Record<SheetLang, string> = { it: 'Buongiorno,\n\nin allegato trovate il documento.', en: 'Hello,\n\nPlease find the document attached.', de: 'Guten Tag,\n\nanbei erhalten Sie das Dokument.', fr: 'Bonjour,\n\nVous trouverez le document en pièce jointe.', es: 'Hola:\n\nAdjuntamos el documento.' }
const nameOf = (ask: SheetAsk) => (ask.kind === 'LIST' ? ask.title || titleFor(ask.who, firstLang(ask.lang)) : SHEETS[firstLang(ask.lang)])
async function house(): Promise<SheetHouse> {
  const b = await prisma.brandSettings.findFirst({ select: { companyName: true, contactEmail: true, logoUrl: true } })
  const workspace = b?.companyName?.trim() ? null : await prisma.workspace.findFirst({ where: { id: workspaceIdForQuery() }, select: { name: true } })
  return { name: b?.companyName?.trim() || workspace?.name || '', mail: b?.contactEmail?.trim() || null, logo: b?.logoUrl && /^https:\/\//.test(b.logoUrl) ? b.logoUrl : null }
}
/** Hundredths of a point: nobody sees more, and the answer is half as long. */
const rounded = <M extends object>(m: M): M => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 100) / 100 : v])) as M
async function make(ids: readonly string[], ask: SheetAsk) {
  const [products, from] = await Promise.all([sheetProducts(ids, ask.who === 'INSIDE'), house()])
  if (!products.length) throw new SheetError('These products are not here any more.', 404)
  return { products, house: from, pages: sheetPages(products, ask, from, measure, qrOf, new Date()).map((p) => ({ ...p, marks: p.marks.map(rounded) })) }
}
/** A mail to a shop is a message to a person outside: it goes only after a press, and only when mails may leave (transport.ts). */
const lands = () => pressedMailsLeave('NEXUS_ENABLE_SHEET_MAIL')
const heldMail = async () => `${(await mailsHeldWords()) ?? 'Sending is switched off on this server.'} Download the PDF and send it yourself.`
export async function sheetsView(ids: readonly string[], ask: SheetAsk): Promise<SheetsView> {
  const { products, pages } = await make(ids, ask), on = await lands(), langs = ask.lang === 'both' ? (['it', 'en'] as const) : [ask.lang]
  return {
    pages, products: products.map((p) => ({ id: p.id, name: p.name[firstLang(ask.lang)] })), lacks: langs.map((lang) => ({ lang, ids: products.filter((p) => p.lacks.includes(lang)).map((p) => p.id) })).filter((l) => l.ids.length),
    noCode: ask.codes ? products.reduce((n, p) => n + p.colours.reduce((k, c) => k + c.sizes.filter((z) => !z.code).length, 0), 0) : 0, title: titleFor(ask.who, firstLang(ask.lang)), mail: { on, words: on ? null : await heldMail() },
  }
}
const WHO = { SHOPS: 'shops', INSIDE: 'ONLY-FOR-US', PUBLIC: 'everybody' } as const
/** The name of the file says for whom it is. */
export const sheetFileName = (ask: SheetAsk, first: string, now = new Date()) => `${[ask.kind === 'LIST' ? nameOf(ask) : first, WHO[ask.who], now.toISOString().slice(0, 10)].join(' ').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90)}.pdf`
export async function sheetsPdf(ids: readonly string[], ask: SheetAsk): Promise<{ bytes: Buffer; name: string; pages: number; photosMissing: number }> {
  const made = await make(ids, ask), first = made.products.length === 1 ? made.products[0].sku : `${made.products.length} products`, { bytes, photosMissing } = await sheetPdf(made.pages, { title: nameOf(ask), author: made.house.name })
  return { bytes, name: sheetFileName(ask, first), pages: made.pages.length, photosMissing }
}

/** Mails the PDF. "Inside" goes only to people of the team; a mail to anybody else with our costs in it is refused. */
export async function mailSheets(ids: readonly string[], ask: SheetAsk, mail: { to: string; words: string }, actor: Actor & { email?: string | null }): Promise<{ to: string; pages: number }> {
  const to = mail.to.trim().toLowerCase()
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(to)) throw new SheetError('This is not an e-mail address.', 400)
  if (ask.who === 'INSIDE') { const inTeam = await prisma.workspaceMembership.count({ where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active', email: { equals: likeEscaped(to), mode: 'insensitive' } } } }); if (!inTeam) throw new SheetError('“Inside” sheets show your cost. They go only to people of your team.', 403) }
  if (!(await lands())) throw new SheetError(await heldMail())
  const found = await resolveBusinessIdentity()
  if (!found.ok) throw new SheetError('Settings › Company needs a name and an e-mail first: the shop must see who writes.')
  const pdf = await sheetsPdf(ids, ask)
  if (pdf.bytes.length > 18 * 1024 * 1024) throw new SheetError('The PDF is too big for a mail. Take fewer products, or leave the photos out.', 413)
  const words = mail.words.trim().slice(0, 2_000), subject = `${nameOf(ask)} · ${found.identity.brandName}`
  const text = words || MAIL[firstLang(ask.lang)]
  const sent = await sendEmail({ to, ...(found.identity.emailFrom ? { from: found.identity.emailFrom } : {}), replyTo: actor.email || found.identity.supportEmail, subject, text: `${text}\n\n${found.identity.brandName}`, tag: 'print-sheets', attachments: [{ filename: pdf.name, content: pdf.bytes, contentType: 'application/pdf' }] })
  if (!sent.ok) {
    logger.warn('print sheets: the mail did not go out', { error: sent.error })
    throw new SheetError(await mailRefusedWords(sent, found.identity.emailFrom), 502)
  }
  await prisma.auditLog.create({ data: { entityType: 'Product', entityId: ids[0], action: 'export', userId: actor.id, before: {}, after: { to, pages: pdf.pages } as never, metadata: { reason: 'print-sheets', who: ask.who, products: ids.length, mail: sent.messageId ?? null } } })
  return { to, pages: pdf.pages }
}
