/** "Ship what we have" keeps its name when the narrow bulk bar hides the words (phone width, 2026-12-10 browser check). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PartShipButton } from './PartShipButton'

describe('Ship what we have button', () => {
  it('has an accessible name and the DS tooltip when it can run', () => {
    const html = renderToStaticMarkup(createElement(PartShipButton, { onClick: () => undefined }))
    expect(html).toMatch(/<button[^>]*aria-label="Ship what we have"/)
    expect(html).toMatch(/^<span class="nds-tooltip"/) // the DS tooltip wraps the button (hover and focus)
  })

  it('held: keeps its name, and the DS held tooltip says why', () => {
    const html = renderToStaticMarkup(createElement(PartShipButton, { onClick: () => undefined, heldReason: 'No ticked order is short of stock' }))
    expect(html).toMatch(/<button[^>]*aria-label="Ship what we have"/)
    expect(html).toContain('aria-description="No ticked order is short of stock"')
  })
})
