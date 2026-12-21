/**
 * N-O2 (FR-1 review of #3383, 2026-12-21) — a SegmentedControl in a `Field`: `Field` gives its one child an `id`, an
 * `aria-describedby` (its error, then its hint) and, with an error, `aria-invalid`. SegmentedControl dropped all three, so
 * the hint (why an option is unavailable) was never tied to the radiogroup and a screen reader focusing an option did not
 * hear it. They now land on the `role="radiogroup"` element; unset, the markup is as before.
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Field } from '../components/Field'
import { SegmentedControl, type SegmentedControlProps } from './SegmentedControl'

const OPTIONS = [
  { value: 'customer', label: 'Customer' },
  { value: 'authority', label: 'Authority', disabled: true, title: 'You cannot open this authority' },
]
const noop = () => {}
const segmented = (extra: Partial<SegmentedControlProps> = {}) =>
  h(SegmentedControl, { ariaLabel: 'Purpose', size: 'sm', value: 'customer', onChange: noop, options: OPTIONS, ...extra })

/** The opening tag of the radiogroup element. */
const groupTag = (html: string): string => {
  const at = html.indexOf('role="radiogroup"')
  expect(at).toBeGreaterThan(-1)
  return html.slice(html.lastIndexOf('<div', at), html.indexOf('>', at) + 1)
}
const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null

describe('SegmentedControl in a Field (N-O2)', () => {
  it('the field’s hint describes the radiogroup: the group carries the field’s id and points at the hint', () => {
    const html = render(h(Field, { label: 'Purpose', hint: 'Authority: you cannot open this authority.', children: segmented() }))
    const group = groupTag(html)
    const id = attr(group, 'id')
    const described = attr(group, 'aria-describedby')
    expect(id).toBeTruthy()
    expect(described).toBeTruthy()
    expect(html).toContain(`for="${id}"`)
    expect(html).toContain(`<span class="nds-field-hint" id="${described}">Authority: you cannot open this authority.</span>`)
    expect(attr(group, 'aria-invalid')).toBeNull()
  })

  it('with an error: aria-invalid, and the error then the hint in aria-describedby', () => {
    const html = render(h(Field, { label: 'Purpose', hint: 'Pick one.', error: 'Choose a purpose.', children: segmented() }))
    const group = groupTag(html)
    expect(attr(group, 'aria-invalid')).toBe('true')
    const [errorId, hintId] = (attr(group, 'aria-describedby') ?? '').split(' ')
    expect(html).toContain(`<span class="nds-field-error" id="${errorId}">Choose a purpose.</span>`)
    expect(html).toContain(`<span class="nds-field-hint" id="${hintId}">Pick one.</span>`)
  })

  it('with overflow="scroll" the ids land on the radiogroup, not on its frame', () => {
    const html = render(h(Field, { label: 'Purpose', hint: 'Pick one.', children: segmented({ overflow: 'scroll' }) }))
    expect(html).toContain('class="nds-seg-scroller"')
    const frame = html.slice(html.indexOf('<div class="nds-seg-scroller"'), html.indexOf('>', html.indexOf('<div class="nds-seg-scroller"')) + 1)
    expect(attr(frame, 'id')).toBeNull()
    expect(attr(frame, 'aria-describedby')).toBeNull()
    expect(attr(groupTag(html), 'aria-describedby')).toBeTruthy()
  })

  it('without a Field (no props): the markup is as before', () => {
    const html = render(segmented())
    expect(html).toMatch(/^<div class="nds-seg sm" role="radiogroup" aria-label="Purpose">/)
  })
})
