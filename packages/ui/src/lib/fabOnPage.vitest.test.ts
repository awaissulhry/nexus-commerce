/** The "Ask AI" launcher says on `<html>` that it is on the page (2026-12-24): several at once, gone, strict mode, frames. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FAB_ON_PAGE, fabOnPage } from './fabOnPage'

function page() {
  const attributes = new Set<string>(), log: string[] = []
  const root = {
    hasAttribute: (name: string) => attributes.has(name),
    toggleAttribute: (name: string, on: boolean) => { log.push(`${on ? '+' : '-'}${name}`); if (on) attributes.add(name); else attributes.delete(name) },
  }
  return { log, on: () => attributes.has(FAB_ON_PAGE), button: () => ({ ownerDocument: { documentElement: root } }) as unknown as HTMLElement }
}

describe('fabOnPage', () => {
  it('is on the page while the button is, and leaves with it', () => {
    const p = page()
    const gone = fabOnPage(p.button())
    expect(p.on()).toBe(true)
    gone?.()
    expect(p.on()).toBe(false)
  })
  it('two buttons count as one until the last is gone (one route’s leaves after the next route’s came)', () => {
    const p = page()
    const first = fabOnPage(p.button()), second = fabOnPage(p.button())
    first?.()
    expect(p.on()).toBe(true)
    second?.()
    expect(p.on()).toBe(false)
    expect(p.log).toEqual([`+${FAB_ON_PAGE}`, `-${FAB_ON_PAGE}`])
  })
  it('strict mode attaches, detaches and attaches the same button', () => {
    const p = page(), button = p.button()
    fabOnPage(button)?.()
    const gone = fabOnPage(button)
    expect(p.on()).toBe(true)
    gone?.()
    expect(p.on()).toBe(false)
  })
  it('a frame’s button speaks for its own page', () => {
    const outer = page(), inner = page()
    const gone = fabOnPage(inner.button())
    expect([outer.on(), inner.on()]).toEqual([false, true])
    gone?.()
  })
  it('nothing to attach to: nothing happens', () => expect(fabOnPage(null)).toBeUndefined())
})

describe('the styles read the attribute, never `:root:has([data-nds-fab])`', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  it.each(['../styles/patterns.css', '../grid/theme/grid.css'])('%s', (file) => {
    const css = read(file)
    expect(css).toContain(`:root[${FAB_ON_PAGE}]`)
    expect(css).not.toContain(':root:has([data-nds-fab])')
  })
})
