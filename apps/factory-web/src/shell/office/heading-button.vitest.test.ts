import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { OfficeShellView } from './view/OfficeShellView'

/**
 * owb-of-lm23 — the Owner, 2026-11-28 22:14 (as on 2026-10-28; it overrides the prototype and undoes owb-of-lm18's docked column): "for
 * the sub-sidebar, it isn't supposed to be a vertical bar along the left side of the page. It's supposed to be a button just next to the
 * heading, like it's on nexus-commerce". So the area's pages open from ONE button right before the page heading — the DS
 * WorkspaceSubheader, never `pinned`, its toggle at the band's start and the dense DetailHeader (or a record's band) beside it, as
 * nexus-commerce's Settings and product studio — at every size; the page keeps its full width.
 */

const view = readFileSync(new URL('./view/OfficeShellView.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('./office-shell.css', import.meta.url), 'utf8')
const render = (id: string) =>
  renderToStaticMarkup(
    createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(OfficeShellView, { model: designScreen.cases.find((entry) => entry.id === id)!.model })),
  )

describe('owb-of-lm23: the area pages open from ONE button beside the page heading', () => {
  it('no docked column at any size: the subheader is never pinned, the shell never asks the screen width, no pin row in the CSS', () => {
    expect(view).not.toMatch(/<WorkspaceSubheader\s[^>]*\bpinned\b/)
    expect(view).not.toMatch(/matchMedia|useDockedNav|DOCKED_QUERY/)
    expect(css).not.toMatch(/fw-office-pin/)
    // ONE WorkspaceSubheader, its drawer opened by its own button; the band (the page's place or a record's band slot) is its header.
    expect(view.match(/<WorkspaceSubheader\b/g)).toHaveLength(1)
    expect(view).toContain('navigationOpen={areaNavOpen}')
    expect(view).toContain('band.claimed ? <div ref={band.ref} className="fw-band-slot fw-page-part" /> : <DetailHeader dense title={here}')
  })

  it.each(['owner', 'phone-sales'])('%s: the band holds the button first, the page heading right after it, then the ONE main', (id) => {
    const html = render(id)
    expect(html).not.toContain('nds-workspace-subheader pinned')
    expect(html).not.toContain('nds-drawer-embedded') // the docked column's body
    const band = html.slice(html.indexOf('<div class="nds-workspace-subheader">'), html.indexOf('<main id="main-content"'))
    expect(band.length).toBeGreaterThan(0)
    const button = band.indexOf('<div class="nds-workspace-subheader-toggle">')
    const main = band.indexOf('<div class="nds-workspace-subheader-main">')
    const heading = band.indexOf('<h1')
    expect(button).toBeGreaterThanOrEqual(0)
    expect(main).toBeGreaterThan(button)
    expect(heading).toBeGreaterThan(main)
    // ONE button in the toggle cell (the DS ToolbarButton, in its tooltip): it names the area's pages and opens them.
    const cell = band.slice(button, main)
    expect(cell.match(/<button /g)).toHaveLength(1)
    expect(cell).toMatch(/aria-label="Expand [a-z]+ pages"/)
    expect(cell).toContain('aria-expanded="false"')
    expect(html.match(/<main id="main-content"/g)).toHaveLength(1)
  })
})
