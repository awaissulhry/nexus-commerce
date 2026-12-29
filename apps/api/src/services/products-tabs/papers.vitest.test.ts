/**
 * Law papers of a product, and the print sheets.
 *
 * 🔴 WHAT THIS GUARDS. A new paper takes the place of the old one, which stays in the history; one paper can be for several
 * products and goes as one; Undo puts back exactly what was; people are told one time before a paper ends, and only the ones the
 * business chose; a file of another business is refused; a sheet for shops never holds our cost, "Inside" never leaves the team,
 * and no mail goes out while sending is off. PGlite behind the real routes. Every name and number is invented.
 */
import multipart from '@fastify/multipart'
import Fastify from 'fastify'
import { afterAll, aroundEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ database: null as any, mails: [] as Array<{ to: unknown; subject: string }>, money: true, dead: [] as string[], put: [] as string[], gone: [] as string[] }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  fixture.database = await formulaDatabase()
  return { default: fixture.database.client }
})
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: null }))
vi.mock('../../lib/auth/sees-money.js', () => ({ seesMoney: () => fixture.money, moneyOnly: async () => undefined }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: async (m: { to: unknown; subject: string }) => { fixture.mails.push(m); return { ok: true, provider: 'mock', dryRun: true } } }))
vi.mock('../net/safe-fetch.js', async (original) => ({ ...(await original<object>()), safeFetch: async (url: string) => { if (fixture.dead.some((d) => url.includes(d))) throw new Error('404'); return { buffer: Buffer.from('x'), contentType: null, url: new URL(url) } } }))
vi.mock('../cloudinary.service.js', () => ({ isCloudinaryConfigured: () => process.env.CLOUDINARY_API_KEY === 'test', uploadBufferToCloudinary: async (_b: Buffer, o: { folder: string; publicId: string }) => { fixture.put.push(o.folder); return { url: `https://pictures.example.test/${fixture.put.length}`, publicId: o.publicId } }, deleteFromCloudinary: async (id: string) => { fixture.gone.push(id); return true } }))
import prisma from '../../db.js'
import productsPapersRoutes from '../../routes/products-papers.routes.js'
import { LEGACY_WORKSPACE_ID, withWorkspace, workspaceIdForQuery } from '../../lib/workspace-context.js'
import { forgetDeletedPapers, hasLeather, tellPapers, townOf, type PapersPage } from './papers.js'
import type { SheetsView } from './sheets.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
const app = Fastify()
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const res = await app.inject({ method, url: `/api/products-tabs${url}`, ...(payload ? { payload } : {}) }); return { status: res.statusCode, body: res.headers['content-type']?.toString().includes('json') ? res.json() : res.rawPayload, headers: res.headers } }
const page = async (id = 'fern') => (await call('GET', `/papers/${id}`)).body as PapersPage
const make = (id: string, data: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id, name: id, basePrice: 122, brand: 'Testa', productType: 'JACKET', ean: '4006381333931', ...data } as never })
/** The day in Italy, as a person types it: from 00:00 to 01:00 there the server still says the day before. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Europe/Rome' })
const row = (p: PapersPage, id: string) => p.rows.find((r) => r.id === id)
let me = 0

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
aroundEach((run) => withWorkspace(business, run))
beforeAll(async () => { await app.register(multipart); await app.register(productsPapersRoutes, { prefix: '/api' }); await app.ready() })
beforeEach(async () => {
  vi.setSystemTime(new Date(Date.now() + 60_000)); fixture.mails = []; fixture.money = true; fixture.dead = []; fixture.put = []; fixture.gone = []; vi.unstubAllEnvs()
  for (const table of ['notification', 'productCertificate', 'readinessIndex', 'channelListing', 'productTranslation', 'brandSettings'] as const) await (prisma as any)[table].deleteMany()
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany(); await prisma.marketplace.deleteMany(); await prisma.channelConnection.deleteMany()
  await make('fern', { name: 'Giacca Fern', isParent: true, ppeCategory: 'CAT_II', costPrice: 31.11, categoryAttributes: { material: ['Eco-pelle'] } })
  for (const c of ['Nero', 'Giallo']) await make(`fern-${c}`, { name: `Giacca Fern ${c} M`, parentId: 'fern', costPrice: 31.11, categoryAttributes: { variations: { Colore: c, Taglia: 'M' } } })
  await make('moss', { name: 'Giacca Moss' })
  await prisma.brandSettings.create({ data: { companyName: 'Testa Srl', addressLines: ['Via Prova 1', '36100 Vicenza VI'], contactEmail: 'ordini@testa.example' } })
})
afterAll(async () => { vi.useRealTimers(); await app.close(); await fixture.database.close() })

describe('papers', () => {
  it('🔴 a new paper takes the place of the old one; one paper for two products; Undo puts all back', async () => {
    const first = await call('POST', '/papers/fern', { kind: 'CE', number: 'A-1', rule: 'EN 17092-3:2020', level: 'AA', until: inDays(20) })
    expect(first.status).toBe(200)
    expect(row(await page(), 'CE')).toMatchObject({ word: 'Ends in 20 days', tone: 'warning', what: 'EN 17092-3:2020, class AA' })
    const old = (await page()).papers[0], next = await call('POST', '/papers/fern', { kind: 'CE', number: 'B-2', rule: 'EN 17092-3:2020', level: 'AA', until: inDays(1_800), replaces: old.id, also: ['moss'] })
    const now = await page()
    expect(row(now, 'CE')).toMatchObject({ word: 'Good', certId: next.body.certId }); expect(now.papers.filter((p) => p.replaced).map((p) => p.number)).toEqual(['A-1'])
    expect(now.papers.find((p) => p.number === 'B-2')!.also).toEqual([{ id: 'moss', name: 'Giacca Moss' }])
    // A repair of the number counts for both products: it is one paper.
    await call('POST', '/papers/fern', { certId: next.body.certId, kind: 'CE', number: 'B-3', until: inDays(1_800) })
    expect((await page('moss')).papers[0].number).toBe('B-3')
    const gone = await call('POST', `/papers/delete/${next.body.certId}`)
    expect(gone.body.products).toBe(2); expect(row(await page('moss'), 'CE')).toBeUndefined()
    await call('POST', '/papers/undo', { undo: gone.body.undo }); expect((await page('moss')).papers).toHaveLength(1)
    await call('POST', '/papers/undo', { undo: next.body.undo })
    expect(row(await page(), 'CE')).toMatchObject({ certId: old.id, tone: 'warning' }); expect((await page('moss')).papers).toEqual([])
  })
  it('🔴 a paper for one colour leaves the other colour without one', async () => {
    await call('POST', '/papers/fern', { kind: 'CE', number: 'A-1', until: inDays(900), colours: ['Nero'] })
    expect(row(await page(), 'CE')).toMatchObject({ word: 'Missing', what: 'missing for Giallo' })
  })
  it('🔴 refuses a file of another business, days in the wrong order, and an empty paper', async () => {
    const ask = (more: object) => call('POST', '/papers/fern', { kind: 'CE', number: 'A', ...more })
    expect((await ask({ file: { key: 'papers/another/x.pdf', name: 'x.pdf', bytes: 1, pages: 1 } })).status).toBe(400)
    expect([(await ask({ from: '2027-02-01', until: '2027-01-01' })).status, (await ask({ until: '2027-02-31' })).status, (await ask({ number: '' })).status]).toEqual([400, 400, 400])
    expect(await prisma.productCertificate.count()).toBe(0)
  })
  it('only what a country asks: leather by the material, the town of the company, the customs code with Undo', async () => {
    expect([hasLeather({ material: 'Pelle bovina' }), hasLeather({ material: ['Eco-pelle'] }), hasLeather({}), townOf(['Via Prova 1', '36100 Vicenza VI', 'Italia']), townOf(['Via Prova 1'])]).toEqual([true, false, null, 'Vicenza', null])
    await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'UK', name: 'UK', region: 'EU', currency: 'GBP', language: 'en', languages: ['en'], isActive: true, isParticipating: true } }); await prisma.channelConnection.create({ data: { id: 'amazon', channelType: 'AMAZON', isActive: true, isPrimary: true } })
    vi.setSystemTime(new Date(Date.now() + 60_000))
    const p = await page()
    expect([row(p, 'REACH')?.word, row(p, 'PERSON')?.what, row(p, 'HS')?.word]).toEqual(['Not needed', 'Testa Srl, Vicenza', 'Missing'])
    expect((await call('POST', '/papers/fern/customs', { code: '12' })).status).toBe(400)
    const saved = await call('POST', '/papers/fern/customs', { code: '4203.10' })
    expect((await prisma.product.findMany({ where: { id: { startsWith: 'fern' } } })).map((x) => x.hsCode)).toEqual(['420310', '420310', '420310'])
    await call('POST', '/papers/customs/undo', { undo: saved.body.undo }); expect(await prisma.product.count({ where: { hsCode: { not: null } } })).toBe(0)
  })
  it('🔴 tells the chosen people one time, 60 days before; a deleted paper goes for good after 30 days', async () => {
    const workspaceId = workspaceIdForQuery(), person = async (name: string) => { const u = await prisma.userProfile.create({ data: { id: `u${++me}`, email: `${name}${me}@testa.example`, displayName: name, passwordHash: 'x' } as never }); await prisma.workspaceMembership.create({ data: { workspaceId, userId: u.id, status: 'active' } as never }); return u.id }
    const [anna] = [await person('Anna'), await person('Bruno')]
    expect((await call('POST', '/papers/warn', { days: 3, mail: true, people: [anna] })).status).toBe(400)
    expect((await call('POST', '/papers/warn', { days: 60, mail: true, people: [anna] })).status).toBe(200)
    await call('POST', '/papers/fern', { kind: 'CE', number: 'A-1', until: inDays(59), also: ['moss'] }); await call('POST', '/papers/moss', { kind: 'REACH', number: 'R', until: inDays(61) })
    expect(await tellPapers()).toEqual({ papers: 1, people: 1 }); expect(await tellPapers()).toEqual({ papers: 0, people: 0 })
    expect(await prisma.notification.findMany({ select: { userId: true, type: true, href: true } })).toEqual([{ userId: anna, type: 'paper-ends', href: expect.stringMatching(/^\/listings\?product=.*&tab=papers$/) }])
    expect(fixture.mails.map((m) => m.to)).toEqual([expect.stringContaining('Anna')])
    const paper = (await page()).papers[0]; await call('POST', `/papers/delete/${paper.id}`)
    expect(await forgetDeletedPapers()).toBe(0); expect(await forgetDeletedPapers(new Date(Date.now() + 31 * 86_400_000))).toBe(2)
  })
})

describe('print sheets', () => {
  const ASK = { ids: ['fern', 'moss'], kind: 'LIST', who: 'SHOPS', lang: 'it' }
  const words = (v: SheetsView) => v.pages.flatMap((p) => p.marks.flatMap((m) => (m.k === 'text' ? [m.t] : [])))
  it('🔴 a list for shops holds their price and the buyers’ price, never our cost; Inside is marked and needs the right', async () => {
    const shops = (await call('POST', '/sheets', ASK)).body as SheetsView, all = words(shops).join('|')
    expect(all).toContain('60,00 €'); expect(all).toContain('122,00 €'); expect(JSON.stringify(shops)).not.toContain('31,11')
    const inside = (await call('POST', '/sheets', { ...ASK, who: 'INSIDE' })).body as SheetsView
    expect(inside.pages.every((p) => p.marks.some((m) => m.k === 'text' && m.t === 'SOLO PER NOI'))).toBe(true); expect(words(inside).join('|')).toContain('31,11 €')
    fixture.money = false; expect((await call('POST', '/sheets', { ...ASK, who: 'INSIDE' })).status).toBe(403)
  })
  it('🔴 the PDF is made of the same pages, and its name says for whom it is', async () => {
    const pdf = await call('POST', '/sheets/pdf', { ...ASK, kind: 'SHEET', lang: 'both', ids: ['fern'] })
    expect(pdf.headers['content-disposition']).toMatch(/filename="fern-shops-\d{4}-\d{2}-\d{2}\.pdf"/); expect(Buffer.from(pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')
    expect([(await call('POST', '/sheets', { ...ASK, ids: [] })).status, (await call('POST', '/sheets', { ...ASK, percent: 120 })).status, (await call('POST', '/sheets', { ...ASK, until: '2027-13-01' })).status]).toEqual([400, 400, 400])
  })
  it('🔴 no mail leaves while sending is off; Inside never goes to somebody outside the team', async () => {
    expect(await call('POST', '/sheets/mail', { ...ASK, to: 'shop@example.com' })).toMatchObject({ status: 409, body: { error: 'No mail can leave yet. An owner sets it up in Settings › Mail. Download the PDF and send it yourself.' } })
    vi.stubEnv('NEXUS_ENABLE_SHEET_MAIL', '1'); vi.stubEnv('NEXUS_ENABLE_OUTBOUND_EMAILS', 'true'); vi.stubEnv('RESEND_API_KEY', 're_test_key_0000')
    expect((await call('POST', '/sheets/mail', { ...ASK, who: 'INSIDE', to: 'shop@example.com' })).status).toBe(403)
    expect(fixture.mails).toEqual([])
  })
})

describe('the paper for the buyer', () => {
  const buyer = async () => (await page()).buyer.papers.filter((x) => x.url).map((x) => [x.code, x.url])
  const links = async () => (await prisma.brandSettings.findFirst({ select: { userManualUrls: true } }))?.userManualUrls
  const send = (path: string, bytes: Buffer) => app.inject({ method: 'POST', url: `/api/products-tabs${path}`, headers: { 'content-type': 'multipart/form-data; boundary=x' }, payload: Buffer.concat([Buffer.from('--x\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n'), bytes, Buffer.from('\r\n--x--\r\n')]) })

  it('🔴 a link per language takes the red mark away; Undo gives back what was; a newer link is not written over', async () => {
    await prisma.brandSettings.updateMany({ data: { userManualUrls: { de: 'https://old.example.test/de.pdf' } } as never })
    expect(await buyer()).toEqual([['DE', 'https://old.example.test/de.pdf']])
    const saved = await call('POST', '/papers/buyer', { language: 'IT', url: 'https://files.example.test/it.pdf', was: null })
    expect(saved).toMatchObject({ status: 200, body: { undo: { language: 'IT', url: null } } })
    expect(await links()).toEqual({ DE: 'https://old.example.test/de.pdf', IT: 'https://files.example.test/it.pdf' })
    expect((await call('POST', '/papers/buyer', { language: 'IT', url: 'https://files.example.test/other.pdf', was: null })).status).toBe(409)
    expect((await call('POST', '/papers/buyer/undo', { undo: saved.body.undo, was: 'https://files.example.test/it.pdf' })).status).toBe(200)
    expect(await links()).toEqual({ DE: 'https://old.example.test/de.pdf' })
  })
  it('🔴 a link that does not open, or no https, is never saved: Amazon could not open it either', async () => {
    fixture.dead = ['dead.example.test']
    expect(await call('POST', '/papers/buyer', { language: 'IT', url: 'https://dead.example.test/it.pdf' })).toMatchObject({ status: 409, body: { error: expect.stringContaining('could not open') } })
    expect((await call('POST', '/papers/buyer', { language: 'IT', url: 'http://files.example.test/it.pdf' })).status).toBe(400)
    expect(await buyer()).toEqual([])
  })
  it('a file: without a picture store it says so; a PDF the store does not give to buyers is refused and removed', async () => {
    const pdf = Buffer.from('%PDF-1.4 test')
    expect((await page()).buyer.noFiles).toContain('Put in a link'); expect((await send('/papers/buyer/file', pdf)).statusCode).toBe(409)
    vi.stubEnv('CLOUDINARY_API_KEY', 'test')
    expect((await send('/papers/buyer/file', Buffer.from('no file at all'))).statusCode).toBe(415)
    expect((await send('/papers/buyer/file', pdf)).json()).toEqual({ url: 'https://pictures.example.test/1' })
    fixture.dead = ['pictures.example.test']
    const no = await send('/papers/buyer/file', pdf)
    expect([no.statusCode, no.json().error]).toEqual([409, expect.stringContaining('JPG')]); expect(fixture.gone).toHaveLength(1)
  })
})
