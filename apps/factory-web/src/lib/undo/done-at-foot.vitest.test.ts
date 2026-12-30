import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CLOSES, closerOf, roomAtEnd, roomIsFree, stacked, standsFor } from './done-at-foot'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

/** A bar as far as the rule looks at it. */
function bar({ tone = 'success', presses = ['Dismiss'], cross = false, stays = false, code = false }: { tone?: string; presses?: readonly string[]; cross?: boolean; stays?: boolean; code?: boolean } = {}): Element {
  const buttons = [...presses.map((words) => ({ textContent: words, matches: () => false, getAttribute: () => null })), ...(cross ? [{ textContent: '', matches: (rule: string) => rule === '.nds-banner-dismiss', getAttribute: () => 'Dismiss' }] : [])]
  return {
    matches: (rule: string) => rule === `.nds-banner.${tone}`,
    closest: () => (stays ? {} : null),
    querySelector: () => (code ? {} : null),
    querySelectorAll: () => buttons,
  } as unknown as Element
}

describe('what an act did, said by a page’s own bar, stands at the foot', () => {
  it('takes a bar that says "done" and has nothing but the button that closes it', () => {
    expect(closerOf(bar())?.textContent).toBe('Dismiss')
    expect(closerOf(bar({ presses: [' Chiudi '] }))).not.toBeNull()
    expect(closerOf(bar({ presses: [], cross: true }))).not.toBeNull()
  })
  it('leaves what must be read, opened, taken back or copied where the page has it', () => {
    for (const tone of ['warning', 'danger', 'info', 'neutral']) expect(closerOf(bar({ tone })), tone).toBeNull()
    expect(closerOf(bar({ presses: [] })), 'no button: it stands for good').toBeNull()
    expect(closerOf(bar({ presses: ['Undo'] }))).toBeNull()
    expect(closerOf(bar({ presses: ['Open the invoice', 'Dismiss'] }))).toBeNull()
    expect(closerOf(bar({ code: true })), 'a code to copy').toBeNull()
    expect(closerOf(bar({ stays: true })), 'ActLine keeps it on purpose').toBeNull()
  })
  it('knows every word that the pages write on such a button', () => {
    const found = new Set<string>()
    const walk = (words: unknown, key: string): void => {
      // A word on a button, not a sentence that has the same key.
      if (typeof words === 'string') return void (/(^|\.)(dismiss|notice\.hide|common\.close)$/.test(key) && words.length < 24 && !words.includes('{') && found.add(words))
      if (words && typeof words === 'object') for (const [name, inner] of Object.entries(words)) walk(inner, `${key}.${name}`)
    }
    for (const language of ['en', 'it', 'ur']) for (const file of readdirSync(new URL(`../../../messages/${language}/`, import.meta.url))) walk(JSON.parse(read(`../../../messages/${language}/${file}`)), '')
    expect(found.size).toBeGreaterThan(4)
    expect([...found].filter((word) => !CLOSES.has(word))).toEqual([])
  })
  it('stands long enough to be read, longer with more words, and never for ever', () => {
    expect(standsFor('Saved.')).toBe(12_000)
    expect(standsFor('x'.repeat(200))).toBe(18_000)
    expect(standsFor('x'.repeat(2_000))).toBe(30_000)
  })
  it('two at once stand one over the other, the newest at the edge', () => {
    const room = { at: 'foot', off: 70, left: 12, right: 12 } as const
    expect(stacked(room, [44, 60, 44])).toEqual([70, 122, 190])
    expect(stacked(room, [])).toEqual([])
  })
  it('gives the page room at its end while it stands, and takes it back only where nobody stands in it', () => {
    const page = (scrollTop: number, scrollHeight: number) => ({ scrollTop, clientHeight: 700, scrollHeight })
    expect(roomAtEnd(page(0, 1_400), 0, 63.2)).toBe(64)
    // The room that is there already is no reason for more; a page that does not scroll gets no scroll bar from it.
    expect([roomAtEnd(page(0, 1_464), 64, 64), roomAtEnd(page(0, 700), 0, 64), roomAtEnd(page(0, 740), 40, 64)]).toEqual([64, 0, 0])
    expect([roomIsFree(page(700, 1_464), 64), roomIsFree(page(701, 1_464), 64), roomIsFree(page(764, 1_464), 64), roomIsFree(page(0, 1_464), 64)]).toEqual([true, true, false, true])
    expect(read('./undo.css')).toMatch(/:is\(\.fw-office-page, \.fw-ppage\)\[style\*='--fw-done-room'\]::after \{[^}]*height: var\(--fw-done-room\);/)
    // Nothing of it on paper; and the bars do not sink while the page's own bar has gone up with the page's end.
    expect(read('./undo.css')).toMatch(/@media print \{[^@]*::after \{\s*display: none;/)
    expect(read('./done-at-foot.ts')).toContain('Math.max(measured.off, end.off)')
    // What they remember is asked by the page's own bars: when a phone's keys go, they come down again (tried in a browser: visualViewport 508, then 844).
    expect(read('./done-at-foot.ts')).toContain('GAP, spot.off + EDGE)')
  })
  it('keeps its words beside its button on a phone, where a banner\'s button has a row of its own', () => {
    // The two rules that must agree: in one row that never breaks, a button as wide as the row leaves the words the width of one letter.
    expect(read('../../../../../packages/ui/src/styles/components.css')).toMatch(/@media \(max-width: 559px\) \{ \.nds-banner-action \{[^}]*flex-basis: 100%/)
    const css = read('./undo.css')
    expect(css).toMatch(/\.nds-banner\.success\.success\[data-done\] \{[^}]*flex-wrap: nowrap;/)
    expect(css).toMatch(/\.nds-banner\.success\.success\[data-done\] > \.nds-banner-action \{[^}]*flex: 0 0 auto;[^}]*max-width: none;/)
  })
  it('is in every shell that has a place for messages, and is no bar of the page itself', () => {
    expect(read('./place.tsx')).toContain('useEffect(() => doneAtFoot(), [])')
    expect(read('./ActLine.tsx')).toContain('data-stays=""')
    expect(read('./foot.ts')).toContain("element.closest('.nds-toasts, [data-done]')")
  })
})
