import { afterEach, describe, expect, it } from 'vitest'
import { focusOnPage } from './useGridShortcuts'

/** A stand-in element: `matches` answers for the selectors a page's main landmark has. */
const el = (main: boolean) => ({ matches: (sel: string) => main && sel.includes('main') })

describe('focusOnPage (keys from the page, audit pick-pack r2)', () => {
  const real = (globalThis as { document?: unknown }).document
  afterEach(() => { (globalThis as { document?: unknown }).document = real })

  it('the body, the document and the main landmark are "the page"; a control or a grid cell is not', () => {
    const body = el(false)
    const html = el(false)
    ;(globalThis as { document?: unknown }).document = { body, documentElement: html }
    expect(focusOnPage(body)).toBe(true)
    expect(focusOnPage(html)).toBe(true)
    expect(focusOnPage(null)).toBe(true)
    expect(focusOnPage(el(true))).toBe(true)
    expect(focusOnPage(el(false))).toBe(false)
    expect(focusOnPage({})).toBe(false)
  })

  it('no document (a server render): never', () => {
    ;(globalThis as { document?: unknown }).document = undefined
    expect(focusOnPage(null)).toBe(false)
  })
})
