import { describe, expect, it } from 'vitest'
import { stands } from './watch'

const part = (words: string, more: { readonly hidden?: boolean; readonly picture?: boolean; readonly busy?: boolean } = {}) => ({ textContent: words, style: { display: more.hidden ? 'none' : '' }, matches: () => more.busy === true, querySelector: () => (more.picture ? {} : null) })
const page = (...parts: ReturnType<typeof part>[]) => ({ getElementById: () => ({ children: parts }) }) as unknown as Document

describe('a page stands when something of it is seen', () => {
  it('words, a picture, or that it reads', () => {
    expect(stands(page(part('Orders')))).toBe(true)
    expect(stands(page(part('', { picture: true })))).toBe(true)
    expect(stands(page(part('', { busy: true })))).toBe(true)
  })
  it('not while its place is empty, and not while its part is held hidden', () => {
    expect(stands(page())).toBe(false)
    expect(stands(page(part(' ')))).toBe(false)
    expect(stands(page(part('Orders', { hidden: true, picture: true, busy: true })))).toBe(false)
    expect(stands(page(part('Orders', { hidden: true }), part('Orders')))).toBe(true)
  })
  it('a page without this place says nothing about it', () => {
    expect(stands({ getElementById: () => null })).toBe(true)
  })
})
