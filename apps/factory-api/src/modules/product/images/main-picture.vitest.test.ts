import { describe, expect, it } from 'vitest'
import { readPublicPicture } from '../../compliance/public-doc/picture'
import { pictureFilesOf as sheetPicturesOf } from '../sheet/sheet'
import { mainPictures } from './main-picture'

/**
 * s2-lines-tabs (the brand wall, D7): a picture of a colour made for one customer (Colourway.brandPartyId) as the MAIN picture of a product
 * of our range: nobody but that customer sees it — not the public page of a label, not the office's lists, not another customer. The style
 * has no main picture until the office marks another. The reads are made up here.
 */

type Row = Record<string, unknown>
const COLOURS = [{ id: 'blk', brandPartyId: null }, { id: 'teal', brandPartyId: 'A' }]
const IMAGES = [
  { id: 'i1', styleId: 'theirs', colourwayId: 'teal', fileId: 'f-teal' },
  { id: 'i2', styleId: 'ours', colourwayId: 'blk', fileId: 'f-black' },
  { id: 'i3', styleId: 'plain', colourwayId: null, fileId: 'f-plain' },
].map((row) => ({ ...row, isMain: true, kind: 'PHOTO', caption: null, view: 'FRONT', revisionId: null, seq: 1, createdAt: new Date(0) }))
const db = {
  styleImage: { findMany: async ({ where }: { where: { styleId: string | { in: readonly string[] } } }) => IMAGES.filter((row) => (typeof where.styleId === 'string' ? row.styleId === where.styleId : where.styleId.in.includes(row.styleId))) },
  storedFile: { findMany: async ({ where }: { where: { id: { in: readonly string[] } } }): Promise<Row[]> => where.id.in.map((id) => ({ id, originalName: `${id}.jpg`, contentType: 'image/jpeg', companyId: null })) },
  colourway: { findMany: async ({ where }: { where: { id: { in: readonly string[] } } }) => COLOURS.filter((row) => row.brandPartyId !== null && where.id.in.includes(row.id)) },
} as never
const shown = async (partyId?: string) => [...(await mainPictures(db, ['theirs', 'ours', 'plain'], partyId)).values()].map((main) => main.fileId)

describe('the main picture of a colour made for one customer', () => {
  it('is left out for a reader that names nobody and for another customer; its own customer sees it', async () => {
    expect(await shown()).toEqual(['f-black', 'f-plain'])
    expect(await shown('B')).toEqual(['f-black', 'f-plain'])
    expect(await shown('A')).toEqual(['f-teal', 'f-black', 'f-plain'])
  })

  it('is never on the public page: the garment\'s page shows no picture', async () => {
    expect(await readPublicPicture(db, { kind: 'STYLE', id: 'theirs' } as never)).toBeNull()
    expect(await readPublicPicture(db, { kind: 'STYLE', id: 'ours' } as never)).toMatchObject({ fileId: 'f-black' })
  })

  it('is not on the product sheet the office prints', async () => {
    expect(await sheetPicturesOf(db, 'theirs', null)).toEqual({ front: null, back: null })
    expect((await sheetPicturesOf(db, 'ours', null)).front).toBe('f-black')
  })
})
