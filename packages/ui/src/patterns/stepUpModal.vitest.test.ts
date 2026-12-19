/**
 * ds-controls PR-A (2026-12-19) — "Confirm it's you" asks for the code in the DS CodeInput (six boxes, as the portal
 * sign-in and the approval link), and its buttons are HELD while the code is checked or not yet whole, never `disabled`
 * (Button's rule: a disabled button takes no focus, so its reason is never heard). Props and words are unchanged.
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// The dialog portals into <body> once hydrated: inline the portal and say "hydrated", so Node renders what a browser shows.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('../components/useHydrated', () => ({ useHydrated: () => true }))

import { StepUpModal } from './StepUpModal'

const saved: Record<string, unknown> = {}
beforeAll(() => {
  for (const k of ['document', 'getComputedStyle']) saved[k] = (globalThis as Record<string, unknown>)[k]
  ;(globalThis as Record<string, unknown>).document = { body: {}, activeElement: null, documentElement: {}, querySelectorAll: () => [] }
  ;(globalThis as Record<string, unknown>).getComputedStyle = () => ({ getPropertyValue: () => '' })
})
afterAll(() => { for (const [k, v] of Object.entries(saved)) (globalThis as Record<string, unknown>)[k] = v })

const noop = () => {}
const it_ = { cancel: 'Annulla', confirm: 'Conferma', checking: 'Verifico…', code: 'Codice a due fattori', codeHint: 'Le 6 cifre della tua app.', close: 'Chiudi' }
const render = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(h(StepUpModal, { open: true, title: 'Alza', sentence: 'Frase', busy: false, error: null, onSubmit: noop, onClose: noop, labels: it_, ...props } as never))
const button = (html: string, words: string) => new RegExp(`<button[^>]*>${words}</button>`).exec(html)?.[0] ?? ''

describe('StepUpModal — the code', () => {
  it('is the DS CodeInput: one one-time-code field under six boxes, labelled with the dialog’s words', () => {
    const html = render()
    expect(html).toContain('class="nds-code"')
    expect(html.match(/class="nds-code-cell"/g)).toHaveLength(6)
    const id = /<label class="nds-code-label" for="([^"]+)">Codice a due fattori<\/label>/.exec(html)?.[1]
    expect(id).toBeTruthy()
    const input = new RegExp(`<input id="${id}" class="nds-code-input"[^>]*>`).exec(html)?.[0] ?? ''
    for (const attr of ['inputMode="numeric"', 'autoComplete="one-time-code"', 'name="one-time-code"', 'autofocus=""']) expect(input, attr).toContain(attr)
    expect(html).toContain('<p class="nds-code-hint" id=')
    expect(html).toContain('Le 6 cifre della tua app.')
  })

  it('never renders a disabled control', () => {
    for (const props of [{}, { busy: true }, { error: 'Codice errato.' }]) expect(render(props)).not.toMatch(/\sdisabled(=|\s|>|\/)/)
  })

  it('holds Confirm with the code’s hint until six digits are in; Cancel runs', () => {
    const html = render({ confirmLabel: 'Approva' })
    expect(button(html, 'Approva')).toMatch(/aria-disabled="true"/)
    expect(button(html, 'Approva')).toMatch(/aria-description="Le 6 cifre della tua app\."/)
    expect(button(html, 'Annulla')).not.toMatch(/aria-disabled/)
  })

  it('while the code is checked: the boxes say so, both buttons are held with the reason', () => {
    const html = render({ busy: true })
    expect(html).toContain('data-state="busy"')
    expect(html).toMatch(/readOnly=""[^>]*aria-disabled="true"[^>]*aria-busy="true"/)
    expect(html).toMatch(/<p class="nds-code-line" role="status">[\s\S]*Verifico…<\/p>/)
    for (const words of ['Annulla', 'Conferma']) expect(button(html, words), words).toMatch(/aria-disabled="true"[^>]*aria-description="Verifico…"/)
    expect(html).not.toMatch(/Checking/)
  })

  it('a refused code: the API’s sentence under the boxes, the field invalid, no banner', () => {
    const html = render({ error: 'Il codice non è giusto.' })
    expect(html).toContain('data-state="error"')
    expect(html).toMatch(/aria-invalid="true"/)
    expect(html).toMatch(/<p class="nds-code-line nds-code-error" id="[^"]+" role="alert">Il codice non è giusto\.<\/p>/)
    expect(html).not.toContain('nds-banner')
  })
})
