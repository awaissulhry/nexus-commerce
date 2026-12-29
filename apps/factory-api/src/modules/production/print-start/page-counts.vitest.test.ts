import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommandCaller } from '../../../core/command'

/** The designs of a made-up order, by their file; the store gives these bytes, null (the file is gone) or no answer. */
const store = vi.hoisted(() => ({ files: new Map<string, Uint8Array | null | Error>(), reads: 0 }))
vi.mock('../../../platform/files/service', () => ({ processFiles: () => ({ storage: { read: async (_: unknown, __: unknown, key: string) => { store.reads += 1; const file = store.files.get(key); if (file instanceof Error) throw file; return file ?? null } } }) }))
vi.mock('../../sales/configurator/line-designs', () => ({ lineDesigns: async () => new Map([...store.files.keys()].map((id) => [`line-${id}`, { fileId: id, contentType: id.endsWith('.png') ? 'image/png' : 'application/pdf' }])) }))
vi.mock('./store', () => ({ goodsLinesOf: async () => [] }))
/** The room a PDF gets to open; undefined: as always. */
const room = vi.hoisted(() => ({ most: undefined as number | undefined }))
vi.mock('./open-pdf', async (original) => {
  const real = await original<typeof import('./open-pdf')>()
  return { ...real, openPdf: (bytes: Uint8Array, options?: Parameters<typeof real.openPdf>[1]) => real.openPdf(bytes, options, room.most) }
})
import { opensForCutting } from './cut-page'
import { countOf, hasSeveral, lookAtDesigns } from './page-counts'

const caller = { withClient: (work: (db: unknown) => unknown) => work({ storedFile: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id, storeAccountId: 'a', storageKey: id, sizeBytes: 9 })) } }) } as unknown as CommandCaller
const asks = (id: string) => hasSeveral({ id, contentType: 'application/pdf' })

async function pdf(pages: number, spoil: (pdf: PDFDocument) => void = () => undefined, packed = false): Promise<Uint8Array> {
  const made = await PDFDocument.create()
  for (let page = 0; page < pages; page += 1) made.addPage([100, 100])
  await made.flush()
  spoil(made)
  return made.save({ useObjectStreams: packed, updateFieldAppearances: false })
}
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')
/** Locked: the file says so at its end, and what is packed is noise without the key. */
const locked = (bytes: Uint8Array, noise: boolean): Uint8Array => {
  let words = text(bytes)
  if (noise) words = words.replace(/(\/Type \/ObjStm[\s\S]*?stream\r?\n)([\s\S]*?)(\r?\nendstream)/, (_, head: string, body: string, end: string) => head + 'x'.repeat(body.length) + end)
  words = words.includes('trailer') ? words.replace(/trailer\s*<</, (head) => `${head}\n/Encrypt << /Filter /Standard /V 1 /R 2 /O (a) /U (b) /P -44 >>`) : words.replace(/\/Type \/XRef/, '/Type /XRef /Encrypt << /Filter /Standard /V 1 /R 2 /O (a) /U (b) /P -44 >>')
  return new Uint8Array(Buffer.from(words, 'latin1'))
}

describe('how many pages a design has', () => {
  beforeEach(() => { store.files.clear(); store.reads = 0 })
  it('is counted in the file; what opens and can not be counted is not one page, and nothing throws', async () => {
    expect(await countOf(await pdf(1))).toBe(1)
    expect(await countOf(await pdf(3))).toBe(3)
    expect(await countOf(await pdf(3, undefined, true))).toBe(3)
    // Locked, with an open list of its pages.
    expect(await countOf(locked(await pdf(3), false))).toBe(3)
    // Locked, and the list of its pages is packed: as many programs write it.
    expect(await countOf(locked(await pdf(3, undefined, true), true))).toBeNull()
    // No list of pages; a list that holds itself.
    expect(await countOf(await pdf(2, (made) => made.catalog.delete(PDFName.of('Pages'))))).toBeNull()
    expect(await countOf(await pdf(2, (made) => { const pages = made.catalog.Pages(); pages.set(PDFName.of('Kids'), made.context.obj([made.catalog.get(PDFName.of('Pages'))!])); pages.delete(PDFName.of('Count')) }))).not.toBe(1)
    // No PDF at all: nobody opens it, and nothing of it prints.
    expect(await countOf(new TextEncoder().encode('%PDF-1.4 made up'))).toBe(1)
  })
  it('a file that needs more room than it gets stays closed, and the next one opens', async () => {
    const packed = await pdf(3, undefined, true)
    room.most = 10
    expect([await countOf(packed), await opensForCutting(packed)]).toEqual([null, false])
    room.most = undefined
    expect([await countOf(packed), await opensForCutting(packed)]).toEqual([3, true])
  })
  it('the room of every PDF: a heavy drawing opens, one that unpacks to more than 16 MB does not', async () => {
    const unpacksTo = (megabytes: number) => pdf(2, (made) => void made.context.register(PDFHexString.of('0'.repeat(megabytes * 1_048_576))), true)
    expect([await countOf(await unpacksTo(6)), await countOf(await unpacksTo(17))]).toEqual([2, null])
    expect(await countOf(await unpacksTo(6))).toBe(2)
  })
  it('one design that can not be counted shuts no door: it is asked about, and the others are counted', async () => {
    store.files.set('locked', locked(await pdf(3, undefined, true), true)).set('one', await pdf(1)).set('three', await pdf(3)).set('gone', null).set('photo.png', new Uint8Array())
    await lookAtDesigns(caller, ['order'])
    expect(['locked', 'one', 'three', 'gone'].map(asks)).toEqual([true, false, true, false])
    expect(hasSeveral({ id: 'photo.png', contentType: 'image/png' })).toBe(false)
    // Looked at once.
    const { reads } = store
    await lookAtDesigns(caller, ['order'])
    expect([reads, store.reads]).toEqual([4, 4])
  })
  it('what nobody looked at yet is asked about; when the store does not answer, this door asks and the next one looks again', async () => {
    expect(asks('new')).toBe(true)
    store.files.set('new', new Error('The store does not answer.'))
    await lookAtDesigns(caller, ['order'])
    expect(asks('new')).toBe(true)
    store.files.set('new', await pdf(1))
    await lookAtDesigns(caller, ['order'])
    expect(asks('new')).toBe(false)
  })
})
