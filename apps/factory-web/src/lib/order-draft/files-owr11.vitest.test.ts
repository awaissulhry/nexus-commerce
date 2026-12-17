import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../i18n/messages'
import { render, textOf } from '../record-thread/parts/testing'
import type { DraftFile } from './schema'
import { FilesBox } from './view/files'
import { fileChipOf, type OrderTopActions } from './view/OrderTop'
import { DRAFT_NS, DraftDoorProvider } from './words'

/**
 * owr-s2-11 (S1's portal walk 108; prototype portal.js composeWin file card; Session 2 PR 2: the files are chips on top of the lines) —
 * a file marked a logo says "mockup"; an image or a PDF offers "Use as the picture of the order" (saved at once); the order's picture
 * says "the picture of the order" and offers it no more. Made-up data only.
 */

const t = createTranslator('en', CATALOGUE.en[DRAFT_NS] ?? {})
const file = (over: Partial<DraftFile> = {}): DraftFile => ({ id: 'f-1', lineId: null, originalName: 'race-suit-mockup.png', kind: 'PHOTO', contentType: 'image/png', sizeBytes: 24000, status: 'AVAILABLE', version: 1, createdAt: '2026-11-30T08:00:00.000Z', ...over })
const all: OrderTopActions = { onUsePicture: () => undefined, onLogo: () => undefined, onRemoveFile: () => undefined }
const chip = (over: Partial<DraftFile> = {}, model: Partial<Parameters<typeof fileChipOf>[1]> = {}, actions: OrderTopActions = all) => fileChipOf(file(over), { logos: ['f-1'], removeHeld: null, ...model }, t, actions)
const ids = (made: ReturnType<typeof chip>) => made.items.map((item) => item.id)

describe('walk 108 — a file of the order: "mockup", "Use as the picture of the order", "the picture of the order"', () => {
  it('a file marked a logo says "mockup" (never "picture"); an image offers the picture, the logo mark and Take out', () => {
    expect(chip().kind).toBe('mockup')
    expect(ids(chip())).toEqual(['kind', 'picture', 'logo', 'remove'])
    expect(chip().items.find((item) => item.id === 'logo')!.checked).toBe(true)
  })

  it('the order’s picture says so and offers it no more; a file held for the scan or a size sheet never offers it; no host action: none', () => {
    expect(chip({}, { pictureId: 'f-1' }).kind).toContain('the picture of the order')
    expect(ids(chip({}, { pictureId: 'f-1' }))).not.toContain('picture')
    expect(ids(chip({ status: 'SCANNING' }))).not.toContain('picture')
    expect(ids(chip({ contentType: 'text/csv', kind: 'SHEET', originalName: 'sizes.csv' }))).toEqual(['kind', 'remove'])
    expect(ids(chip({}, {}, {}))).toEqual(['kind'])
    expect(chip({}, { removeHeld: 'Offline' }).items.filter((item) => item.id !== 'kind').every((item) => item.disabled)).toBe(true)
  })

  it('the window passes the act on; the host saves it at once through the request’s picture door', () => {
    expect(readFileSync(new URL('./view/DraftWindow.tsx', import.meta.url), 'utf8')).toContain('onUsePicture: actions.onUsePicture,')
    const page = readFileSync(new URL('../../portal/customer/neworder/NewOrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("orderPictureSaver(api, orderPicturePath('portal', 'request', now.request.id))({ fileId: file.id, version: now.request.version })")
    expect(page).toContain('pictureId: request?.picture?.fileId ?? null')
  })

  it('the office’s Files tab: the same files as rows, each with its Logo mark', () => {
    const html = render(createElement(DraftDoorProvider, { door: 'office', children: createElement(FilesBox, { model: { files: [file()], logos: ['f-1'], uploading: [], open: true, addHeld: null, removeHeld: null, draftName: 'Race suits', dropKey: 'mail.drop', accept: '.png' }, actions: { onLogo: () => undefined }, logo: true }) }))
    expect(textOf(html)).toContain('mockup')
    expect(html).toContain('aria-pressed="true"')
  })
})
