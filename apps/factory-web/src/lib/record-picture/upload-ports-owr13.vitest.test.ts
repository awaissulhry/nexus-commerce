import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../api/client'
import type { OrderDraftPort } from '../order-draft/api-port'
import { draftPictureUpload, officeOrderPictureUpload } from './upload-ports'

/**
 * owr-s2-13 step 3 (prototype oplus.js `coverModal` "A picture from your computer or phone: Choose an image or a PDF…") — every host of
 * "The picture of the order" gives the window an upload port (owr-s2-11 built the window; the office band, the office sheet and the portal
 * sheet passed none): each port is the host's TODAY's upload of a file of that record, then the window uses the new file at once. The
 * walls: an office upload is the order's own file, shared only with THIS order's customer and only for who may share; the portal's port
 * is none in a preview or offline. Made-up data only (SEED-SO-0002, Seed Customer One).
 */

const PRESIGNED = { method: 'PUT' as const, url: 'https://store.example.com/put/1', headers: {}, expiresAt: '2026-11-30T11:00:00Z' }
const picture = () => new File([new Uint8Array([137, 80, 78, 71])], 'Front view.png', { type: 'image/png' })

/** A fake API: records each call; answers the files upload as the API does (the shape requestUpload and completeUpload read). */
function fakeApi(status = 'AVAILABLE') {
  const calls: { path: string; body: unknown }[] = []
  const api = {
    post: async (path: string, options: { body?: unknown }) => {
      calls.push({ path, body: options.body })
      if (path === '/files') return { file: { id: 'file-new', status: 'PENDING' }, upload: PRESIGNED }
      return { file: { id: 'file-new', status } }
    },
  } as unknown as ApiClient
  return { api, calls }
}

afterEach(() => vi.unstubAllGlobals())

describe('owr-s2-13 step 3 — the office order\'s port: the order\'s own file, then used at once', () => {
  it('shared with THIS order\'s customer for who may share (files.manage); office only otherwise; the choice is the new file', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    const shared = fakeApi()
    const choice = await officeOrderPictureUpload(shared.api, { orderId: 'so-seed-2', companyId: 'company-a', partyId: 'party-1', share: true })(picture())
    expect(choice).toEqual({ fileId: 'file-new', name: 'Front view.png', kind: 'image', small: null })
    expect(shared.calls[0]!.path).toBe('/files')
    expect(shared.calls[0]!.body).toMatchObject({ companyId: 'company-a', recordType: 'SalesOrder', recordId: 'so-seed-2', kind: 'ATTACHMENT', originalName: 'Front view.png', contentType: 'image/png', visibility: ['OFFICE', 'PARTNER'], partyId: 'party-1' })
    expect(shared.calls[1]!.path).toBe('/files/file-new/complete')
    const office = fakeApi()
    await officeOrderPictureUpload(office.api, { orderId: 'so-seed-2', companyId: 'company-a', partyId: 'party-1', share: false })(picture())
    expect(office.calls[0]!.body).toMatchObject({ visibility: ['OFFICE'] })
    expect((office.calls[0]!.body as Record<string, unknown>).partyId).toBeUndefined()
  })

  it('a file the virus scan still holds is not a picture yet: the port refuses (the window says the upload failed; nothing is used)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    const held = fakeApi('QUARANTINED')
    await expect(officeOrderPictureUpload(held.api, { orderId: 'so-seed-2', companyId: null, partyId: null, share: true })(picture())).rejects.toThrow()
  })
})

describe('owr-s2-13 step 3 — a Draft or Sent order\'s port: a reference of the request (the draft\'s own upload)', () => {
  it('announces a REFERENCE, puts the bytes, confirms it; the choice is the new reference', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
    const seen: string[] = []
    const port = {
      announceFile: async (id: string, body: { part: string; originalName: string }) => {
        seen.push(`announce ${id} ${body.part} ${body.originalName}`)
        return { file: { id: 'ref-new' }, upload: PRESIGNED }
      },
      completeFile: async (id: string, fileId: string) => {
        seen.push(`complete ${id} ${fileId}`)
        return { id: fileId }
      },
    } as unknown as OrderDraftPort
    const done = vi.fn()
    const choice = await draftPictureUpload(port, 'req-1', done)(picture())
    expect(seen).toEqual(['announce req-1 REFERENCE Front view.png', 'complete req-1 ref-new'])
    expect(choice).toEqual({ fileId: 'ref-new', name: 'Front view.png', kind: 'image', small: null })
    expect(done).toHaveBeenCalledOnce()
  })
})

describe('owr-s2-13 step 3 — every host passes its port ("Choose an image or a PDF…" shows there too)', () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('the office band (order + draft), the office sheet, the portal sheet and the Files head\'s "The picture of the order…"', () => {
    expect(source('../../areas/sales/orders/record/band/view/BandParts.tsx')).toContain('choices={choices} save={save} upload={upload}')
    expect(source('../../areas/sales/orders/record/view/OrderRecordView.tsx')).toContain('upload={model.flow.picture.upload ?? null')
    const flow = source('../../areas/sales/orders/record/band/use-order-flow.ts')
    // gh-s1-walk2-order (E18): + the page's files read again once the upload is done.
    expect(flow).toContain('officeOrderPictureUpload(api, { orderId, companyId, partyId, share: shares, onDone: () => filesChanged.current?.() })')
    // Only for who may change the picture (the save: orders.manage) AND upload files (files.upload).
    expect(flow).toContain("orderId && save && uploads ? officeOrderPictureUpload(")
    expect(source('../../areas/sales/orders/draft/view/OfficeDraftView.tsx')).toContain('upload={model.picture.upload ?? null')
    expect(source('../../areas/sales/orders/draft/OfficeDraftPage.tsx')).toContain('draftPictureUpload(port, requestId,')
    const sheet = source('../../areas/sales/orders/list/office-sheet/windows/SheetPictureWindow.tsx')
    expect(sheet).toContain('upload={upload}')
    expect(sheet).toContain("session.permissions.includes('files.upload')")
    const portal = source('../../portal/customer/orders/OrdersPage.tsx')
    expect(portal).toContain('upload={pictureUpload(picture.page)}')
    // The portal's walls: none offline or in a preview; a draft through its own upload (portal.orderDrafts.edit), an order with the order page's rights.
    expect(portal).toContain('if (offline) return null')
    expect(portal).toContain("frame.me.permissions.includes('portal.upload') && frame.me.permissions.includes('portal.comment') && !frame.me.preview")
    expect(portal).toContain("if (page.kind === 'request') return mayDraft ? draftPictureUpload(portalDraftPort(api), page.id) : null")
    const tab = source('../../areas/sales/orders/record/view/FilesTab.tsx')
    expect(tab).toContain("{t('files.picture')}")
    expect(tab).toContain('upload={picture.upload ?? null}')
  })
})
