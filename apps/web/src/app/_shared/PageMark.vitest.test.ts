import { describe, expect, it } from 'vitest'
import { markPage } from './PageMark'

describe('a part of a page says on <html> that it is there', () => {
  it('while it is there, and two of one kind until the last is gone', () => {
    const on = new Set<string>()
    const root = { toggleAttribute: (name: string, force?: boolean) => { if (force) on.add(name); else on.delete(name); return !!force } }
    const first = markPage(root, 'foot-bar'), second = markPage(root, 'foot-bar'), other = markPage(root, 'messages')
    expect([...on].sort()).toEqual(['data-page-foot-bar', 'data-page-messages'])
    first(); other()
    expect([...on]).toEqual(['data-page-foot-bar'])
    second()
    expect(on.size).toBe(0)
  })
})
