import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * gh-b-32 (glitch hunt 2026-12-07, S2's visual review, lane BASE's column rows): cells and heads ended in "…" while a neighbour
 * column stood half empty. Widths from the real words, measured in Inter (the page font; 13 px cells + 28 px of padding, 11.5 px
 * bold heads + 50 px for padding and the menu). No DOM here (environment node): the widths are pinned in the source.
 *   V01-P04 / V02-P02 rules: "nobody by role, ev…", "1 waiting · next 06/12/…", "30/10/2026, 08:…".
 *   V01-P08 connections: "Sending e-mail (Amazo…", "Quotes, purchase orders an…".   V01-P10 devices: "Look tablet - Sewing stati…".
 *   V01-P14 fields: "Soprannome de…", "rider_ni…", "People who ma…".   V01-P24 /me: "You are / here" on two lines.
 *   V02-P03 approvals: the head "Change …", "Since 14/11/2026, 16:0(".
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The minWidth of each column def (one line, or `colId` and `minWidth` within the next lines) in `text`. */
const minWidths = (text: string): Record<string, number> =>
  Object.fromEntries([...text.matchAll(/colId: '([A-Za-z0-9]+)'[\s\S]{0,260}?minWidth: (\d+)/g)].map((match) => [match[1], Number(match[2])]))
/** The table's card at 1440 px: 1,312 px between its outer borders, less its two 1 px borders and the 43 px tick column. */
const ROOM_1440 = 1312 - 2 - 43

describe('gh-b-32 — columns as wide as their words', () => {
  it('rules: the short columns wrap their words in the tall row; Last fired holds a whole date and time', () => {
    const rules = source('./_shared/rules/view/RulesList.tsx')
    expect(rules).toContain('const WRAP = { wrapText: true, autoHeight: true } as const')
    for (const column of ['goesTo', 'cooldown']) expect(rules).toMatch(new RegExp(`colId: '${column}'[^\\n]*\\.\\.\\.WRAP`))
    expect(rules).toMatch(/colId: 'timers',[\s\S]{0,120}\.\.\.WRAP/)
    expect(minWidths(rules).lastFired).toBeGreaterThanOrEqual(112 + 28 + 8)
  })

  it('connections: the service name whole, what it is for on two lines, and every column still inside the card', () => {
    const view = source('./admin/connections/view/ConnectionsView.tsx')
    const widths = minWidths(view.slice(view.indexOf("colId: 'service'"), view.indexOf('actionsColumn<ServiceRow>(')))
    expect(widths.service).toBeGreaterThanOrEqual(189 + 28)
    expect(view).toContain('<span className="fw-adm-clamp2">{value}</span>')
    expect(source('./admin/shared/admin.css')).toMatch(/\.fw-adm-clamp2 \{[^}]*-webkit-line-clamp: 2;/)
    expect(Object.values(widths).reduce((sum, width) => sum + width, 0)).toBeLessThanOrEqual(ROOM_1440)
  })

  it('devices: a station tablet’s whole name', () => {
    const columns = source('./admin/devices/view/columns.tsx')
    expect(minWidths(columns.slice(columns.indexOf('export function deviceColumns'), columns.indexOf('export function printerColumns'))).name).toBeGreaterThanOrEqual(184 + 28)
  })

  it('fields: the key whole, the labels and Visible to on two lines', () => {
    const view = source('./admin/fields/view/FieldsView.tsx')
    expect(minWidths(view).code).toBeGreaterThanOrEqual(110 + 28)
    expect(view.match(/fw-flds-words two/g)?.length).toBe(3)
    expect(source('./admin/fields/fields.css')).toMatch(/\.fw-flds-words\.two \{[^}]*-webkit-line-clamp: 2;/)
  })

  it('/me sessions: "You are here" on one line', () => {
    const widths = source('./me/sessions/view/MySessionsCard.tsx').match(/widths=\{\[([^\]]+)\]\}/)![1]!.split(',').map((width) => Number.parseFloat(width.replace(/['%\s]/g, '')))
    expect(widths.reduce((sum, width) => sum + width, 0)).toBe(100)
    // 72 px (Inter 12 px) + 16 px of padding in the 615 px table at 1440.
    expect((widths[3]! / 100) * 615).toBeGreaterThanOrEqual(72 + 16)
  })

  it('approvals: the head "Change size" whole, the waiting time whole', () => {
    const widths = minWidths(source('./home/approvals/view/InboxView.tsx'))
    expect(widths.size).toBeGreaterThanOrEqual(70 + 50)
    expect(widths.waiting).toBeGreaterThanOrEqual(147 + 28)
  })
})
