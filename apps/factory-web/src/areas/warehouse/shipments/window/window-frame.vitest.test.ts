import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import { ShipmentWindowView, type ShipmentWindowModel } from './view/ShipmentWindowView'

/**
 * owr-s3-13 — the shipment window on the window frame's design options (owr-b-18, #2392; prototype js/ship.js:181-186, css/v2.css:849,
 * :869): 760 wide (`.modal.wide.sendmodal`), the state chip in the HEAD after the name (`${shChip(sh, false)}` before the ×), and a foot
 * of acts only — a draft: Mark as packed · Ship it now; packed: Unpack · Ship it (the door RIGHT beside the act, no Cancel); shipped:
 * Close · It arrived at the warehouse / Mark delivered; anything else: Close alone, the primary (a planner's line beside it).
 * Moves the owr-s3-10 pins (the chip in the body `.fw-sw-chip`, `size="xl"`, Cancel in the foot, the planner foot's CSS face) to the new
 * truth. Made-up data only.
 */

// The DS Modal opens only in a browser (null until hydrated, then a portal), so a static render is ''. Here it draws in place as the DS
// lays it out (Modal.tsx: name block · head actions · ×; body; the foot only when given) and keeps every prop it is handed.
const seen = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const { createElement: e } = await import('react')
  const Modal = (props: Record<string, unknown>) => {
    seen.props.push(props)
    const { open, title, subtitle, headerActions, footer, children, className } = props as { open: boolean; title?: unknown; subtitle?: unknown; headerActions?: unknown; footer?: unknown; children?: unknown; className?: string }
    if (!open) return null
    return e(
      'div',
      { role: 'dialog', className: ['nds-modal', className ?? ''].filter(Boolean).join(' ') },
      e(
        'div',
        { className: 'nds-modal-h' },
        e('div', { className: 'nds-modal-hl' }, title != null ? e('div', { className: 't' }, title as never) : null, subtitle != null ? e('div', { className: 'sub' }, subtitle as never) : null),
        headerActions != null ? e('div', { className: 'nds-modal-h-actions' }, headerActions as never) : null,
        e('button', { type: 'button', className: 'nds-modal-x', 'aria-label': 'Close' }),
      ),
      e('div', { className: 'nds-modal-b' }, children as never),
      footer != null ? e('div', { className: 'nds-modal-f' }, footer as never) : null,
    )
  }
  return { ...actual, Modal }
})

const caseOf = (id: string): ShipmentWindowModel => designScreen.cases.find((item) => item.id === id)!.model
const onClose = (): void => undefined
const draw = (model: ShipmentWindowModel, locale: 'en' | 'it' = 'en') => {
  const html = render(h(ShipmentWindowView, { model, actions: { onClose } }), locale)
  const handed = seen.props[seen.props.length - 1]!
  const H = '<div class="nds-modal-h">'
  const B = '<div class="nds-modal-b">'
  const F = '<div class="nds-modal-f">'
  const head = html.slice(html.indexOf(H), html.indexOf(B))
  const body = html.slice(html.indexOf(B), html.includes(F) ? html.indexOf(F) : undefined)
  const foot = html.includes(F) ? html.slice(html.indexOf(F)) : ''
  // the head's actions: what stands between the name block and the ×
  const actions = /<div class="nds-modal-h-actions">([\s\S]*)<button[^>]*class="nds-modal-x"/.exec(head)?.[1] ?? null
  // the foot's buttons in their order, each with its face (primary or not)
  const buttons = [...foot.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => ({ words: textOf(m[2]!), primary: /\bprimary\b/.test(m[1]!) }))
  return { html, handed, head, actions, body, foot, buttons }
}

const delivered: ShipmentWindowModel = { ...caseOf('draft-two-orders'), head: { tone: 'emerald', icon: 'delivered' }, chip: { words: 'Delivered', tone: 'success' }, may: { edit: false, open: false, track: false }, more: [], drafts: [], foot: { act: null, more: null, planner: false } }
const cancelled: ShipmentWindowModel = { ...delivered, head: { tone: 'slate', icon: 'cancelled' }, chip: { words: 'Cancelled', tone: 'neutral' } }

describe('owr-s3-13 — 760 wide and the state chip in the head (owr-b-18 18.1, 18.2; ship.js:181)', () => {
  it('the window names the design\'s 760 (`fw-win-w760` after its own class), no DS size of its own', () => {
    const { handed } = draw(caseOf('draft-two-orders'))
    expect(handed.className).toBe('fw-wsh fw-win-w760')
    expect(handed.size).toBe('md')
    expect(handed.onClose).toBe(onClose)
  })

  it('the state chip with its icon stands in the head after the name, before the ×; never in the body', () => {
    for (const [id, words] of [['draft-two-orders', 'Draft'], ['packed', 'Packed'], ['to-our-warehouse', 'Shipped']] as const) {
      const { head, actions, body } = draw(caseOf(id))
      expect(actions).toContain('class="fw-wsh-chip"')
      expect(actions).toContain('<svg')
      expect(textOf(actions ?? '')).toBe(words)
      expect(head.indexOf('nds-modal-hl')).toBeLessThan(head.indexOf('nds-modal-h-actions'))
      expect(body).not.toContain('fw-sw-chip')
      expect(body).not.toContain('fw-wsh-chip')
    }
    expect(textOf(draw(delivered).actions ?? '')).toBe('Delivered')
    expect(textOf(draw(cancelled).actions ?? '')).toBe('Cancelled')
  })

  it('while it reads there is no chip yet (no head actions)', () => {
    expect(draw(caseOf('reading')).actions).toBeNull()
  })
})

describe('owr-s3-13 — the foot holds its acts only (owr-b-18 18.3, 18.4; ship.js:186)', () => {
  it('a draft: Mark as packed · Ship it now, the door right beside the act, no Cancel', () => {
    expect(draw(caseOf('draft-two-orders')).buttons).toEqual([
      { words: 'Mark as packed', primary: false },
      { words: 'Ship it now', primary: true },
    ])
    expect(draw(caseOf('owing')).buttons).toEqual([
      { words: 'Mark as packed', primary: false },
      { words: 'Ship it anyway', primary: true },
    ])
  })

  it('packed: Unpack · Ship it, no Cancel', () => {
    expect(draw(caseOf('packed')).buttons).toEqual([
      { words: 'Unpack', primary: false },
      { words: 'Ship it', primary: true },
    ])
  })

  it('shipped: Close · It arrived at the warehouse (the design\'s Close beside its act, not Cancel)', () => {
    expect(draw(caseOf('to-our-warehouse')).buttons).toEqual([
      { words: 'Close', primary: false },
      { words: 'It arrived at the warehouse', primary: true },
    ])
  })

  it('delivered, cancelled, held: Close alone, the window\'s primary', () => {
    for (const model of [delivered, cancelled, caseOf('held')]) expect(draw(model).buttons).toEqual([{ words: 'Close', primary: true }])
  })

  it('a planner: "The shipping person packs and sends it." right beside a primary Close (no CSS face any more)', () => {
    const { foot, buttons } = draw(caseOf('planner'))
    expect(buttons).toEqual([{ words: 'Close', primary: true }])
    expect(textOf(foot)).toBe('The shipping person packs and sends it. Close')
    // after the gap: the line stands on the right, beside the act (not at the foot's left, where `more` goes)
    expect(foot.indexOf('class="grow"')).toBeLessThan(foot.indexOf('fw-sw-muted'))
    expect(foot).not.toContain('fw-wsh-more')
  })

  it('the same feet in Italian', () => {
    expect(draw(caseOf('draft-two-orders'), 'it').buttons).toEqual([
      { words: 'Segna come imballata', primary: false },
      { words: 'Spedisci ora', primary: true },
    ])
    expect(draw(delivered, 'it').buttons).toEqual([{ words: 'Chiudi', primary: true }])
  })

  it('never a window with no way out: onClose is handed in every case, and the Close act is the same way out', () => {
    for (const item of designScreen.cases) expect(draw(item.model).handed.onClose).toBe(onClose)
    const view = readFileSync(new URL('./view/ShipmentWindowView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("act={act ?? { words: t('foot.close'), onAct: actions.onClose, held: model.busy ? t('busy') : null }}")
    expect(view).toContain("leave={left ? t('foot.close') : false}")
    expect(view).toContain('beside={beside}')
    expect(view).not.toContain('more={')
    expect(view).not.toContain('size="xl"')
  })

  it('the old faces are gone: no body chip rule, no planner foot CSS (the frame draws both now)', () => {
    const css = readFileSync(new URL('./window.css', import.meta.url), 'utf8')
    expect(css).not.toContain('.fw-sw-chip {')
    expect(css).not.toContain(':has(.fw-sw-muted)')
    expect(css).not.toContain('.nds-modal-f')
  })
})
