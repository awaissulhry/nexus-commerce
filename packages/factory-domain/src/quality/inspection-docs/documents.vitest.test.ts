import { describe, expect, it } from 'vitest'
import { mostAtOnce } from '../../production-brand/board'
import { identitySummary } from '../final/plan'
import { certificateFingerprintText, certificateProblems, conformityCertificate, fingerprintText, inspectionReport, type CertificateInput, type ReportInput } from './documents'

const company = { name: 'Example Factory S.r.l.', lines: ['Via Esempio 1, 20100 Milano MI'], legal: 'Example Factory S.r.l. · VAT IT00000000000' }

const report = (changes: Partial<ReportInput> = {}): ReportInput => ({
  language: 'en',
  date: '2026-11-03',
  company,
  inspection: { number: 'INS-A-2026-0004', status: 'PASSED', computedResult: 'PASS', overrideReason: null, decidedOn: '2026-11-02', signatureSha256: 'c'.repeat(64), note: 'Checked under daylight.', noteAmended: [1] },
  workOrder: { batchNumber: 'B-0001', style: { code: 'JKT-02', name: 'Touring jacket', revision: 2 } },
  sampling: { lotSize: 48, sampleSize: 8, inspectionLevel: 'II', codeLetter: 'C', aqlMajor: '2.500', aqlMinor: '4.000', acceptMajor: 0, acceptMinor: 1, plan: 'FIN-JACKET v1' },
  counts: { critical: 0, major: 0, minor: 1 },
  inspector: 'Example Inspector',
  checks: [{ code: 'CE_MARK', label: 'CE marking', checkClass: 'CRITICAL', results: [{ unit: 1, outcome: 'PASS', value: null, note: null, amended: [] }] }],
  checklist: [],
  measurements: [
    { pointCode: 'CHEST', size: '52', unit: 1, nominal: '58.000', tolerance: '1.000', measured: '58.600', uom: 'CM', pass: true, amended: [1] },
    { pointCode: 'SLEEVE', size: '52', unit: 2, nominal: '64.000', tolerance: '1.000', measured: '65.800', uom: 'CM', pass: false, amended: [] },
  ],
  identity: { mode: 'BATCH', ok: true, words: 'Batch B-0001 checked.' },
  defects: [{ defectClass: 'MINOR', code: 'STITCH-SKIP', zone: 'ELBOW_L', quantity: 1, description: null, note: 'One skipped stitch.', cause: null, amended: [], zoneAmended: [] }],
  photos: [{ fileId: 'f1', sha256: 'd'.repeat(64), caption: 'FRONT · unit 1' }],
  photosLeftOut: 1,
  releases: [{ cell: 'c1', at: 1, garments: 40, back: [{ at: 2, garments: 2 }], releasedOn: '2026-11-02', by: null }],
  amendments: [{ ref: 1, field: 'Measured value', from: '58.4', to: '58.6', reason: 'Typed 58.4 for 58.6.', askedBy: 'Example Inspector', signedBy: 'Example Manager', signedOn: '2026-11-03' }],
  sample: false,
  ...changes,
})

describe('inspectionReport', () => {
  it('prints the result, the AQL table, checks, measurements, defects with photos, signatures and the corrections', () => {
    const document = inspectionReport(report())
    expect(document.title).toBe('Final inspection report')
    expect(document.facts).toEqual(expect.arrayContaining([{ label: 'Result', value: 'PASSED' }, { label: 'Inspection plan', value: 'FIN-JACKET v1' }]))
    const headings = document.sections.map((section) => section.heading)
    expect(headings).toEqual(['Sampling (ISO 2859-1, single sampling)', 'Checks', 'Measurements', 'Serial and batch check', 'Defects found', 'Photos', 'Note', 'Signatures', 'Corrections after signing'])
    const aql = document.sections[0]!.table!
    expect(aql.rows.map((row) => row[0])).toEqual(['Critical', 'Major', 'Minor'])
    expect(aql.rows[2]).toEqual(['Minor', '4', '1', '2', '1', 'accept'])
    const measures = document.sections[2]!.table!.rows
    expect(measures[0]![4]).toBe('58.6 [A1]')
    expect(measures[1]![5]).toBe('Fail: over by 0.8 cm')
    expect(document.sections[3]!.lines[0]).toBe('Batch: passed · Batch B-0001 checked.')
    // No garment had a label yet: that is said, in the language of the paper, and not "not finished".
    const later = { mode: 'BATCH' as const, ok: null, words: 'x', later: true }
    expect([inspectionReport(report({ identity: later })), inspectionReport(report({ identity: later, language: 'it' }))].map((paper) => paper.sections[3]!.lines[0])).toEqual(['The labels come after this inspection. A person looks at each one when it is sewn in.', 'Le etichette arrivano dopo questa ispezione. Una persona guarda ognuna quando è cucita.'])
    expect(document.sections[4]!.table!.rows[0]![2]).toBe('Left elbow')
    expect(document.sections[5]!.photos).toHaveLength(1)
    expect(document.sections[5]!.lines[0]).toMatch(/1 photo is not printed/)
    expect(document.sections[6]!.lines).toEqual(['Checked under daylight. [A1]'])
    expect(document.sections[7]!.lines[0]).toMatch(/^Result signed by Example Inspector on .* · e-signature cccccccccccccccc…$/)
    // A floor releaser is the bench, never a name.
    expect(document.sections[7]!.lines[1]).toBe('40 garments released on 2 Nov 2026 at the bench (PIN)')
    expect(document.sections[8]!.lines).toEqual(['A1 · Measured value: from 58.4 to 58.6', 'Reason: Typed 58.4 for 58.6. · asked by Example Inspector, countersigned by Example Manager on 3 Nov 2026'])
    expect(document.fileName).toBe('Inspection-report-INS-A-2026-0004-en.pdf')
  })

  it('a bench inspector is never named; an override says it was the inspector\'s decision; Italian words', () => {
    const document = inspectionReport(report({ language: 'it', inspector: null, inspection: { ...report().inspection, computedResult: 'FAIL', overrideReason: 'Minors within the customer\'s limit.' } }))
    expect(document.facts.find((fact) => fact.label === 'Esito')!.value).toBe("CONFORME (decisione dell'ispettore sul risultato calcolato (NON CONFORME))")
    expect(document.sections.find((section) => section.heading === 'Firme')!.lines[0]).toMatch(/^Esito firmato dall'ispettore al banco \(PIN\)/)
    expect(document.sections[0]!.lines).toContain("Minors within the customer's limit.")
    expect(document.sections.find((section) => section.heading === 'Misure')!.table!.rows[1]![5]).toBe('Non conforme: oltre di 0,8 cm')
  })

  it('the only numbers are those a customer knows; an inspection of before the numbers is known by its batch', () => {
    const document = inspectionReport(report())
    expect(document.facts.map((fact) => fact.label)).toEqual(['Inspection', 'Result', 'Style', 'Production batch', 'Inspection lot', 'Sample', 'Inspection plan', 'Signed on'])
    expect(document.meta).toMatchObject({ title: 'Final inspection report INS-A-2026-0004', subject: 'JKT-02' })
    const old = inspectionReport(report({ inspection: { ...report().inspection, number: null } }))
    expect(old.facts.map((fact) => fact.label)).not.toContain('Inspection')
    expect([old.meta.title, old.fileName]).toEqual(['Final inspection report', 'Inspection-report-B-0001-en.pdf'])
  })

  it('what goes back to be looked at again is never told; the lines together are the number of the portal', () => {
    type Release = ReportInput['releases'][number]
    const one = (at: number, garments: number, back: readonly (readonly [number, number])[] = [], cell = 'c1'): Release => ({ cell, at, garments, back: back.map(([when, some]) => ({ at: when, garments: some })), releasedOn: at < 10 ? '2026-11-02' : '2026-11-03', by: null })
    const said = (...releases: Release[]) => inspectionReport(report({ releases })).sections.find((section) => section.heading === 'Signatures')!.lines.slice(1)
    const portal = (...releases: Release[]) =>
      [...new Set(releases.map((release) => release.cell))].reduce((sum, cell) => sum + mostAtOnce(releases.filter((release) => release.cell === cell).flatMap((release) => [{ at: release.at, quantity: release.garments }, ...release.back.map((back) => ({ at: back.at, quantity: -back.garments }))])), 0)
    const line = (garments: number, day: number) => `${garments} ${garments === 1 ? 'garment' : 'garments'} released on ${day} Nov 2026 at the bench (PIN)`
    const stories: [Release[], string[]][] = [
      // Two went back and came again: they were let go already.
      [[one(1, 40, [[2, 2]]), one(11, 2)], [line(40, 2)]],
      [[one(1, 40, [[2, 2]]), one(11, 10)], [line(40, 2), line(8, 3)]],
      // All went back to be looked at: for the customer they stay let go.
      [[one(1, 48, [[2, 48]])], [line(48, 2)]],
      [[one(1, 48, [[2, 48]]), one(3, 48, [[4, 1]]), one(11, 1)], [line(48, 2)]],
      // Another size is counted by itself.
      [[one(1, 3, [[2, 1]]), one(11, 2, [], 'c2')], [line(3, 2), line(2, 3)]],
      // Undone at once by who released it: none.
      [[one(1, 0)], ['No release.']],
    ]
    for (const [releases, lines] of stories) {
      expect(said(...releases)).toEqual(lines)
      expect(lines.reduce((sum, words) => sum + (Number.parseInt(words, 10) || 0), 0)).toBe(portal(...releases))
    }
    expect(JSON.stringify(inspectionReport(report({ language: 'it' })))).not.toMatch(/ritirat|taken back/)
  })

  it('a number read that is not of this work order is counted, never named', () => {
    const scans = (codes: readonly (string | null)[]) => codes.map((code) => ({ code, at: '2026-11-02T09:00:00.000Z', by: 'FLOOR' as const }))
    const paper = (codes: readonly (string | null)[], language: 'en' | 'it') => {
      const { mode, ok, words } = identitySummary({ mode: 'BATCH', expected: [], batchNumber: 'B-0001', lotSize: 8, scans: scans(codes) })
      return JSON.stringify(inspectionReport(report({ language, identity: { mode, ok, words } })))
    }
    for (const language of ['en', 'it'] as const) {
      const text = paper(['X-0777 (1) · 2', 'Y-0042', null], language)
      expect(text).not.toMatch(/X-0777|Y-0042/)
      expect(text).toContain('B-0001')
      expect(paper(['B-0001', 'Y-0042'], language)).not.toContain('Y-0042')
    }
    expect(paper(['X-0777 (1) · 2', 'Y-0042', null], 'en')).toContain('2 other number(s) read · 1 garment(s) without a readable number.')
    expect(paper(['Y-0042'], 'it')).toContain('altri numeri letti: 1.')
  })

  it('in Italian the batch check and the numbers are Italian too', () => {
    const paper = (words: string) => inspectionReport(report({ language: 'it', identity: { mode: 'BATCH', ok: true, words } })).sections.find((section) => section.heading === 'Verifica di matricole e lotto')!.lines[0]
    expect(paper('Batch BA-1: checked.')).toBe('Lotto: superata · Lotto BA-1: controllato.')
    expect(paper('Batch BA-1: not checked yet · 2 other number(s) read (BA-7, BA-8) · 1 garment(s) without a readable number.')).toBe('Lotto: superata · Lotto BA-1: non ancora controllato · altri numeri letti: 2 · capi senza un numero leggibile: 1.')
    expect(paper('Expected 48 · scanned 47 · missing 1 (SN-31) · unknown 0 · no number 2.')).toBe('Lotto: superata · Attesi 48 · letti 47 · mancanti 1 (SN-31) · sconosciuti 0 · senza numero 2.')
    expect(paper('Something typed.')).toBe('Lotto: superata · Something typed.')
    const measures = inspectionReport(report({ language: 'it' })).sections.find((section) => section.heading === 'Misure')!.table!.rows
    expect([measures[0]![3], measures[0]![4]]).toEqual(['58 ± 1 cm', '58,6 [A1]'])
  })

  it('the fingerprint leaves out the date and the banner, not the contents', () => {
    const kept = inspectionReport(report())
    expect(fingerprintText(inspectionReport(report({ date: '2026-12-01', sample: true })))).toBe(fingerprintText(kept))
    expect(fingerprintText(inspectionReport(report({ counts: { critical: 0, major: 1, minor: 1 } })))).not.toBe(fingerprintText(kept))
  })

  it('carries no money, wages or cost key anywhere', () => {
    expect(JSON.stringify(inspectionReport(report()))).not.toMatch(/cost|price|margin|wage|amount/i)
  })
})

const certificate = (changes: Partial<CertificateInput> = {}): CertificateInput => ({
  language: 'en',
  date: '2026-11-03',
  company,
  shipment: { shippedOn: '2026-11-03' },
  customer: { name: 'Example Moto S.p.A.', vatNumber: null },
  order: 'PO-77',
  ddt: { number: '144/2026', date: '2026-10-30' },
  lines: [{ style: { code: 'JKT-02', name: 'Touring jacket', revision: 2 }, colourway: 'BLK Black', size: '50', garments: 1, batchNumber: 'B-0001', inspections: ['INS-1'] }],
  declarations: [{ style: 'JKT-02 v2', number: 'DOC-JKT-02-2', onFile: true, language: 'en' }],
  issuer: 'Example Inspector',
  sample: false,
  ...changes,
})

describe('conformityCertificate', () => {
  it('states the goods with their inspections and releases, the PPE declarations and who issued it', () => {
    const document = conformityCertificate(certificate())
    expect(document.title).toBe('Certificate of conformity')
    // The order as the customer names it (or no order at all).
    expect(document.facts).toContainEqual({ label: 'Your order', value: 'PO-77' })
    expect(conformityCertificate(certificate({ order: null })).facts.map((fact) => fact.label)).not.toContain('Your order')
    expect(document.sections[0]!.lines[0]).toMatch(/^Example Factory S\.r\.l\. declares that the garment of this shipment was made /)
    expect(document.sections[1]!.table!.rows[0]).toEqual(['JKT-02 Touring jacket · version 2', 'BLK Black 50', '1', 'B-0001', 'INS-1'])
    expect(document.sections[2]!.lines).toEqual(['JKT-02 v2: DOC-JKT-02-2 (en)'])
    expect(conformityCertificate(certificate({ declarations: [{ style: 'JKT-02 v2', number: null, onFile: false, language: '-' }] })).sections[2]!.lines).toEqual(['JKT-02 v2: EU declaration of conformity not on file'])
    expect(conformityCertificate(certificate({ language: 'it', declarations: [{ style: 'JKT-02 v2', number: null, onFile: true, language: 'it' }] })).sections[2]!.lines).toEqual(['JKT-02 v2: in archivio (it)'])
    expect(document.sections[3]!.lines[0]).toBe('Example Inspector, quality · 3 Nov 2026')
    expect(JSON.stringify(document)).not.toMatch(/cost|price|margin|wage|amount/i)
  })

  it('a customer finds the goods by the delivery note, their order and the batch: no number of the shipment is on it, nor in the name of the file', () => {
    const document = conformityCertificate(certificate())
    expect(document.facts.map((fact) => fact.label)).toEqual(['Customer', 'Your order', 'Delivery note (DDT)', 'Shipped on'])
    expect(document.sections[1]!.table!.columns.map((column) => column.label)).toEqual(['Style', 'Colour and size', 'Garments', 'Batch', 'Final inspection'])
    expect(document.sections[1]!.table!.columns.reduce((sum, column) => sum + column.width, 0)).toBeCloseTo(1)
    expect([document.meta.title, document.fileName]).toEqual(['Certificate of conformity 144/2026', 'Certificate-of-conformity-144-2026-en.pdf'])
    expect(conformityCertificate(certificate({ language: 'it', ddt: null })).fileName).toBe('Certificato-conformita-it.pdf')
    const two = conformityCertificate(certificate({ language: 'it', lines: [certificate().lines[0]!, { ...certificate().lines[0]!, batchNumber: null }] }))
    expect(two.sections[0]!.lines[0]).toMatch(/dichiara che i 2 capi di questa spedizione sono stati prodotti/)
    expect(two.sections[1]!.table!.rows[1]![3]).toBe('-')
    expect(conformityCertificate(certificate({ language: 'it' })).sections[0]!.lines[0]).toMatch(/dichiara che il capo di questa spedizione è stato prodotto/)
  })

  it('the same goods give the same fingerprint whoever issues it', () => {
    expect(certificateFingerprintText(conformityCertificate(certificate({ issuer: 'Someone Else', date: '2026-11-09' })))).toBe(certificateFingerprintText(conformityCertificate(certificate())))
  })

  it('is issued of packed or gone goods that stand released, never of a draft or reversed goods', () => {
    expect(certificateProblems({ status: 'SHIPPED', lines: 1, cells: [{ label: 'JKT-02 BLK 50', onShipment: 1, onShipments: 1, released: 1 }] })).toEqual([])
    expect(certificateProblems({ status: 'DRAFT', lines: 1, cells: [] })[0]).toMatch(/draft/)
    expect(certificateProblems({ status: 'RETURNED', lines: 1, cells: [] })[0]).toMatch(/returned/)
    expect(certificateProblems({ status: 'PACKED', lines: 0, cells: [] })).toEqual(['The shipment has no garments.'])
    expect(certificateProblems({ status: 'PACKED', lines: 1, cells: [{ label: 'JKT-02 BLK 52', onShipment: 2, onShipments: 2, released: 1 }] })[0]).toMatch(/2 garments on shipments, 1 released now/)
  })
})
