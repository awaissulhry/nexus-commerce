import { readFileSync } from 'node:fs'
import { createElement as h } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import { cancelReasonOf } from './model'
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

const delivered: ShipmentWindowModel = { ...caseOf('draft-two-orders'), head: { tone: 'emerald', icon: 'delivered' }, chip: { life: 'DELIVERED' }, may: { edit: false, open: false, track: false }, more: [], drafts: [], foot: { act: null, more: null, planner: false } }
const cancelled: ShipmentWindowModel = { ...delivered, head: { tone: 'slate', icon: 'cancelled' }, chip: { words: 'Cancelled' } }
const atWarehouse: ShipmentWindowModel = { ...delivered, head: { tone: 'slate', icon: 'warehouse' }, chip: { life: 'AT_OUR_WAREHOUSE' } }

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
      // owr-s3-15: the old body chip is the CLASS `fw-sw-chip` — said as a class, so the body's own `fw-sw-chips` rows (Where it goes,
      // Carrier) do not count as one (the plain text search could never pass on a read shipment)
      expect(body).not.toMatch(/fw-sw-chip(?![\w-])/)
      expect(body).not.toContain('fw-wsh-chip')
    }
    expect(textOf(draw(delivered).actions ?? '')).toBe('Delivered')
    expect(textOf(draw(cancelled).actions ?? '')).toBe('Cancelled')
  })

  it('while it reads there is no chip yet (no head actions)', () => {
    expect(draw(caseOf('reading')).actions).toBeNull()
  })
})

// ---- owr-s3-15 (look re-shoot 3, D1 + D2; prototype ship.js:29 shChip, rec.js:30 qline, ui.js:29 lifeChip, v2.css:70-75, :1359) ----
describe('owr-s3-15 — the head chip wears the design\'s face', () => {
  const view = readFileSync(new URL('./view/ShipmentWindowView.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./window.css', import.meta.url), 'utf8')

  it('Draft, Packed, Cancelled: the line chip in the head tile\'s tone (slate / violet) with a 13 px icon — no filled tag', () => {
    const draft = draw(caseOf('draft-two-orders')).actions ?? ''
    expect(draft).toContain('class="fw-sw-hchip fw-sw-lchip" data-tone="slate"')
    expect(draft).toContain('width="13"')
    expect(draft).not.toContain('nds-tag')
    expect(draft).not.toContain('nds-pill')
    expect(draw(caseOf('packed')).actions).toContain('class="fw-sw-hchip fw-sw-lchip" data-tone="violet"')
    expect(draw(cancelled).actions).toContain('class="fw-sw-hchip fw-sw-lchip" data-tone="slate"')
  })

  it('Shipped, At our warehouse, Delivered: the order\'s life chip (the shared part, used as it is), in both languages', () => {
    const shipped = draw(caseOf('to-our-warehouse')).actions ?? ''
    expect(shipped).toContain('<span class="fw-sw-hchip"><span class="nds-pill success fw-sheet-st is-emerald" data-life="SHIPPED">')
    expect(shipped).not.toContain('fw-sw-lchip')
    expect(draw(delivered).actions).toContain('data-life="DELIVERED"')
    expect(draw(delivered).actions).toContain('is-solid')
    expect(draw(atWarehouse).actions).toContain('data-life="AT_OUR_WAREHOUSE"')
    expect(textOf(draw(atWarehouse).actions ?? '')).toBe('At our warehouse')
    expect(textOf(draw(atWarehouse, 'it').actions ?? '')).toBe('Nel nostro magazzino')
    expect(view).toContain('<StateChip life={model.chip.life} />')
    expect(view).toContain("import { StateChip } from '../../../../../lib/order-cells/view/StateChip'")
    expect(view).not.toContain('model.chip.tone')
  })

  it('v2.css:70-74 the chip: 24 high, 12 px / 600, a pill; the line chip = the surface, the tone\'s line, words and icon', () => {
    expect(css).toMatch(/\.fw-sw-lchip \{[^}]*min-height: 24px;[^}]*border: 1px solid var\(--nds-grid-tone-slate-rule\);[^}]*border-radius: var\(--nds-radius-pill\);[^}]*background: var\(--nds-surface\);[^}]*color: var\(--nds-grid-tone-slate-fg\);[^}]*font-size: var\(--nds-font-size-sm\);[^}]*font-weight: var\(--nds-font-weight-semibold\);/)
    expect(css).toMatch(/\.fw-sw-lchip > svg \{[^}]*color: var\(--nds-grid-tone-slate-solid\);/)
    expect(css).toMatch(/\.fw-sw-lchip\[data-tone='violet'\] \{\s*border-color: var\(--nds-grid-tone-violet-rule\);\s*color: var\(--nds-grid-tone-violet-fg\);/)
    expect(css).toMatch(/\.fw-sw-lchip\[data-tone='violet'\] > svg \{\s*color: var\(--nds-grid-tone-violet-solid\);/)
  })

  it('v2.css:71-72 the life chip at the design\'s size, its icon in the round solid mark (18 px, a white 11 px icon); Delivered solid, no mark', () => {
    expect(css).toMatch(/\.fw-sw-hchip > \.nds-pill\.fw-sheet-st \{[^}]*min-height: 24px;[^}]*font-size: var\(--nds-font-size-sm\);/)
    expect(css).toMatch(/\.fw-sw-hchip > \.nds-pill\.fw-sheet-st > svg \{[^}]*box-sizing: content-box;[^}]*width: 11px;\s*height: 11px;\s*padding: 3\.5px;\s*border-radius: var\(--nds-radius-round\);\s*background: var\(--nds-grid-tone-slate-solid\);\s*color: var\(--nds-white\);/)
    expect(css).toMatch(/\.fw-sw-hchip > \.nds-pill\.fw-sheet-st\.is-emerald > svg \{\s*background: var\(--nds-grid-tone-emerald-solid\);/)
    expect(css).toMatch(/\.fw-sw-hchip > \.nds-pill\.fw-sheet-st\.is-solid > svg \{[^}]*width: 13px;[^}]*background: none;/)
    // DS tokens only: no raw colour in the window's stylesheet
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
  })

  it('D2 — v2.css:1359 `.modal .inp{min-height:38px}`: the tracking field is 38 high, at most 280 wide', () => {
    expect(css).toMatch(/\.fw-sw \.nds-field\.fw-sw-trk \{[^}]*max-width: 280px;\s*height: 38px;/)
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

// ---- owr-s3-17 (honest UI): a read behind "Put more on this shipment" failed — the group's place says so ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-17 — a failed "Put more on this shipment" read is SAID in the group\'s place, never drawn as nothing to add', () => {
  const view = readFileSync(new URL('./view/ShipmentWindowView.tsx', import.meta.url), 'utf8')
  const onRetry = (): void => undefined
  const bodyOf = (model: ShipmentWindowModel, locale: 'en' | 'it' = 'en', retry: (() => void) | null = onRetry): string => {
    const html = render(h(ShipmentWindowView, { model, actions: retry ? { onClose, onRetry: retry } : { onClose } }), locale)
    const B = '<div class="nds-modal-b">'
    const F = '<div class="nds-modal-f">'
    return html.slice(html.indexOf(B), html.includes(F) ? html.indexOf(F) : undefined)
  }
  const failed = caseOf('more-failed')

  it('both reads failed: the words, the reason and Try again stand where the group would — not an empty place', () => {
    const body = bodyOf(failed)
    const text = textOf(body)
    expect(text).toContain('What can still go on this shipment could not be read')
    expect(text).toContain('Too many requests: wait a moment.')
    expect(body).toMatch(/<div class="nds-banner[^"]*danger[^"]*"/)
    expect(body).toMatch(/<button[^>]*class="nds-btn sm"[^>]*>Try again<\/button>/)
    // in the Parcels part, after the parcels, before the hold row
    expect(body.indexOf('What can still go on this shipment could not be read')).toBeGreaterThan(body.indexOf('fw-sw-pcl'))
    expect(body.indexOf('What can still go on this shipment could not be read')).toBeLessThan(body.indexOf('fw-sw-holdrow'))
    // nothing was read, so no row is offered
    expect(text).not.toContain('Put more on this shipment')
    expect(text).not.toContain('Merge into this one')
  })

  it('one read failed: what the other read gave is still drawn, and the failure is still said', () => {
    const text = textOf(bodyOf({ ...failed, more: caseOf('draft-two-orders').more }))
    expect(text).toContain('Put more on this shipment')
    expect(text).toContain('SO-2026-0044')
    expect(text).toContain('What can still go on this shipment could not be read')
    expect(text).toContain('Try again')
  })

  it('both reads answered with nothing: no group and NO failure line (the read said "nothing to add")', () => {
    const text = textOf(bodyOf({ ...caseOf('draft-two-orders'), more: [], drafts: [] }))
    expect(text).not.toContain('Put more on this shipment')
    expect(text).not.toContain('could not be read')
  })

  it('every case with every read answered says no failure; a shipment the reader cannot change draws none either', () => {
    for (const item of designScreen.cases.filter((each) => !each.id.endsWith('-failed'))) expect(textOf(bodyOf(item.model)), item.id).not.toContain('could not be read')
    expect(designScreen.cases.filter((each) => each.id.endsWith('-failed')).map((each) => each.id)).toEqual(['more-failed', 'travel-failed', 'holds-failed', 'leg-failed'])
    expect(textOf(bodyOf({ ...caseOf('packed'), moreFailed: 'problem.read.internal' }))).not.toContain('could not be read')
  })

  it('while an act runs Try again waits; with no way to read again no button is drawn', () => {
    expect(bodyOf({ ...failed, busy: true })).toMatch(/<button[^>]*disabled=""[^>]*>Try again<\/button>/)
    expect(textOf(bodyOf(failed, 'en', null))).not.toContain('Try again')
  })

  it('in Italian too, with no key left on screen', () => {
    const text = textOf(bodyOf(failed, 'it'))
    expect(text).toContain('Non è stato possibile leggere cosa può ancora andare su questa spedizione')
    expect(text).toContain('Riprova')
    expect(text).not.toMatch(/\b(more|problem|retry)\.[a-z]/)
  })

  it('ONE failed-read part for the window: the whole shipment and each of its other reads draw the same part', () => {
    // owr-s2-collect: the collection's failed read is the sixth, the same part
    expect(view.match(/<ReadFailed /g)).toHaveLength(6)
    expect(view).toContain("<ReadFailed title={t('collect.failed')} problem={s(model.collectionFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} />")
    expect(view).toContain("{model.state === 'failed' ? <ReadFailed title={t('readFailed')} problem={model.readProblem ? s(model.readProblem) : null} retry={t('retry')} onRetry={actions.onRetry} /> : null}")
    expect(view).toContain("{model.may.edit && model.moreFailed ? <ReadFailed title={t('more.failed')} problem={s(model.moreFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} /> : null}")
    expect(view.match(/<Banner\b/g)).toHaveLength(1)
    const whole = textOf(bodyOf({ ...caseOf('draft-two-orders'), state: 'failed', readProblem: 'problem.read.unavailable' }))
    expect(whole).toContain('The shipment could not be read')
    expect(whole).toContain('The factory is not answering: try again in a moment.')
    expect(whole).toContain('Try again')
  })
})

// ---- owr-s3-17 (the lead's decision 2026-11-30: the three other reads the same way — how it travels, the holds, the leg) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-17 — how it travels, the holds, the leg to our warehouse: a failed read draws the failed part, never the empty or the negative state', () => {
  const view = readFileSync(new URL('./view/ShipmentWindowView.tsx', import.meta.url), 'utf8')
  const onRetry = (): void => undefined
  const bodyOf = (model: ShipmentWindowModel, locale: 'en' | 'it' = 'en'): string => {
    const html = render(h(ShipmentWindowView, { model, actions: { onClose, onRetry } }), locale)
    const B = '<div class="nds-modal-b">'
    const F = '<div class="nds-modal-f">'
    return html.slice(html.indexOf(B), html.includes(F) ? html.indexOf(F) : undefined)
  }
  const tryAgain = /<button[^>]*class="nds-btn sm"[^>]*>Try again<\/button>/g

  it('HOW IT TRAVELS failed: the words, the reason and Try again stand in "How it travels" — no carrier chips, no day, no "No carrier yet", no tracking field', () => {
    const model = caseOf('travel-failed')
    const body = bodyOf(model)
    const text = textOf(body)
    expect(text).toContain('The carrier, the expected arrival and the tracking numbers could not be read')
    expect(text).toContain('The factory is not answering: try again in a moment.')
    expect(body.match(tryAgain)).toHaveLength(1)
    // in its own section: after the section's name, before the first parcel
    expect(body.indexOf('could not be read')).toBeGreaterThan(body.indexOf('How it travels'))
    expect(body.indexOf('could not be read')).toBeLessThan(body.indexOf('fw-sw-pcl'))
    // never the negative state: no unpressed carrier chips, no day field, no "No carrier yet", no empty tracking field
    for (const carrier of ['DHL', 'UPS', 'FedEx', 'GLS', 'Own driver', 'Customer’s carrier']) expect(text, carrier).not.toContain(carrier)
    expect(text).not.toContain('Expected arrival')
    expect(text).not.toContain('No carrier yet')
    expect(body).not.toContain('fw-sw-trk')
    expect(body).not.toContain('Tracking number')
    // what the other reads gave is still drawn: where it goes, the parcels and their pieces, the hold row
    expect(text).toContain('Demo Racing Club’s address')
    expect(text).toContain('Parcel 1')
    expect(text).toContain('DEMO-JKT-01 · Nero · 50')
    expect(text).toContain('Put on hold')
    // the same shipment with the read answered draws all of it
    const read = bodyOf({ ...model, travelFailed: null })
    expect(textOf(read)).toContain('DHL')
    expect(textOf(read)).toContain('Expected arrival')
    expect(read).toContain('fw-sw-trk')
  })

  it('the container\'s "No carrier yet" would not be drawn beside it: the note is the model\'s, and the model holds none when the read failed', () => {
    expect(caseOf('travel-failed').noCarrier).toBeNull()
    expect(readFileSync(new URL('./ShipmentWindow.tsx', import.meta.url), 'utf8')).toContain('noCarrier: reads?.travelFailed || held ? null : noCarrierOf(phase, carrier, rights),')
  })

  it('THE HOLDS failed: the words, the reason and Try again stand over the hold row — never "On hold." and never a silent "not on hold"', () => {
    const model = caseOf('holds-failed')
    const body = bodyOf(model)
    const text = textOf(body)
    expect(text).toContain('Whether this shipment is on hold could not be read')
    expect(text).toContain('Something went wrong on our side.')
    expect(body.match(tryAgain)).toHaveLength(1)
    expect(body.indexOf('could not be read')).toBeGreaterThan(body.indexOf('fw-sw-pcl'))
    expect(body.indexOf('could not be read')).toBeLessThan(body.indexOf('fw-sw-holdrow'))
    // the window does not know, so it says neither state
    expect(text).not.toContain('On hold.')
    // the lead's decision: no act is hidden or switched off for it — the hold row and the foot stay; the server is the gate
    expect(text).toContain('Put this shipment on hold: why?')
    expect(text).toContain('Put on hold')
    expect(text).toContain('Cancel the shipment')
    expect(draw(model).buttons).toEqual([
      { words: 'Mark as packed', primary: false },
      { words: 'Ship it now', primary: true },
    ])
  })

  it('the holds failed for a reader with no hold row (a shipment that left): the failed part is still drawn', () => {
    const text = textOf(bodyOf({ ...caseOf('to-our-warehouse'), holdsFailed: 'problem.read.internal' }))
    expect(text).toContain('Whether this shipment is on hold could not be read')
    expect(text).not.toContain('Put on hold')
  })

  it('THE LEG failed: "Where it goes" says the failed read — no place is named, not "the customer\'s address"; the foot says Close only', () => {
    const model = { ...caseOf('leg-failed'), place: 'Demo Racing Club’s address' }
    const body = bodyOf(model)
    const text = textOf(body)
    expect(text).toContain('Where it goes could not be read')
    expect(text).toContain('Too many requests: wait a moment.')
    expect(body.match(tryAgain)).toHaveLength(1)
    expect(body.indexOf('could not be read')).toBeGreaterThan(body.indexOf('How it travels'))
    expect(body.indexOf('could not be read')).toBeLessThan(body.indexOf('fw-sw-pcl'))
    // a place the model may still hold is NOT drawn
    expect(text).not.toContain('address')
    expect(text).not.toContain('Our Milan warehouse')
    // how it travels WAS read: its carrier chips and day stay
    expect(text).toContain('DHL')
    expect(text).toContain('Expected arrival')
    // neither "It arrived at the warehouse" nor "Mark delivered": Close alone (the model's foot; `footOf` legUnknown in window.vitest.test.ts)
    expect(draw(model).buttons).toEqual([{ words: 'Close', primary: true }])
  })

  it('two reads failed at once: each says its own failure in its own place', () => {
    const body = bodyOf({ ...caseOf('travel-failed'), legFailed: 'problem.read.unavailable', holdsFailed: 'problem.read.unavailable' })
    const text = textOf(body)
    expect(text).toContain('Where it goes could not be read')
    expect(text).toContain('The carrier, the expected arrival and the tracking numbers could not be read')
    expect(text).toContain('Whether this shipment is on hold could not be read')
    expect(body.match(tryAgain)).toHaveLength(3)
    expect(body.indexOf('Where it goes could not be read')).toBeLessThan(body.indexOf('The carrier, the expected arrival'))
    expect(body.indexOf('The carrier, the expected arrival')).toBeLessThan(body.indexOf('Whether this shipment is on hold'))
  })

  it('while an act runs every Try again waits', () => {
    const body = bodyOf({ ...caseOf('travel-failed'), legFailed: 'problem.read.unavailable', holdsFailed: 'problem.read.unavailable', busy: true })
    expect(body.match(/<button[^>]*disabled=""[^>]*>Try again<\/button>/g)).toHaveLength(3)
  })

  it('in Italian too, each with its own words and no key left on screen', () => {
    for (const [id, words] of [
      ['travel-failed', 'Non è stato possibile leggere il vettore, l’arrivo previsto e i numeri di tracciamento'],
      ['holds-failed', 'Non è stato possibile leggere se questa spedizione è in sospeso'],
      ['leg-failed', 'Non è stato possibile leggere dove va'],
    ] as const) {
      const text = textOf(bodyOf(caseOf(id), 'it'))
      expect(text, id).toContain(words)
      expect(text, id).toContain('Riprova')
      expect(text, id).not.toMatch(/\b(travel|hold|problem|retry)\.[a-zA-Z]/)
    }
  })

  it('each read\'s place draws the window\'s ONE failed-read part, with the window\'s one Try again', () => {
    expect(view).toContain("<ReadFailed title={t('travel.whereFailed')} problem={s(model.legFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} />")
    expect(view).toContain("<ReadFailed title={t('travel.failed')} problem={s(model.travelFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} />")
    expect(view).toContain("{model.holdsFailed ? <ReadFailed title={t('hold.failed')} problem={s(model.holdsFailed)} retry={t('retry')} onRetry={actions.onRetry} held={model.busy} /> : null}\n            {model.may.open ? (\n              <div className=\"fw-sw-holdrow\">")
    expect(view).toContain('{box.id !== null && !model.travelFailed ? (')
    expect(view.match(/<Banner\b/g)).toHaveLength(1)
  })
})

describe('owr-s3-fin1 — "Cancel the shipment" asks nothing, also on hold (finish audit row 26, DEAD; ship.js:185, :112)', () => {
  const view = readFileSync(new URL('./view/ShipmentWindowView.tsx', import.meta.url), 'utf8')
  const cancelOf = (body: string): string => [...body.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]).find((button) => textOf(button) === 'Cancel the shipment') ?? ''

  it('on hold: the hold row is the empty grow and Cancel, which is never held (before: held until a field that is not drawn was typed)', () => {
    const { body } = draw(caseOf('held'))
    expect(body).not.toContain('Put this shipment on hold: why?')
    const cancel = cancelOf(body)
    expect(cancel).not.toBe('')
    expect(cancel).not.toContain('aria-disabled')
    expect(cancel).not.toContain('aria-description')
  })

  it('not on hold: Cancel needs nothing typed either; Put on hold still asks why', () => {
    const { body } = draw(caseOf('draft-two-orders'))
    expect(body).toContain('Put this shipment on hold: why?')
    expect(cancelOf(body)).not.toContain('aria-disabled')
    expect(body).not.toContain('Say why in the field first')
  })

  it('the reason the Warehouse keeps: what was typed in the hold field (not on hold), else the design\'s history note', () => {
    expect(cancelReasonOf(false, '  The customer cancelled  ', 'The pieces are free again')).toBe('The customer cancelled')
    expect(cancelReasonOf(false, '   ', 'The pieces are free again')).toBe('The pieces are free again')
    expect(cancelReasonOf(true, 'typed before the hold', 'The pieces are free again')).toBe('The pieces are free again')
    expect(view).toContain("onClick={() => actions.onCancel?.(cancelReasonOf(model.hold !== null, why, t('cancel.reason')))}")
    expect(CATALOGUE.en['shipment-window']?.['cancel.reason']).toBe('The pieces are free again')
    expect(CATALOGUE.it['shipment-window']?.['cancel.reason']).toBe('I capi sono di nuovo liberi')
  })
})

describe('owr-s3-fin2 — "Put more on this shipment": the order\'s picture and "SO · subject" (finish audit row 27; ship.js:180)', () => {
  it('each order row draws the order picture, then its number and its few words', () => {
    const { body } = draw(caseOf('draft-two-orders'))
    const at = body.indexOf('SO-2026-0044')
    expect(body.lastIndexOf('fw-rpic', at)).toBeGreaterThan(body.indexOf('Put more on this shipment'))
    expect(textOf(body)).toContain('SO-2026-0044 · Demo jacket')
    const view = readFileSync(new URL('./view/ShipmentWindowView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<RecordPicture source="order" recordId={order.salesOrderId} number={order.number} size="log" read={model.pictures ?? null} />')
  })
})

describe('goods that wait for a yes to the credit: nothing goes into a parcel', () => {
  it('no button that is always refused; a piece may still come off, or go to another shipment', () => {
    const base = caseOf('draft-two-orders')
    const words = (model: ShipmentWindowModel) => {
      const html = draw(model).body
      return { add: html.includes('Add a parcel'), into: (html.match(/aria-label="Parcel \d"/g) ?? []).length > 0, off: html.includes('Take this piece out of the shipment'), pick: html.includes('type="checkbox"') }
    }
    expect(words(base)).toEqual({ add: true, into: true, off: true, pick: true })
    expect(words({ ...base, may: { ...base.may, boxes: false } })).toEqual({ add: false, into: false, off: true, pick: true })
    expect(readFileSync(new URL('./ShipmentWindow.tsx', import.meta.url), 'utf8')).toContain('may: { ...may, boxes: may.edit && !held },')
  })
})
