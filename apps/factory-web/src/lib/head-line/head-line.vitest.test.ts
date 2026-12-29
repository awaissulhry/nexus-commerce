import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { becomesLine, isLine, LINE_PX } from './head-line'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the head of a record on a phone', () => {
  it('becomes one line when it is much higher than one; a head of one line stays', () => {
    expect(becomesLine(140)).toBe(true)
    expect(becomesLine(80)).toBe(true)
    expect(becomesLine(LINE_PX + 4)).toBe(false)
  })

  it('is the line from the moment only a line of it is left, and whole again above: what comes after it is never covered and never jumps', () => {
    expect(isLine(0, 140)).toBe(false)
    expect(isLine(140 - LINE_PX, 140)).toBe(false)
    expect(isLine(140 - LINE_PX + 1, 140)).toBe(true)
    expect(read('./head-line.ts')).toContain("setProperty('--fw-head-gone', `${whole - LINE_PX}px`)")
    // A head that changed while it was a line: the page goes along with the difference.
    expect(read('./head-line.ts')).toContain('if (Math.abs(now - whole) >= 1) box.scrollTop += now - whole')
    expect(read('./head-line.css')).toMatch(/\[data-line='yes'\]:not\(:has\(:focus-visible\)\) \{[^}]*flex: none;\s*height: 56px;\s*margin-block-end: var\(--fw-head-gone, 0px\);/)
  })

  it('leaves nothing out for a screen reader or the Tab key: hidden from the eye only, and whole while the keyboard is in it', () => {
    const css = read('./head-line.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/\.fw-rcf-dchips, \.fw-rcf-dstatus, \.fw-rcf-people[^{]*\{[^}]*clip-path: inset\(50%\);/)
    expect(css).not.toMatch(/visibility: hidden/)
    // Only the sign of the button goes: its words are there.
    for (const [, selector] of css.matchAll(/([^{}]+)\{[^}]*display: none;/g)) expect(selector).toMatch(/\.nds-btn\.primary:not\(\.icon\) > svg\s*$/)
    // Every rule of the line lets the head be whole when the keyboard is in it.
    for (const [, selector] of css.matchAll(/([^{}@]+)\{/g)) if (selector!.includes("[data-line='yes']") && !/\)\[data-line='yes'\]\s*$/.test(selector!)) for (const one of selector!.split(/,\n/)) expect(one).toContain(':not(:has(:focus-visible))')
  })

  it('in the office and in the portal, for the head of a record only; a jump stops below the line', () => {
    expect(read('../../shell/office/view/OfficeShellView.tsx')).toContain("useHeadLine(body, '.fw-office-page', '.fw-office-subheader', '.fw-rcf-dband, .back', model.path)")
    expect(read('../../portal/shell/view/PortalShellView.tsx')).toContain("useHeadLine(body, '.fw-ppage', '.fw-pband', '.back', model.path)")
    expect(read('../head-room/head-room.ts')).toContain('top.dataset.line ? headRoom({ sticks: true, height: LINE_PX })')
  })
})
