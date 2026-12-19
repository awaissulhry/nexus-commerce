/**
 * ds-controls PR-A (2026-12-19, Owner: "the checkbox is still some weird shape and not aligning with the Nexus design
 * system") — the DS draws its tick boxes and radios in EVERY state, so the shape never jumps on a click; the box is never
 * squeezed by a label that wraps, has no browser margin, sits on the label's first line, follows the page density, and
 * has the DS focus ring and a danger edge when invalid. Node renders no layout: this holds the stylesheet's rules and the
 * markup they select.
 */
import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Checkbox } from './Checkbox'
import { CheckboxCard } from './CheckboxCard'
import { Radio } from './Radio'
import { RadioCard } from './RadioCard'

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const primitives = read('../styles/primitives.css')
const patterns = read('../styles/patterns.css')
const signBlock = read('../components/SignBlock/signBlock.css')
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const BOXES = ':is(.nds-check, .nds-radio, .nds-radiocard, .nds-ms-opt, .nds-prefs-radios, .nds-prefs-check)'
/** The declarations of the first rule whose selector list ends with `selector`. */
const body = (css: string, selector: string) => {
  const m = new RegExp(`${esc(selector)} \\{([^}]*)\\}`).exec(css)
  if (!m) throw new Error(`no rule ${selector}`)
  return m[1]
}

describe('the box’s place', () => {
  const place = body(primitives, ':is(.nds-check, .nds-radio, .nds-radiocard) > input')
  it('is never squeezed, has no browser margin and follows the page density', () => {
    expect(place).toMatch(/--nds-check-size: max\(15px, calc\(var\(--nds-density-icon\) \* 0\.9\)\);/)
    expect(place).toMatch(/flex: none;/)
    expect(place).toMatch(/width: var\(--nds-check-size\);\s*height: var\(--nds-check-size\);/)
    expect(place).toMatch(/margin: 0;[\s\S]*margin-block: calc\(\(1lh - var\(--nds-check-size\)\) \/ 2\);/)
    expect(place).toMatch(/font: inherit;/)
  })
  it('sits on the first line of a label that wraps, at the 9 px gap, in the page’s body size', () => {
    for (const label of ['.nds-check', '.nds-radio']) {
      const b = body(primitives, `\n${label}`)
      expect(b, label).toMatch(/align-items: flex-start;/)
      expect(b, label).toMatch(/gap: 9px;/)
      expect(b, label).toMatch(/font-size: var\(--nds-density-font-body\);/)
    }
    expect(body(primitives, '\n.nds-radiocard > input')).toMatch(/font-size: var\(--nds-font-size-base\);/)
  })
  it('a 44 px target keeps the box on the first line (padding, not centring)', () => {
    expect(body(patterns, '.nds-phone-touch .nds-check')).toMatch(/min-height: 44px;\s*padding-block: max\(0px, calc\(\(44px - 1lh\) \/ 2\)\);/)
    const ack = body(signBlock, '.nds-sign-ack > .nds-check')
    expect(ack).toMatch(/padding-block: max\(0px, calc\(\(var\(--nds-density-target-min\) - 1lh\) \/ 2\)\);/)
    expect(ack).not.toMatch(/align-items: center/)
  })
})

describe('one box, drawn by the DS in every state', () => {
  it('draws unticked, ticked and mixed alike (no state is left to the browser)', () => {
    const box = body(primitives, `${BOXES} input:is([type='checkbox'], [type='radio']),\ninput.nds-tracetree-box`)
    expect(box).toMatch(/appearance: none;/)
    expect(box).toMatch(/border: 1px solid var\(--nds-check-edge\);\s*border-radius: var\(--nds-radius-xs\);\s*background: var\(--nds-check-bg\);/)
    expect(box).toMatch(/color: var\(--nds-text-inverse\);/)
    // The only `appearance` left to the browser is forced colours (high contrast).
    expect(primitives.replace(/@media \(forced-colors: active\) \{[\s\S]*?\n\}/g, '')).not.toMatch(/appearance: auto/)
    expect(primitives).not.toMatch(/accent-color/)
  })
  it('ticked and mixed: the accent fill, the tick and the dash cut from the box in the inverse ink', () => {
    expect(body(primitives, `${BOXES} input[type='checkbox']:is(:checked, :indeterminate),\ninput.nds-tracetree-box:is(:checked, :indeterminate)`))
      .toMatch(/border-color: var\(--nds-primary\);\s*background: var\(--nds-primary\);/)
    const tick = body(primitives, `${BOXES} input[type='checkbox']:is(:checked, :indeterminate)::before,\ninput.nds-tracetree-box:is(:checked, :indeterminate)::before`)
    expect(tick).toMatch(/content: '';\s*background: currentColor;\s*clip-path: polygon\(/)
    expect(body(primitives, `${BOXES} input[type='checkbox']:indeterminate::before,\ninput.nds-tracetree-box:indeterminate::before`)).toMatch(/clip-path: inset\(43% 22%\);/)
    expect(body(primitives, `${BOXES} input[type='radio']:checked`)).toMatch(/border-color: var\(--nds-primary\);\s*background: radial-gradient\(circle closest-side, var\(--nds-primary\) 50%/)
  })
  it('a Checkbox tone fills with its tone; disabled keeps the grey', () => {
    for (const tone of ['success', 'warning', 'danger']) {
      expect(body(primitives, `.nds-check.${tone} input[type='checkbox']:is(:checked, :indeterminate):not(:disabled)`), tone)
        .toMatch(new RegExp(`border-color: var\\(--nds-${tone}-text\\);\\s*background: var\\(--nds-${tone}-text\\);`))
    }
    expect(primitives).toMatch(/input\[type='checkbox'\]:is\(:checked, :indeterminate\):disabled,\ninput\.nds-tracetree-box:is\(:checked, :indeterminate\):disabled \{\s*border-color: var\(--nds-text-disabled\);\s*background: var\(--nds-text-disabled\);/)
  })
  it('the DS focus ring, and a danger edge when invalid', () => {
    expect(body(primitives, `${BOXES} input:is([type='checkbox'], [type='radio']):focus-visible,\ninput.nds-tracetree-box:focus-visible`))
      .toMatch(/outline: var\(--nds-density-focus-w\) solid var\(--nds-text\);\s*outline-offset: var\(--nds-density-focus-offset\);/)
    expect(body(primitives, `${BOXES} input:is([type='checkbox'], [type='radio'])[aria-invalid='true']:not(:disabled)`)).toMatch(/border-color: var\(--nds-danger\);/)
    // Hover never hides the danger edge.
    expect(primitives).toMatch(/input\[type='checkbox'\]:not\(:checked\):not\(:indeterminate\):not\(:disabled\):not\(\[aria-invalid='true'\]\):hover/)
  })
})

describe('the markup the rules select', () => {
  const render = (el: unknown) => renderToStaticMarkup(el as never)
  it('Checkbox, Radio, RadioCard and CheckboxCard: the label, then the input as its first child', () => {
    expect(render(h(Checkbox, { label: 'Ho letto e accetto le condizioni del portale', 'aria-invalid': true, tone: 'danger' })))
      .toBe('<label class="nds-check danger"><input type="checkbox" aria-invalid="true"/><span>Ho letto e accetto le condizioni del portale</span></label>')
    expect(render(h(Radio, { name: 'r', label: 'A', disabled: true }))).toBe('<label class="nds-radio disabled"><input type="radio" disabled="" name="r"/><span>A</span></label>')
    expect(render(h(RadioCard, { name: 'r', title: 'T', description: 'D' }))).toMatch(/^<label class="nds-radiocard"><input type="radio" name="r"\/><span class="rc-body">/)
    expect(render(h(CheckboxCard, { title: 'T' }))).toMatch(/^<label class="nds-radiocard"><input type="checkbox"\/><span class="rc-body">/)
  })
})
