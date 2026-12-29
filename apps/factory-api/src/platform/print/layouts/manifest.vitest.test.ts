import { describe, expect, it } from 'vitest'
import type { ManifestSheet, SheetShipment } from '@nexus/factory-domain/shipping/manifest/rules'
import { pdfFlatText, pdfPageCount, pdfStreams, pdfTextRuns } from '../../documents/testing/pdf-text'
import { manifestPdf } from './manifest'

/** The day's sheet as a PDF (B-W2b-395; LOG-049): a closed sheet, a preview, a long one over several pages. Made-up facts. */

const row = (n: number): SheetShipment => ({
  id: `0190b3c4-0000-7000-8000-${String(n).padStart(12, '0')}`,
  number: `SH-${String(n).padStart(4, '0')}`,
  consignee: 'Made-up Moto Workshop S.r.l. with a rather long trade name that runs over its column',
  city: 'Seedville',
  country: 'IT',
  parcels: 2,
  weightKg: '7.250',
  trackingNumbers: ['FK0000000001', 'FK0000000002', 'FK0000000003'],
  ddtNumber: `${n}/2026`,
  shippedAt: new Date('2026-11-16T15:00:00.000Z'),
})

const sheet = (over: Partial<ManifestSheet> = {}): ManifestSheet => ({
  companyName: 'Made-up Factory S.r.l.',
  site: { code: 'A1', name: 'Seed works', address: ['Via Seed 1', '00000 Seedtown (MI) IT'] },
  carrier: { code: 'brt', name: 'BRT' },
  day: '2026-11-16',
  sheetId: '0190b3c4-0000-7000-8000-00000000abcd',
  closedAt: '2026-11-16 17:30',
  closedBySystem: false,
  preview: false,
  shipments: [row(2), row(1)],
  ...over,
})

const pages = (pdf: Buffer): number => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length

describe('the end-of-day manifest PDF', () => {
  it('paints a closed sheet on one A4 page, a preview and an empty sheet too', async () => {
    const closed = await manifestPdf(sheet())
    expect(closed.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(pages(closed)).toBe(1)
    expect(pages(await manifestPdf(sheet({ preview: true, closedAt: null, sheetId: null })))).toBe(1)
    expect(pages(await manifestPdf(sheet({ shipments: [], closedBySystem: true })))).toBe(1)
  })

  it('runs over several pages when the day was long', async () => {
    const long = await manifestPdf(sheet({ shipments: Array.from({ length: 60 }, (_, index) => row(index + 1)) }))
    expect(pages(long)).toBeGreaterThan(2)
  })

  it('cuts nothing the driver signs for: whole names, every tracking number and the number of the delivery note, and how many pages there are', async () => {
    const numbers = ['00340434161094022115', '00340434161094022116', '1Z999AA10123456784', 'FK0000000004', 'JJD000390007812345678901234567890123456']
    const pdf = await manifestPdf(
      sheet({
        companyName: 'Made-up Factory for Protective Garments of Motorcycle Riders Seedtown Valley S.r.l.',
        carrier: { code: 'made-up-express', name: 'Made-up International Express Carriers' },
        shipments: Array.from({ length: 20 }, (_, index) => ({ ...row(index + 1), trackingNumbers: numbers, ddtNumber: `DDT/2026/A1/${String(index + 1).padStart(6, '0')}` })),
      }),
    )
    const text = pdfFlatText(pdf)
    expect(text).not.toMatch(/\.\.\.|…/)
    const together = text.replace(/ /g, '')
    for (const said of [...numbers, 'Spedizione/Shipment', 'witharatherlongtradenamethatrunsoveritscolumn', 'MotorcycleRidersSeedtownValleyS.r.l.', 'ExpressCarriers(made-up-express)', 'DDT/2026/A1/000020']) expect(together, said).toContain(said)
    const count = pdfPageCount(pdf)
    expect(text).toContain(`Pagina / Page 1 di / of ${count}`)
    expect(text).toContain(`Pagina / Page ${count} di / of ${count}`)
  })

  it('goes on over the page with a shipment of 99 parcels: every number once and above the page number, and no page with a head alone', async () => {
    const numbers = Array.from({ length: 99 }, (_, index) => `0034043416109402${String(index + 1).padStart(4, '0')}`)
    for (const before of [0, 1, 6]) {
      const pdf = await manifestPdf(sheet({ shipments: [...Array.from({ length: before }, (_, index) => row(index + 1)), { ...row(50), parcels: 99, trackingNumbers: numbers }, row(60)] }))
      const pages = pdfStreams(pdf).filter((stream) => / Tm\b/.test(stream))
      const runs = pdfTextRuns(pdf)
      const places = pages.flatMap((stream) => [...stream.matchAll(/([-\d.]+) ([-\d.]+) Tm\b/g)].map((match) => Number.parseFloat(match[2]!)))
      expect(places).toHaveLength(runs.length)
      for (const number of numbers) {
        const found = runs.flatMap((run, index) => (run.trim() === number ? [places[index]!] : []))
        expect(found, `${before} ${number}`).toHaveLength(1)
        // 14 mm at the end of the page are the page number's.
        expect(found[0], `${before} ${number}`).toBeGreaterThan(40)
      }
      // Every page shows a row: its number, or the totals of the last one.
      const text = pdfFlatText(pdf)
      const heads = text.match(/Distinta di consegna al vettore/g)!.length
      expect(heads).toBe(pdfPageCount(pdf))
      expect(text.match(/\(segue \/ continued\)/g)!.length).toBeGreaterThanOrEqual(1)
      expect(heads).toBeLessThanOrEqual(before === 6 ? 4 : 3)
    }
  })
})
