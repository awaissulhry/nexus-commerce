import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../parts/testing'
import { demoHead } from './fixtures'
import { PanelPlaceContext, PickRowsContext, withPickRows, type PanelPlace, type PickRows } from './panel-place'
import { RecordThreadHead } from './view/RecordThreadHead'
import { PartnerHead } from '../partner/view/PartnerHead'

/**
 * owr-s1-4 step 4.2 (design § 5d; prototype chat.js chatConversation :121-124, headBtn :118) — a thread in the chat panel: its head joins
 * the panel's head as ONE row (back · picture + title + sub · Search · ⋮ · Open the order · close; owr-s1-13: Files and ⓘ are ⋮ rows), no Width rows, the pick
 * as a "Chat of" group at the top of the ⋮, closed / done / offline / a View in the sub line; the partner head the same row with its ⓘ.
 * Outside the panel every head is today's (head.vitest, partner.vitest).
 */
const place = (over: Partial<PanelPlace> = {}): PanelPlace => ({
  door: 'office',
  title: 'SEED-SO-0107 · Race suits 2027',
  sub: 'Seed Racing · Confirmed',
  picture: createElement('span', { className: 'fw-cp-pic is-general' }, 'S'),
  onBack: () => undefined,
  onClose: () => undefined,
  onInfo: null,
  onPerson: null,
  onFind: null,
  openHref: '/w/demo/sales/orders/o1',
  narrow: false,
  ...over,
})
const PICK: PickRows = { heading: 'Chat of', items: [{ id: 'pick-order', label: 'This order', checked: true }, { id: 'pick-general', label: 'Seed Racing (general)', checked: false }], extra: null, note: 'Draft kept on SO-2026-0141', office: false }
const inPanel = (node: ReactNode, at: PanelPlace = place(), pick: PickRows | null = null) => render(createElement(PanelPlaceContext.Provider, { value: at }, createElement(PickRowsContext.Provider, { value: pick }, node)))

describe('the office head in the panel: ONE row', () => {
  // owr-s1-13 (look r8, moved): the design's head (chat.js :121-124) has no Files and no ⓘ — the title was cut to "S." beside them. Both
  // are rows of the ⋮ at every width; the ⋮ stays (it carries the dock's doors).
  it('back · the picture + title + sub · Search · ⋮ · Open the order · close — in that order; no Files or ⓘ button', () => {
    // owr-s1-10b: the head is given its Search and Files (demoHead has neither, so Files was never drawn), and the title is read where
    // it is drawn (`fw-cp-htitle`), not in the row's own aria-label at the start.
    const html = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null, files: { count: 4 }, search: { open: false, query: '', state: 'idle', hits: [], total: 0, words: [] } }) }))
    expect(html.match(/class="fw-cp-head is-chat"/g)).toHaveLength(1)
    expect(html).not.toContain('class="fw-rth-titleblock"')
    const order = ['Back to the chats', 'class="fw-cp-htitle">SEED-SO-0107 · Race suits 2027', 'Seed Racing · Confirmed', 'Search in the thread', 'fw-rth-menu', 'Open the order', 'Close the chat']
    const at = order.map((bit) => html.indexOf(bit))
    expect(at.every((value) => value > -1), JSON.stringify(at)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html).not.toContain('fw-rth-files')
    expect(html).not.toContain('fw-rth-keys')
  })
  it('no Width rows (the frame hands width null; the edge is the width)', () => {
    const html = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }))
    expect(html).not.toContain('width-heading')
  })
  it('the title block is ONE button that opens the chat info once built; plain words before', () => {
    expect(inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }))).toContain('class="fw-cp-headb is-plain"')
    expect(inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }), place({ onInfo: () => undefined }))).toMatch(/<button type="button" class="fw-cp-headb" aria-label="Open the chat info: SEED-SO-0107/)
  })
  it('closed / done words replace the sub; "who answers next / owner" stays in the ⋮', () => {
    const closed = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null, closed: { by: 'Alex Demo', at: '2026-11-12T16:00:00.000Z' } }) }))
    expect(closed).toContain('fw-cp-hsub is-line')
    expect(textOf(closed)).toContain('Alex Demo')
    expect(textOf(closed)).not.toContain('Seed Racing · Confirmed')
  })
  // owr-s1-13 (look r8, moved): at every width now, not only under 400 px (the design's head has neither).
  it('Files and ⓘ are rows of the ⋮ at every width (wide and narrow)', () => {
    // owr-s1-10b: with Files given (demoHead has none), so "no Files button" says it moved, not that it was never there.
    for (const narrow of [false, true]) {
      const html = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null, files: { count: 4 } }) }), place({ narrow }))
      expect(html).not.toContain('fw-rth-files')
      expect(html).not.toContain('fw-rth-keys')
      expect(html).toContain('fw-rth-menu')
    }
    const source = readFileSync(new URL('./view/RecordThreadHead.tsx', import.meta.url), 'utf8')
    expect(source).toContain("{ id: 'keys', label: t('keys.title'), icon: <Info size={15} aria-hidden />, onSelect: () => setKeysOpen((open) => !open) }")
    expect(source).toContain('{keysOpen ? <div className="fw-rt-door fw-cp-keys">{keyList}</div> : null}')
  })
  it('the pick: a "Chat of" group at the top of the ⋮; its quieter note under the head', () => {
    const rows = withPickRows(PICK, [{ id: 'task', label: 'Add a task' }])
    expect(rows.map((row) => row.id)).toEqual(['chat-of-heading', 'pick-order', 'pick-general', 'sep-chat-of', 'task'])
    expect(rows[0]).toMatchObject({ heading: true, label: 'Chat of' })
    expect(withPickRows(null, [{ id: 'task' }]).map((row) => row.id)).toEqual(['task'])
    expect(textOf(inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }), place(), PICK))).toContain('Draft kept on SO-2026-0141')
  })
  it('an office-only pick (a work order\'s notes) keeps its lock by the title', () => {
    expect(inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }), place(), { ...PICK, office: true })).toContain('fw-cp-hlock')
  })
  // owr-s1-13 (moved): the design's chat head has no ⓘ — the key list (the head's keys + the panel's) opens from the ⋮'s Keys row.
  it('the panel keys live in the key list the ⋮ opens (source: the head adds PanelKeyRows to its key list)', () => {
    const source = readFileSync(new URL('./view/RecordThreadHead.tsx', import.meta.url), 'utf8')
    expect(source).toContain('<PanelKeyRows door={panelPlace.door} />') // owr-s1-10b: the head's panel place is `panelPlace` (owr-s1-4)
  })
})

describe('the partner head in the panel', () => {
  it('back · picture + title + sub · ⓘ · Open the order · close; no "Messages" title row', () => {
    const html = inPanel(createElement(PartnerHead, { title: 'Messages', label: 'Messages of your order', help: [], quotes: true }), place({ door: 'portal', title: 'Your order 14 · Race suits 2027', sub: 'Confirmed' }))
    expect(html).toContain('class="fw-cp-head is-chat"')
    expect(textOf(html)).toContain('Your order 14 · Race suits 2027')
    expect(textOf(html)).not.toContain('Messages')
    expect(html).toContain('fw-rth-keys')
    expect(html).toContain('aria-label="Back to the chats"')
  })
  it('the portal says "voi" in Italian', () => {
    const html = render(createElement(PanelPlaceContext.Provider, { value: place({ door: 'portal' }) }, createElement(PartnerHead, { title: 'Messaggi', label: 'Messaggi', help: [], quotes: true })), 'it')
    expect(html).toContain('aria-label="Tornate alle chat"')
    expect(html).toContain('aria-label="Chiudete la chat"')
  })
})
