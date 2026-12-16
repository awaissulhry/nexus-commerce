/** DateField `size`: `sm` is the 28px toolbar tier beside Input, Select and Listbox at `sm`; without it nothing changes. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DateField } from './DateField'

const wrapper = (props: object) =>
  renderToStaticMarkup(createElement(DateField, { value: '2026-12-10', onChange: () => {}, ...props })).match(/^<div class="([^"]*)"/)?.[1]

describe('DateField size', () => {
  it('the default draws the class it always drew', () => {
    expect(wrapper({})).toBe('nds-datefield')
    expect(wrapper({ size: 'md', className: 'mine' })).toBe('nds-datefield mine')
  })
  it('sm adds the tier class, next to the page class', () => {
    expect(wrapper({ size: 'sm', className: 'mine' })).toBe('nds-datefield sm mine')
  })
})
