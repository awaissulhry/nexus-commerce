import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement as h, Fragment } from 'react'
import { Info, Minus } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { Modal as DsModal } from '@nexus/ui/components'
import { Button, Tag } from '@nexus/ui/primitives'
import { Modal } from '../i18n/ds-parts'
import { render } from '../record-thread/parts/testing'
import { classWithWidth, WINDOW_SHEET_BELOW, WINDOW_WIDTHS, windowFootOf, windowFootShown, windowWidthClass } from './model'
import { WindowShell } from './view/WindowShell'

/**
 * owr-b-18 — the window frame's design options, every one OPT-IN (a window that passes none draws as today): 18.1 the design's window
 * widths (`width`: 520 · 760 · 780 · 860 · 880 · 980 · 1180; prototype css/base.css:219 + each window's `--mw`); 18.2 a state chip in
 * the head (`headChip`; prototype js/ship.js:181); 18.3 a foot with no way-out button (`leave={false}`; prototype js/ship.js:186); 18.4 a
 * door right beside the act (`beside`; prototype js/ship.js:186).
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
    expect(WINDOW_WIDTHS).toEqual([520, 760, 780, 800, 860, 880, 980, 1180]) // s3-steps, pin moved: + 800, picture 19 "Move 3 orders to a step"
    // DS sizes: sm 440 · md 560 (the design's default 560) · lg 660 · xl 920 · xxl 1040
    for (const width of WINDOW_WIDTHS) expect([440, 560, 660, 920, 1040]).not.toContain(width)
    expect(windowWidthClass(860)).toBe('fw-win-w860')
  })

  it('the width\'s class goes after the window\'s own; without a width the window\'s own class is untouched (undefined stays undefined)', () => {
    expect(classWithWidth(undefined, undefined)).toBeUndefined()
    expect(classWithWidth('fw-book-win', undefined)).toBe('fw-book-win')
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
    const html = render(h(Modal, { open: true, onClose: close, title: 'Payment received', size: 'md', className: 'fw-book-win', sheet: true, width: 520 }, BODY))
    expect(html).toContain('class="nds-modal md fw-book-win fw-win-w520"')
    const handed = lastHanded()
    expect(handed.className).toBe('fw-book-win fw-win-w520')
    expect(handed.size).toBe('md')
    expect(handed.sheet).toBe(true)
    expect(handed).not.toHaveProperty('width')
    expect(render(h(Modal, { open: true, onClose: close, title: 'Route builder', width: 980 }, BODY))).toContain('class="nds-modal fw-win-w980"')
  })

  it('WindowShell passes `width` on: the shipment window at 760 (the design\'s `.sendmodal`)', () => {
    const html = render(h(WindowShell, { open: true, onClose: close, title: 'Shipment SH-0101', size: 'xl', width: 760, act: { words: 'Ship it now', onAct: ship }, children: BODY }))
    expect(html).toContain('class="nds-modal xl fw-wsh fw-win-w760"')
    expect(lastHanded().width).toBeUndefined()
  })

  it('no width: the factory Modal hands the DS the window\'s own props — byte-equal to the DS Modal given them (today)', () => {
    const props = { open: true, onClose: close, title: 'Delete Rita Roma?', subtitle: 'Brand Alpha', size: 'md' as const, className: 'fw-book-win', sheet: true }
    // owr-b-63: icon={null} — this is about the width (the props pass untouched); the title's own tile is window-icons.vitest's
    const mine = render(h(Modal, { ...props, icon: null }, BODY))
    expect(lastHanded().className).toBe('fw-book-win')
    expect(mine).toBe(render(h(DsModal, props, BODY)))
    const plain = render(h(Modal, { open: true, onClose: close, title: 'Print again', icon: null }, BODY))
    expect(lastHanded().className).toBeUndefined()
    expect(plain).toBe(render(h(DsModal, { open: true, onClose: close, title: 'Print again' }, BODY)))
  })
})

describe('owr-b-18 18.2 — a state chip in the head', () => {
  const shipment = { open: true, onClose: close, title: 'Shipment SH-0101', subtitle: 'Rossi Moto Club · 3 pieces · 1 order · 1 parcel', width: 760 as const, act: { words: 'Ship it now', onAct: ship } }
  const headOf = (html: string): string => html.slice(html.indexOf('<div class="nds-modal-h">'), html.indexOf('<div class="nds-modal-b">'))

  it('the chip stands in the head after the name block and before the × (the DS head: name · actions · ×), never in the body or the foot', () => {
    const html = render(h(WindowShell, { ...shipment, headChip: h(Tag, { tone: 'neutral', children: 'Draft' }), children: BODY }))
    const head = headOf(html)
    expect(head).toContain('<div class="nds-modal-h-actions"><span class="fw-wsh-chip"><span class="nds-tag neutral">Draft</span></span></div>')
    expect(head.indexOf('class="nds-modal-hl"')).toBeLessThan(head.indexOf('fw-wsh-chip'))
    expect(head.indexOf('fw-wsh-chip')).toBeLessThan(head.indexOf('nds-modal-x'))
    expect(html.slice(html.indexOf('<div class="nds-modal-b">'))).not.toContain('fw-wsh-chip')
  })

  it('beside the minimise button: the chip first, then minimise, then the ×', () => {
    const head = headOf(render(h(WindowShell, { ...shipment, headChip: h(Tag, { tone: 'info', children: 'Packed' }), onMinimise: () => undefined, children: BODY })))
    expect(head.indexOf('fw-wsh-chip')).toBeGreaterThan(-1)
    expect(head.indexOf('fw-wsh-chip')).toBeLessThan(head.indexOf('fw-wsh-min'))
    expect(head.indexOf('fw-wsh-min')).toBeLessThan(head.indexOf('nds-modal-x'))
  })

  it('absent, null or false: no chip and no head actions — the head as today', () => {
    for (const headChip of [undefined, null, false]) {
      const html = render(h(WindowShell, { ...shipment, headChip, children: BODY }))
      expect(html, String(headChip)).not.toContain('fw-wsh-chip')
      expect(html, String(headChip)).not.toContain('nds-modal-h-actions')
      expect(lastHanded().headerActions, String(headChip)).toBeUndefined()
    }
  })

  it('placed and spaced as the design (ship.js:181, v2.css:849): one line that never shrinks, the head 12 px apart and centred, the same on a phone; no colour', () => {
    const css = uncommented(source('./window-shell.css'))
    expect(css).toContain('.fw-wsh-chip { display: inline-flex; flex: none; align-items: center; }')
    expect(css.slice(css.indexOf('@media (max-width: 719px)'))).not.toContain('fw-wsh-chip')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
    // the frame's head (every office / portal window, phone too): centred, 12 px between the name block, the chip and the ×
    expect(uncommented(source('./window-frame.css'))).toMatch(/> \.nds-modal-h \{\s*align-items: center;\s*gap: 12px;\s*padding: 16px 20px;\s*\}/)
    // the DS draws the head actions between the name block (which takes the room) and the ×
    const ds = source('../../../../../packages/ui/src/components/Modal.tsx')
    expect(ds.indexOf('<div className="nds-modal-hl">')).toBeGreaterThan(-1)
    expect(ds.indexOf('<div className="nds-modal-hl">')).toBeLessThan(ds.indexOf('nds-modal-h-actions'))
    expect(ds.indexOf('nds-modal-h-actions')).toBeLessThan(ds.indexOf('className="nds-modal-x"'))
    expect(source('../../../../../packages/ui/src/styles/components.css')).toMatch(/\.nds-modal-hl \{\s*flex: 1;\s*min-width: 0;/)
  })
})

describe('owr-b-18 18.3 — a foot with no way-out button (opt-in: `leave={false}`)', () => {
  const footOf = (html: string): string => (html.includes('<div class="nds-modal-f">') ? html.slice(html.indexOf('<div class="nds-modal-f">')) : '')

  it('the foot\'s parts: `leaveButton: false` leaves Cancel / Close out; absent or true: today\'s parts', () => {
    expect(windowFootOf({ acts: true, more: false, leaveButton: false })).toEqual({ leave: 'cancel', parts: ['grow', 'act'] })
    expect(windowFootOf({ acts: true, more: true, leaveButton: false }).parts).toEqual(['more', 'grow', 'act'])
    expect(windowFootOf({ acts: false, more: false, leaveButton: false }).parts).toEqual(['grow'])
    expect(windowFootOf({ acts: true, more: false, leaveButton: true })).toEqual(windowFootOf({ acts: true, more: false }))
    expect(windowFootOf({ acts: false, more: true, leaveButton: true })).toEqual(windowFootOf({ acts: false, more: true }))
    // a foot with nothing to press is not drawn; every foot of today has its way out, so it is
    expect(windowFootShown(windowFootOf({ acts: false, more: false, leaveButton: false }))).toBe(false)
    expect(windowFootShown(windowFootOf({ acts: false, more: true, leaveButton: false }))).toBe(true)
    expect(windowFootShown(windowFootOf({ acts: false, more: false }))).toBe(true)
    expect(windowFootShown(windowFootOf({ acts: true, more: false }))).toBe(true)
  })

  it('a draft shipment (ship.js:186): its act alone in the foot, no Cancel — and the DS still gets onClose (its × and Escape)', () => {
    const html = render(h(WindowShell, { open: true, onClose: close, title: 'Shipment SH-0101', width: 760, leave: false, act: { words: 'Ship it now', onAct: ship }, children: BODY }))
    const foot = footOf(html)
    expect(foot).toContain('Ship it now')
    expect(foot).not.toMatch(/>Cancel<|>Close</)
    expect(foot.match(/<button/g)).toHaveLength(1)
    expect(lastHanded().onClose).toBe(close)
    expect(html).toContain('class="nds-modal-x"')
  })

  it('a delivered shipment: Close alone, given as the act (the design\'s primary Close); the way out\'s own words still work beside an act', () => {
    const delivered = footOf(render(h(WindowShell, { open: true, onClose: close, title: 'Shipment SH-0101', leave: false, act: { words: 'Close', onAct: close }, children: BODY })))
    expect(delivered.match(/<button/g)).toHaveLength(1)
    expect(delivered).toMatch(/<button[^>]*class="nds-btn primary sm"[^>]*>Close<\/button>/)
    // a shipment that left: Close + its act, as today (`leave` words)
    const shipped = footOf(render(h(WindowShell, { open: true, onClose: close, title: 'Shipment SH-0101', leave: 'Close', act: { words: 'Mark delivered', onAct: ship }, children: BODY })))
    expect(shipped.indexOf('>Close<')).toBeGreaterThan(-1)
    expect(shipped.indexOf('>Close<')).toBeLessThan(shipped.indexOf('Mark delivered'))
  })

  it('nothing to press: no foot at all (the design draws no empty foot) — the window still closes by its × and Escape', () => {
    const html = render(h(WindowShell, { open: true, onClose: close, title: 'The picture of the order', leave: false, children: BODY }))
    expect(html).not.toContain('nds-modal-f')
    expect(lastHanded().footer).toBeUndefined()
    expect(lastHanded().onClose).toBe(close)
    expect(html).toContain('class="nds-modal-x"')
  })

  it('never a window with no way out: the DS Modal draws the × on every window, its Escape and backdrop call onClose, and no factory stylesheet hides the × or the head', () => {
    const ds = source('../../../../../packages/ui/src/components/Modal.tsx')
    expect(ds).toContain('<button type="button" className="nds-modal-x" onClick={onClose} aria-label={words.close}>')
    // a held close keeps the × in its place and says why (and Escape / the backdrop wait), as Cancel did with `heldReason`
    expect(ds).toContain('<button type="button" className="nds-modal-x" aria-label={words.close} aria-disabled aria-description={closeHeld}>')
    expect(ds).toContain("if (event.key === 'Escape' && !gridEscape.owns(event)) { event.preventDefault(); if (!closeHeldRef.current) closeRef.current() }")
    expect(ds).toContain('onClick={(e) => { if (backdropPress.clickCloses(e.target === e.currentTarget) && !closeHeld) onClose() }}')
    const root = fileURLToPath(new URL('../../', import.meta.url))
    const sheets: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.css')) sheets.push(path)
      }
    }
    walk(root)
    expect(sheets.length).toBeGreaterThan(20)
    for (const sheet of sheets) {
      for (const rule of uncommented(readFileSync(sheet, 'utf8')).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/nds-modal-(x|h)\b(?!-)/.test(rule[1]!)) expect(rule[2], `${sheet} ${rule[1]!.trim()}`).not.toMatch(/display:\s*none|visibility:\s*hidden/)
      }
    }
  })

  it('the frame reads `leave={false}` as "no foot button" only: every other window keeps Cancel / Close and its own words', () => {
    const view = source('./view/WindowShell.tsx')
    expect(view).toContain('leaveButton: leave !== false')
    expect(view).toContain('{leave ?? t(foot.leave)}')
    expect(view).toContain("readonly leave?: string | false")
  })
})

describe('owr-b-18 18.4 — a door right beside the act (opt-in: `beside`)', () => {
  const footOf = (html: string): string => (html.includes('<div class="nds-modal-f">') ? html.slice(html.indexOf('<div class="nds-modal-f">')) : '')
  const shipment = { open: true, onClose: close, title: 'Shipment SH-0101', width: 760 as const, children: BODY }

  it('the foot\'s parts: beside right before the act, after the way out; absent or false: today\'s parts', () => {
    expect(windowFootOf({ acts: true, more: false, leaveButton: false, beside: true }).parts).toEqual(['grow', 'beside', 'act'])
    expect(windowFootOf({ acts: true, more: false, beside: true }).parts).toEqual(['grow', 'leave', 'beside', 'act'])
    expect(windowFootOf({ acts: true, more: true, beside: true }).parts).toEqual(['more', 'grow', 'leave', 'beside', 'act'])
    expect(windowFootOf({ acts: true, more: true, beside: false })).toEqual(windowFootOf({ acts: true, more: true }))
    expect(windowFootShown(windowFootOf({ acts: false, more: false, leaveButton: false, beside: true }))).toBe(true)
  })

  it('a draft shipment (ship.js:186): Mark as packed then Ship it now, both on the right after the gap, each a button of the foot itself, no Cancel', () => {
    const html = render(h(WindowShell, { ...shipment, leave: false, beside: h(Button, { size: 'sm' }, 'Mark as packed'), act: { words: 'Ship it now', onAct: ship } }))
    expect(footOf(html)).toMatch(/^<div class="nds-modal-f"><span class="grow"><\/span><button[^>]*>Mark as packed<\/button><button[^>]*class="nds-btn primary sm"[^>]*>Ship it now<\/button><\/div>/)
    expect(footOf(html)).not.toMatch(/>Cancel<|>Close</)
  })

  it('`more` keeps its place at the foot\'s left; `beside` stands after the way out, right before the act', () => {
    const foot = footOf(
      render(h(WindowShell, { ...shipment, more: h(Button, { size: 'sm', variant: 'quiet' }, 'Print again…'), beside: h(Button, { size: 'sm' }, 'Unpack'), act: { words: 'Ship it', onAct: ship } })),
    )
    const order = ['fw-wsh-more', 'class="grow"', '>Cancel<', '>Unpack<', '>Ship it<'].map((mark) => foot.indexOf(mark))
    expect(order.every((at) => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('placed and spaced as the design: 10 px apart on a PC (v2.css:851); on a phone it stacks under the act at the full width (v2.css:860)', () => {
    const frame = uncommented(source('./window-frame.css'))
    expect(frame).toMatch(/> \.nds-modal-f \{\s*gap: 10px;\s*padding: 14px 20px;\s*\}/)
    expect(frame).toMatch(/> \.nds-modal-f \{\s*flex-direction: column-reverse;\s*align-items: stretch;\s*\}/)
    const shell = uncommented(source('./window-shell.css'))
    const phone = shell.slice(shell.indexOf('@media (max-width: 719px)'))
    expect(phone).toContain('.nds-modal.fw-wsh > .nds-modal-f { flex-direction: column-reverse; align-items: stretch; }')
    // the host's button is the foot's own child (no wrapper), so the foot's button rules reach it as they reach the act
    expect(phone).toContain('.nds-modal.fw-wsh > .nds-modal-f > .nds-btn,')
    expect(source('./view/WindowShell.tsx')).toContain('return <Fragment key="beside">{beside}</Fragment>')
  })

  it('absent, null or false: the foot as today', () => {
    const act = { words: 'Ship it now', onAct: ship }
    const without = render(h(WindowShell, { ...shipment, act }))
    for (const beside of [undefined, null, false]) expect(render(h(WindowShell, { ...shipment, act, beside })), String(beside)).toBe(without)
  })
})

// owr-b-23 (S3's ask, LF2/shared-asks.md 2026-11-30 20:05; prototype js/rules.js:168, the open structure's foot
// `Close this structure · Copy ‖ New rule with it… · Cancel · Save the structure`): the host's door on the right BEFORE the way out.
describe('owr-b-23 — a door before the way out (opt-in: `before`)', () => {
  const footOf = (html: string): string => (html.includes('<div class="nds-modal-f">') ? html.slice(html.indexOf('<div class="nds-modal-f">')) : '')
  const structure = { open: true, onClose: close, title: 'Cut, sew, finish', width: 760 as const, children: BODY }
  const save = { words: 'Save the structure', onAct: ship }

  it('the foot\'s parts: before right after the gap, before the way out; with beside: before · the way out · beside · the act; absent or false: today\'s parts', () => {
    expect(windowFootOf({ acts: true, more: false, before: true }).parts).toEqual(['grow', 'before', 'leave', 'act'])
    expect(windowFootOf({ acts: true, more: true, before: true }).parts).toEqual(['more', 'grow', 'before', 'leave', 'act'])
    expect(windowFootOf({ acts: true, more: false, before: true, beside: true }).parts).toEqual(['grow', 'before', 'leave', 'beside', 'act'])
    expect(windowFootOf({ acts: true, more: false, leaveButton: false, before: true }).parts).toEqual(['grow', 'before', 'act'])
    expect(windowFootOf({ acts: true, more: true, before: false })).toEqual(windowFootOf({ acts: true, more: true }))
    expect(windowFootShown(windowFootOf({ acts: false, more: false, leaveButton: false, before: true }))).toBe(true)
  })

  it('the open structure (rules.js:168): Close this structure · Copy at the left ‖ New rule with it… · Cancel · Save the structure on the right', () => {
    const more = h(Fragment, null, h(Button, { size: 'sm' }, 'Close this structure'), h(Button, { size: 'sm' }, 'Copy'))
    const foot = footOf(render(h(WindowShell, { ...structure, more, before: h(Button, { size: 'sm' }, 'New rule with it…'), act: save })))
    const order = ['fw-wsh-more', '>Close this structure<', '>Copy<', 'class="grow"', '>New rule with it…<', '>Cancel<', '>Save the structure<'].map((mark) => foot.indexOf(mark))
    expect(order.every((at) => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // a button of the foot itself (no wrapper), right after the gap, as `beside`
    expect(foot).toMatch(/<span class="grow"><\/span><button[^>]*>New rule with it…<\/button><button[^>]*>Cancel<\/button>/)
    expect(source('./view/WindowShell.tsx')).toContain('return <Fragment key="before">{before}</Fragment>')
  })

  it('absent, null or false: the foot as today', () => {
    const without = render(h(WindowShell, { ...structure, act: save }))
    for (const before of [undefined, null, false]) expect(render(h(WindowShell, { ...structure, act: save, before })), String(before)).toBe(without)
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
    const now = render(h(WindowShell, { ...base, act, onMinimise: minimise, children: BODY }))
    expect(now).toBe(render(today({ leave: 'Cancel', act, onMinimise: minimise, minimise: 'Minimise' })))
    expect(now).toContain('Cancel')
    expect(now).not.toMatch(/fw-win-w|fw-wsh-chip/)
  })

  it('a window that only shows (Close): byte-equal', () => {
    const now = render(h(WindowShell, { ...base, children: BODY }))
    expect(now).toBe(render(today({ leave: 'Close' })))
    expect(now).toContain('class="nds-modal md fw-wsh"')
    expect(now).toContain('nds-modal-f')
  })
})
