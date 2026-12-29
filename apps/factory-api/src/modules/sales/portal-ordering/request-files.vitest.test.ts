import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { contentWalledFor } from '../../../platform/files/content-wall'
import { previewFile } from '../../../platform/files/preview/preview'
import { smallKeyOf } from '../../../platform/files/thumbs/small'
import { sheetNamesOf } from './people'
import { officeRequestPreviews, portalRequestPreviews } from './request-previews'
import { hiddenFilesOf } from './shown-files'
import type { DraftFileRow } from './store'
import { officeDraftReader, portalWriter, type DraftWriter } from './writer'

/**
 * s2-request-files (owner round 2026-12-17, session 2 PR 4): what a reader is told of a Draft / Sent order's files, and their small
 * pictures in one call at both doors — on stand-in readers and a stand-in store (no database). Every name is made up.
 */
// Not "the real one, but for this function": the real file and the ones below import each other in a circle, and then they keep the real function.
vi.mock('../../../platform/files/content-wall', () => ({ contentWalledFor: vi.fn(async () => new Set<string>()), MAX_COPY_HOPS: 5 }))
vi.mock('../../../platform/files/preview/preview', () => ({ previewFile: vi.fn(async (_files: unknown, _callers: unknown, fileId: string) => ({ mode: 'inline', url: `https://store.example.com/inline/${fileId}`, expiresAt: '2026-12-17T10:01:00.000Z', headers: {}, method: 'GET' })) }))
vi.mock('./writer', async (original) => ({ ...(await original<typeof import('./writer')>()), officeDraftReader: vi.fn(), portalWriter: vi.fn() }))
const presigned = vi.hoisted(() => [] as { by: string; key: string }[])
vi.mock('../../../platform/files/service', async (original) => ({
  ...(await original<typeof import('../../../platform/files/service')>()),
  processFiles: () => ({
    clock: { now: () => new Date('2026-12-17T10:00:00Z') },
    storage: {
      presignDownload: async (caller: { factoryContext: { audience: string } }, _account: string, ask: { key: string }) => {
        presigned.push({ by: caller.factoryContext.audience, key: ask.key })
        return { method: 'GET', url: `https://store.example.com/${ask.key}`, headers: {}, expiresAt: new Date('2026-12-17T10:01:00Z') }
      },
    },
  }),
}))

const row = { id: '0193a1b2-0000-7000-8000-00000000000a', companyId: 'company-1', partyId: 'party-a', discardAt: null }
const at = new Date('2026-12-17T09:00:00Z')
type Row = DraftFileRow & { readonly storeAccountId: string; readonly thumbnailKey: string | null }
const file = (id: string, over: Partial<Row> = {}): Row =>
  ({ id, recordType: 'PortalOrderRequest', recordId: row.id, category: null, kind: 'DOCUMENT', originalName: `${id}.pdf`, contentType: 'application/pdf', sizeBytes: 2048, status: 'AVAILABLE', version: 1, versionNo: 1, createdAt: at, seriesId: null, sha256: 'a'.repeat(64), priced: false, visibility: ['OFFICE', 'PARTNER'], storeAccountId: 'store-1', thumbnailKey: null, ...over }) as Row
const picture = (id: string, over: Partial<Row> = {}): Row => file(id, { originalName: `${id}.png`, contentType: 'image/png', thumbnailKey: `t/made-up/${id}`, ...over })

function clientOf(files: readonly Row[]) {
  return {
    portalOrderRequest: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === row.id ? row : null) },
    portalOrderRequestLine: { findMany: async () => [{ id: 'line-1' }] },
    storedFile: { findMany: async ({ where }: { where: { id?: { in: string[] } } }) => files.filter((one) => !where.id || where.id.in.includes(one.id)) },
  } as never
}

const grants = (permissions: string[]) => [{ permissions, companies: 'all', sites: 'all', parties: 'all' }]
/** The route's request of one door, its writer answered by the stand-in reader; `read` asks the previews as that door's route does. */
function door(which: 'portal' | 'office', files: readonly Row[], over: { readonly seesPrices?: boolean; readonly permissions?: string[] } = {}) {
  const permissions = over.permissions ?? [FILES_READ, SALES_MEASUREMENTS_VIEW]
  const context = which === 'portal' ? { audience: 'partner', tenantId: 'tenant-1', partyId: 'party-a', grants: grants(permissions) } : { audience: 'office', tenantId: 'tenant-1', grants: grants(permissions) }
  const run = async (work: (client: never) => Promise<unknown>) => work(clientOf(files))
  const request = { id: 'r-1', factoryContext: context, withClient: run } as never
  const writer = { door: which, request, tenantId: 'tenant-1', companyId: 'company-1', partyId: 'party-a', actor: context, seesPrices: over.seesPrices ?? true, scoped: run, inTenant: run } as unknown as DraftWriter
  vi.mocked(portalWriter).mockReturnValue(writer)
  vi.mocked(officeDraftReader).mockResolvedValue({ writer, row: row as never })
  return { writer, read: (fileIds: string[], requestId = row.id) => (which === 'portal' ? portalRequestPreviews : officeRequestPreviews)({} as never, request, requestId, { fileIds }) }
}

beforeEach(() => {
  presigned.length = 0
  vi.mocked(previewFile).mockClear()
  vi.mocked(contentWalledFor).mockReset().mockResolvedValue(new Set())
})

describe('which files of a request its reader is told nothing of', () => {
  const files = [file('brief'), file('prices', { priced: true }), file('copied'), file('office-only', { visibility: ['OFFICE'] })]

  it('the money wall at both doors: a priced file only with the price right', async () => {
    expect([...(await hiddenFilesOf(door('office', files, { seesPrices: false }).writer, 'party-a', files))]).toEqual(['prices'])
    expect([...(await hiddenFilesOf(door('office', files).writer, 'party-a', files))]).toEqual([])
    expect([...(await hiddenFilesOf(door('portal', files, { seesPrices: false }).writer, 'party-a', files))]).toEqual(['prices', 'office-only'])
  })

  it('at the portal also a file not shared with the customer and one of another customer’s content; the office asks no content wall', async () => {
    vi.mocked(contentWalledFor).mockResolvedValue(new Set(['copied']))
    expect([...(await hiddenFilesOf(door('portal', files).writer, 'party-a', files))].sort()).toEqual(['copied', 'office-only'])
    expect(vi.mocked(contentWalledFor).mock.calls[0]!.slice(1)).toEqual(['party-a', ['brief', 'prices', 'copied']])
    vi.mocked(contentWalledFor).mockClear()
    expect([...(await hiddenFilesOf(door('office', files).writer, 'party-a', files))]).toEqual([])
    expect(contentWalledFor).not.toHaveBeenCalled()
  })

  it('a person’s size sheet the reader is told nothing of is locked, without a name; one that is not the order’s is not there', () => {
    const sheets = [file('sizes'), file('sizes-and-prices')]
    const named = sheetNamesOf(sheets, new Set(['sizes-and-prices']))
    expect([named('sizes'), named('sizes-and-prices'), named('other')]).toEqual([{ id: 'sizes', originalName: 'sizes.pdf', locked: false }, { id: 'sizes-and-prices', originalName: null, locked: true }, null])
    expect(sheetNamesOf(sheets, new Set(), true)('sizes')).toEqual({ id: 'sizes', originalName: null, locked: true })
  })
})

describe('the small pictures of a request’s files, one call', () => {
  const files = [picture('front'), file('brief'), file('sheet', { category: 'MEASUREMENTS' }), file('table', { contentType: 'application/vnd.ms-excel' }), picture('photo', { contentType: 'image/heic', thumbnailKey: null }), picture('waiting', { status: 'PENDING_UPLOAD', thumbnailKey: null }), picture('prices', { priced: true }), picture('copied')]
  const all = files.map((one) => one.id)

  it('both doors: the small picture, a small PDF’s link, a size sheet without an address; what is not the request’s is absent, without a word', async () => {
    for (const which of ['office', 'portal'] as const) {
      presigned.length = 0
      const answer = await door(which, files).read(['front', 'brief', 'sheet', 'table', 'photo', 'waiting', 'of-another-order'])
      expect(answer.previews.map((one) => [one.fileId, one.kind, one.small?.url ?? one.inline?.url ?? null, one.later, one.never])).toEqual([
        ['front', 'PICTURE', `https://store.example.com/${smallKeyOf('t/made-up/front')}`, false, false],
        ['brief', 'PDF', 'https://store.example.com/inline/brief', false, false],
        ['sheet', 'LOCKED', null, false, false],
        ['table', 'OTHER', null, false, false],
        ['photo', 'PICTURE', null, false, true],
      ])
      // The portal's pictures are signed by its tenant's system, as every picture of the portal; the office person signs its own.
      expect(presigned).toEqual([{ by: which === 'portal' ? 'system' : 'office', key: smallKeyOf('t/made-up/front') }])
    }
  })

  it('the walls: no price right, no priced file; another customer’s content not at the portal; no size sheet without its right; nothing without files.read', async () => {
    vi.mocked(contentWalledFor).mockResolvedValue(new Set(['copied']))
    const ids = async (which: 'office' | 'portal', over: Parameters<typeof door>[2]) => (await door(which, files, over).read(all)).previews.map((one) => one.fileId)
    expect(await ids('portal', { seesPrices: false })).toEqual(['front', 'brief', 'sheet', 'table', 'photo'])
    expect(await ids('portal', {})).toEqual(['front', 'brief', 'sheet', 'table', 'photo', 'prices'])
    expect(await ids('office', { seesPrices: false, permissions: [FILES_READ] })).toEqual(['front', 'brief', 'table', 'photo', 'copied'])
    expect(await ids('office', { permissions: [SALES_MEASUREMENTS_VIEW] })).toEqual([])
  })

  it('the brand wall: a request that is not this customer’s is not found, before any file is read', async () => {
    await expect(door('portal', files).read(['front'], '0193a1b2-0000-7000-8000-00000000000b')).rejects.toThrow(NotFoundError)
    expect(contentWalledFor).not.toHaveBeenCalled()
  })

  it('the same file twice in one call is refused; at most 8 addresses a call, the rest said "later"', async () => {
    const many = Array.from({ length: 10 }, (_, index) => picture(`p-${index}`))
    await expect(door('office', many).read(['p-0', 'p-0'])).rejects.toThrow(/Each file once/)
    const answer = await door('office', many).read(many.map((one) => one.id))
    expect(answer.previews.map((one) => one.later)).toEqual([...Array.from({ length: 8 }, () => false), true, true])
    expect(presigned).toHaveLength(8)
  })
})
