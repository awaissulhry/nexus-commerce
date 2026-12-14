/**
 * OfflineBanner markup (ISR v2, board I48): the sentence under the title and the count on its own line. Without the new
 * props the markup carries neither (the floor tablet look is unchanged).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { OfflineBanner } from './OfflineBanner'

const base = {
  online: false,
  pending: 3,
  offlineLabel: 'Offline',
  sendingLabel: 'Sending',
  pendingLabel: () => 'waiting',
}

describe('OfflineBanner (I48)', () => {
  it('draws the sentence under the title and the count below the words', () => {
    const html = renderToStaticMarkup(
      createElement(OfflineBanner, { ...base, countPlacement: 'below', description: 'Keep counting. Saves wait on this phone and send by themselves, oldest first.' }),
    )
    expect(html).toContain('data-count="below"')
    expect(html).toContain('<span class="nds-floor-offline-desc">Keep counting.')
    expect(html.indexOf('nds-floor-offline-desc')).toBeLessThan(html.indexOf('nds-floor-offline-count'))
    expect(html).toMatch(/nds-floor-offline-number">3</)
  })

  it('keeps the old markup without the new props', () => {
    const html = renderToStaticMarkup(createElement(OfflineBanner, base))
    expect(html).not.toContain('data-count')
    expect(html).not.toContain('nds-floor-offline-desc')
  })

  it('carries the server sentence on a refusal once back online', () => {
    const html = renderToStaticMarkup(
      createElement(OfflineBanner, {
        ...base,
        online: true,
        pending: 0,
        refused: 1,
        refusedLabel: () => '2 sent · 1 refused',
        description: 'GALE-JKT-BLK-XL changed meanwhile: it now shows 7 received. Nothing was booked for it.',
        onOpenQueue: () => {},
        queueLabel: 'Load the new numbers',
        countPlacement: 'below',
      }),
    )
    expect(html).toContain('data-tone="danger"')
    expect(html).toContain('2 sent · 1 refused')
    expect(html).toContain('Nothing was booked for it.')
    expect(html).toContain('Load the new numbers')
  })
})
