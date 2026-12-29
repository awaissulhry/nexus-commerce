import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import type { FloorLocale } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { WaitingLines } from './view/WaitingLines'
import { ARRIVED_SHOWN_MS, HUNG_MS, WaitingPresses, type PressStorage, type WaitingPress } from './waiting-press'

/** A press of the warehouse that nobody answered: never lost, sent once, and only by its person. Every name is made up. */

const press = (over: Partial<WaitingPress> = {}): WaitingPress => ({ key: 'k1', person: 'w1', what: 'delivery', id: 'o1', path: '/floor/delivery?order=o1', name: 'PO-1', body: { lines: [1] }, typed: { l1: { count: 6 } }, at: '2026-12-29T04:00:00.000Z', ...over })
const store = () => {
  const kept = new Map<string, string>()
  const storage: PressStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) }
  return { kept, storage }
}

describe('a press that nobody answered', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('goes again with every beat, whatever page is open, and only while its person is signed in', () => {
    const presses = new WaitingPresses(store().storage)
    const again = vi.fn()
    presses.keep(press(), again)
    presses.keep(press(), again)
    expect(presses.getSnapshot().waiting).toHaveLength(1)
    presses.beat('w2')
    presses.beat(null)
    expect(again).not.toHaveBeenCalled()
    presses.beat('w1')
    expect(again).toHaveBeenCalledTimes(1)
    presses.done('k1', true)
    presses.beat('w1')
    expect(again).toHaveBeenCalledTimes(1)
    expect(presses.getSnapshot()).toEqual({ waiting: [], arrived: null })
  })

  it('is there after the page was loaded anew, with its body, its key and what was typed; its page finds it, nobody else\'s does', () => {
    const { storage } = store()
    new WaitingPresses(storage).keep(press(), () => undefined)
    const anew = new WaitingPresses(storage)
    expect(anew.of('w1', 'delivery', 'o1')).toEqual(press({ needsPage: true }))
    expect([anew.of('w2', 'delivery', 'o1'), anew.of('w1', 'customer', 'o1'), anew.of('w1', 'delivery', 'o2')]).toEqual([null, null, null])
    // It waits for its page: nothing here knows how to send it.
    expect(() => anew.beat('w1')).not.toThrow()
    // Its page was opened: from then on it goes by itself again.
    const again = vi.fn()
    anew.keep(press(), again)
    anew.beat('w1')
    expect([anew.of('w1', 'delivery', 'o1'), again.mock.calls.length]).toEqual([press(), 1])
    anew.done('k1', true)
    expect(new WaitingPresses(storage).getSnapshot().waiting).toEqual([])
  })

  it('it arrives while another page is open: said for a moment; the office says no: it stays with the office\'s words until its page was opened', () => {
    const { storage } = store()
    const presses = new WaitingPresses(storage)
    presses.keep(press(), () => undefined)
    presses.done('k1', false)
    expect(presses.getSnapshot()).toEqual({ waiting: [], arrived: { key: 'k1', person: 'w1', what: 'delivery', name: 'PO-1' } })
    vi.advanceTimersByTime(ARRIVED_SHOWN_MS)
    expect(presses.getSnapshot().arrived).toBeNull()
    presses.keep(press({ key: 'k2' }), () => undefined)
    presses.refused('k2', false, 'The order changed.')
    expect(new WaitingPresses(storage).of('w1', 'delivery', 'o1')).toMatchObject({ key: 'k2', refused: 'The order changed.' })
    presses.refused('k2', true, 'The order changed.')
    expect(presses.getSnapshot().waiting).toEqual([])
  })

  it('is in the book from the press on: loaded anew while the first request hangs, nothing is lost; no page says that it waits before it hangs', () => {
    const { storage } = store()
    const presses = new WaitingPresses(storage)
    const again = vi.fn()
    presses.keep(press({ onItsWay: true }), again)
    expect(new WaitingPresses(storage).of('w1', 'delivery', 'o1')).toEqual(press({ needsPage: true }))
    const at = Date.parse(press().at)
    presses.beat('w1', at + HUNG_MS - 1)
    expect([presses.getSnapshot().waiting[0]!.onItsWay, again.mock.calls.length]).toEqual([true, 0])
    presses.beat('w2', at + HUNG_MS)
    expect(presses.getSnapshot().waiting[0]!.onItsWay).toBe(true)
    presses.beat('w1', at + HUNG_MS)
    expect([presses.getSnapshot().waiting[0]!.onItsWay, again.mock.calls.length]).toEqual([undefined, 1])
    // It goes again: it stays one that waits, on every page.
    presses.keep(press({ onItsWay: true }), again)
    expect(presses.getSnapshot().waiting).toEqual([press({ onItsWay: undefined })])
    // Nobody answered the first one, before it was said to hang: from now on it waits.
    const other = new WaitingPresses(null)
    other.keep(press({ onItsWay: true }), again)
    other.keep(press(), again)
    expect(other.getSnapshot().waiting).toEqual([press()])
  })

  it('its page was left and opened again while it hung, and both sent it: only the first one that hears of it tells the office', () => {
    const presses = new WaitingPresses(null)
    presses.keep(press(), () => undefined)
    expect([presses.done('k1', false), presses.done('k1', true)]).toEqual([true, false])
  })

  it('the old request dies after the new one was answered: nothing waits again, nothing is sent again, and nobody is told twice', () => {
    const presses = new WaitingPresses(null)
    const [old, anew] = [vi.fn(), vi.fn()]
    expect([presses.keep(press({ onItsWay: true }), old), presses.keep(press({ onItsWay: true }), anew), presses.done('k1', true)]).toEqual([true, true, true])
    expect(presses.keep(press(), old)).toBe(false)
    expect(presses.getSnapshot().waiting).toEqual([])
    presses.beat('w1')
    expect([old.mock.calls.length, anew.mock.calls.length, presses.done('k1', false)]).toEqual([0, 0, false])
    expect(presses.getSnapshot()).toEqual({ waiting: [], arrived: null })
    // What the office said no to may be pressed again, body and key.
    presses.keep(press({ key: 'k2' }), old)
    presses.refused('k2', true, 'no')
    expect(presses.keep(press({ key: 'k2' }), old)).toBe(true)
  })

  it('its photos go with it while the app is open: the page that is opened again has them; answered, or loaded anew, nobody has', () => {
    const { storage } = store()
    const presses = new WaitingPresses(storage)
    const photo = new Blob(['x'])
    presses.keep(press({ onItsWay: true }), () => undefined, [photo])
    expect(presses.photosOf('k1')).toEqual([photo])
    expect(new WaitingPresses(storage).photosOf('k1')).toEqual([])
    presses.refused('k1', false, 'no')
    expect(presses.photosOf('k1')).toEqual([photo])
    presses.keep(press(), () => undefined, [photo])
    presses.done('k1', true)
    expect(presses.photosOf('k1')).toEqual([])
  })

  it('answered at once it is in no book; a store that is full, broken or not there stops nothing', () => {
    const { kept, storage } = store()
    const presses = new WaitingPresses(storage)
    presses.done('never kept', false)
    presses.refused('never kept', false, 'no')
    expect([kept.size, presses.getSnapshot()]).toEqual([0, { waiting: [], arrived: null }])
    const full: PressStorage = { getItem: () => '{not json', setItem: () => { throw new Error('full') }, removeItem: () => { throw new Error('no') } }
    for (const one of [new WaitingPresses(full), new WaitingPresses(null)]) {
      one.keep(press(), () => undefined)
      expect(one.getSnapshot().waiting).toHaveLength(1)
      one.done('k1', true)
      expect(one.getSnapshot().waiting).toHaveLength(0)
    }
    expect(new WaitingPresses({ ...storage, getItem: () => JSON.stringify([press(), { key: 1 }, null]) }).getSnapshot().waiting).toHaveLength(1)
  })
})

describe('what the pages say', () => {
  const html = (node: ReturnType<typeof createElement>, locale: FloorLocale = 'en') =>
    renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor-warehouse', 'floor']) }, createElement(FloorWordsProvider, { locale, children: node }))).replace(/<!-- -->/g, '')
  const lines = (waiting: readonly WaitingPress[], locale: FloorLocale = 'en') => html(createElement(WaitingLines, { waiting, arrived: null, onOpen: () => undefined }), locale)

  it('which paper, that it was not sent, and one tap to open it', () => {
    expect(lines([press()])).toMatch(/Delivery PO-1: not sent yet[^]*It goes by itself when the network is back\.[^]*<button[^]*Open/)
    const readBack = lines([press({ needsPage: true })])
    expect(readBack).toContain('Open it: then it goes.')
    expect(readBack).not.toContain('by itself')
    expect(lines([press({ refused: 'The order changed.' })])).toMatch(/data-tone="danger"[^]*the office did not take it[^]*The order changed\./)
    expect(lines([press({ what: 'return', name: 'RMA-4' })], 'it')).toContain('Reso RMA-4: non ancora inviato')
    expect(html(createElement(WaitingLines, { waiting: [], arrived: { key: 'k', person: 'w1', what: 'pallet', name: 'T-1' }, onOpen: () => undefined }))).toContain('Pallet T-1: the office has it now.')
  })

  it('every page of a press uses it: kept when nobody answered or the session ended, gone when it was answered; no page has a clock of its own', () => {
    const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    for (const file of ['./delivery/DeliveryPage.tsx', './pallet/PalletPage.tsx', './one-press.ts']) {
      const text = source(file)
      expect(text, file).toMatch(/unanswered\(answer\.problem\) \|\| (?:answer\.problem\.kind === 'signedOut'|ended)/)
      for (const word of ['presses.keep(', 'presses.done(', 'presses.refused(', 'presses.of(']) expect(text, `${file} ${word}`).toContain(word)
      expect(text, `${file}: another page heard the yes`).toMatch(/if \(!(?:mine|presses\.keep\([^\n]*)\)? ?\{[^]*?press\.current = null\s+setWaits\(false\)/)
      expect(text, `${file}: before the first answer`).toMatch(/presses\.keep\(\{ \.\.\.kept, onItsWay: true \}[^]*?await/)
      expect(text, file).not.toMatch(/setInterval\(\(\) => void (?:again\.current|go)\(\)/)
    }
    expect(source('../FloorApp.tsx')).toMatch(/presses\.beat\(pressesOf\)/)
  })
})
