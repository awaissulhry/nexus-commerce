/** The split on the receive line (S fault 1, 2026-12-15): right after a count, + at Hold, Failed and Scrap must work. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { QualitySplit } from './ReceiveParts'
import { NO_SPLIT, splitForCount, type Split } from './receiveModel'

const draw = (count: number, split: Split) => renderToStaticMarkup(createElement(QualitySplit, { count, split, onChange: () => {}, heldReason: null }))
const button = (html: string, name: string) => html.match(/<button[^>]*>/g)?.find((b) => b.includes(`aria-label="${name}"`))

describe('Good is the rest', () => {
  it('after a count of 3, each + is free and takes its unit from Good', () => {
    const html = draw(3, splitForCount(NO_SPLIT, 3))
    for (const bucket of ['Hold', 'Failed', 'Scrap']) {
      const plus = button(html, `${bucket} plus 1`)
      expect(plus, bucket).toBeDefined()
      expect(plus, bucket).not.toContain('aria-disabled="true"')
    }
  })
  it('Good has no buttons of its own: it cannot leave the sum', () => {
    expect(button(draw(3, splitForCount(NO_SPLIT, 3)), 'Good minus 1')).toBeUndefined()
  })
  it('nothing left in Good: the + buttons wait', () => {
    expect(button(draw(2, { pass: 0, hold: 1, fail: 1, scrap: 0 }), 'Scrap plus 1')).toContain('aria-disabled="true"')
  })
})
