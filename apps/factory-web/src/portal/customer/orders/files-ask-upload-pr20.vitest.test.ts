import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { PortalFileAsk } from './api'
import { uploadForOf, useFilesTabActs, type FilesActsModel } from './files-tab'
import { Waiting } from './view/DocumentsTab'

/**
 * PR-20 (video build) — the order's Files tab in the portal: the factory's ask in "Waiting for files" (an UPLOAD_DOCUMENT the office asked
 * for by hand on the order: its id is the request's) said "Uploads it: you · Not here yet" and had no button of its own; a file added with
 * "Add files" never closed it. The design (prototype files.js askRow): "Upload for this ask…" on an open ask to you, and an ask closes only
 * by a file sent for this ask. Now the row has that button: it opens the frame's window (PR-16's: the file on the order with one message),
 * the ask is marked done once the file is there, and the tab reads again (the ask leaves the list). Made-up data only.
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

const UUID = (n: number) => `0190f0e2-1830-7000-8000-${String(n).padStart(12, '0')}`
const words = { en: 'Upload the document we asked for on Your order 40', it: 'Caricate il documento richiesto per il vostro ordine 40' }
const ask = (n: number, over: Partial<PortalFileAsk> = {}): PortalFileAsk => ({ id: UUID(n), from: 'FACTORY', words, dueOn: '2026-12-28', lateDays: 0, state: 'OPEN', ...over })
const factoryAsk = ask(1)
const notInList = ask(2) // the frame's list does not hold it (another person's right, not the office's own hand ask): no button
const yours = ask(3, { from: 'YOU', words: { en: 'Photos of the finished suit', it: 'Foto della tuta finita' }, version: 1, mayWithdraw: true })
const arrived = ask(4, { from: 'YOU', state: 'ARRIVED', version: 2, file: { id: UUID(40), name: 'suit.jpg' } })
const askAct = (taskId: string) => (taskId === factoryAsk.id ? 'UPLOAD' : null)

describe('PR-20 · "Upload for this ask…" on the factory’s open ask (on main the row had no button)', () => {
  it('only the factory’s open asks the frame’s window answers here: not one it does not hold, not yours, not an arrived one', () => {
    expect(uploadForOf([factoryAsk, notInList, yours, arrived], askAct)).toEqual([factoryAsk.id])
    expect(uploadForOf([ask(1, { state: 'ARRIVED' })], askAct)).toEqual([])
    expect(uploadForOf([factoryAsk], () => 'ANSWER')).toEqual([]) // only a document: the Files tab sends a file
  })

  it('the hook: the row’s door opens the frame’s window for that ask, and the tab reads again once the ask is done; a held page opens nothing', () => {
    const onAsk = vi.fn()
    const reload = vi.fn()
    const side = { asks: [factoryAsk, notInList, yours], may: { add: true, ask: true, zip: true } }
    const tab = held(() => useFilesTabActs({ onDesign: () => undefined, api: {} as ApiClient, orderId: UUID(500), side, held: null, reload, asked: { askAct, onAsk } }))
    expect(tab.model.uploadFor).toEqual([factoryAsk.id])
    tab.actions.onUploadForAsk?.(factoryAsk)
    expect(onAsk).toHaveBeenCalledTimes(1)
    expect(onAsk).toHaveBeenCalledWith(factoryAsk.id, reload)
    tab.actions.onUploadForAsk?.(notInList)
    expect(onAsk).toHaveBeenCalledTimes(1)
    held(() => useFilesTabActs({ onDesign: () => undefined, api: {} as ApiClient, orderId: UUID(500), side, held: 'You are offline.', reload, asked: { askAct, onAsk } })).actions.onUploadForAsk?.(factoryAsk)
    expect(onAsk).toHaveBeenCalledTimes(1)
    // Without the frame's list (an older page): no door.
    expect(held(() => useFilesTabActs({ onDesign: () => undefined, api: {} as ApiClient, orderId: UUID(500), side, held: null, reload })).model.uploadFor).toEqual([])
  })

  it('the row draws the door in English and Italian beside "Not here yet"; no door where it cannot act', () => {
    const acts = (uploadFor: readonly string[]): FilesActsModel => ({ window: null, zipping: false, said: null, held: null, may: { add: true, zip: true, ask: true }, uploadFor })
    const onUploadForAsk = vi.fn()
    const draw = (uploadFor: readonly string[], locale: 'en' | 'it' = 'en') => textOf(render(createElement(Waiting, { asks: [factoryAsk, notInList], acts: acts(uploadFor), actions: { onUploadForAsk } }), locale))
    const en = draw([factoryAsk.id])
    expect(en).toContain('Uploads it: you')
    expect(en).toContain('Not here yet')
    expect(en.match(/Upload for this ask…/g)).toHaveLength(1) // the one ask the window answers; not the other
    expect(draw([factoryAsk.id], 'it')).toContain('Caricate per questa richiesta…')
    expect(draw([])).not.toContain('Upload for this ask')
  })

  it('the order page hands the frame’s ONE task list to the Files tab’s doors', () => {
    const page = readFileSync(new URL('./OrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('reload: orderFiles.reload, asked: frameTasks, onDesign, designOn })')
    expect(page.indexOf('const frameTasks = usePortalTasks()')).toBeLessThan(page.indexOf('const filesActs = useFilesTabActs('))
  })
})
