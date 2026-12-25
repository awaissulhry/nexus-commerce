import { gzipSync } from 'node:zlib'
import { PDFDocument } from 'pdf-lib'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 06-9, 06-17: every bought label opens, one or many, in one PDF; one that cannot be read is a page with words, never a gap. */
const rows = vi.hoisted(() => ({ list: [] as any[], asked: [] as string[], real: true }))
vi.mock('../../db.js', () => ({ default: { shipment: { findMany: async ({ where }: any) => rows.list.filter((row) => where.id.in.includes(row.id)) } } }))
let sendcloudFile = new Uint8Array()
vi.mock('../sendcloud/index.js', () => ({
  getSendcloudMode: () => ({ dryRun: !rows.real }), resolveCredentials: async (warehouse: string | null) => ({ publicKey: `key-${warehouse}`, privateKey: 'x' }),
  fetchLabelPdf: async (credentials: { publicKey: string }, address: string) => { rows.asked.push(`${credentials.publicKey} ${address}`); return Buffer.from(sendcloudFile) },
}))
import { fileOfData, labelPaper } from './label-file.service.js'

const pdf = async (pages: number) => { const doc = await PDFDocument.create(); for (let i = 0; i < pages; i++) doc.addPage([288, 432]); return doc.save() }
const data = (bytes: Uint8Array) => `data:application/pdf;base64,${Buffer.from(bytes).toString('base64')}`
const parcel = (id: string, labelUrl: string | null, over = {}) => ({ id, status: 'LABEL_PRINTED', labelUrl, warehouseId: 'wh', trackingNumber: `T-${id}`, order: { channelOrderId: `O-${id}`, shipSnoozedUntil: null }, ...over })
const pagesOf = async (bytes: Buffer) => (await PDFDocument.load(bytes)).getPageCount()
const paper = async (...ids: string[]) => { const answer = await labelPaper(ids); if (!answer.ok || !answer.pdf) throw new Error(JSON.stringify(answer)); return answer.pdf }
beforeEach(async () => { rows.list = []; rows.asked = []; rows.real = true; sendcloudFile = await pdf(1) })

describe('the paper of a label', () => {
  it('Amazon packs its label with gzip: it is unpacked, and opens as a PDF', async () => {
    const bytes = await pdf(1)
    rows.list = [parcel('a', data(gzipSync(bytes)))]
    expect((await paper('a')).equals(Buffer.from(bytes))).toBe(true)
    expect(fileOfData(data(Buffer.from('<html>')))).toEqual({ why: 'The stored file is no PDF' })
  })
  it('Sendcloud gets the keys of the warehouse, and nobody else ever gets them', async () => {
    rows.list = [parcel('s', 'https://panel.sendcloud.sc/api/v2/labels/normal_printer/1'), parcel('x', 'https://sendcloud.sc.example.test/1.pdf')]
    expect(await pagesOf(await paper('s'))).toBe(1)
    expect(await labelPaper(['x'])).toEqual({ ok: true, href: 'https://sendcloud.sc.example.test/1.pdf' })
    expect(rows.asked).toEqual(['key-wh https://panel.sendcloud.sc/api/v2/labels/normal_printer/1'])
  })
  it('many labels are one PDF in the order of the list; what cannot be read has its own page', async () => {
    rows.list = [parcel('a', data(await pdf(2))), parcel('none', null), parcel('bad', data(Buffer.from('%PDF-broken'))), parcel('s', 'https://panel.sendcloud.sc/l/1'), parcel('gone', data(await pdf(5)), { status: 'CANCELLED' })]
    expect(await pagesOf(await paper('a', 'none', 'bad', 's', 'gone', 'nobody'))).toBe(2 + 1 + 1 + 1 + 1)
  })
  it('while Sendcloud is a stand-in, a page says "test label" and nobody is asked', async () => {
    rows.real = false
    rows.list = [parcel('s', 'https://panel.sendcloud.sc/l/1')]
    expect(await pagesOf(await paper('s'))).toBe(1)
    expect(rows.asked).toEqual([])
  })
  it('no parcel, too many: words, no file', async () => {
    expect(await labelPaper([])).toMatchObject({ ok: false, status: 400 })
    expect(await labelPaper(['nobody'])).toMatchObject({ ok: false, status: 404 })
    expect(await labelPaper(Array.from({ length: 201 }, (_, i) => `p${i}`))).toMatchObject({ ok: false, status: 400 })
  })
})
