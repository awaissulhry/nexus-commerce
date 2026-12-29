import type { QualityDocument } from '@nexus/factory-domain/quality/inspection-docs/documents'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { pdfFlatText, pdfPageCount } from '../../../platform/documents/testing/pdf-text'
import { renderQualityDocument } from './pdf'

const report = (photos: readonly { fileId: string; caption: string }[]): QualityDocument => ({
  language: 'en',
  meta: { title: 'Seed report', subject: 'Seed', createdAt: '2026-12-29T09:00:00.000Z' },
  title: 'Inspection report',
  sample: null,
  company: { name: 'Seed Factory S.r.l.', lines: ['Via Finta 1, 20121 Milano'], legal: 'Seed Factory S.r.l.' },
  facts: [{ label: 'Lot', value: 'SEED-LOT-1' }],
  dated: 'Report date 29 Dec 2026',
  sections: [{ heading: 'Photos', lines: [], table: null, photos: photos.map((photo) => ({ ...photo, sha256: 'seed' })) }],
  page: (page, pages) => `Page ${page} of ${pages}`,
  fileName: 'seed-report.pdf',
})

describe('the photos of a quality paper', () => {
  it('one that does not open keeps its place and its caption, and the paper is made', async () => {
    const whole = await sharp({ create: { width: 60, height: 40, channels: 4, background: { r: 20, g: 80, b: 160, alpha: 0.6 } } }).png().toBuffer()
    const damaged = Buffer.from(whole)
    damaged.fill(0, damaged.indexOf('IDAT') + 8, damaged.indexOf('IDAT') + 24)
    const pdf = await renderQualityDocument(report([{ fileId: 'a', caption: 'Seed seam' }, { fileId: 'b', caption: 'Seed zip' }]), new Map([['a', whole], ['b', damaged]]))
    expect(pdfPageCount(pdf)).toBe(1)
    const text = pdfFlatText(pdf)
    for (const word of ['Seed seam', 'Seed zip', '?']) expect(text).toContain(word)
    // The one that opens, and its see-through part.
    expect(pdf.toString('latin1').match(/\/Subtype \/Image/g)).toHaveLength(2)
  })
})
