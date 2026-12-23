import { describe, expect, it } from 'vitest'
import type { FactoryClient } from '@nexus/factory-db'
import { orderPicturesOf, pictureMovedSince } from './picture-before'

const at = (hour: number): Date => new Date(Date.UTC(2026, 11, 22, hour))
const asked = { kind: 'ARTWORK', recordType: 'SalesOrder', recordId: 'order', createdAt: at(10) }
const copyOf = (sourceFileId: string) => [{ id: 'copy', sourceFileId }]

/** Made-up rows: one order with its picture, and the versions of that file. */
const client = (picture: { id: string; setAt: Date | null } | null, versions: { id: string; seriesId: string | null; supersededAt: Date | null; createdAt: Date }[] = []): FactoryClient =>
  ({
    salesOrder: { findMany: async () => [{ id: 'order', pictureFileId: picture?.id ?? null, pictureSetAt: picture?.setAt ?? null }] },
    portalOrderRequest: { findMany: async () => [{ id: 'draft', pictureFileId: 'first', pictureSetAt: at(8), salesOrderId: 'order' }] },
    storedFile: { findMany: async ({ where }: { where: { id?: { in: string[] }; seriesId?: { in: string[] } } }) => versions.filter((file) => (where.id ? where.id.in.includes(file.id) && file.supersededAt !== null : where.seriesId!.in.includes(file.seriesId ?? '') && file.supersededAt === null)) },
  }) as unknown as FactoryClient
const moved = async (picture: Parameters<typeof client>[0], versions: Parameters<typeof client>[1], files = copyOf('first')) => pictureMovedSince(asked, (await orderPicturesOf(client(picture, versions), [asked])).get('SalesOrder:order'), files)

describe('the picture a design’s question was about', () => {
  it('the same picture, one chosen before the question, or none: nothing moved', async () => {
    expect(await moved({ id: 'first', setAt: at(9) }, [])).toBe(false)
    expect(await moved({ id: 'second', setAt: at(9) }, [])).toBe(false)
    expect(await moved(null, [])).toBe(false)
    // Chosen again after the question, and it is the one that was asked about.
    expect(await moved({ id: 'first', setAt: at(12) }, [])).toBe(false)
  })
  it('another one chosen since: the answer is for the picture before', async () => {
    expect(await moved({ id: 'second', setAt: at(12) }, [])).toBe(true)
  })
  it('asked on a draft that is an order now: the order’s picture counts', async () => {
    const draft = { ...asked, recordType: 'PortalOrderRequest', recordId: 'draft' }
    const said = async (id: string, setAt: Date) => pictureMovedSince(draft, (await orderPicturesOf(client({ id, setAt }), [draft])).get('PortalOrderRequest:draft'), copyOf('first'))
    expect(await said('first', at(8))).toBe(false)
    expect(await said('second', at(12))).toBe(true)
  })
  it('a newer version of the same file is another picture too; one that came before the question is not', async () => {
    const versions = (came: number) => [
      { id: 'first', seriesId: 'first', supersededAt: at(came), createdAt: at(8) },
      { id: 'newer', seriesId: 'first', supersededAt: null, createdAt: at(came) },
    ]
    expect(await moved({ id: 'first', setAt: at(8) }, versions(12))).toBe(true)
    expect(await moved({ id: 'first', setAt: at(8) }, versions(9))).toBe(false)
  })
})
