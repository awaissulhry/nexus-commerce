/** What stands in a box for words is taken when the person goes on; else a word typed without Enter is lost, and nothing says so. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { takeTyped } from './WordsBox'

afterEach(() => vi.unstubAllGlobals())
const leave = (tagName: string, value: string) => {
  vi.stubGlobal('KeyboardEvent', class { key: string; bubbles: boolean; constructor(public type: string, o: { key: string; bubbles: boolean }) { this.key = o.key; this.bubbles = o.bubbles } })
  const dispatchEvent = vi.fn(); takeTyped({ target: { tagName, value, dispatchEvent } as never }); return dispatchEvent.mock.calls.map(([e]) => [e.type, e.key, e.bubbles])
}
it('🔴 a word that is typed is taken as with Enter', () => expect(leave('INPUT', ' blue lamp ')).toEqual([['keydown', 'Enter', true]]))
it('an empty box, and the cross of a word, do nothing', () => expect([leave('INPUT', '  '), leave('BUTTON', 'x')]).toEqual([[], []]))
it('🔴 every page of the ads has this box, not the bare one', () => {
  const root = join(__dirname, '..'), files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx$/.test(e.name) && e.name !== 'WordsBox.tsx' ? [join(d, e.name)] : []))
  expect(files(root).filter((f) => /<TagInput\b/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length + 1))).toEqual([])
})
