import { describe, expect, it } from 'vitest'
import type { MediaPlan } from '@nexus/shared/media-plan'

import type { LibraryAsset, MediaRead } from './model'
import { SHARED_SETS, testRead } from './testRead'
import { behindColour, fileNameContext, goesWords, itemFromAnswer, libraryUpdate, named, needsWord, placementOps, plannedSlots, rowFromFile, settledBatches, sizesThatJoin, uploadOrder, uploadView, wholeSizes, type UploadItem, type UploadRow, type UploadStatus } from './uploadModel'

const ids = (...list: string[]) => list.map(assetId => ({ assetId }))
const asset = (id: string, extra: Partial<LibraryAsset> = {}): LibraryAsset => ({ id, productId: 'root', url: `https://cdn.test/${id}.jpg`, alt: null, mediaType: 'IMAGE',
  width: 1600, height: 1600, mimeType: 'image/jpeg', fileSize: 1000, languageTag: 'zxx', versionGroupId: null, label: id, ...extra })
const SHARED: MediaPlan = { version: 1, axis: 'color', sets: { common: ids('cover'), values: { 'color:black': ids('cover', 'n1') } } }
const read: MediaRead = {
  productId: 'root', rootId: 'root', sku: 'T', name: 'T', mainLanguage: 'it',
  family: { productId: 'root', defaultAxis: 'color', valueOrder: { color: ['color:black', 'color:yellow'] }, valueLabels: { 'color:black': 'Nero', 'color:yellow': 'Giallo' },
    variants: [{ productId: 'n', sku: 'T-NERO', values: { color: 'color:black' }, included: true }, { productId: 'g', sku: 'T-GIALLO', values: { color: 'color:yellow' }, included: true }],
    axes: [{ code: 'color', label: 'Colore', dictionary: true, values: [{ key: 'color:black', label: 'Nero' }, { key: 'color:yellow', label: 'Giallo' }] }], unmapped: [] },
  library: [asset('cover'), asset('n1'), asset('chart-es', { languageTag: 'es', versionGroupId: 'chart' })],
  layers: [{ key: 'SHARED', layer: 'SHARED', channel: '', marketplace: '', accountId: '', aliasKey: '', plan: SHARED, revision: 1 }],
  destinations: [],
}
const context = fileNameContext(read)
const row = (name: string, status: UploadStatus, extra: Partial<UploadRow> = {}) => ({ ...rowFromFile(name, name, null, context), status, ...extra })

describe('upload dialog', () => {
  it('a size chart in any of the shop languages is for every colour; a name that says nothing still asks', () => {
    const goes = (name: string) => { const r = rowFromFile(name, name, null, context); return `${r.goes}|${r.set}|${r.language}` }
    expect(['storm_groessentabelle_DE.png', 'Größentabelle_DE.png', 'storm_guide_tailles_FR.png', 'guia-de-tallas_ES.jpg'].map(goes)).toEqual(['set|common|de', 'set|common|de', 'set|common|fr', 'set|common|es'])
    // Two languages of one chart, whatever word each language has for it.
    expect(rowFromFile('a', 'storm_groessentabelle_DE.png', null, context).base).toBe(rowFromFile('b', 'storm_guide_tailles_FR.png', null, context).base)
    expect(goes('IMG_4471_DE.jpg')).toBe('ask|common|de')
  })
  it('reads the set, position and language from each name — Italian labels and dictionary codes both work', () => {
    const read = (name: string) => { const r = rowFromFile(name, name, null, context); return `${r.set}|${r.position}|${r.language}${r.swatch ? '|swatch' : ''}` }
    expect(read('gale-black-01.jpg')).toBe('value:color:black|1|zxx')
    expect(read('GALE_giallo_2.png')).toBe('value:color:yellow|2|zxx')
    expect(read('size-chart-it.jpg')).toBe('common|null|it')
    expect(read('T-NERO-main.jpg')).toBe('sku:n|1|zxx')
    expect(read('nero-swatch.jpg')).toBe('value:color:black|null|zxx|swatch')
    // A camera number is not a position: the photo goes to the end of Common, where one click moves it.
    expect(read('IMG_0042.jpg')).toBe('common|null|zxx')
  })
  it('places each photo at its position, once per language group, skips what the set already holds and sets swatches', () => {
    const rows = [
      row('gale-black-01.jpg', { kind: 'new', assetId: 'a1' }),
      row('gale-black-detail.jpg', { kind: 'new', assetId: 'a2' }),
      row('size-chart-it.jpg', { kind: 'new', assetId: 'cit' }),
      row('size-chart-de.jpg', { kind: 'new', assetId: 'cde' }),
      row('cover-again.jpg', { kind: 'exact', assetId: 'cover' }, { goes: 'set' }),
      row('look-alike.jpg', { kind: 'similar', candidate: { id: 'n1', url: 'u', label: 'n1' } }, { set: 'value:color:black', goes: 'set', choice: 'use' }),
      row('giallo-swatch.jpg', { kind: 'new', assetId: 'sw' }),
      row('broken.jpg', { kind: 'failed', message: 'Too large' }),
    ]
    const placed = placementOps(read, { layer: 'SHARED' }, rows)
    expect(placed.ops).toEqual([
      { op: 'swatch', value: 'color:yellow', assetId: 'sw' },
      { op: 'insert', set: 'value:color:black', assetIds: ['a1'], index: 0 },
      { op: 'insert', set: 'value:color:black', assetIds: ['a2'] },
      // The Italian chart is placed; the German one is its version (the main language is Italian).
      { op: 'insert', set: 'common', assetIds: ['cit'] },
    ])
    // "cover" is already in Common; the look-alike resolves to n1, already in Nero.
    expect(placed.skipped).toEqual(['look-alike.jpg', 'cover-again.jpg'])
    expect(placed.sets.map(s => `${s.label}:${s.count}`)).toEqual(['Nero:2', 'Common:1'])
  })
  it('a look-alike that is another SKU\'s copy of a picture places the picture\'s library card, and counts as already there', () => {
    const withCopies: MediaRead = { ...read, library: read.library.map(a => a.id === 'n1' ? { ...a, copies: ['n1-kid'] } : a) }
    const placed = placementOps(withCopies, { layer: 'SHARED' }, [row('nero-again.jpg', { kind: 'similar', candidate: { id: 'n1-kid', url: 'u', label: 'n1' } }, { set: 'common', choice: 'use' })])
    expect(placed.ops).toEqual([{ op: 'insert', set: 'common', assetIds: ['n1'] }])
    expect(placementOps(withCopies, { layer: 'SHARED' }, [row('nero-again.jpg', { kind: 'exact', assetId: 'n1-kid' }, { set: 'value:color:black' })]).skipped).toEqual(['nero-again.jpg'])
  })
  it('names each new photo\'s language and groups the versions; a version of a photo already in the library joins it', () => {
    expect(libraryUpdate([row('size-chart-it.jpg', { kind: 'new', assetId: 'cit' }), row('size-chart-de.jpg', { kind: 'new', assetId: 'cde' }), row('gale-black-01.jpg', { kind: 'new', assetId: 'a1' })]))
      .toEqual({ languages: [{ id: 'cit', languageTag: 'it' }, { id: 'cde', languageTag: 'de' }, { id: 'a1', languageTag: 'zxx' }], groups: [{ ids: ['cit', 'cde'], join: null }] })
    expect(libraryUpdate([row('size-chart-es.jpg', { kind: 'exact', assetId: 'chart-es' }), row('size-chart-fr.jpg', { kind: 'new', assetId: 'cfr' })]).groups)
      .toEqual([{ ids: ['cfr'], join: 'chart-es' }])
  })
})

describe('the upload window', () => {
  const item = (name: string, status: UploadStatus, extra: Partial<UploadItem> = {}): UploadItem => ({ ...row(name, status), size: 1, part: 1, notes: [], at: null, batch: null, away: false, byHand: false, byName: named(row(name, status)), ...extra })
  const SHARED_AT = { key: null, market: null }
  it('a name that says nothing asks for a place; it never goes to Common by itself', () => {
    const camera = item('IMG_4471.jpg', { kind: 'new', assetId: 'z' })
    expect([camera.goes, goesWords(read, camera, undefined)]).toEqual(['ask', ''])
    expect(placementOps(read, { layer: 'SHARED' }, [camera]).ops).toEqual([])
    expect(item('T-NERO_lining.jpg', { kind: 'waiting' }).goes).toBe('set')
  })
  it('says the slot each file will really get: a row has no holes, and the versions of one chart share a slot', () => {
    const items = [item('gale-black-01.jpg', { kind: 'waiting' }), item('gale-black-9.jpg', { kind: 'waiting' }), item('gale-black-detail.jpg', { kind: 'waiting' }), item('size-chart-it.jpg', { kind: 'waiting' }), item('size-chart-de.jpg', { kind: 'waiting' }), item('t_ps02.jpg', { kind: 'waiting' })]
    const slots = plannedSlots(read, SHARED_AT, items)
    expect(items.map(i => goesWords(read, i, slots.get(i.key)))).toEqual(['Nero · MAIN', 'Nero · 3', 'Nero · 4', 'Common · 1 · Italian', 'Common · 1 · German', 'Safety · PS1'])
  })
  it('a file that names one size is added behind the photos of its colour; three or more ask once: add or replace (03-7)', () => {
    const seen = testRead({ SHARED: SHARED_SETS }), at = { key: null, market: null }, view = { layer: 'SHARED' as const }
    const file = (key: string, position: number | null, extra: Partial<UploadItem> = {}) => ({ key, fileName: `${key}.jpg`, preview: null, set: 'sku:bk-xl' as const, position, language: 'zxx', swatch: false, base: key, reason: '', status: { kind: 'new' as const, assetId: key }, choice: 'ask' as const, goes: 'set' as const, size: 1, part: 1, notes: [], at: null, batch: null, away: false, byHand: false, byName: { set: 'sku:bk-xl' as const, position, swatch: false, goes: 'set' as const }, ...extra })
    const one = [file('fit', 1)]
    expect(plannedSlots(seen, at, one).get('fit')).toBe(3) // behind b1, b2, b3
    expect(sizesThatJoin(seen, view, one)).toEqual(['bk-xl']); expect(behindColour(seen, view, one)[0].position).toBeNull(); expect(wholeSizes(seen, at, one).items).toEqual([])
    const set = [file('p1', 1), file('p2', 2), file('p3', 3)]
    expect(wholeSizes(seen, at, set)).toMatchObject({ skus: ['BK-XL'], answer: undefined }); expect(wholeSizes(seen, at, set).items).toHaveLength(3)
    const only = set.map(i => ({ ...i, whole: 'replace' as const }))
    expect(sizesThatJoin(seen, view, only)).toEqual([]); expect([...plannedSlots(seen, at, only).values()]).toEqual([0, 1, 2]); expect(wholeSizes(seen, at, only).answer).toBe('replace')
  })
  it('safety photos of one market go to all Amazon markets: Amazon has one set', () => {
    const at = { key: 'LISTING:AMAZON:GLOBAL:a:', market: 'DE' }
    expect(uploadView(item('x_ps01.jpg', { kind: 'waiting' }), at)).toEqual({ layer: 'LISTING', destination: at.key })
    expect(uploadView(item('gale-black-01.jpg', { kind: 'waiting' }), at)).toEqual({ layer: 'LISTING', destination: at.key, market: 'DE' })
  })
  it('shows what needs a person first, and places a batch only when all of it is in', () => {
    const list = [item('gale-black-01.jpg', { kind: 'new', assetId: 'a' }, { batch: 'x' }), item('gale-black-02.jpg', { kind: 'uploading' }, { batch: 'x' }), item('IMG_1.jpg', { kind: 'new', assetId: 'b' }), item('gale-black-03.jpg', { kind: 'failed', message: 'x', part: 0.31 }, { batch: 'y' })]
    expect(uploadOrder(list).map(i => i.fileName)).toEqual(['gale-black-03.jpg', 'IMG_1.jpg', 'gale-black-02.jpg', 'gale-black-01.jpg'])
    expect(settledBatches(list).map(b => b.map(i => i.fileName))).toEqual([['gale-black-03.jpg']])
    expect(needsWord({ status: { kind: 'similar', candidate: { id: 'c', url: '', label: 'c' } }, choice: 'ask', goes: 'set' })).toBe(true)
  })
  it('a file that waited since yesterday stands where it was dropped', () => {
    const answer = { id: 'u1', state: 'READY' as const, fileName: 'IMG_9.jpg', fileSize: 10, message: null, notes: [], photo: { id: 'p', url: 'https://cdn.test/p.jpg', width: 1, height: 1, fileSize: 10, label: 'IMG_9' }, looksLike: null, createdAt: '' }
    expect(itemFromAnswer({ ...answer, target: { set: 'value:color:black', position: 2 } }, context, () => SHARED_AT)).toMatchObject({ set: 'value:color:black', position: 2, goes: 'set', at: SHARED_AT, away: true, status: { kind: 'new', assetId: 'p' } })
    expect(itemFromAnswer({ ...answer, target: null }, context, () => SHARED_AT)).toMatchObject({ goes: 'ask', at: null })
  })
})
