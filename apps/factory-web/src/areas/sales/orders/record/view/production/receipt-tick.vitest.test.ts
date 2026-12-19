import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * ds-controls 2026-12-19 (PR-C; H-B (b); the Owner: "not aligning with the Nexus design system … make sure it is all fixed") — the receipt
 * dialog's rules for its quantity and lot fields were written on a bare `input`, so they also reached each line's DS Checkbox (same
 * weight as `.nds-check input`, loaded later): on a phone the tick became a 15 px bar as wide as its words. They now name the DS
 * field's input only (`.nds-field > input`); the tick is the DS's. CSS pins (no browser here).
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const css = read('./receipt.css').replace(/\/\*[\s\S]*?\*\//g, '')

describe('the receipt dialog — the line tick stays the DS Checkbox', () => {
  it('no rule on a bare input: the width rules name the DS field\'s input, on a desktop and a phone', () => {
    expect(css).not.toMatch(/\.fw-pt-rc input\b/)
    expect(css).toContain('.fw-pt-rc .nds-field > input { min-width: 0; max-width: 12rem; }')
    const phone = css.slice(css.indexOf('@media (max-width: 639px)'))
    expect(phone).toContain('.fw-pt-rc .nds-field > input { max-width: none; width: 100%; }')
    expect(css).not.toMatch(/(checkbox|nds-check)[^{]*\{/)
  })

  it('each line\'s tick is the DS Checkbox; its quantity and lot are DS Inputs (the fields those rules size)', () => {
    const view = read('./ReceiptDialog.tsx')
    expect(view).toContain('<Checkbox checked={line.take}')
    expect(view.match(/<Input /g)?.length).toBeGreaterThanOrEqual(3)
    expect(view).not.toMatch(/<input\b/)
  })
})
