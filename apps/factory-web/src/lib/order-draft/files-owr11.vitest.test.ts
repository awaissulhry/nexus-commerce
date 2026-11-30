import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../record-thread/parts/testing'
import type { DraftFile } from './schema'
import { FilesBox, type FilesBoxModel } from './view/files'
import { DraftDoorProvider } from './words'

/**
 * owr-s2-11 (S1's portal walk 108; prototype portal.js composeWin file card) — the New order window's files: a file attached as "A
 * mockup" says "mockup"; an image or a PDF offers "Use <name> as the picture of the order" (saved at once); the order's picture says
 * "the picture of the order" and offers it no more. Written, not run (the Owner's rule). Made-up data only.
 */

const file = (over: Partial<DraftFile> = {}): DraftFile => ({ id: 'f-1', lineId: null, originalName: 'race-suit-mockup.png', kind: 'PHOTO', contentType: 'image/png', sizeBytes: 24000, status: 'AVAILABLE', version: 1, createdAt: '2026-11-30T08:00:00.000Z', ...over })
const model = (over: Partial<FilesBoxModel> = {}): FilesBoxModel => ({ files: [file()], logos: ['f-1'], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'Race suits', dropKey: 'mail.drop', accept: '.png', ...over })
const draw = (over: Partial<FilesBoxModel> = {}, onUsePicture: ((value: DraftFile) => void) | undefined = () => undefined) =>
  render(createElement(DraftDoorProvider, { door: 'portal', children: createElement(FilesBox, { model: model(over), actions: { onLogo: () => undefined, ...(onUsePicture ? { onUsePicture } : {}) }, logo: true }) }))

describe('walk 108 — a mockup file row: "mockup", "Use … as the picture of the order", "the picture of the order"', () => {
  it('a mockup says "mockup" (never "picture"); an image offers the picture button by its name', () => {
    const html = draw()
    expect(textOf(html)).toContain('mockup')
    expect(textOf(html)).not.toContain('picture ·')
    expect(html).toContain('aria-label="Use race-suit-mockup.png as the picture of the order"')
  })

  it('the order’s picture says so and offers no button; a file held for the scan or a size sheet never offers it; no host action: no button', () => {
    const now = draw({ pictureId: 'f-1' })
    expect(textOf(now)).toContain('the picture of the order')
    expect(now).not.toContain('as the picture of the order"')
    expect(draw({ files: [file({ status: 'SCANNING' })] })).not.toContain('as the picture of the order"')
    expect(draw({ files: [file({ contentType: 'text/csv', originalName: 'sizes.csv' })] })).not.toContain('as the picture of the order"')
    expect(draw({}, undefined)).not.toContain('as the picture of the order"')
  })

  it('the window passes the act on; the host saves it at once through the request’s picture door', () => {
    const window = readFileSync(new URL('./view/DraftWindow.tsx', import.meta.url), 'utf8')
    expect(window).toContain('...(actions.onUsePicture ? { onUsePicture: actions.onUsePicture } : {})')
    const page = readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("orderPictureSaver(api, orderPicturePath('portal', 'request', now.request.id))({ fileId: file.id, version: now.request.version })")
    expect(page).toContain("pictureId: request?.picture?.fileId ?? null")
  })
})
