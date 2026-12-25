import { describe, expect, it } from 'vitest'

import { unread, aboutBytes, archivePreviewSchema, countryName, filesByAsin, filesInWords, shrunk, uploadSteps, type ArchivePreview } from './archiveModel'

const file = (asin: string, slot: string, skus: string[], photo = slot.toLowerCase()) => ({ name: `${asin}.${slot}.jpg`, asin, slot, skus, assetId: `a-${photo}`, photo })
const preview = (extra: Partial<ArchivePreview> = {}): ArchivePreview => ({ market: 'DE', kind: 'slots', language: 'de', apiLanguage: 'it', apiMarket: 'IT', digest: 'a'.repeat(64),
  filename: 'amazon-DE-photos-aaaaaaaaaa.zip', issues: [], warnings: [], skipped: [], files: [], ...extra })

describe('Amazon ZIP window (P4d)', () => {
  it('reads an answer without the two newer fields', () => {
    expect(archivePreviewSchema.safeParse(preview()).success).toBe(true)
    expect(archivePreviewSchema.parse(preview({ ownPhotos: true, sameAsApi: false }))).toMatchObject({ ownPhotos: true, sameAsApi: false })
  })
  it('sends each ZIP its own way: a ZIP of one market through the normal upload would change all markets', () => {
    const both = uploadSteps('country', 'DE', { photos: true, safety: true })
    expect(both.steps[1]).toBe('In Seller Central open Image Manager → Country-Specific Upload → Germany.')
    expect(both.steps[2]).toMatch(/^Drop the photos ZIP there\./)
    expect(both.care).toBe('Never use the normal upload for the photos of Germany: it changes the photos of all markets. Only the safety ZIP goes there: Catalog → Upload images. Amazon does not promise to show them instead of the photos of all markets.')
    // The safety labels alone are for all markets, whatever market is on the page.
    expect(uploadSteps('country', 'DE', { photos: false, safety: true })).toMatchObject({ steps: [expect.any(String), 'In Seller Central open Catalog → Upload images.', expect.any(String)], care: 'These photos are for every market.' })
    expect(uploadSteps('slots', 'IT', { photos: true, safety: true }).steps[2]).toMatch(/^Drop both ZIPs there\./)
    expect(countryName('UK')).toBe('United Kingdom')
  })
  it('groups the files by ASIN in the preview order, with every SKU once', () => {
    const groups = filesByAsin([file('B0FXNEROM1', 'MAIN', ['NERO-M']), file('B0FXPARNT1', 'MAIN', ['Parent']), file('B0FXNEROM1', 'PT01', ['NERO-M', 'NERO-L'])])
    expect(groups.map(g => [g.asin, g.skus, g.files.map(f => f.slot)])).toEqual([['B0FXNEROM1', ['NERO-M', 'NERO-L'], ['MAIN', 'PT01']], ['B0FXPARNT1', ['Parent'], ['MAIN']]])
  })
  it('refuses a preview answer without a digest (the download is bound to it)', () => {
    expect(archivePreviewSchema.safeParse({ ...preview(), digest: 'short' }).success).toBe(false)
    expect(archivePreviewSchema.safeParse(preview()).success).toBe(true)
  })
  it('says "about" until every photo is made, and names only the photos that become smaller', () => {
    const size = (bytes: number, exact: boolean) => ({ bytes, exact, ready: 1, photos: 1, files: 1, limitBytes: 1_073_741_824, photoLimitBytes: 10_485_760 })
    expect([aboutBytes([size(50e6, false), size(10e6, true)]), aboutBytes([size(50e6, true)])]).toEqual(['about 60 MB', '50 MB'])
    const photo = (assetId: string, bytes: number, asIs: boolean) => ({ assetId, photo: assetId, files: 1, slots: ['MAIN'], state: 'READY' as const, asIs, error: null, source: { bytes, width: 5400, height: 5400 }, bytes: 900_000, width: 2500, height: 2500 })
    expect(shrunk(preview({ size: size(1, true), photos: [photo('big', 12e6, false), photo('small', 1e6, false), photo('good', 9e6, true)] })).map(p => p.assetId)).toEqual(['big'])
  })
  it('tells how the files come together', () => {
    const files = ['M', 'L'].flatMap(z => [file(`B0NERO${z}`, 'MAIN', [`NERO-${z}`]), file(`B0NERO${z}`, 'PT01', [`NERO-${z}`]), file(`B0GIAL${z}`, 'MAIN', [`GIALLO-${z}`])])
    expect(filesInWords(files, sku => sku.startsWith('NERO') ? 'Nero' : 'Giallo', n => `size${n === 1 ? '' : 's'}`)).toBe('Nero 2 × 2 sizes, Giallo 1 × 2 sizes')
  })
  it('says each reason once, with the photos it is about', () => {
    const broken = (n: number, why: string) => Array.from({ length: n }, (_, i) => ({ name: `Black ${i + 1}`, why }))
    expect(unread([...broken(10, 'The store does not answer.'), { name: 'Chart', why: 'It is not readable.' }])).toEqual(['Black 1, Black 2, Black 3, Black 4, Black 5, Black 6, Black 7, Black 8 and 2 more: The store does not answer.', 'Chart: It is not readable.'])
  })
})
