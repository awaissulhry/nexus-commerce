import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** Content — A+ and Brand Story from the draft to Amazon, on the real schema. Amazon is a stand-in at its client: the documents,
 *  their ASINs and what is on sale live in maps. No request leaves this machine (a real fetch fails the file). */
const f = vi.hoisted(() => ({
  db: null as any, mode: 'live', calls: [] as string[], n: 0,
  docs: new Map<string, any>(), asins: new Map<string, string[]>(), sale: new Map<string, string>(), refuse: [] as any[], during: null as null | ((step: string) => Promise<void>), silent: null as string | null, photos: [] as string[],
}))
vi.mock('@nexus/database', async () => { const { formulaDatabase } = await import('../../test-support/formula-database.js'); f.db = await formulaDatabase(); return { default: f.db.client } })
vi.mock('../amazon-publish-gate.service.js', async original => ({ ...await original<object>(), getAmazonPublishMode: () => f.mode }))
vi.mock('./aplus-client.js', async original => {
  const real = await original<typeof import('./aplus-client.js')>()
  const step = async (name: string) => { f.calls.push(name); await f.during?.(name); if (f.silent === name) throw new real.AplusError('no_answer', 'Amazon did not answer.', 0, name) }
  const market = (code: string) => ({ IT: ['MP-IT', 'it-IT', 'it'], DE: ['MP-DE', 'de-DE', 'de'] } as Record<string, string[]>)[code]
  const at = (t: any, key: string) => `${t.marketplaceId}|${key}`
  const need = (t: any, key: string) => f.docs.get(at(t, key)) ?? (() => { throw new real.AplusError('not_found', 'Amazon has no such A+ document in this market.', 404, 'x') })()
  return { ...real,
    resolveAplusMarket: async ({ market: code }: any) => ({ accountId: 'acc', marketplaceId: market(code)[0], market: code, marketName: code, language: market(code)[2], locale: market(code)[1], publishMode: f.mode }),
    searchContentDocuments: async (t: any) => ({ records: [...f.docs].filter(([k]) => k.startsWith(`${t.marketplaceId}|`)).map(([k, d]) => ({ contentReferenceKey: k.split('|')[1], contentMetadata: d.meta })), nextPageToken: null, warnings: [] }),
    getContentDocument: async (t: any, key: string, data?: string) => { f.calls.push(`read:${data ?? 'all'}`); const d = need(t, key); return { record: { contentReferenceKey: key, contentMetadata: d.meta, contentDocument: data === 'METADATA' ? null : structuredClone(d.doc) }, warnings: [] } },
    listAllAsinRelations: async (t: any, key: string) => ({ complete: true, warnings: [], asins: (f.asins.get(at(t, key)) ?? []).map(asin => ({ asin, badgeSet: f.sale.get(`${t.marketplaceId}|${asin}`) === key ? ['CONTENT_PUBLISHED'] : ['CONTENT_NOT_PUBLISHED'], parent: null, title: null, imageUrl: null, contentReferenceKeySet: [key] })) }),
    searchContentPublishRecords: async (t: any, asin: string) => { const key = f.sale.get(`${t.marketplaceId}|${asin}`); return { records: key ? [{ asin, contentReferenceKey: key, contentType: f.docs.get(at(t, key))?.doc.contentType ?? 'EBC' }] : [], nextPageToken: null, warnings: [] } },
    validateContentDocumentAsinRelations: async () => { await step('check'); return { errors: f.refuse, warnings: [] } },
    createContentDocument: async (t: any, doc: any) => { await step('create'); const key = `K${++f.n}`; f.docs.set(at(t, key), { doc, meta: { name: doc.name, marketplaceId: t.marketplaceId, status: 'DRAFT', badgeSet: [], updateTime: '2026-12-24T08:00:00.000Z' } }); f.asins.set(at(t, key), []); return { contentReferenceKey: key, warnings: [] } },
    updateContentDocument: async (t: any, key: string, doc: any) => { await step('update'); const d = need(t, key); d.doc = doc; d.meta = { ...d.meta, name: doc.name, status: 'DRAFT', updateTime: '2026-12-24T08:30:00.000Z' }; return { contentReferenceKey: key, warnings: [] } },
    postContentDocumentAsinRelations: async (t: any, key: string, asins: string[]) => { await step('asins'); f.asins.set(at(t, key), asins); return { warnings: [] } },
    postContentDocumentApprovalSubmission: async (t: any, key: string) => { await step('submit'); need(t, key).meta.status = 'SUBMITTED'; return { warnings: [] } },
  }
})
vi.mock('./aplus-images.js', async original => ({ ...await original<object>(), inspectAplusImages: async (uses: any[]) => ({ problems: f.photos, images: uses.filter(u => u.source.kind !== 'amazon').map(u => ({ key: u.key, source: u.source, label: 'x', mimeType: 'image/jpeg', bytes: 1, width: 2000, height: 1500, contentHash: `h-${u.source.assetId}`, crop: { width: 970, height: 600, x: 0, y: 0 }, warning: null })) }),
  uploadAplusImages: async (_t: any, images: any[]) => { f.calls.push('upload'); return Object.fromEntries(images.map(i => [i.contentHash, `aplus/${i.contentHash}`])) } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { docView, listAplus, sendPreview } from './aplus-list.service.js'
import { askAplusRead, readAplusNow } from './aplus-read.service.js'
import { processAplusSends, startAplusSend } from './aplus-send.service.js'
import { bringOldRowsIn, createDraft, findDoc, listVersions, restoreVersion, saveDraft } from './aplus-store.service.js'
import { keepCopy, makeDoc, proposeTranslation } from './aplus-copy.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const web = vi.fn(async () => { throw new Error('a real request was made') })
const A = 'B0TEST0001', B = 'B0TEST0002', C = 'B0TEST0003'
let photo = '', press = 0
const header = (title: string, alt = 'A jacket in the rain') => ({ type: 'STANDARD_HEADER_IMAGE_TEXT', payload: { headline: { value: title }, block: { image: { assetId: photo, altText: alt }, body: { textList: [{ value: 'Warm and dry.' }] } } } })
const words = (text: string) => ({ type: 'STANDARD_TEXT', payload: { headline: { value: 'More' }, body: { textList: [{ value: text }] } } })
const draft = (over: Record<string, unknown> = {}) => scoped(() => createDraft({ kind: 'APLUS', name: 'Test jacket', brand: 'Testbrand', market: 'IT', modules: [header('Ready for rain')], asins: [A, B], ...over } as never, 'u1'))
const send = async (id: string, extra: Record<string, unknown> = {}) => scoped(async () => { const p = await sendPreview(id); return startAplusSend(id, { requestKey: `press-${++press}-xx`, revision: p.revision, replaces: p.keys, ...extra }, 'u1') })
const work = () => scoped(() => processAplusSends())
const cell = async (id: string) => (await scoped(() => docView(id))).cell
const lastSend = (id: string) => scoped(() => prisma.aplusSend.findFirst({ where: { docId: id }, orderBy: { createdAt: 'desc' } }))

beforeAll(async () => {
  vi.stubGlobal('fetch', web)
  await scoped(async () => {
    await prisma.marketplace.createMany({ data: [['IT', 'it'], ['DE', 'de']].map(([code, language]) => ({ channel: 'AMAZON', code, name: `Amazon ${code}`, marketplaceId: `MP-${code}`, language, languages: [language], isActive: true, isParticipating: true, currency: 'EUR', region: 'EU' })) as never })
    await prisma.channelConnection.create({ data: { id: 'acc', channelType: 'AMAZON', isActive: true, displayName: 'Test shop' } as never })
    await prisma.product.create({ data: { id: 'p-TJ', sku: 'TJ', name: 'Test jacket', brand: 'Testbrand', basePrice: 10 } as never })
    for (const [sku, asin] of [['TJ-S', A], ['TJ-M', B], ['TG-1', C]]) {
      const product = await prisma.product.create({ data: { id: `p-${sku}`, sku, name: sku.startsWith('TJ') ? `Test jacket ${sku.slice(3)}` : 'Test gloves', brand: 'Testbrand', basePrice: 10, ...(sku.startsWith('TJ') ? { parentId: 'p-TJ' } : {}) } as never })
      for (const marketplace of ['IT', 'DE']) await prisma.channelListing.create({ data: { productId: product.id, channel: 'AMAZON', marketplace, region: marketplace, channelMarket: `AMAZON_${marketplace}`, externalListingId: asin, channelConnectionId: 'acc' } as never })
    }
    const image = await prisma.productImage.create({ data: { productId: 'p-TJ', url: 'https://cdn.example/rain.jpg', type: 'MAIN', width: 2000, height: 1500 } })
    photo = `pi_${image.id}`
  })
}, 120_000)
afterAll(async () => { expect(web).not.toHaveBeenCalled(); await f.db?.close() })
beforeEach(async () => {
  Object.assign(f, { mode: 'live', during: null, silent: null, refuse: [], photos: [] }); f.calls.length = 0; f.docs.clear(); f.asins.clear(); f.sale.clear()
  vi.stubEnv('NEXUS_APLUS_SEND', 'on'); vi.stubEnv('NEXUS_APLUS_SEND_TEST_ASINS', '')
  await scoped(async () => { await prisma.aplusSend.deleteMany(); await prisma.aplusRead.deleteMany(); await prisma.aPlusContent.deleteMany(); await prisma.brandStory.deleteMany(); await prisma.terminologyPreference.deleteMany() })
})

describe('the switch', () => {
  it.each([['', 'Not sent: sending to Amazon is off.'], ['off', 'Not sent: sending to Amazon is off.'], ['maybe', 'Not sent: sending to Amazon is off.']])('NEXUS_APLUS_SEND=%s: the page does not send', async (value, reason) => {
    vi.stubEnv('NEXUS_APLUS_SEND', value)
    const row = await draft()
    expect((await scoped(() => docView(row.id))).send.why).toBe(reason)
    await expect(send(row.id)).rejects.toThrow(reason)
    expect(await work()).toBe(0); expect(f.calls).toEqual([])
  })
  it('test: only the test product goes out', async () => {
    vi.stubEnv('NEXUS_APLUS_SEND', 'test'); vi.stubEnv('NEXUS_APLUS_SEND_TEST_ASINS', `${A}, ${B}`)
    const other = await draft({ asins: [A, C] }), mine = await draft()
    await expect(send(other.id)).rejects.toThrow('B0TEST0003 is not part of the test')
    await send(mine.id); await work()
    expect((await cell(mine.id)).state).toBe('checking')
  })
  it('closed between the press and the send: nothing leaves', async () => {
    const row = await draft(); await send(row.id)
    vi.stubEnv('NEXUS_APLUS_SEND', 'off'); await work()
    expect(await lastSend(row.id)).toMatchObject({ status: 'FAILED', message: 'Not sent: sending to Amazon is off.' }); expect(f.calls).toEqual([])
  })
  it('Amazon publishing is not live on this server: the page says off as well', async () => { f.mode = 'dry-run'; const row = await draft(); await expect(send(row.id)).rejects.toThrow('sending to Amazon is off') })
})

describe('the send', () => {
  it('photos, Amazon’s check, the document, its ASINs, "please check it"; then Amazon’s own state', async () => {
    const row = await draft()
    expect((await cell(row.id)).state).toBe('draft')
    await send(row.id); expect((await cell(row.id)).state).toBe('sending')
    expect(f.calls).toEqual([])
    await work()
    expect(f.calls.filter(c => !c.startsWith('read'))).toEqual(['upload', 'check', 'create', 'asins', 'submit'])
    expect(await cell(row.id)).toMatchObject({ state: 'checking', at: '2026-12-24T08:00:00.000Z' })
    const [sent] = [...f.docs.values()]
    expect(sent.doc).toMatchObject({ name: 'Test jacket', contentType: 'EBC', locale: 'it-IT' })
    expect(JSON.stringify(sent.doc)).not.toContain('assetId')
    // The picture on the page is still ours: Amazon answers only its number.
    const view = await scoped(() => docView(row.id)), number = (view.modules[0].payload as any).block.image.uploadDestinationId
    expect(view.pictures[number].url).toBe('https://cdn.example/rain.jpg')
  })
  it('the same press twice is one send; a second press waits for the first', async () => {
    const row = await draft(), one = await send(row.id, { requestKey: 'same-press' }), two = await send(row.id, { requestKey: 'same-press' })
    expect(two.id).toBe(one.id)
    expect((await send(row.id)).id).toBe(one.id)
    await work(); expect(f.calls.filter(c => c === 'create')).toHaveLength(1)
  })
  it('Amazon refuses: its own words with the place, and nothing was made', async () => {
    f.refuse = [{ code: 'INVALID', message: 'x', details: 'Request failed validation: createContentDocument.contentDocument.contentModuleList[0].standardHeaderImageText.headline.value: The claim “best” needs proof.' }]
    const row = await draft(); await send(row.id); await work()
    expect(await cell(row.id)).toMatchObject({ state: 'refused', words: [{ words: 'The claim “best” needs proof', module: 0, field: 'headline.value' }] })
    expect(f.docs.size).toBe(0)
    // Repaired: it is a draft again, not "refused".
    await scoped(async () => { const now = await findDoc(row.id); await saveDraft(row.id, { revision: now.revision, modules: [header('Good in rain')] }, null) })
    expect((await cell(row.id)).state).toBe('draft')
  })
  it('changed after the press: nothing is sent', async () => {
    const row = await draft(); await send(row.id)
    await expect(scoped(() => saveDraft(row.id, { revision: 0, name: 'Other' }, null))).rejects.toThrow('is being sent')
    await scoped(() => prisma.aPlusContent.update({ where: { id: row.id }, data: { revision: 5 } })); await work()
    expect((await lastSend(row.id))?.message).toContain('changed after you pressed'); expect(f.calls).toEqual([])
  })
  it('open points stop it before anything is written down', async () => {
    const row = await draft({ modules: [header('Ready', '')] })
    await expect(send(row.id)).rejects.toThrow('Repair 1 point first'); expect(await scoped(() => prisma.aplusSend.count())).toBe(0)
  })
  it('buyers see another document than the one in the window: nothing is sent', async () => {
    const row = await draft(), preview = await scoped(() => sendPreview(row.id))
    f.docs.set('MP-IT|NEW', { doc: { contentType: 'EBC' }, meta: {} }); f.sale.set(`MP-IT|${A}`, 'NEW')
    await scoped(() => startAplusSend(row.id, { requestKey: 'press-seen', revision: preview.revision, replaces: preview.keys }, null)); await work()
    expect((await lastSend(row.id))?.message).toContain('Buyers see another document on B0TEST0001'); expect(f.calls).not.toContain('create')
  })
  it('no answer: Nexus says it does not know, and never makes a second document', async () => {
    f.silent = 'create'
    const row = await draft(); await send(row.id); await work()
    expect(await cell(row.id)).toMatchObject({ state: 'unknown' }); expect((await cell(row.id)).note).toContain('Read again')
    await work(); expect(f.calls.filter(c => c === 'create')).toHaveLength(1)
  })
  it('no answer: a second press waits until Amazon was read again after it (03-11)', async () => {
    f.silent = 'create'
    const row = await draft(); await send(row.id); await work(); f.silent = null
    expect((await scoped(() => docView(row.id))).send.why).toContain('may have this document already')
    await expect(send(row.id)).rejects.toThrow('Press “Read again” first')
    expect(await scoped(() => prisma.aplusSend.count({ where: { docId: row.id } }))).toBe(1)
    await scoped(() => readAplusNow())
    expect((await scoped(() => docView(row.id))).send.why).toBeNull()
    await send(row.id); await work(); expect(f.docs.size).toBe(1)
  })
  it('every ASIN is looked at before a send, not only the first 20 (03-12)', async () => {
    const many = Array.from({ length: 24 }, (_, i) => `B0MANY${String(i).padStart(4, '0')}`)
    await scoped(async () => { for (const asin of many) { const product = await prisma.product.create({ data: { sku: asin, name: `Test jacket ${asin}`, brand: 'Testbrand', basePrice: 10, parentId: 'p-TJ' } as never })
      await prisma.channelListing.create({ data: { productId: product.id, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', externalListingId: asin, channelConnectionId: 'acc' } }) } })
    const row = await draft({ asins: many }), preview = await scoped(() => sendPreview(row.id))
    f.docs.set('MP-IT|LATE', { doc: { contentType: 'EBC' }, meta: {} }); f.sale.set(`MP-IT|${many[23]}`, 'LATE')
    await scoped(() => startAplusSend(row.id, { requestKey: 'press-many', revision: preview.revision, replaces: preview.keys }, null)); await work()
    expect((await lastSend(row.id))?.message).toContain(`Buyers see another document on ${many[23]}`); expect(f.calls).not.toContain('create')
  })
  it('a worker that died after "create" goes on with the same document', async () => {
    const row = await draft(); await send(row.id)
    f.during = step => step === 'asins' ? new Promise<void>(() => undefined) : Promise.resolve()
    void work(); await vi.waitFor(async () => expect(f.calls).toContain('asins'), { timeout: 10_000 }); const first = (await lastSend(row.id))!
    expect(first.reference).toMatchObject({ key: expect.stringMatching(/^K\d+$/), saved: true })
    f.during = null
    await scoped(() => prisma.aplusSend.update({ where: { id: first.id }, data: { leaseUntil: new Date(0) } })); await work()
    expect((await lastSend(row.id))?.status).toBe('SENT'); expect(f.calls.filter(c => c === 'create')).toHaveLength(1)
  })
  it('a Brand Story goes the same way, as Amazon’s Brand Story', async () => {
    const image = { assetId: photo, altText: 'Workshop' }
    const row = await draft({ kind: 'BRAND_STORY', name: 'Story', modules: [{ type: 'BRAND_STORY_IMAGE_WITH_LOGO', payload: { desktopImage: image, mobileImage: image, title: { value: 'We ride' } } }] })
    await send(row.id); await work()
    expect([...f.docs.values()][0].doc.contentType).toBe('BrandStory'); expect((await cell(row.id)).state).toBe('checking')
  })
})

describe('what Amazon says', () => {
  const there = (key: string, status: string, over: Record<string, any> = {}) => { const market = over.market ?? 'IT'
    f.docs.set(`MP-${market}|${key}`, { meta: { name: over.name ?? 'Test jacket', marketplaceId: `MP-${market}`, status, badgeSet: ['STANDARD'], updateTime: over.at ?? '2026-09-03T10:00:00.000Z' }, doc: { name: over.name ?? 'Test jacket', contentType: over.type ?? 'EBC', locale: market === 'DE' ? 'de-DE' : 'it-IT', contentModuleList: over.modules ?? [{ contentModuleType: 'STANDARD_TEXT', standardText: { body: { textList: [{ value: 'Hello' }] } } }] } })
    f.asins.set(`MP-${market}|${key}`, over.asins ?? [A, B]); if (over.live !== false && status === 'APPROVED') for (const asin of over.asins ?? [A, B]) f.sale.set(`MP-${market}|${asin}`, key) }
  const list = (kind: 'APLUS' | 'BRAND_STORY' = 'APLUS') => scoped(() => listAplus(kind))

  it('reads every market; one line for one document in two countries; products without A+ below', async () => {
    there('it1', 'APPROVED'); there('de1', 'SUBMITTED', { market: 'DE' }); there('s1', 'APPROVED', { type: 'BrandStory', name: 'Story', asins: [C] })
    await scoped(() => readAplusNow())
    const view = await list()
    expect(view.docs).toHaveLength(1)
    expect(view.docs[0].cells).toMatchObject({ IT: { state: 'live', at: '2026-09-03T10:00:00.000Z', seeUrl: `https://www.amazon.it/dp/${A}` }, DE: { state: 'checking' } })
    expect(view.docs[0]).toMatchObject({ products: 1, asins: 2 })
    expect(view.without.map(p => p.name)).toEqual(['Test gloves']); expect(view.readOnce).toBe(true)
    expect(view.markets.map(m => [m.code, m.state, m.documents])).toEqual([['IT', 'OK', 2], ['DE', 'OK', 1]])
    expect((await list('BRAND_STORY')).docs.map(d => d.name)).toEqual(['Story'])
  })
  it('approved but on no product is not "live"', async () => { there('it1', 'APPROVED', { live: false }); await scoped(() => readAplusNow()); expect((await list()).docs[0].cells.IT).toMatchObject({ state: 'approved', note: 'Amazon said yes, but no product shows it.' }) })
  it('refused: the words of Amazon’s own check, with the module; without words Nexus says so', async () => {
    there('it1', 'REJECTED'); f.refuse = [{ code: 'X', message: 'Prices are not allowed in A+ content.', details: 'contentModuleList[1]' }]
    await scoped(() => readAplusNow())
    expect((await list()).docs[0].cells.IT).toMatchObject({ state: 'refused', words: [{ words: 'Prices are not allowed in A+ content', module: 1 }] })
    f.docs.clear(); f.refuse = []; there('it2', 'REJECTED'); await scoped(() => readAplusNow())
    expect((await list()).docs.find(d => d.cells.IT.note?.includes('gives no reason'))).toBeTruthy()
  })
  it('a change makes a draft; buyers still see the old one, and it can be sent again', async () => {
    there('it1', 'APPROVED'); await scoped(() => readAplusNow())
    const { id } = (await list()).docs[0].cells.IT, row = await scoped(() => findDoc(id))
    await scoped(() => saveDraft(id, { revision: row.revision, modules: [header('New'), words('Hello')] }, null))
    expect(await cell(id)).toMatchObject({ state: 'draft', buyersSee: '2026-09-03T10:00:00.000Z' })
    // Amazon still says APPROVED: the draft of the person stays.
    await scoped(() => readAplusNow()); expect((await cell(id)).state).toBe('draft')
    const preview = await scoped(() => sendPreview(id))
    expect(preview).toMatchObject({ replaces: 2, now: { name: 'Test jacket', at: '2026-09-03T10:00:00.000Z' }, keys: ['it1'], changed: [0, 1], open: 0 })
    await send(id); await work()
    expect(f.calls).toContain('update'); expect(f.calls).not.toContain('create'); expect(await cell(id)).toMatchObject({ state: 'checking', buyersSee: '2026-09-03T10:00:00.000Z' })
    const versions = await scoped(() => listVersions(id)); expect(versions.map(v => v.reason)).toEqual(['pre_submit', 'live'])
    const back = await scoped(() => restoreVersion(id, versions[1].id, null)); expect(back.modules.map(m => m.type)).toEqual(['STANDARD_TEXT'])
  })
  it('changed in Seller Central after the read: the send stops', async () => {
    there('it1', 'APPROVED'); await scoped(() => readAplusNow()); const { id } = (await list()).docs[0].cells.IT
    await scoped(() => saveDraft(id, { revision: 0, modules: [header('New')] }, null)); await send(id)
    f.docs.get('MP-IT|it1').meta.updateTime = '2026-12-24T09:00:00.000Z'; await work()
    expect((await lastSend(id))?.message).toContain('changed at Amazon after Nexus read it'); expect(f.calls).not.toContain('update')
  })
  it('gone at Amazon: said, and never "live"', async () => { there('it1', 'APPROVED'); await scoped(() => readAplusNow()); f.docs.clear(); await scoped(() => readAplusNow()); expect((await list()).docs[0].cells.IT).toMatchObject({ state: 'draft', note: 'Amazon does not have this document any more.' }) })
  it('"Read again" twice at once reads once', async () => { const [a, b] = await scoped(() => Promise.all([askAplusRead(), askAplusRead()])); expect([a.started, b.started].filter(Boolean)).toHaveLength(1); await vi.waitFor(async () => expect(await scoped(() => prisma.aplusRead.count({ where: { state: 'OK' } }))).toBe(2)) })
})

describe('start, copy, old drafts', () => {
  it('a product without A+ starts from a pattern, on its ASINs', async () => {
    const row = await scoped(() => makeDoc({ kind: 'APLUS', market: 'DE', productId: 'p-TJ', pattern: 'jacket' }, null)), view = await scoped(() => docView(row.id))
    expect(view).toMatchObject({ name: 'Test jacket', locale: 'de-DE', asins: [A, B] }); expect(view.modules).toHaveLength(4)
    expect(view.checks.filter(c => c.tone === 'bad').length).toBeGreaterThan(3)
  })
  it('a copy for another country is a draft of the same line; a second one is refused', async () => {
    const row = await draft(), copy = await scoped(() => keepCopy(row.id, { market: 'DE', texts: [{ module: 0, path: 'headline.value', text: 'Bereit für Regen', english: 'Ready for rain' }] }, null))
    const view = await scoped(() => docView(copy.id))
    expect(view).toMatchObject({ group: row.id, market: 'DE', asins: [A, B], english: { 'Bereit für Regen': 'Ready for rain' }, cell: { state: 'draft' } })
    expect((view.modules[0].payload as any).headline.value).toBe('Bereit für Regen')
    await expect(scoped(() => keepCopy(row.id, { market: 'DE' }, null))).rejects.toThrow('for this country already')
  })
  it('without an AI key a translation says so and changes nothing', async () => { vi.stubEnv('GEMINI_API_KEY', ''); vi.stubEnv('ANTHROPIC_API_KEY', ''); const row = await draft(); await expect(scoped(() => proposeTranslation(row.id, 'DE'))).rejects.toThrow('There is no AI key on this server.') })
  it('old Brand Stories come in once, with their texts; what cannot come is named; an invented Amazon number goes', async () => {
    await scoped(async () => {
      const story = await prisma.brandStory.create({ data: { name: 'Old story', brand: 'Testbrand', marketplace: 'AMAZON_IT', locale: 'it-IT', status: 'SUBMITTED', amazonDocumentId: 'APFAKE12' } })
      await prisma.brandStoryModule.createMany({ data: [{ storyId: story.id, type: 'brand_header', position: 0, payload: { headline: 'We ride', description: 'Since ever.', logoAssetId: 'old/cloud/id' } }, { storyId: story.id, type: 'story_focus', position: 1, payload: { headline: 'Home', body: 'A workshop.' } }] })
      await prisma.aPlusContent.create({ data: { name: 'Faked', marketplace: 'AMAZON_IT', locale: 'it', status: 'SUBMITTED', amazonDocumentId: 'APXXXX', submittedAt: new Date(), submissionPayload: { sandbox: true } } })
    })
    const first = await scoped(() => bringOldRowsIn()), second = await scoped(() => bringOldRowsIn())
    expect(first).toMatchObject({ stories: 1, repaired: 2 }); expect(first.unreadable[0].reason).toContain('old/cloud/id'); expect(second).toMatchObject({ stories: 0, storiesBefore: 1, repaired: 0 })
    const stories = await scoped(() => listAplus('BRAND_STORY')); expect(stories.docs[0]).toMatchObject({ name: 'Old story', modules: 2, cells: { IT: { state: 'draft' } } })
    const plus = await scoped(() => listAplus('APLUS')); expect(plus.docs.find(d => d.name === 'Faked')?.cells.IT.state).toBe('draft')
  })
})
