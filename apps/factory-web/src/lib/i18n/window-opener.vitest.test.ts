import { describe, expect, it } from 'vitest'
import { doorHere, onThePage, openerAgain, openerNow, WINDOW_DOOR, type Opener } from './window-opener'

type Fake = { textContent: string; isConnected: boolean; label?: string; getAttribute: (name: string) => string | null; matches: () => boolean }
const button = (textContent: string, isConnected = true, label?: string): Fake => ({ textContent, isConnected, getAttribute: (name) => (name === 'aria-label' ? (label ?? null) : null), matches: () => true })
const page = (elements: readonly Fake[], activeElement: Fake | null = null) => ({ querySelectorAll: () => elements, activeElement, body: {} }) as unknown as Document

describe('the way back from a window', () => {
  it('the button that was pressed, while it stands on the page', () => {
    const send = button('Send the design…')
    const opener = openerNow(page([button('More'), send], send))
    expect(opener).toMatchObject({ words: 'Send the design…', place: 0 })
    expect(openerAgain(opener, page([]))).toBe(send)
  })
  it('drawn anew meanwhile: the one that says the same, in its own place among them; by its name where it has one', () => {
    const [first, second] = [button('Open', true, 'Open SH-1'), button('Set the price…')]
    const pressed = button('Set the price…')
    const opener = openerNow(page([first, second, pressed], pressed))!
    expect(opener.place).toBe(1)
    const [again, other] = [button(' Set the  price… '), button('Set the price…')]
    expect(openerAgain({ ...opener, element: { ...pressed, isConnected: false } } as unknown as Opener, page([other, first, again]))).toBe(again)
    // One of them is gone: the other one, never nowhere.
    expect(openerAgain({ ...opener, element: { ...pressed, isConnected: false } } as unknown as Opener, page([other]))).toBe(other)
  })
  it('nothing was pressed, or nothing says it any more: the window keeps its own rule', () => {
    expect(openerNow(page([], null))).toBeNull()
    expect(openerAgain(null, page([button('Open')]))).toBeNull()
    expect(openerAgain({ element: button('Gone', false), words: 'Gone', place: 0 } as unknown as Opener, page([button('Open')]))).toBeNull()
  })
  it('a window that opened by itself: at the button that opens it, else at the page, never at nothing', () => {
    const [door, main] = [button('Confirm the order…'), button('main')]
    const at = (found: Record<string, Fake>) => doorHere({ querySelector: (selector: string) => found[selector] ?? null } as unknown as Document)
    const selector = `[${Object.keys(WINDOW_DOOR)[0]}]:not(:disabled)`
    expect(at({ [selector]: door, '#main-content[tabindex]': main })).toBe(door)
    expect(at({ '#main-content[tabindex]': main })).toBe(main)
    expect(at({})).toBeNull()
  })
})

describe('a window that nobody opened here is closed', () => {
  it('the page takes the focus where it stands, and the window does not do it once more; a button is the window\'s to go to', () => {
    const asked: unknown[] = []
    const page = { id: 'main-content', focus: (how: unknown) => asked.push(how) } as unknown as HTMLElement
    expect(onThePage(page)).toBeNull()
    expect(asked).toEqual([{ preventScroll: true }])
    const door = { id: '', focus: () => asked.push('door') } as unknown as HTMLElement
    expect(onThePage(door)).toBe(door)
    expect(onThePage(null)).toBeNull()
    expect(asked).toHaveLength(1)
  })
})
