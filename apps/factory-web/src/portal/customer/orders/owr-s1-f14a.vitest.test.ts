import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { viewerFilesOf } from '../../../lib/record-thread/files-view/use-order-file-viewer'
import { fileOpenOf } from './file-open'

/**
 * owr-s1-f14a (FINISH CHAT 11; prototype dl.js:80 `fileViewer`): the portal Files tab opens a shared order file in the ONE viewer, as the
 * office does — through the files' own route (GET /files/:id/download; another customer's id answers 404 there: api
 * platform/files/content-wall.pg.vitest.test.ts "by id: … download, preview … File not found."), only files of the customer's own read
 * walked; "Show in the chat" into this order's own chat. A library document keeps its logged preview / download (F-SA-238).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s1-f14a: how a Files tab file opens', () => {
  it('a shared file: the viewer (preview) or saved (its card\'s Download); a library document as before; no viewer: as before', () => {
    expect(fileOpenOf({ library: false, mode: 'preview', viewer: true, save: true })).toBe('viewer')
    expect(fileOpenOf({ library: false, mode: 'download', viewer: true, save: true })).toBe('save')
    expect(fileOpenOf({ library: true, mode: 'preview', viewer: true, save: true })).toBe('asBefore')
    expect(fileOpenOf({ library: true, mode: 'download', viewer: true, save: true })).toBe('asBefore')
    expect(fileOpenOf({ library: false, mode: 'preview', viewer: false, save: false })).toBe('asBefore')
  })

  it('the walk holds only the files of the customer\'s own read: an id it does not list opens nothing', () => {
    const own = viewerFilesOf([{ id: 'f-own', name: 'Logo.pdf', contentType: 'application/pdf', kind: 'DOCUMENT', sizeBytes: 10, versionNo: 1, bodyData: false, at: '2026-12-05T09:00:00Z' } as never], new Map(), new Set())
    expect(own.map((file) => file.id)).toEqual(['f-own'])
    expect(own.findIndex((file) => file.id === 'f-of-another-customer')).toBe(-1) // openAt finds no index: the viewer stays closed
  })

  it('the page opens files only through the files route, and "Show in the chat" goes to this order\'s own chat', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain('open: (fileId, mode) => downloadLink(api, fileId).then(')
    expect(page).toContain("orderShownFilesOf(orderSectionsOf(read, 'customer')).filter((file) => !file.documentWords)")
    expect(page).toContain("onOrderMessage: (messageId: string) => chatAt({ type: 'SalesOrder', id, label:")
    expect(page).toContain('files: { ...orderFiles.model, ...fileTiles.model, viewer: fileViewer.model }') // s3-files (pin moved): the tiles' state too
  })
})
