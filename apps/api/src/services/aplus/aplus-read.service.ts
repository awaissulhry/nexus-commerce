/**
 * Content 2026-12-24 — reads the A+ documents and Brand Stories of each Amazon market into Nexus ("Read again", and once a
 * day). Amazon's list gives name, state and time; a document is read in full only when its time or state is new, so a normal
 * read costs a call per 20 documents. A refused document is also given to Amazon's own check: the list has no reason, the check
 * says it with its place. A read that fails keeps what was known and says so. Nothing is ever written at Amazon here.
 */
import { isOwnConnection, listActiveConnections } from '../connection-resolver.service.js'
import prisma from '../../db.js'
import { captureWorkspace, workspaceContext } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { aplusErrorSentence, getContentDocument, listAllAsinRelations, placeAplusMessages, resolveAplusMarket, searchContentDocuments, validateContentDocumentAsinRelations, type AplusMarket, type AplusMetadata, type AplusPlacedMessage } from './aplus-client.js'
import { amazonAsinsOf, keepFromAmazon, markGone } from './aplus-store.service.js'

const AGAIN_MS = 60_000
const READING_DEAD_MS = 10 * 60_000
const AT_ONCE = 3
const MAX_PAGES = 50
/** The badges of a document that did not change are read again after this time: an ASIN can come or go without it. */
const ASINS_OLD_MS = 20 * 3_600_000

export interface AplusMarketView { code: string; name: string; language: string; host: string; readAt: string | null; state: 'NEVER' | 'READING' | 'OK' | 'FAILED'; error: string | null; documents: number | null }
const HOSTS: Record<string, string> = { UK: 'amazon.co.uk', GB: 'amazon.co.uk', TR: 'amazon.com.tr', BE: 'amazon.com.be', US: 'amazon.com' }
export const amazonHost = (market: string) => HOSTS[market] ?? `amazon.${market.toLowerCase()}`
const COUNTRY: Record<string, string> = { IT: 'Italy', DE: 'Germany', FR: 'France', ES: 'Spain', UK: 'United Kingdom', NL: 'Netherlands', PL: 'Poland', SE: 'Sweden', BE: 'Belgium', IE: 'Ireland', TR: 'Turkey', US: 'United States' }
const ORDER = ['IT', 'DE', 'FR', 'ES', 'UK']
const place = (code: string) => { const at = ORDER.indexOf(code); return at < 0 ? ORDER.length : at }

/** The Amazon markets this business sells in, in the order of every Nexus page. */
export async function aplusMarkets(): Promise<AplusMarketView[]> {
  const [markets, reads] = await Promise.all([
    prisma.marketplace.findMany({ where: { channel: 'AMAZON', isActive: true, isParticipating: true, marketplaceId: { not: null } }, select: { code: true, name: true, language: true } }),
    prisma.aplusRead.findMany(),
  ])
  return markets.sort((a, b) => place(a.code) - place(b.code) || a.code.localeCompare(b.code)).map(m => {
    // Two Amazon accounts in one market: the older read is the one that counts.
    const mine = reads.filter(r => r.market === m.code), reading = mine.some(r => r.state === 'READING' && r.askedAt.getTime() > Date.now() - READING_DEAD_MS)
    const bad = mine.find(r => r.state === 'FAILED' || (r.state === 'READING' && !reading)), read = mine.map(r => r.readAt).filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime())[0]
    return { code: m.code, name: COUNTRY[m.code] ?? m.name.replace(/^Amazon /, ''), language: m.language, host: amazonHost(m.code), readAt: read?.toISOString() ?? null, documents: mine.length ? mine.reduce((n, r) => n + (r.documents ?? 0), 0) : null,
      state: reading ? 'READING' : bad ? 'FAILED' : read ? 'OK' : 'NEVER', error: bad ? bad.error ?? 'The read stopped before it was done.' : null }
  })
}
/** Its own accounts: the documents of an account that another business lends to this one are that business's. */
const accounts = async () => (await listActiveConnections('AMAZON')).filter(isOwnConnection).map(c => c.id)

/** Amazon's words on a document it refused: its list says only REJECTED, its check says what and where. */
async function refusalWords(market: AplusMarket, key: string, asins: string[]): Promise<AplusPlacedMessage[]> {
  try {
    const { record } = await getContentDocument(market, key)
    if (!record.contentDocument) return []
    const check = await validateContentDocumentAsinRelations(market, record.contentDocument, asins.slice(0, 100))
    return placeAplusMessages([...check.errors, ...check.warnings])
  } catch { return [] }
}

async function readOne(market: AplusMarket, key: string, metadata: AplusMetadata, now: Date) {
  const known = await prisma.aPlusContent.findFirst({ where: { marketplace: market.market, amazonDocumentId: key, accountId: market.accountId }, select: { amazonUpdatedAt: true, status: true, amazonDocument: true, amazonAsins: true, amazonReadAt: true, updatedAt: true } })
  const base = { accountId: market.accountId, market: market.market, key, metadata, locale: market.locale }
  const same = !!known?.amazonDocument && known.status === metadata.status && known.amazonUpdatedAt?.getTime() === new Date(metadata.updateTime).getTime()
  const waits = metadata.status === 'APPROVED' && !amazonAsinsOf(known ?? { amazonAsins: null }).some(a => a.badges.includes('CONTENT_PUBLISHED'))
  if (same && !waits && known!.amazonReadAt && now.getTime() - known!.amazonReadAt.getTime() < ASINS_OLD_MS) { await keepFromAmazon(base, now); return }
  const document = same ? undefined : (await getContentDocument(market, key)).record.contentDocument
  if (document && document.contentType === 'EMC') return
  const { asins } = await listAllAsinRelations(market, key, { metadata: true })
  const messages = same ? undefined : metadata.status === 'REJECTED' ? await refusalWords(market, key, asins.map(a => a.asin)) : []
  await keepFromAmazon({ ...base, ...(document ? { document } : {}), asins, ...(messages ? { messages } : {}) }, now)
}

/** Reads one market of one account; its state stands in AplusRead. */
export async function readAplusMarket(code: string, accountId: string): Promise<{ documents: number; failed: number }> {
  const where = { accountId, market: code }
  try {
    const market = await resolveAplusMarket({ market: code, accountId })
    if ('error' in market) throw new Error(market.error)
    const records: Array<{ contentReferenceKey: string; contentMetadata: AplusMetadata }> = []
    let pageToken: string | undefined, pages = 0
    do { const page = await searchContentDocuments(market, pageToken); records.push(...page.records); pageToken = page.nextPageToken ?? undefined; pages++ } while (pageToken && pages < MAX_PAGES)
    const now = new Date(), errors: string[] = []
    let next = 0
    // The documents one after another where they may join a line of the list (keepFromAmazon looks at the others).
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, records.length) }, async () => { while (next < records.length) { const r = records[next++]; await readOne(market, r.contentReferenceKey, r.contentMetadata, now).catch(error => { errors.push(aplusErrorSentence(error)) }) } }))
    if (!pageToken) await markGone(accountId, code, new Set(records.map(r => r.contentReferenceKey)), now)
    await prisma.aplusRead.updateMany({ where, data: errors.length ? { state: 'FAILED', error: `${errors.length} of ${records.length} documents could not be read. ${errors[0]}`, documents: records.length, readAt: now } : { state: 'OK', error: null, documents: records.length, readAt: now } })
    return { documents: records.length, failed: errors.length }
  } catch (error) {
    await prisma.aplusRead.updateMany({ where, data: { state: 'FAILED', error: aplusErrorSentence(error).replace(/^Nexus could not finish the A\+ call: /, '') } })
    throw error
  }
}

/** Takes the read of a market; false when it is being read, or was read a moment ago. */
async function take(accountId: string, market: string, force: boolean): Promise<boolean> {
  const now = new Date(), kept = await prisma.aplusRead.findFirst({ where: { accountId, market } })
  if (!kept) return prisma.aplusRead.create({ data: { accountId, market, state: 'READING', askedAt: now } }).then(() => true, error => { if ((error as { code?: string }).code === 'P2002') return false; throw error })
  if (kept.state === 'READING' && kept.askedAt.getTime() > now.getTime() - READING_DEAD_MS) return false
  if (!force && kept.state === 'OK' && kept.readAt && kept.readAt.getTime() > now.getTime() - AGAIN_MS) return false
  return (await prisma.aplusRead.updateMany({ where: { id: kept.id, updatedAt: kept.updatedAt }, data: { state: 'READING', askedAt: now } })).count > 0
}

async function readAll(jobs: Array<{ accountId: string; market: string }>) {
  const done = { documents: 0, failed: 0, errors: [] as string[] }
  for (const job of jobs) {
    try { const read = await readAplusMarket(job.market, job.accountId); done.documents += read.documents; done.failed += read.failed } catch (error) { done.errors.push(`${job.market}: ${aplusErrorSentence(error)}`); logger.warn('aplus: a market could not be read', { market: job.market, error: aplusErrorSentence(error) }) }
  }
  return done
}
async function jobs(force: boolean, only?: string) {
  const out: Array<{ accountId: string; market: string }> = [], ids = await accounts()
  for (const accountId of ids) for (const m of await aplusMarkets()) if ((!only || m.code === only) && await take(accountId, m.code, force)) out.push({ accountId, market: m.code })
  return { ids, out }
}
/** "Read again": answers at once, the read goes on behind it. */
export async function askAplusRead(only?: string): Promise<{ markets: AplusMarketView[]; started: boolean; why: string | null }> {
  const { ids, out } = await jobs(false, only)
  if (out.length) { const run = () => readAll(out).then(() => undefined); void (workspaceContext() ? captureWorkspace()(run) : run()) }
  return { markets: await aplusMarkets(), started: out.length > 0, why: ids.length ? null : 'No Amazon account is connected.' }
}
/** The daily read (jobs/amazon-aplus-sync.job.ts), and after a send. */
export const readAplusNow = async () => readAll((await jobs(true)).out)
