/**
 * "Paper for the buyer": how to wear and wash protective clothing, one file for each language, for the whole business
 * (`BrandSettings.userManualUrls`, language → https link). The check of the papers reads it, and Amazon gets the link of its
 * country with the next Publish (`buildAmazonComplianceMediaColumns`). So it must open for everybody: Nexus tries it before it
 * saves. A file goes to the public picture store, never to the private one: the paper is made for buyers.
 */
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { inDatabaseTransaction } from '../../lib/database-context.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { deleteFromCloudinary, isCloudinaryConfigured, uploadBufferToCloudinary } from '../cloudinary.service.js'
import { languageName } from '../content/content-ai.js'
import { safeFetch, SafeFetchError } from '../net/safe-fetch.js'
import type { Actor } from '../pim/family-moves.service.js'

export class BuyerPaperError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }
export const BUYER_PAPER_MAX_BYTES = 10 * 1024 * 1024
/** The languages Amazon's countries in Europe ask (`COMPLIANCE_MEDIA_BY_MARKETPLACE`). */
export const BUYER_LANGUAGES = ['IT', 'EN', 'DE', 'FR', 'ES', 'NL', 'PL', 'SV'] as const
export interface BuyerPaper { code: string; name: string; url: string | null; /** Sold to people who read it. */ needed: boolean }

/** The links as they stand, by the big letters of the language. */
export function buyerLinks(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'string' && v.trim() ? [[k.toUpperCase(), v.trim()]] : [])))
}
export function buyerPapers(value: unknown, needed: ReadonlyArray<{ code: string }>): BuyerPaper[] {
  const links = buyerLinks(value), asked = new Set(needed.map((l) => l.code.toUpperCase()))
  return [...new Set([...BUYER_LANGUAGES, ...asked, ...Object.keys(links)])].map((code) => ({ code, name: languageName(code.toLowerCase()), url: links[code] ?? null, needed: asked.has(code) })).sort((a, b) => Number(b.needed) - Number(a.needed) || Number(!!b.url) - Number(!!a.url))
}
/** Why no file can be taken here; null = it can. A link always works. */
export const buyerFileProblem = (): string | null => (isCloudinaryConfigured() ? null : 'The picture store is not set up on this server. Put in a link.')

async function opens(url: string): Promise<void> {
  if (!/^https:\/\/\S+$/i.test(url) || url.length > 1_000) throw new BuyerPaperError('The link must begin with https://. Amazon takes no other one.', 400)
  try { await safeFetch(url, { maxBytes: 25 * 1024 * 1024, timeoutMs: 12_000, maxRedirects: 3, httpsOnly: true }) } catch (error) { if (error instanceof SafeFetchError && error.reason === 'too_large') return; throw new BuyerPaperError('Nexus could not open this link. Then a buyer and Amazon cannot open it either.') }
}
const kindOf = (bytes: Buffer): 'pdf' | 'jpg' | 'png' | null => (bytes.subarray(0, 1024).includes('%PDF-') ? 'pdf' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'jpg' : bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : null)
/** Puts the file where everybody can open it. Nothing is saved yet: `saveBuyerPaper` takes the link. */
export async function takeBuyerFile(bytes: Buffer): Promise<{ url: string }> {
  const problem = buyerFileProblem()
  if (problem) throw new BuyerPaperError(problem)
  if (bytes.length > BUYER_PAPER_MAX_BYTES) throw new BuyerPaperError('This file is bigger than 10 MB.', 413)
  const kind = kindOf(bytes)
  if (!kind) throw new BuyerPaperError('Take a PDF, a JPG or a PNG.', 415)
  const { url, publicId } = await uploadBufferToCloudinary(bytes, { folder: `compliance/manuals/${workspaceIdForQuery()}`, publicId: randomUUID() })
  try { await opens(url) } catch {
    await deleteFromCloudinary(publicId).catch(() => null)
    throw new BuyerPaperError(kind === 'pdf' ? 'The store took this PDF, but does not give it to buyers. Save the paper as a picture (JPG) and take that, or put in a link.' : 'The store took this picture, but does not give it to buyers. Put in a link.')
  }
  return { url }
}

type Who = Actor & { ip?: string | null }
export interface BuyerUndo { language: string; url: string | null }
/** Writes one language; `url: null` takes it away. `was` = the link the person saw: somebody else's newer one is never overwritten. */
export async function saveBuyerPaper(ask: { language: string; url: string | null; was?: string | null }, actor: Who, check = true): Promise<{ undo: BuyerUndo }> {
  const language = ask.language.toUpperCase(), url = ask.url?.trim() || null
  if (!/^[A-Z]{2}$/.test(language)) throw new BuyerPaperError('Choose the language.', 400)
  if (url && check) await opens(url)
  return inDatabaseTransaction(prisma, async () => {
    const row = await prisma.brandSettings.findFirst({ select: { id: true, userManualUrls: true } })
    const links = buyerLinks(row?.userManualUrls), before = links[language] ?? null
    if (ask.was !== undefined && (ask.was || null) !== before) throw new BuyerPaperError('Somebody changed this paper while you looked. Look again.')
    if (url === before) throw new BuyerPaperError('Nothing changed.')
    if (url) links[language] = url; else delete links[language]
    const data = { userManualUrls: links as Prisma.InputJsonObject }
    if (row) await prisma.brandSettings.update({ where: { id: row.id }, data }); else await prisma.brandSettings.create({ data })
    await prisma.auditLog.create({ data: { entityType: 'BrandSettings', entityId: row?.id ?? 'new', action: 'update', userId: actor.id, ip: actor.ip ?? null, before: { [language]: before }, after: { [language]: url }, metadata: { reason: 'paper-for-the-buyer', language } } })
    return { undo: { language, url: before } }
  })
}
