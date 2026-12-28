import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ScopeBar, scopeCardKey, scopeDetailText, scopeMenuOptions, worstScopeState, type ScopeBarDetail, type ScopeBarItem } from './ScopeBar'

/**
 * Step 4.3 #2 (T1, R-51 / R-53) — the scope bar's menu form, and the chips it must NOT change.
 * Static markup in node (no DOM): the popover is closed, so what is asserted is the trigger and the rows
 * the menu would list (`scopeMenuOptions`, the same function the open panel renders).
 */
const items: ScopeBarItem[] = [
  { id: 'master', label: 'Shared product', readiness: { pct: 64, state: 'warn', note: 'n' } },
  { id: 'AMAZON', label: 'Amazon', readiness: { pct: 71, state: 'blocked' } },
  { id: 'EBAY', label: 'eBay', readiness: 'loading' },
  { id: 'SHOPIFY', label: 'Shopify', readiness: { pct: null, state: 'absent' } },
  { id: 'ETSY', label: 'Etsy', disabled: true, disabledReason: 'Reconnect it in Settings.' },
]
const fixture = { label: 'Editing', active: 'AMAZON', onChange: () => {}, right: createElement('span', null, 'R'), items }
const html = (props: Parameters<typeof ScopeBar>[0]) => renderToStaticMarkup(createElement(ScopeBar, props)).replace(/_R_[a-z0-9]+_/g, 'ID')

/** Recorded from the ORIGINAL ScopeBar (HEAD before Step 4.3 #2) on this fixture — the chips must not move a byte. */
const CHIPS_GOLDEN = "<div class=\"nds-scopebar\"><span class=\"nds-scopebar-label\" id=\"ID\">Editing</span><div class=\"nds-scopebar-chips\" role=\"radiogroup\" aria-labelledby=\"ID\"><button type=\"button\" role=\"radio\" aria-checked=\"false\" tabindex=\"-1\" data-scope-id=\"master\" class=\"nds-scope\" title=\"Shared product \u2014 Warnings \u00b7 64%. n\"><span class=\"nds-scope-dot warning\" aria-hidden=\"true\"></span><span class=\"nds-scope-label\">Shared product</span><span class=\"nds-scope-sep\" aria-hidden=\"true\">\u00b7</span><span class=\"nds-scope-state\">Warnings</span><span class=\"nds-scope-pct\">64%</span></button><button type=\"button\" role=\"radio\" aria-checked=\"true\" tabindex=\"0\" data-scope-id=\"AMAZON\" class=\"nds-scope on\" title=\"Amazon \u2014 Blocked \u00b7 71%. Required fields are missing or invalid \u2014 this scope cannot publish\"><span class=\"nds-scope-dot danger\" aria-hidden=\"true\"></span><span class=\"nds-scope-label\">Amazon</span><span class=\"nds-scope-sep\" aria-hidden=\"true\">\u00b7</span><span class=\"nds-scope-state\">Blocked</span><span class=\"nds-scope-pct\">71%</span></button><button type=\"button\" role=\"radio\" aria-checked=\"false\" tabindex=\"-1\" data-scope-id=\"EBAY\" class=\"nds-scope\" title=\"eBay \u2014 checking readiness\u2026\"><span class=\"nds-scope-label\">eBay</span><span class=\"nds-scope-pct loading\" role=\"status\" aria-busy=\"true\" aria-label=\"eBay \u2014 checking readiness\"></span></button><button type=\"button\" role=\"radio\" aria-checked=\"false\" tabindex=\"-1\" data-scope-id=\"SHOPIFY\" class=\"nds-scope\" title=\"Shopify \u2014 Not set up. Nothing has been set up for this scope yet\"><span class=\"nds-scope-dot neutral\" aria-hidden=\"true\"></span><span class=\"nds-scope-label\">Shopify</span><span class=\"nds-scope-sep\" aria-hidden=\"true\">\u00b7</span><span class=\"nds-scope-state\">Not set up</span></button><span class=\"h10-tipwrap\"><button type=\"button\" role=\"radio\" aria-checked=\"false\" tabindex=\"-1\" data-scope-id=\"ETSY\" class=\"nds-scope\" aria-disabled=\"true\" title=\"Reconnect it in Settings.\" aria-description=\"Reconnect it in Settings.\"><span class=\"nds-scope-label\">Etsy</span></button></span></div><div class=\"nds-scopebar-right\"><span>R</span></div></div>"

describe('ScopeBar chips (the default) — unchanged', () => {
  it('renders byte-for-byte what it rendered before the menu variant existed', () => {
    expect(html(fixture)).toBe(CHIPS_GOLDEN)
  })
})

describe('worstScopeState — the shared severity order, absent ignored', () => {
  it.each([
    [['ready', 'warn'], 'warn'],
    [['absent', 'ready'], 'ready'],
    [['absent'], null],
    [[], null],
    [['notComputed', 'ready'], 'notComputed'],
    [['ready', 'blocked', 'warn'], 'blocked'],
  ] as const)('%j -> %s', (states, worst) => {
    expect(worstScopeState(states)).toBe(worst)
  })
})

describe('ScopeBar variant="menu" (R-51)', () => {
  const menu = html({ ...fixture, variant: 'menu' })
  it('is ONE 28px trigger in the chip box — no radiogroup, no radios', () => {
    expect(menu).not.toContain('role="radio"')
    expect(menu.match(/class="nds-scope nds-scope-trigger"/g)).toHaveLength(1)
    expect(menu).toContain('data-scope-id="AMAZON"')
    expect(menu).toContain('aria-haspopup="listbox"')
    expect(menu).toContain('class="nds-scopebar is-menu"')
  })
  it('shows the active scope exactly as its chip did: dot, label, state word, percentage', () => {
    expect(menu).toContain('<span class="nds-scope-dot danger" aria-hidden="true"></span><span class="nds-scope-label">Amazon</span>')
    expect(menu).toContain('<span class="nds-scope-state">Blocked</span>')
    expect(menu).toContain('<span class="nds-scope-pct">71%</span>')
  })
  it('a HELD active scope carries its reason on the trigger (the gate reads data-scope-held + aria-description)', () => {
    const held = html({ ...fixture, variant: 'menu', active: 'ETSY' })
    expect(held).toContain('data-scope-held="true"')
    expect(held).toContain('aria-description="Reconnect it in Settings."')
  })
  it('lists EVERY scope with its state — the states move behind a click, never dropped', () => {
    const rows = scopeMenuOptions(items)
    expect(rows.map(r => r.value)).toEqual(['master', 'AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'])
    expect(rows.map(r => r.trailing)).toEqual(['Warnings · 64%', 'Blocked · 71%', 'Checking…', 'Not set up', 'Unavailable'])
    expect(rows[4].heldReason).toBe('Reconnect it in Settings.')
    expect(rows.slice(0, 4).every(r => r.heldReason === undefined)).toBe(true)
  })
  it('showPercent={false} keeps the state word and drops only the number', () => {
    expect(scopeMenuOptions(items, false).map(r => r.trailing).slice(0, 2)).toEqual(['Warnings', 'Blocked'])
  })
})

describe('ScopeBarReadiness.summary (R-53)', () => {
  const shared: ScopeBarItem[] = [{ id: 'master', label: 'Shared product', readiness: { pct: 100, state: 'warn', summary: 'See each channel' } }, items[1]]
  it('replaces the state word AND the percentage, on the chip and in the menu; the dot keeps the tone', () => {
    const chips = html({ ...fixture, items: shared, active: 'master' })
    expect(chips).toContain('<span class="nds-scope-state">See each channel</span>')
    expect(chips).not.toContain('100%')
    expect(chips).toContain('nds-scope-dot warning')
    expect(scopeMenuOptions(shared)[0].trailing).toBe('See each channel')
    expect(html({ ...fixture, items: shared, active: 'master', variant: 'menu' })).not.toContain('100%')
  })
})

/** The menu recorded BEFORE `detail` existed (2026-12-24) on this fixture: a bar without it must not move a byte. */
const MENU_GOLDEN = '<div class="nds-scopebar is-menu"><span class="nds-scopebar-label" id="ID">Editing</span><div class="nds-scope-menu"><button type="button" class="nds-scope nds-scope-trigger" data-scope-trigger="" data-scope-id="AMAZON" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="ID ID" title="Amazon — Blocked · 71%. Required fields are missing or invalid — this scope cannot publish"><span id="ID" class="nds-scope-face"><span class="nds-scope-dot danger" aria-hidden="true"></span><span class="nds-scope-label">Amazon</span><span class="nds-scope-sep" aria-hidden="true">·</span><span class="nds-scope-state">Blocked</span><span class="nds-scope-pct">71%</span></span><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down chev" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg></button></div><div class="nds-scopebar-right"><span>R</span></div></div>'

describe('ScopeBarReadiness.detail (2026-12-24): room for the words, and a card with the reason and one action', () => {
  const detail: ScopeBarDetail = { headline: '1 of 21 products cannot go out.', items: [{ id: 'p', title: 'SKU-7', text: 'Brand is empty. eBay Italy requires it.' }],
    notes: ['The other 20 have no blocking problem.'], action: { label: 'Show the row', onSelect: () => {} } }
  const sentence = '1 of 21 products blocked: Brand is required by eBay Italy'
  const rich: ScopeBarItem[] = [{ id: 'master', label: 'Shared product', readiness: { pct: null, state: 'absent', summary: 'Each channel has its own dot' } },
    { id: 'EBAY', label: 'eBay · IT', readiness: { pct: 100, state: 'blocked', summary: sentence, detail } }]

  it('without it the menu renders byte-for-byte as before', () => {
    expect(html({ ...fixture, variant: 'menu' })).toBe(MENU_GOLDEN)
  })
  it('with it the trigger says the whole sentence, has no native tooltip, and tells a screen reader the card\'s words', () => {
    const menu = html({ ...fixture, items: rich, active: 'EBAY', variant: 'menu' })
    expect(menu).toContain('class="nds-scope-menu has-detail"')
    expect(menu).toContain(`<span class="nds-scope-state">${sentence}</span>`)
    expect(menu).not.toContain(' title="')
    expect(menu).toContain('aria-description="1 of 21 products cannot go out. SKU-7: Brand is empty. eBay Italy requires it. The other 20 have no blocking problem."')
    // Closed: no card in the page until a pointer rests on the trigger or the keyboard reaches it.
    expect(menu).not.toContain('nds-scope-card')
  })
  it('the rows keep the sentence too; a row without a card keeps its tooltip', () => {
    const rows = scopeMenuOptions(rich)
    expect(rows.map(r => r.trailing)).toEqual(['Each channel has its own dot', sentence])
    expect(rows.map(r => r.title)).toEqual(['Shared product — Each channel has its own dot. Nothing has been set up for this scope yet', undefined])
  })
  it('the chips never draw it', () => {
    expect(html({ ...fixture, items: rich, active: 'EBAY' })).not.toContain('has-detail')
  })
  it('the keyboard reaches the card\'s action from the list and comes back; without an action the list keeps every key', () => {
    expect([scopeCardKey('ArrowRight', false, 'list', true), scopeCardKey('Tab', false, 'list', true)]).toEqual(['action', 'action'])
    expect(['ArrowDown', 'Enter', 'Escape'].map(key => scopeCardKey(key, false, 'list', true))).toEqual([null, null, null])
    expect([scopeCardKey('Tab', true, 'list', true), scopeCardKey('Tab', false, 'list', false), scopeCardKey('ArrowRight', false, 'list', false)]).toEqual([null, null, null])
    expect([scopeCardKey('ArrowLeft', false, 'card', true), scopeCardKey('Tab', true, 'card', true), scopeCardKey('Tab', false, 'card', true), scopeCardKey('Escape', false, 'card', true), scopeCardKey('Enter', false, 'card', true)])
      .toEqual(['row', 'row', 'leave', 'close', null])
  })
  it('the words of a card with a sentence only', () => {
    expect(scopeDetailText({ headline: 'Not listed on eBay Germany yet.' })).toBe('Not listed on eBay Germany yet.')
  })
})
