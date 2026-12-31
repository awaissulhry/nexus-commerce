import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BandSlotContext, IntoBand, type BandSlot } from '../../shell/office/band-slot'
import { FirstDraw } from './FirstDraw'
import { FirstRead, StandStill } from './FirstRead'
import { HEAD_WAITS, PAGE_WAITS, PHONE_WAITS } from './page-waits'
import { Place } from './Place'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const slot = (more: Partial<BandSlot>): BandSlot => ({ element: null, claim: () => () => undefined, ...more })
const band = (value: BandSlot) => renderToStaticMarkup(createElement(BandSlotContext.Provider, { value }, createElement(IntoBand, { own: 'fw-rcf-band', children: 'Back' })))

describe('a page stands still while it opens', () => {
  it('a part that is read for the first time leaves its mark, one of the page another', () => {
    expect(renderToStaticMarkup(createElement(FirstRead))).toBe('<span hidden="" class="fw-first-read"></span>')
    expect(renderToStaticMarkup(createElement(FirstRead, { page: true }))).toBe(`<style>${PAGE_WAITS}</style>`)
    expect(renderToStaticMarkup(createElement(FirstRead, { head: true }))).toBe(`<style>${HEAD_WAITS}</style>`)
    const card = (reading: boolean) => renderToStaticMarkup(createElement(StandStill, { reading, children: 'card' }))
    expect(card(true)).toBe('<div class="fw-stand-still fw-still-group is-first"><span hidden="" class="fw-first-read"></span>card</div>')
    expect(card(false)).toBe('<div class="fw-stand-still fw-still-group">card</div>')
  })

  it('what the browser shows counts, not a clock of the program: it is asked when the program wakes up, and at the end of the animation', () => {
    const code = source('./FirstRead.tsx')
    expect(code).toMatch(/getComputedStyle\(held\)\.opacity === '1'\) shown\(\)/)
    expect(code).toContain("event.animationName === 'fw-stand-still-comes'")
    // The grey rows stand exactly as long as what they stand for is unseen, on a page that asks for more time too.
    const css = source('./stand-still.css')
    expect(css).toContain('animation: fw-page-comes var(--fw-still, 1.2s) step-end !important;')
    // Settings: the program, the view and the style name the same time.
    expect(source('../../areas/admin/settings/settings.css')).toContain('.fw-set-page { --fw-still: 2.5s; }')
    expect(source('../../areas/admin/overview/view/AdminOverviewView.tsx')).toContain('most={2500} onSeen={() => setLate(true)}')
  })

  it('a place of what is not read yet has its size, and nobody sees, hears or presses it', () => {
    expect(renderToStaticMarkup(createElement(Place, { children: 'Add people' }))).toBe('<span class="fw-kept-place" aria-hidden="true" inert="">Add people</span>')
    expect(source('./stand-still.css')).toMatch(/\.fw-kept-place \{[^}]*visibility: hidden;/)
  })

  it("the server's table says that a phone will draw it anew", () => {
    expect(renderToStaticMarkup(createElement(FirstDraw))).toBe(`<style>${PHONE_WAITS}</style>`)
    expect(source('../table/table.tsx')).toContain('<FirstDraw />')
    expect(source('../../list-frame/ListFrame.tsx')).toContain('<FirstDraw />')
  })

  it('never longer than a moment, never pressable meanwhile, and the same for a person who asked for less motion', () => {
    const css = source('./stand-still.css')
    expect(css).toContain('animation: fw-stand-still-comes var(--fw-still, 1.2s) step-end !important;')
    expect(css).toMatch(/from \{\s+opacity: 0;\s+pointer-events: none;/)
    // The page and its head, in the office and in the portal: only while a part waits, and with the same animation.
    // The head alone: the page under it is seen meanwhile.
    expect(HEAD_WAITS).not.toContain('main')
    expect(PAGE_WAITS).toContain(HEAD_WAITS)
    expect(PAGE_WAITS).toContain('main.fw-page-part > * { animation: fw-stand-still-comes 0.9s step-end !important; }')
    // Never an empty page: grey rows stand there for exactly as long, in the page and in its head.
    expect(PAGE_WAITS).toContain('main.fw-page-part { animation: fw-page-comes 0.9s step-end !important; }')
    expect(PAGE_WAITS).toContain('div.fw-page-part { animation: fw-page-head-comes 0.9s step-end !important; }')
    expect(css).toMatch(/@keyframes fw-page-comes \{\s+from \{\s+background-image:/)
    expect(PHONE_WAITS).toMatch(/^@media \(max-width: 719px\) \{ div\.fw-page-part > \* \{ animation: fw-stand-still-comes 3s step-end !important; \} /)
    const office = source('../../shell/office/view/OfficeShellView.tsx')
    expect(office).toContain('className="fw-office-main fw-page-part"')
    expect(office.split('className="fw-band-slot fw-page-part"')).toHaveLength(3)
    expect(source('../../portal/shell/view/PortalShellView.tsx')).toContain('className="fw-pmain fw-page-part"')
  })

  it("the head of a record that waits for the shell's row takes no room in the page; without a row it stands there", () => {
    expect(band(slot({ awaited: true }))).toBe('<div hidden=""><div class="fw-rcf-band">Back</div></div>')
    expect(band(slot({}))).toBe('<div class="fw-rcf-band">Back</div>')
  })
})
