/**
 * Listings › one product in all markets › Papers: the law papers of a product, its files, the history, and who is told before a
 * paper ends. A paper is one row for each product it is for; the rows of one paper share `paperKey`. A new paper takes the place
 * of the old one, which stays in the history. Files lie in the private store (`messages/file-store.ts`), never under a public link.
 */
import { randomUUID } from 'node:crypto'
import type { ProductCertificate } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { resolveBusinessIdentity } from '../business-identity.service.js'
import { languageName } from '../content/content-ai.js'
import { mailsLeave, sendEmail } from '../email/transport.js'
import { fileStoreProblem, getFile, putFile, removeFiles } from '../messages/file-store.js'
import type { Actor } from '../pim/family-moves.service.js'
import { buyerFileProblem, buyerLinks, buyerPapers, type BuyerPaper } from './buyer-paper.js'
import { saveEdits } from './save-edits.js'
import { nothingRead, readPaper, type PaperFacts } from './paper-read.js'
import { daysTo, fullDay, isProtective, isTestPaper, KIND_NAME, newest, openRows, paperRows, WARN_DAYS, type PaperRow } from './papers-need.js'
import { pdfText } from './pdf-text.js'
import { readSpots } from './places.js'
import { catalogue } from './texts-read.js'
import { coloursOf, readUnits, sizeWord, type Unit } from './units.js'

export class PaperError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }
export const PAPER_MAX_BYTES = 15 * 1024 * 1024, KEEP_DELETED_DAYS = 30
/** Rows that still count. For every reader of `ProductCertificate`. */
export const LIVE_PAPER = { deletedAt: null, replacedAt: null } as const

export interface PaperView { id: string; kind: string; number: string | null; rule: string | null; level: string | null; givenBy: string | null; from: string | null; until: string | null; colours: string[]; sizes: string[]; notes: string | null; file: { name: string; bytes: number | null; pages: number | null; href: string } | null; replaced: string | null; by: string | null; also: Array<{ id: string; name: string }> }
export interface PapersPage {
  id: string; name: string; rows: PaperRow[]; open: number; papers: PaperView[]; colours: string[]; sizes: string[]; hsCode: string | null
  /** Products a paper can be for too: the same kind first. */
  others: Array<{ id: string; name: string; sku: string; same: boolean; hasPaper: boolean }>
  all: { ending: Array<{ id: string; name: string; until: string; days: number }>; endingBefore: string; without: Array<{ id: string; name: string; unfinished: boolean }> }
  /** `mailsOn`: a mail can leave this server now; without it the bell alone tells them. */
  warn: { days: number; mail: boolean; mailsOn: boolean; people: Array<{ id: string; name: string; on: boolean }> }
  /** Why no file can be kept on this server; null = files are kept. */
  noFiles: string | null
  /** The paper for the buyer: one link for each language, for the whole business; and why no file can be taken for it. */
  buyer: { papers: BuyerPaper[]; noFiles: string | null }
}
const iso = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null
const idsOf = (u: Unit) => [...new Set([u.id, ...u.sizes.map((s) => s.id)])]
const LEATHER = /\b(?:leather|pelle|cuoio|leder|cuir|cuero|piel|suede|nubuck|scamosciat)/i, NO_LEATHER = /(?:faux|eco|synthetic|artificial|kunst|simil|vegan|imitation|finta|sintetic)[\s-]*(?:leather|pelle|leder|cuir|cuero|piel)|(?:pelle|leather|cuir|leder)\s*(?:sintetic|synth|ecologic|vegan)/gi
/** Real leather by the material a person wrote down; null = nobody wrote it down. */
export function hasLeather(attributes: unknown): boolean | null {
  const said = Object.entries((attributes ?? {}) as Record<string, unknown>).filter(([k]) => /material|fabric|tessuto|leather|stoff|matiere|matière/i.test(k)).map(([, v]) => JSON.stringify(v ?? '')).join(' ').replace(/["[\]{}]/g, ' ').trim()
  return said.replace(/\s/g, '') ? LEATHER.test(said.replace(NO_LEATHER, ' ')) : null
}

async function unitOf(id: string): Promise<Unit> {
  const direct = (await readUnits({ ids: [id] })).find((u) => u.id === id || u.sizes.some((s) => s.id === id)), unit = direct?.kind === 'loose' ? (await readUnits()).find((u) => u.sizes.some((s) => s.id === id)) : direct
  if (!unit) throw new PaperError('This product is not here any more.', 404)
  return unit
}
const settings = () => prisma.brandSettings.findFirst({ select: { id: true, companyName: true, addressLines: true, userManualUrls: true, paperWarnDays: true, paperWarnMail: true, paperWarnUserIds: true } })
/** "50100 Firenze FI" → "Firenze": the town of the last line that has a postal code. */
export const townOf = (lines: readonly string[]) => [...lines].reverse().map((l) => /\b\d{4,6}\b\s*[-,]?\s*([^\d,(]+)/.exec(l)?.[1].trim().replace(/\s+[A-Z]{2}$/, '')).find(Boolean) ?? null

/** Everything the rows need, for one unit. Shared with "Ready per market". */
export async function needOf(unit: Unit) {
  const root = unit.kind === 'family' ? unit.id : unit.sizes[0].id
  const [product, certificates, brand, spots] = await Promise.all([
    prisma.product.findUniqueOrThrow({ where: { id: root }, select: { hsCode: true, ppeCategory: true, garmentClass: true, productType: true, impactProtectors: true, declarationOfConformityUrl: true, categoryAttributes: true } }),
    prisma.productCertificate.findMany({ where: { productId: { in: idsOf(unit) }, deletedAt: null }, orderBy: { createdAt: 'desc' } }), settings(), readSpots(),
  ])
  const at = new Set([...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => l.live).map((l) => `${l.channel}:${l.market}`)), seen = new Map<string, { code: string; name: string; market: string }>()
  for (const spot of spots) if (at.has(spot.key) && !['SHOPIFY', 'ETSY'].includes(spot.channel)) { const code = spot.languages[0]; if (code && !seen.has(code)) seen.set(code, { code, name: languageName(code), market: spot.market }) }
  const colours = coloursOf(unit).map((c) => c.name).filter((n): n is string => !!n), warnDays = brand?.paperWarnDays ?? WARN_DAYS
  const input = { product, type: unit.type, certificates, colours, warnDays, now: new Date(), leather: hasLeather(product.categoryAttributes), buyerLanguages: [...seen.values()], manuals: Object.keys(buyerLinks(brand?.userManualUrls)), person: { name: brand?.companyName?.trim() || null, town: townOf(brand?.addressLines ?? []) }, toUk: spots.some((s) => s.market === 'UK' || s.market === 'GB') }
  return { root, product, certificates, brand, colours, input }
}

const view = (c: ProductCertificate, also: PaperView['also']): PaperView => ({
  id: c.id, kind: c.certType, number: c.certNumber, rule: c.standard, level: c.level, givenBy: c.issuingBody, from: iso(c.issuedAt), until: iso(c.expiresAt), colours: c.colours, sizes: c.sizes, notes: c.notes, replaced: iso(c.replacedAt), by: c.createdByName, also,
  file: c.fileKey ? { name: c.fileName ?? 'paper.pdf', bytes: c.fileBytes, pages: c.filePages, href: `/products-tabs/papers/file/${c.id}` } : c.fileUrl && /^https?:\/\//i.test(c.fileUrl) ? { name: c.fileUrl.split('/').pop() || 'paper', bytes: null, pages: null, href: c.fileUrl } : null,
})

/** "Giacca", "Guanti": a kind of product holds more than one sort of thing, and a paper is for one sort. */
const firstWord = (name: string) => name.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
export async function papersPage(id: string): Promise<PapersPage> {
  const unit = await unitOf(id), [need, { units }, everywhere, people] = await Promise.all([needOf(unit), catalogue(), prisma.productCertificate.findMany({ where: { ...LIVE_PAPER }, select: { id: true, productId: true, certType: true, standard: true, expiresAt: true, paperKey: true, colours: true } }), team()])
  const now = new Date(), home = new Map<string, Unit>(); for (const u of units) for (const p of idsOf(u)) home.set(p, u)
  const byUnit = new Map<string, typeof everywhere>(); for (const c of everywhere) { const u = home.get(c.productId); if (u) byUnit.set(u.id, [...(byUnit.get(u.id) ?? []), c]) }
  const gear = new Map((await prisma.product.findMany({ where: { id: { in: units.map((u) => u.id) } }, select: { id: true, ppeCategory: true, garmentClass: true, impactProtectors: true } })).map((p) => [p.id, p])), none = { ppeCategory: null, garmentClass: null, impactProtectors: null }
  const before = new Date(now.getTime() + Math.max(90, need.input.warnDays) * 86_400_000), sold = units.filter((u) => u.status !== 'INACTIVE')
  const ending = sold.flatMap((u) => { const c = newest((byUnit.get(u.id) ?? []).filter(isTestPaper)); return c?.expiresAt && c.expiresAt < before ? [{ id: u.id, name: u.name.trim(), until: fullDay(c.expiresAt), days: daysTo(c.expiresAt, now) }] : [] }).sort((a, b) => a.days - b.days)
  const without = sold.filter((u) => isProtective({ product: gear.get(u.id) ?? none, type: u.type }) && !(byUnit.get(u.id) ?? []).some(isTestPaper)).map((u) => ({ id: u.id, name: u.name.trim() || u.sku, unfinished: u.status === 'DRAFT' }))
  const sameKey = (c: ProductCertificate) => (c.paperKey ? [...new Map(everywhere.filter((x) => x.paperKey === c.paperKey).flatMap((x) => { const u = home.get(x.productId); return u && u.id !== unit.id ? [[u.id, { id: u.id, name: u.name.trim() }] as const] : [] })).values()] : [])
  const rows = paperRows(need.input), chosen = new Set(need.brand?.paperWarnUserIds ?? [])
  return {
    id: unit.id, name: unit.name.trim(), rows, open: openRows(rows), papers: need.certificates.map((c) => view(c, sameKey(c))), colours: need.colours, sizes: [...new Set(unit.sizes.map((s) => sizeWord(s.size)))], hsCode: need.product.hsCode,
    others: units.filter((u) => u.id !== unit.id && u.name.trim()).map((u) => ({ id: u.id, name: u.name.trim(), sku: u.sku, same: !!unit.type && u.type === unit.type && firstWord(u.name) === firstWord(unit.name), hasPaper: (byUnit.get(u.id) ?? []).some(isTestPaper) })).sort((a, b) => Number(b.same) - Number(a.same) || Number(a.hasPaper) - Number(b.hasPaper) || a.name.localeCompare(b.name)),
    all: { ending, endingBefore: fullDay(before), without }, warn: { days: need.input.warnDays, mail: need.brand?.paperWarnMail ?? true, mailsOn: await mailsLeave(), people: people.map((p) => ({ id: p.id, name: p.name, on: chosen.size ? chosen.has(p.id) : p.owner })) }, noFiles: fileStoreProblem(), buyer: { papers: buyerPapers(need.brand?.userManualUrls, need.input.buyerLanguages), noFiles: buyerFileProblem() },
  }
}
async function team(): Promise<Array<{ id: string; name: string; email: string; owner: boolean }>> {
  const workspaceId = workspaceIdForQuery(), rows = await prisma.workspaceMembership.findMany({ where: { workspaceId, status: 'active', user: { status: 'active' } }, orderBy: { createdAt: 'asc' }, select: { userId: true, user: { select: { displayName: true, email: true } }, roles: { select: { role: { select: { key: true } } } } } })
  return rows.map((m) => ({ id: m.userId, name: m.user.displayName || m.user.email, email: m.user.email, owner: m.roles.some((r) => r.role.key === 'OWNER') }))
}

const cleanName = (name: string) => `${(name.split(/[\\/]/).pop() ?? '').replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N}. _-]/gu, '_').trim().slice(0, 80) || 'paper'}.pdf`
const prefix = () => `papers/${workspaceIdForQuery()}/`
export interface PaperFile { key: string | null; name: string; bytes: number; pages: number }
/** Takes a PDF: keeps it in the private store and reads what it says. Without a store it is still read, and the answer says that it was not kept. */
export async function takePaperFile(bytes: Buffer, name: string): Promise<{ file: PaperFile; read: PaperFacts | null; noFiles: string | null }> {
  if (bytes.length > PAPER_MAX_BYTES) throw new PaperError('This file is bigger than 15 MB.', 413)
  if (!bytes.subarray(0, 1024).includes('%PDF-')) throw new PaperError('This is not a PDF. Save the paper as a PDF first.', 415)
  const words = await pdfText(bytes)
  if (!words) throw new PaperError('This PDF is broken or locked. Open it, save it again, then take the new file.', 415)
  const read = readPaper(words.text), noFiles = fileStoreProblem(), key = noFiles ? null : `${prefix()}${randomUUID()}.pdf`
  if (key) await putFile(key, bytes, 'application/pdf')
  return { file: { key, name: cleanName(name), bytes: bytes.length, pages: words.pages }, read: nothingRead(read) ? null : read, noFiles }
}
export async function openPaper(certId: string): Promise<{ bytes: Buffer; name: string }> {
  const c = await prisma.productCertificate.findUnique({ where: { id: certId }, select: { fileKey: true, fileName: true } }), bytes = c?.fileKey ? await getFile(c.fileKey) : null
  if (!bytes) throw new PaperError('This file is not there any more.', 404)
  return { bytes, name: c!.fileName ?? 'paper.pdf' }
}

export interface PaperAsk { certId?: string | null; replaces?: string | null; kind: string; number?: string | null; rule?: string | null; level?: string | null; givenBy?: string | null; from?: string | null; until?: string | null; colours?: string[]; sizes?: string[]; file?: PaperFile | null; also?: string[] }
type Row = Pick<ProductCertificate, 'certType' | 'certNumber' | 'standard' | 'level' | 'issuingBody' | 'colours' | 'sizes' | 'fileKey' | 'fileName' | 'fileBytes' | 'filePages'> & { issuedAt: string | null; expiresAt: string | null }
export interface PaperUndo { made: string[]; replaced: string[]; deleted: string[]; before: Array<{ id: string; row: Row }> }
const text = (value: unknown, max: number): string | null => { const t = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''; if (t.length > max) throw new PaperError(`A field is too long: at most ${max} letters.`, 400); return t || null }
const dayOf = (value: unknown, what: string): Date | null => { if (value === null || value === undefined || value === '') return null; const d = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null; if (!d || Number.isNaN(d.getTime()) || iso(d) !== value) throw new PaperError(`“${what}” is not a day.`, 400); return d }
const wordsOf = (list: unknown) => (Array.isArray(list) ? [...new Set(list.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))].slice(0, 60) : [])

export async function savePaper(id: string, ask: PaperAsk, actor: Actor & { ip?: string | null }): Promise<{ undo: PaperUndo; certId: string }> {
  const unit = await unitOf(id), root = (u: Unit) => (u.kind === 'family' ? u.id : u.sizes[0].id)
  if (!(ask.kind in KIND_NAME)) throw new PaperError('Choose what kind of paper this is.', 400)
  const from = dayOf(ask.from, 'From'), until = dayOf(ask.until, 'Until')
  if (from && until && until < from) throw new PaperError('“Until” is before “From”.', 400)
  if (ask.file?.key && !ask.file.key.startsWith(prefix())) throw new PaperError('This file does not belong to your business.', 400)
  const data = {
    certType: ask.kind, certNumber: text(ask.number, 80), standard: text(ask.rule, 80), level: text(ask.level, 20), issuingBody: text(ask.givenBy, 120), issuedAt: from, expiresAt: until, colours: wordsOf(ask.colours), sizes: wordsOf(ask.sizes),
    ...(ask.file === undefined ? {} : { fileKey: ask.file?.key ?? null, fileName: ask.file?.key ? cleanName(ask.file.name) : null, fileBytes: ask.file?.key ? Math.max(0, Math.trunc(Number(ask.file.bytes) || 0)) : null, filePages: ask.file?.key ? Math.max(0, Math.trunc(Number(ask.file.pages) || 0)) : null }),
  }
  if (!data.certNumber && !data.standard && !data.issuingBody && !until && !data.fileKey) throw new PaperError('The paper is empty. Take its PDF, or type the number.', 400)
  const { units } = await catalogue(), also = [...new Set(wordsOf(ask.also))].map((x) => { const u = units.find((o) => o.id === x); if (!u) throw new PaperError('A product you ticked is not here any more.'); return u }).filter((u) => u.id !== unit.id)
  const result = await prisma.$transaction(async (tx) => {
    const undo: PaperUndo = { made: [], replaced: [], deleted: [], before: [] }, stamp = { createdById: actor.id, createdByName: actor.name ?? null }
    let key = randomUUID() as string, certId = ''
    if (ask.certId) {
      const now = await tx.productCertificate.findFirst({ where: { id: ask.certId, productId: { in: idsOf(unit) }, deletedAt: null } })
      if (!now) throw new PaperError('This paper is not here any more.', 404)
      key = now.paperKey ?? key; certId = now.id
      // One paper: a repair of its number or its days counts for every product it is for.
      for (const row of now.paperKey ? await tx.productCertificate.findMany({ where: { paperKey: now.paperKey, deletedAt: null } }) : [now]) {
        undo.before.push({ id: row.id, row: { certType: row.certType, certNumber: row.certNumber, standard: row.standard, level: row.level, issuingBody: row.issuingBody, colours: row.colours, sizes: row.sizes, fileKey: row.fileKey, fileName: row.fileName, fileBytes: row.fileBytes, filePages: row.filePages, issuedAt: row.issuedAt?.toISOString() ?? null, expiresAt: row.expiresAt?.toISOString() ?? null } })
        const own = row.id === now.id
        await tx.productCertificate.update({ where: { id: row.id }, data: { ...data, ...(own ? {} : { colours: row.colours, sizes: row.sizes }), paperKey: key, toldAt: row.expiresAt?.getTime() === until?.getTime() ? row.toldAt : null } })
      }
    }
    const has = new Set((await tx.productCertificate.findMany({ where: { paperKey: key, deletedAt: null }, select: { productId: true } })).map((c) => c.productId))
    for (const u of [unit, ...also]) {
      if (u.id === unit.id && ask.certId) continue
      if (has.has(root(u))) continue
      // The old paper of the same kind stays in the history. For the other products: every one that this paper covers as a whole.
      const old = await tx.productCertificate.findMany({ where: { productId: { in: idsOf(u) }, ...LIVE_PAPER, OR: [{ paperKey: null }, { paperKey: { not: key } }] }, select: { id: true, certType: true, colours: true } })
      const goes = u.id === unit.id ? old.filter((c) => c.id === ask.replaces) : old.filter((c) => !data.colours.length && (c.certType === ask.kind || (ask.kind === 'CE' && isTestPaper(c))))
      if (goes.length) { await tx.productCertificate.updateMany({ where: { id: { in: goes.map((c) => c.id) } }, data: { replacedAt: new Date() } }); undo.replaced.push(...goes.map((c) => c.id)) }
      const made = await tx.productCertificate.create({ data: { ...data, ...(u.id === unit.id ? {} : { colours: [], sizes: [] }), productId: root(u), paperKey: key, ...stamp } })
      undo.made.push(made.id); if (u.id === unit.id) certId = made.id
    }
    await tx.auditLog.create({ data: { entityType: 'Product', entityId: root(unit), action: 'update', userId: actor.id, ip: actor.ip ?? null, before: {}, after: { paper: KIND_NAME[ask.kind], number: data.certNumber, until: iso(until) } as never, metadata: { reason: 'papers', products: 1 + also.length } } })
    return { undo, certId }
  })
  return result
}
export async function deletePaper(certId: string, actor: Actor & { ip?: string | null }): Promise<{ undo: PaperUndo; products: number }> {
  const now = await prisma.productCertificate.findFirst({ where: { id: certId, deletedAt: null } })
  if (!now) throw new PaperError('This paper is deleted already.', 404)
  const ids = now.paperKey ? (await prisma.productCertificate.findMany({ where: { paperKey: now.paperKey, deletedAt: null }, select: { id: true } })).map((c) => c.id) : [now.id]
  await prisma.productCertificate.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } })
  await prisma.auditLog.create({ data: { entityType: 'Product', entityId: now.productId, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: { paper: KIND_NAME[now.certType] ?? now.certType, number: now.certNumber } as never, after: { paper: null } as never, metadata: { reason: 'papers', products: ids.length } } })
  return { undo: { made: [], replaced: [], deleted: ids, before: [] }, products: ids.length }
}
export async function undoPaper(undo: PaperUndo): Promise<void> {
  const lists = [undo?.made, undo?.replaced, undo?.deleted].map((l) => (Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : null))
  if (lists.some((l) => !l || l.length > 1_000) || !Array.isArray(undo.before) || undo.before.length > 1_000) throw new PaperError('This cannot be taken back.', 400)
  const [made, replaced, deleted] = lists as string[][]
  await prisma.$transaction(async (tx) => {
    // What was made goes to "deleted", not away: its file is still needed when somebody presses again.
    await tx.productCertificate.updateMany({ where: { id: { in: made }, deletedAt: null }, data: { deletedAt: new Date() } })
    await tx.productCertificate.updateMany({ where: { id: { in: replaced } }, data: { replacedAt: null } })
    await tx.productCertificate.updateMany({ where: { id: { in: deleted } }, data: { deletedAt: null } })
    for (const { id, row } of undo.before) {
      if (row.fileKey && !String(row.fileKey).startsWith(prefix())) throw new PaperError('This file does not belong to your business.', 400)
      await tx.productCertificate.updateMany({ where: { id }, data: { certType: String(row.certType), certNumber: row.certNumber, standard: row.standard, level: row.level, issuingBody: row.issuingBody, colours: wordsOf(row.colours), sizes: wordsOf(row.sizes), fileKey: row.fileKey, fileName: row.fileName, fileBytes: row.fileBytes, filePages: row.filePages, issuedAt: row.issuedAt ? new Date(row.issuedAt) : null, expiresAt: row.expiresAt ? new Date(row.expiresAt) : null } })
    }
  })
}
export async function saveWarn(ask: { days?: unknown; mail?: unknown; people?: unknown }): Promise<void> {
  const days = Math.trunc(Number(ask.days))
  if (!(days >= 7 && days <= 365)) throw new PaperError('Choose between 7 and 365 days.', 400)
  const known = new Set((await team()).map((p) => p.id)), people = wordsOf(ask.people).filter((p) => known.has(p)), row = await settings()
  if (!people.length) throw new PaperError('Choose at least one person.', 400)
  const data = { paperWarnDays: days, paperWarnMail: ask.mail !== false, paperWarnUserIds: people }
  if (row) await prisma.brandSettings.update({ where: { id: row.id }, data }); else await prisma.brandSettings.create({ data })
}

const web = () => (process.env.NEXUS_WEB_URL ?? '').replace(/\/$/, ''), safe = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Once a day, for the business in context: tells the chosen people about each paper that ends soon. One time for each paper. */
export async function tellPapers(now = new Date()): Promise<{ papers: number; people: number }> {
  const brand = await settings(), days = brand?.paperWarnDays ?? WARN_DAYS, chosen = new Set(brand?.paperWarnUserIds ?? [])
  const due = await prisma.productCertificate.findMany({ where: { ...LIVE_PAPER, toldAt: null, expiresAt: { not: null, lte: new Date(now.getTime() + days * 86_400_000) }, product: { deletedAt: null } }, orderBy: { expiresAt: 'asc' }, take: 500, select: { id: true, certType: true, paperKey: true, expiresAt: true, productId: true, product: { select: { name: true, sku: true, parentId: true } } } })
  if (!due.length) return { papers: 0, people: 0 }
  const everybody = await team(), people = everybody.filter((p) => (chosen.size ? chosen.has(p.id) : p.owner)), papers = [...new Map(due.map((c) => [c.paperKey ?? c.id, c])).values()]
  if (!people.length) return { papers: papers.length, people: 0 }
  const line = (c: (typeof due)[number]) => { const left = daysTo(c.expiresAt!, now); return `${KIND_NAME[c.certType] ?? c.certType} of ${c.product.name?.trim() || c.product.sku} ${left < 0 ? 'ended' : 'ends'} on ${fullDay(c.expiresAt!)}` }
  // Marked first: a mail service that hangs never makes the bell ring twice.
  const { count } = await prisma.productCertificate.updateMany({ where: { id: { in: due.map((c) => c.id) }, toldAt: null }, data: { toldAt: now } })
  if (!count) return { papers: 0, people: 0 }
  const address = (c: (typeof due)[number]) => `/listings?product=${c.product.parentId ?? c.productId}&tab=papers`
  const title = papers.length === 1 ? line(papers[0]) : `${papers.length} law papers end soon`, body = papers.length === 1 ? 'Put in the new paper before that.' : papers.slice(0, 5).map(line).join(' · ')
  await prisma.notification.createMany({ data: people.map((p) => ({ userId: p.id, type: 'paper-ends', severity: 'warn', title, body, entityType: 'Product', entityId: papers[0].productId, href: address(papers[0]) })) })
  if (brand?.paperWarnMail ?? true) {
    const found = await resolveBusinessIdentity().catch(() => null), from = found && found.ok ? found.identity.emailFrom : undefined, workspace = workspaceIdForQuery(), link = web() ? `${web()}/w/${workspace}${address(papers[0])}` : ''
    for (const p of people) await sendEmail({ to: p.email, ...(from ? { from } : {}), subject: title.slice(0, 180), tag: 'paper-ends', text: `${papers.map(line).join('\n')}\n\nPut in the new paper before that.${link ? `\n${link}` : ''}`, html: `<div style="font-family:sans-serif;overflow-wrap:anywhere;max-width:520px;margin:0 auto;padding:24px"><p>${papers.map((c) => safe(line(c))).join('<br>')}</p><p>Put in the new paper before that.</p>${link ? `<p><a href="${safe(link)}">Open the papers</a></p>` : ''}</div>` }).catch((error) => logger.warn('papers: a mail did not leave', { error: error instanceof Error ? error.message : String(error) }))
  }
  return { papers: papers.length, people: people.length }
}
/** After 30 days a deleted paper is gone for good, and its file with it when no other row needs it. */
export async function forgetDeletedPapers(now = new Date()): Promise<number> {
  const old = await prisma.productCertificate.findMany({ where: { deletedAt: { lt: new Date(now.getTime() - KEEP_DELETED_DAYS * 86_400_000) } }, select: { id: true, fileKey: true }, take: 500 })
  if (!old.length) return 0
  await prisma.productCertificate.deleteMany({ where: { id: { in: old.map((c) => c.id) } } })
  const keys = [...new Set(old.flatMap((c) => c.fileKey ?? []))], needed = new Set((await prisma.productCertificate.findMany({ where: { fileKey: { in: keys } }, select: { fileKey: true } })).map((c) => c.fileKey))
  if (!fileStoreProblem()) await removeFiles(keys.filter((k) => !needed.has(k)))
  return old.length
}
/** The customs code: written where it is empty, and where the old code of this product stood. A size with another code keeps it. */
export async function saveHs(id: string, value: unknown, actor: Actor & { ip?: string | null }): Promise<{ undo: Array<{ id: string; value: string | null }> }> {
  const code = typeof value === 'string' ? value.replace(/[.\s]/g, '') : ''
  if (code && !/^\d{6}(?:\d{2}(?:\d{2})?)?$/.test(code)) throw new PaperError('A customs code has 6, 8 or 10 numbers.', 400)
  const unit = await unitOf(id), rows = await prisma.product.findMany({ where: { id: { in: idsOf(unit) } }, select: { id: true, hsCode: true } }), root = unit.kind === 'family' ? unit.id : unit.sizes[0].id, was = rows.find((r) => r.id === root)?.hsCode ?? null
  const change = rows.filter((r) => r.id === root || !r.hsCode || r.hsCode === was)
  await writeHs(change.map((r) => ({ id: r.id, value: code || null })), actor)
  return { undo: change.map((r) => ({ id: r.id, value: r.hsCode })) }
}
export async function writeHs(list: ReadonlyArray<{ id: string; value: string | null }>, actor: Actor & { ip?: string | null }): Promise<void> {
  if (!Array.isArray(list) || !list.length || list.length > 1_000 || list.some((x) => typeof x?.id !== 'string' || (x.value !== null && typeof x.value !== 'string'))) throw new PaperError('This cannot be taken back.', 400)
  const answer = await saveEdits({ changes: list.map((x) => ({ id: x.id, field: 'hsCode', value: x.value as never })) }, { formulaCascade: false, userId: actor.id, ip: actor.ip ?? undefined, logger })
  if (answer.errors?.length) throw new PaperError(answer.errors[0].error)
}
