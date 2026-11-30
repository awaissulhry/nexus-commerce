import { readFileSync } from 'node:fs'
import { createElement as h, Fragment } from 'react'
import { Info, Minus } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { Modal as DsModal } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../i18n/ds-parts'
import { render } from '../record-thread/parts/testing'
import { classWithWidth, WINDOW_SHEET_BELOW, WINDOW_WIDTHS, windowWidthClass } from './model'
import { WindowShell } from './view/WindowShell'

/**
 * owr-b-18 — the window frame's design options, every one OPT-IN (a window that passes none draws as today): 18.1 the design's window
 * widths (`width`: 520 · 760 · 780 · 860 · 880 · 980 · 1180; prototype css/base.css:219 + each window's `--mw`).
 */

// The DS Modal opens only in a browser (null until hydrated, then a portal: packages/ui Modal.tsx), so a static render is ''. Here it
// draws in place, laid out as the DS lays it out (Modal.tsx: the head = the name block, then the head actions, then the ×; the body;
// the foot only when given), and it keeps every prop it is handed — the test reads what the factory Modal and WindowShell hand the DS.
const seen = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const { createElement: e } = await import('react')
  const Modal = (props: Record<string, unknown>) => {
    seen.props.push(props)
    const { open, title, subtitle, headerActions, footer, children, size, className } = props as {
      open: boolean
      title?: unknown
      subtitle?: unknown
      headerActions?: unknown
      footer?: unknown
      children?: unknown
      size?: string
      className?: string
    }
    if (!open) return null
    return e(
      'div',
      { role: 'dialog', className: ['nds-modal', size === undefined || size === 'sm' ? '' : size, className ?? ''].filter(Boolean).join(' ') },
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

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')
const close = (): void => undefined
const ship = (): void => undefined
const lastHanded = (): Record<string, unknown> => seen.props[seen.props.length - 1]!
const BODY = h('p', null, 'Alone · together · our warehouse')

describe('owr-b-18 18.1 — the design\'s window widths', () => {
  it('the list is the design\'s widths the DS sizes lack: no free number, no second name for a DS size', () => {
    expect(WINDOW_WIDTHS).toEqual([520, 760, 780, 860, 880, 980, 1180])
    // DS sizes: sm 440 · md 560 (the design's default 560) · lg 660 · xl 920 · xxl 1040
    for (const width of WINDOW_WIDTHS) expect([440, 560, 660, 920, 1040]).not.toContain(width)
    expect(windowWidthClass(860)).toBe('fw-win-w860')
  })

  it('the width\'s class goes after the window\'s own; without a width the window\'s own class is untouched (undefined stays undefined)', () => {
    expect(classWithWidth(undefined, undefined)).toBeUndefined()
    expect(classWithWidth('fw-bk-win', undefined)).toBe('fw-bk-win')
    expect(classWithWidth('fw-wsh', 760)).toBe('fw-wsh fw-win-w760')
    expect(classWithWidth(undefined, 520)).toBe('fw-win-w520')
    expect(classWithWidth('', 520)).toBe('fw-win-w520')
  })

  it('window-width.css is exactly one rule a width, the same numbers, from 720 px only (a phone keeps the sheet), never a media / detail / table window', () => {
    const css = uncommented(source('./window-width.css')).replace(/\s+/g, ' ').trim()
    const rules = WINDOW_WIDTHS.map((width) => `.nds-modal[role='dialog'].${windowWidthClass(width)}:not(.full, .detail, .xxl) { width: ${width}px; }`)
    expect(css).toBe(`@media (min-width: ${WINDOW_SHEET_BELOW}px) { ${rules.join(' ')} }`)
    // under 720 px the frame's phone sheet takes every office / portal window the full width (owr-b-11), whatever its width
    expect(uncommented(source('./window-frame.css'))).toContain(`@media (max-width: ${WINDOW_SHEET_BELOW - 1}px)`)
    // no colour (the file is the rules above only)
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('the rules are on every page that opens a window: the factory Modal\'s module loads them beside the frame', () => {
    const parts = source('../i18n/ds-parts.tsx')
    expect(parts).toContain("import '../window-shell/window-frame.css'")
    expect(parts).toContain("import '../window-shell/window-width.css'")
  })

  it('the factory Modal: `width` adds its class after the window\'s own; the DS still gets the window\'s size, sheet and words', () => {
    const html = render(h(Modal, { open: true, onClose: close, title: 'Payment received', size: 'md', className: 'fw-bk-win', sheet: true, width: 520 }, BODY))
    expect(html).toContain('class="nds-modal md fw-bk-win fw-win-w520"')
    const handed = lastHanded()
    expect(handed.className).toBe('fw-bk-win fw-win-w520')
    expect(handed.size).toBe('md')
    expect(handed.sheet).toBe(true)
    expect(handed).not.toHaveProperty('width')
    expect(render(h(Modal, { open: true, onClose: close, title: 'Route builder', width: 980 }, BODY))).toContain('class="nds-modal fw-win-w980"')
  })

  it('WindowShell passes `width` on: the shipment window at 760 (the design\'s `.sendmodal`)', () => {
    const html = render(h(WindowShell, { open: true, onClose: close, title: 'Shipment SH-0101', size: 'xl', width: 760, act: { words: 'Ship it now', onAct: ship } }, BODY))
    expect(html).toContain('class="nds-modal xl fw-wsh fw-win-w760"')
    expect(lastHanded().width).toBeUndefined()
  })

  it('no width: the factory Modal hands the DS the window\'s own props — byte-equal to the DS Modal given them (today)', () => {
    const props = { open: true, onClose: close, title: 'Delete Rita Roma?', subtitle: 'Brand Alpha', size: 'md' as const, className: 'fw-bk-win', sheet: true }
    expect(render(h(Modal, props, BODY))).toBe(render(h(DsModal, props, BODY)))
    expect(lastHanded().className).toBe('fw-bk-win')
    expect(render(h(Modal, { open: true, onClose: close, title: 'Print again' }, BODY))).toBe(render(h(DsModal, { open: true, onClose: close, title: 'Print again' }, BODY)))
    expect(lastHanded().className).toBeUndefined()
  })
})

describe('owr-b-18 — a window that passes no new prop draws exactly as today', () => {
  // Today's WindowShell (before owr-b-18), written out: the factory Modal with the slate Info tile, size md, class fw-wsh, the phone
  // sheet, no head actions (or the minimise button alone), the foot = the gap · the way out · the act; the body in its room.
  const today = (input: { leave: string; act?: { words: string; onAct: () => void }; onMinimise?: () => void; minimise?: string }) =>
    h(
      Modal,
      {
        open: true,
        onClose: close,
        icon: Info,
        tone: 'slate',
        title: 'Ship the whole order',
        subtitle: 'SO-2026-0101 · Race suit for Brand Alpha',
        size: 'md',
        className: 'fw-wsh',
        headerActions: input.onMinimise
          ? h(Button, { size: 'sm', variant: 'quiet', className: 'fw-wsh-min', 'aria-label': input.minimise, title: input.minimise, onClick: input.onMinimise }, h(Minus, { size: 16, 'aria-hidden': true }))
          : undefined,
        sheet: true,
        closeHeld: null,
        footer: h(Fragment, null, [
          h('span', { key: 'grow', className: 'grow' }),
          h(Button, { key: 'leave', size: 'sm', onClick: close, heldReason: null }, input.leave),
          input.act
            ? h(Button, { key: 'act', size: 'sm', variant: 'primary', heldReason: null, 'aria-busy': undefined, 'aria-keyshortcuts': 'Meta+Enter Control+Enter', onClick: input.act.onAct }, null, input.act.words)
            : null,
        ]),
      },
      h('div', { className: 'fw-wsh-body' }, BODY),
    )
  const base = { open: true, onClose: close, title: 'Ship the whole order', subtitle: 'SO-2026-0101 · Race suit for Brand Alpha' }

  it('a window that acts (Cancel + its act), with the minimise button: byte-equal', () => {
    const act = { words: 'Ship', onAct: ship }
    const minimise = (): void => undefined
    const now = render(h(WindowShell, { ...base, act, onMinimise: minimise }, BODY))
    expect(now).toBe(render(today({ leave: 'Cancel', act, onMinimise: minimise, minimise: 'Minimise' })))
    expect(now).toContain('Cancel')
    expect(now).not.toMatch(/fw-win-w|fw-wsh-chip/)
  })

  it('a window that only shows (Close): byte-equal', () => {
    const now = render(h(WindowShell, base, BODY))
    expect(now).toBe(render(today({ leave: 'Close' })))
    expect(now).toContain('class="nds-modal md fw-wsh"')
    expect(now).toContain('nds-modal-f')
  })
})
