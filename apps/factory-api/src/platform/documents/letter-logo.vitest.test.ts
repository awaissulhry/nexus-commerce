import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { letterCompany } from '@nexus/factory-domain/documents/legal'
import { attachDocumentLogo, type CompanyLegal } from '@nexus/factory-domain/documents/model'
import { inspectionReport } from '@nexus/factory-domain/quality/inspection-docs/documents'
import { renderQualityDocument } from '../../modules/quality/inspection-docs/pdf'
import { pdfFlatText, pdfStreams } from './testing/pdf-text'
import { letterLogo } from './letter-logo'

/** The company's logo on the letters that have a painter of their own. Every name is made up. */
const COMPANY: CompanyLegal = {
  legalName: 'Seed Factory S.r.l.',
  address: { street: 'Via Seed 1', postalCode: '36100', city: 'Vicenza', province: 'VI', country: 'IT' },
  vatNumber: 'IT00000000000',
} as unknown as CompanyLegal
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#204080' } }).png().toBuffer()
const paper = (load: (() => Promise<Uint8Array | null>) | null) =>
  inspectionReport({
    language: 'it',
    date: '2026-11-03',
    company: letterCompany(load ? attachDocumentLogo({ ...COMPANY }, { fileId: 'f1', load }) : COMPANY, 'it'),
    inspection: { number: 'INS-1', status: 'PASSED', computedResult: 'PASS', overrideReason: null, decidedOn: '2026-11-02', signatureSha256: null, note: null, noteAmended: [] },
    workOrder: { batchNumber: 'BA-1', style: { code: 'SEED-01', name: 'Seed jacket', revision: 1 } },
    sampling: { lotSize: 8, sampleSize: 2, inspectionLevel: 'II', codeLetter: 'A', aqlMajor: '2.5', aqlMinor: '4', acceptMajor: 0, acceptMinor: 0, plan: null },
    counts: { critical: 0, major: 0, minor: 0 },
    inspector: null,
    checks: null,
    checklist: [],
    measurements: [],
    identity: null,
    defects: [],
    photos: [],
    photosLeftOut: 0,
    releases: [],
    amendments: [],
    sample: false,
  })

/** Where the first words of the paper (the company's name) begin, in points from the foot of the page. */
const nameAt = (pdf: Buffer): number => Number(/1 0 0 1 [\d.]+ ([\d.]+) Tm/.exec(pdfStreams(pdf).find((stream) => stream.includes(' Tm'))!)![1])

describe('the logo above the company on a letter', () => {
  it('stands above the name, which moves down for it; the words stay the same', async () => {
    const plain = await renderQualityDocument(paper(null))
    const bytes = await picture(600, 168)
    const dressed = await renderQualityDocument(paper(async () => bytes))
    expect(plain.toString('latin1')).not.toContain('/Subtype /Image')
    expect(dressed.toString('latin1')).toContain('/Subtype /Image')
    expect(pdfFlatText(dressed)).toBe(pdfFlatText(plain))
    // 600 × 168 points of picture: 150 × 42 on the paper, and 6 under it.
    expect(nameAt(plain) - nameAt(dressed)).toBeCloseTo(48, 0)
  })

  it('a logo that is gone, is no picture or cannot be read: the letter as it was, never an error', async () => {
    const plain = await renderQualityDocument(paper(null))
    for (const load of [async () => null, async () => Buffer.from('no picture'), async () => Promise.reject(new Error('the store does not answer'))]) {
      expect((await renderQualityDocument(paper(load))).equals(plain)).toBe(true)
    }
    expect(await letterLogo({})).toBeNull()
  })

  it('is no data: what is kept of a letter, and its fingerprint, do not hold it', async () => {
    const bytes = await picture(10, 10)
    expect(JSON.stringify(paper(async () => bytes))).toBe(JSON.stringify(paper(null)))
  })
})
