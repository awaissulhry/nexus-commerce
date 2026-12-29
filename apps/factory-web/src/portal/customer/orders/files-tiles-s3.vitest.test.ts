import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { LOCALES } from '../../../lib/i18n/locales'
import type { DraftRecord } from '../../../lib/order-draft/schema'
import { recordSchema } from '../../../lib/order-draft/schema'
import { portalFilesRead } from '../../../lib/record-thread/files-view/model'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { addEach, addSaidKey, addSaidOf, useFilesTabActs, type AddOutcome } from './files-tab'
import { previewedFilesOf, usePortalFileTiles } from './files-tiles'
import { draftOf } from './request/fixtures'
import { requestFilesReadOf, requestRemovedFilesOf } from './request-look'
import { FilesSaid } from './view/DocumentsTab'
import { RequestFiles, type RequestFilesModel } from './view/RequestTabs'

/**
 * s3-files, the lead's review of PR 1 (owner round 12-17) on the portal: no preview of a measurement sheet (that route records an
 * opening), "Removed (n)" on a Draft / Sent order, several files at once said by name, no Put back on a page that is held. The hooks run
 * as they are (drawn once on the server: their effects do not). Made-up data only.
 */
function held<T>(hook: () => T): T {
  let seen: T | null = null
  const Probe = () => {
    seen = hook()
    return null
  }
  render(createElement(Probe))
  return seen as T
}
const settle = async (done: () => boolean) => {
  for (let turn = 0; turn < 200 && !done(); turn++) await new Promise((next) => setTimeout(next, 2))
}
const ORDER = '00000000-0000-7000-8000-000000000901'
const file = (id: string, category: string | null, contentType = 'application/pdf', sizeBytes = 20_000) => ({ id, name: `${id}.pdf`, kind: 'ATTACHMENT', category, documentWords: null, contentType, sizeBytes, versionNo: 1, at: '2026-12-16T09:00:00Z', from: { type: 'SalesOrder', id: ORDER, label: null }, line: null })
const READ = portalFilesRead({ order: { id: ORDER }, groups: [{ key: 'ORDER', words: { en: 'Your order', it: 'Il vostro ordine' }, files: [file('sizes', 'MEASUREMENTS'), file('rider', 'MEASUREMENTS', 'image/jpeg'), file('large', 'MEASUREMENTS', 'application/pdf', 9_000_000), file('logo', 'ARTWORK')] }], total: 4 }, 'order-7')

describe('s3-files: a measurement sheet is opened by a press, never by a scroll', () => {
  it('in view, only the other files are asked a preview; a sheet shows its icon and word and still opens', async () => {
    const get = vi.fn((_path: string) => Promise.reject(new Error('no store here')))
    const tiles = held(() => usePortalFileTiles({ api: { get } as unknown as ApiClient, orderId: ORDER, read: READ, reload: () => undefined, held: null, removedFiles: [] }))
    tiles.actions.onOrderVisible?.(['sizes', 'rider', 'large', 'logo'])
    await settle(() => get.mock.calls.length > 0)
    expect(get.mock.calls.map(([path]) => path)).toEqual(['/files/logo/preview'])
    expect(previewedFilesOf(READ).map((one) => one.id)).toEqual(['logo'])
    expect(tiles.model.previews).toEqual({}) // not even "Large PDF: open it to see it"
  })
})

describe('s3-files: "Removed (n)" on a Draft / Sent order, from its own read', () => {
  const gone = (id: string, canPutBack: boolean, category: string | null = null) => ({ id, lineId: null, name: `${id}.pdf`, kind: 'ATTACHMENT', category, contentType: 'application/pdf', sizeBytes: 1200, status: 'REMOVED', removedAt: `2026-12-1${canPutBack ? 6 : 5}T09:00:00Z`, removedBy: { side: canPutBack ? ('CUSTOMER' as const) : ('FACTORY' as const), name: canPutBack ? 'Ada Seed' : 'The factory' }, canPutBack, from: { side: 'CUSTOMER' as const, name: 'Ada Seed' } })
  const withRemoved = (removedFiles: unknown): DraftRecord => {
    const base = draftOf({ lines: true })
    return { ...base, request: { ...base.request, removedFiles: removedFiles as DraftRecord['request']['removedFiles'] } }
  }

  it('the read: the contract\'s shape is read whole; absent, null or of another shape: none, and the draft still opens', () => {
    const read = (removedFiles: unknown) => recordSchema.shape.request.shape.removedFiles.parse(removedFiles)
    expect(read([gone('old-logo', true)])).toEqual([gone('old-logo', true)])
    expect([read(undefined) ?? [], read(null), read('none'), read([{ id: 7 }])]).toEqual([[], [], [], []])
    expect(requestRemovedFilesOf(withRemoved(undefined))).toEqual([])
    expect(requestRemovedFilesOf(withRemoved([gone('old-logo', true), gone('old-sizes', true, 'MEASUREMENTS')])).map((one) => one.id)).toEqual(['old-logo'])
  })

  it('drawn in both languages, also when no other file is left: who and when, Put back only where it can come back — and not on a held page', () => {
    const record = withRemoved([gone('old-logo', true), gone('old-photo', false)])
    const none: DraftRecord = { ...record, request: { ...record.request, files: { logos: [], references: [], sheets: [] } } }
    for (const locale of LOCALES) {
      for (const one of [record, none]) {
        const read = requestFilesReadOf(one, 'Your order', (key) => key)
        const draw = (page: string | null) => {
          const tiles = held(() => usePortalFileTiles({ api: {} as ApiClient, orderId: 'r-1', read, reload: () => undefined, held: page, removedFiles: requestRemovedFilesOf(one) }))
          const files: RequestFilesModel = { read, asks: [], acts: null, viewer: null, picture: false, tiles: tiles.model }
          return render(createElement(RequestFiles, { title: 'Your order', lines: [], files, actions: { files: tiles.actions } }), locale)
        }
        const html = draw(null)
        expect(html).toContain('<s class="fw-ft-name">old-logo.pdf</s>')
        expect(html).toContain('<s class="fw-ft-name">old-photo.pdf</s>')
        expect(textOf(html)).not.toMatch(/No documents yet|Ancora nessun documento/)
        const putBack = locale === 'it' ? 'Rimetti' : 'Put back'
        expect(html).toContain(`aria-label="${putBack} old-logo.pdf"`)
        expect(html).not.toContain(`aria-label="${putBack} old-photo.pdf"`)
        const waiting = draw('You are offline.')
        expect(waiting).toContain('<s class="fw-ft-name">old-logo.pdf</s>')
        expect(waiting).not.toContain(`aria-label="${putBack} `)
      }
    }
    // Nothing removed and no file: no list at all, as before.
    const read = requestFilesReadOf(none, 'Your order', (key) => key)
    expect(render(createElement(RequestFiles, { title: 'Your order', lines: [], files: { read, asks: [], acts: null, viewer: null, picture: false } }))).not.toContain('fw-ft-removed')
  })
})

describe('s3-files: several files at once — which were not added, which wait for the virus check', () => {
  const outcome = (over: Partial<AddOutcome>): AddOutcome => ({ added: 0, failed: [], waits: [], ...over })
  const pdf = (name: string) => new File(['%PDF-1.7 made up'], name, { type: 'application/pdf' })

  it('each file in turn: a refusal never stops the others; only AVAILABLE is on the order', async () => {
    const add = (one: File) => (one.name === 'X.pdf' ? Promise.reject(new Error('refused')) : Promise.resolve({ status: one.name === 'Y.pdf' ? 'QUARANTINED' : 'AVAILABLE' }))
    expect(await addEach(['A.pdf', 'X.pdf', 'Y.pdf', 'B.pdf'].map(pdf), add)).toEqual({ added: 2, failed: ['X.pdf'], waits: ['Y.pdf'] })
  })

  it('said by name in both languages, as a line that stays; every file there: the short message only', () => {
    const say = (one: AddOutcome, locale: (typeof LOCALES)[number] = 'en') => textOf(render(createElement(FilesSaid, { said: addSaidKey(one), added: one }), locale))
    expect(say(outcome({ added: 2, failed: ['X.pdf'] }))).toBe('1 file was not added: X.pdf. The others are on the order.')
    expect(say(outcome({ added: 1, failed: ['X.pdf', 'Z.png'] }))).toBe('2 files were not added: X.pdf, Z.png. The other file is on the order.')
    expect(say(outcome({ waits: ['X.pdf'] }))).toBe('X.pdf waits for the virus check.')
    expect(say(outcome({ added: 3, failed: ['X.pdf'], waits: ['Y.pdf'] }))).toBe('1 file was not added: X.pdf. Y.pdf waits for the virus check. The others are on the order.')
    expect(say(outcome({ added: 2, failed: ['X.pdf'], waits: ['Y.pdf', 'Z.pdf'] }), 'it')).toBe("1 file non è stato aggiunto: X.pdf. Y.pdf, Z.pdf attendono il controllo antivirus. Gli altri sono sull'ordine.")
    expect([addSaidKey(outcome({ added: 3 })), addSaidOf(outcome({ added: 3 })), say(outcome({ added: 3 }))]).toEqual(['add.done', [], ''])
  })

  it('files dropped while others go up go right after them, and the list is read again once; on a held page none goes', async () => {
    const sent: string[] = []
    const reload = vi.fn()
    const port = { ask: () => Promise.resolve(), zip: null, add: async (one: File) => (await new Promise((next) => setTimeout(next, 5)), sent.push(one.name), { status: 'AVAILABLE' }) }
    const side = { asks: [], may: { add: true, ask: false, zip: false } }
    const tab = held(() => useFilesTabActs({ onDesign: () => undefined, api: {} as ApiClient, orderId: 'r-1', side, held: null, reload, port }))
    tab.actions.onAddFiles?.([pdf('one.pdf')])
    tab.actions.onAddFiles?.([pdf('two.pdf'), pdf('three.pdf')])
    await settle(() => reload.mock.calls.length > 0)
    expect(sent).toEqual(['one.pdf', 'two.pdf', 'three.pdf'])
    expect(reload).toHaveBeenCalledTimes(1)
    held(() => useFilesTabActs({ onDesign: () => undefined, api: {} as ApiClient, orderId: 'r-1', side, held: 'You are offline.', reload, port })).actions.onAddFiles?.([pdf('four.pdf')])
    await new Promise((next) => setTimeout(next, 20))
    expect(sent).toHaveLength(3)
  })
})
