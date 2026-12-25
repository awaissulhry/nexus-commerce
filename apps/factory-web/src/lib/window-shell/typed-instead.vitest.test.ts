import { act, createElement, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { DoItAnywayWindow, type DoItAnywayWindowProps } from './view/DoItAnywayWindow'
import { StopAnswer, type StopAnswerProps } from './view/StopAnswer'

/**
 * A stop that has a better answer than "without it": what is missing is typed beside the tick, and the act goes with it. The window's own state in
 * React's client renderer (a bare "DOM"; its frame is a probe that keeps what it is handed, so nothing is drawn).
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return { container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }), frame: null as unknown }
})
vi.mock('./view/WindowShell', () => ({ WindowShell: (props: unknown) => ((h.frame = props), null) }))

type Frame = { readonly act: { readonly held: string | null; readonly onAct: () => void }; readonly children: ReactNode }
const frame = () => h.frame as Frame
const stops = () => (frame().children as ReactNode[]).flat().filter((child): child is ReactElement<StopAnswerProps> => (child as ReactElement | null)?.type === StopAnswer).map((child) => child.props)
const field = (index = 0) => (stops()[index]!.aside as ReactElement<{ value: string; onChange: (event: unknown) => void }>).props
const type = (value: string) => act(async () => field().onChange({ target: { value } }))

const NUMBER = { code: 'PO_NUMBER_REQUIRED', words: 'Seed Racing wants its own order number on every order.' }
const HOLD = { code: 'ACCOUNT_ON_HOLD', words: 'Seed Racing is on hold.' }
let root: Root | null = null
const open = async (warnings: readonly { code: string; words: string }[]) => {
  const run = vi.fn()
  const withNumber = vi.fn()
  const props = { open: true, onClose: () => undefined, warnings, act: { words: 'Make it', run }, instead: { code: NUMBER.code, label: 'Their number', max: 100, run: withNumber } } as unknown as DoItAnywayWindowProps
  root = createRoot(h.container() as unknown as Element)
  await act(async () => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'window-shell']) }, createElement(DoItAnywayWindow, props))))
  return { run, withNumber }
}
afterEach(async () => void (await act(async () => root?.unmount())))

describe('their number is typed where the order is made', () => {
  it('typed: the stop is answered, its tick rests, and the act goes with the number and nothing to pass', async () => {
    const { run, withNumber } = await open([NUMBER])
    expect(frame().act.held).not.toBeNull()
    await type('  PO 77 ')
    expect(stops()[0]).toMatchObject({ done: true, tick: { checked: false, disabled: true } })
    expect(frame().act.held).toBeNull()
    frame().act.onAct()
    expect(withNumber.mock.calls).toEqual([['PO 77', null]])
    expect(run).not.toHaveBeenCalled()
    // Taken out again: it asks as before.
    await type(' ')
    expect(frame().act.held).not.toBeNull()
  })

  it('without it: the tick, as before', async () => {
    const { run, withNumber } = await open([NUMBER])
    await act(async () => stops()[0]!.tick!.onTick(true))
    frame().act.onAct()
    expect(run).toHaveBeenCalledWith({ reason: '', codes: [NUMBER.code], ticked: [NUMBER.code] })
    expect(withNumber).not.toHaveBeenCalled()
  })

  it('the number does not answer another stop: on hold still asks for its yes and its words, and only that is passed', async () => {
    const { withNumber } = await open([HOLD, NUMBER])
    expect(stops().map((stop) => Boolean(stop.aside))).toEqual([false, true])
    await act(async () => field(1).onChange({ target: { value: 'PO 77' } }))
    expect(frame().act.held).not.toBeNull()
    frame().act.onAct()
    expect(withNumber).not.toHaveBeenCalled()
  })
})
