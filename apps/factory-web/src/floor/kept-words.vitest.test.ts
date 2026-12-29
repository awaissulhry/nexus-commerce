import { createElement, type ReactNode } from 'react'
import { readFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import type { FloorLocale } from '../lib/i18n/locales'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { UndoStore } from './basket/undo/store'
import { deviceFrame } from './frame/fixtures'
import { FloorFrameView, type FrameModel } from './frame/view/FloorFrameView'
import { GiveWindowView, type GiveWindowModel } from './leader/view/GiveWindowView'

/**
 * With a bad network, or while the server gets its update: the pages say what waits here as long as it waits, to whom it belongs, and never after it went.
 * Every name is made up.
 */
// A window is drawn outside the page: here in its place, so that its words can be read.
vi.mock('../lib/i18n/ds-parts', async (original) => ({ ...(await original<typeof import('../lib/i18n/ds-parts')>()), Modal: ({ open, title, children }: { readonly open: boolean; readonly title: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', null, title, children) : null) }))

const NAMES = ['floor', 'floor-basket', 'floor-warehouse', 'floor-help', 'floor-calls', 'floor-alarm'] as const
const html = (node: ReturnType<typeof createElement>, locale: FloorLocale = 'en') =>
  renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, [...NAMES]) }, createElement(FloorWordsProvider, { locale, children: node }))).replace(/<!-- -->/g, '')
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('signed out with something that waits here', () => {
  const frame = (leftHere: FrameModel['leftHere'], locale: FloorLocale = 'en') => html(createElement(FloorFrameView, { frame: { ...deviceFrame('signIn.title'), leftHere }, onFrame: () => undefined, children: null }), locale)

  it('the page of the badge and the PIN says how much, and that they must sign in again; on a shared tablet that it is somebody\'s', () => {
    expect(frame({ count: 1, own: true })).toContain('1 thing you did still waits here')
    expect(frame({ count: 3, own: true })).toContain('3 things you did still wait here')
    expect(frame({ count: 2, own: false })).not.toContain('you did')
    expect(frame({ count: 2, own: false })).toMatch(/2 [^<]*wait here/)
    expect(frame({ count: 1, own: true }, 'it')).toContain('1 cosa che hai fatto aspetta ancora qui')
    expect(frame({ count: 1, own: true })).not.toContain('open what the page shows')
    expect(frame({ count: 1, own: true, opens: true })).toContain('After that, open what the page shows: then it goes.')
    expect(frame(null)).not.toMatch(/still waits? here/)
  })
})

describe('"saved here" goes when it went', () => {
  it('the undo bar: "Undo works when it went" is said only while it waits, and the bar keeps its Undo', () => {
    const store = new UndoStore()
    store.put('w1', { kind: 'done', scanId: null, kept: 'c1', code: 'B-0405', undoSeconds: 600 } as unknown as Parameters<UndoStore['put']>[1])
    store.finish('waiting')
    expect(store.getSnapshot().said).toBe('waiting')
    store.went()
    expect(store.getSnapshot()).toMatchObject({ entry: { kind: 'done', kept: 'c1' }, said: null })
    store.finish('doneLate')
    store.went()
    expect(store.getSnapshot().said).toBe('doneLate')
  })

  it('a message to the office that the office refused is never "the office has it"', () => {
    for (const path of ['./warehouse/delivery/DeliveryPage.tsx', './warehouse/pallet/PalletPage.tsx', './warehouse/return/ReturnPage.tsx']) expect(source(path), path).toMatch(/useWhenGone\([^\n]*'saved' \? 'told' : now\)\), \(\) => setTold\([^\n]*'saved' \? 'failed' : now\)\)\)/)
    expect(source('./warehouse/give/GivePage.tsx')).toMatch(/useEachGone\(queueSnapshot\.items, toldIds, [^]*?how === 'refused' \? 'failed' : 'told'/)
    expect(source('./queue/when-gone.ts')).toContain("now.current[no ? 'refused' : 'gone']()")
  })

  it('every page that says so of its own act asks when it went', () => {
    for (const path of ['./basket/leader/LeaderRow.tsx', './basket/steps/StepsWindow.tsx', './warehouse/delivery/DeliveryPage.tsx', './warehouse/pallet/PalletPage.tsx', './warehouse/return/ReturnPage.tsx', './warehouse/give/GivePage.tsx', './FloorApp.tsx'])
      expect(source(path), path).toMatch(/use(?:When|Each)Gone\((?:store\.)?queueSnapshot\.items/)
  })
})

describe('"Give to …" with no network', () => {
  const model: GiveWindowModel = { open: true, title: 'Give B-0405', state: 'failed', people: null, baskets: null, said: null, busy: false }
  const draw = (over: Partial<GiveWindowModel>, locale: FloorLocale = 'en') => html(createElement(GiveWindowView, { model: { ...model, ...over }, onAction: () => undefined }), locale)

  it('says that the people come with the network, and has a way on; with a network, that they could not be read', () => {
    expect(draw({ online: false })).toMatch(/No network: the people show when it is back\.[^]*Try again/)
    expect(draw({ online: true })).toMatch(/The people could not be read\.[^]*Try again/)
    expect(draw({ online: false }, 'it')).toContain('Niente rete: le persone si vedono quando torna.')
  })

  it('is read again by itself when the network is back, and the reasons of a bad piece are read before they are needed', () => {
    expect(source('./leader/GiveWindow.tsx')).toMatch(/if \(online && missed\.current\) setTries/)
    expect(source('./basket/counts/use-reasons.ts')).toMatch(/const ahead = online && keptListReasons\(LISTS\) === null\s+useEffect\(\(\) => \{\s+if \(!open && !ahead\) return/)
  })
})
