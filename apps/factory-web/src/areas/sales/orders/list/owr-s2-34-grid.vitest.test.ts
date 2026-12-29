import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { orderRowSchema, type OrderRow } from '../api'
import { deptNowOf, deptStepsOf, urgencyFlagOf } from './sheet/parts'

/**
 * owr-s2-34 (look round 5, C-O10a: the customer's Work tab as the design — prototype rec.js ordersGrid; the sheet's half): the
 * design's grid on a host that asks for it (`preset.design`) — "Picture · order" (the 30 px picture and the number in one line),
 * Where it is in ONE line (the department chip or the state, On hold, the department bar), Urgency (Late, else Restricted, else
 * "—"), New messages as a blue flag ("2 new"); and the design bar ("Orders · 4 orders … Most urgent first", the tools behind the
 * page's More actions menu, "4 rows" in the foot). Made-up orders only.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const SHEET_NS = 'orders-sheet'

describe('owr-s2-34 the order row reads the API\'s two additive fields', () => {
  it('`restricted` and `departments` parse; an older answer without them still parses', () => {
    const shape = orderRowSchema.shape
    expect(shape.restricted.safeParse(true).success).toBe(true)
    expect(shape.restricted.safeParse(undefined).success).toBe(true)
    expect(shape.departments.safeParse([{ no: 3, state: 'NOW' }, { no: 4, state: 'TO_COME' }]).success).toBe(true)
    expect(shape.departments.safeParse(null).success).toBe(true)
    expect(shape.departments.safeParse(undefined).success).toBe(true)
    expect(shape.departments.safeParse([{ no: 3, state: 'LATER' }]).success).toBe(false)
  })
})

describe('owr-s2-34 Urgency: Late, else Restricted, else nothing (prototype ui.js lateFlag, rec.js ordersGrid)', () => {
  const row = (over: Partial<OrderRow>): Pick<OrderRow, 'daysLate' | 'late' | 'restricted'> => ({ daysLate: null, restricted: false, ...over })
  it('late wins over restricted; restricted alone; neither: null (the cell then says "—")', () => {
    expect(urgencyFlagOf(row({ daysLate: 3, restricted: true }))).toBe('late')
    expect(urgencyFlagOf(row({ daysLate: 1 }))).toBe('late')
    // The day is not over, and the floor says it will not make it: late too.
    expect(urgencyFlagOf(row({ daysLate: 0, late: { why: 'FLOOR_SAYS', days: 2 } }))).toBe('late')
    expect(urgencyFlagOf(row({ daysLate: 0, late: null }))).toBeNull()
    expect(urgencyFlagOf(row({ restricted: true }))).toBe('restricted')
    expect(urgencyFlagOf(row({ daysLate: 0, restricted: false }))).toBeNull()
    expect(urgencyFlagOf(row({ daysLate: null }))).toBeNull()
    expect(urgencyFlagOf({ daysLate: null } as Pick<OrderRow, 'daysLate' | 'restricted'>)).toBeNull() // an older answer: no flag
  })
})

describe('owr-s2-34 Where it is in one line: the department now and the bar, only for an order in production (prototype lifeChip0, deptBar)', () => {
  const steps = [
    { no: 1, state: 'DONE' as const },
    { no: 3, state: 'NOW' as const },
    { no: 7, state: 'TO_COME' as const },
  ]
  it('in production: the bar in the orders sheet\'s words and the department now', () => {
    expect(deptStepsOf({ status: 'IN_PRODUCTION', departments: steps })).toEqual([
      { no: 1, state: 'done' },
      { no: 3, state: 'now' },
      { no: 7, state: 'later' },
    ])
    expect(deptNowOf({ status: 'IN_PRODUCTION', departments: steps })).toBe(3)
  })
  it('not in production, or no bar read: no bar and no department chip (the state chip says where it is)', () => {
    for (const status of ['CONFIRMED', 'READY', 'SHIPPED', 'DELIVERED', 'PENDING_APPROVAL', 'CANCELLED'] as const) {
      expect(deptStepsOf({ status, departments: steps }), status).toEqual([])
      expect(deptNowOf({ status, departments: steps }), status).toBeNull()
    }
    expect(deptStepsOf({ status: 'IN_PRODUCTION', departments: null })).toEqual([])
    expect(deptStepsOf({ status: 'IN_PRODUCTION' } as Pick<OrderRow, 'status' | 'departments'>)).toEqual([])
    expect(deptNowOf({ status: 'IN_PRODUCTION', departments: [{ no: 2, state: 'DONE' }] })).toBeNull()
  })
  it('the cell: the line face draws the chip, On hold and the bar — no health chip, no other chip 3, no pieces line (it stays the tooltip)', () => {
    const parts = read('./sheet/parts.tsx')
    // owr-s2-39b step 3 (pin moved): the phone qcard draws the same ONE line without the department bar (`dots={!qcard}`).
    expect(parts).toContain("if ((line || qcard) && !half) return <WhereLine row={row} t={t} s={s} first={first} title={piecesText} prefix={prefix} doorHref={doorHref} now={now} dots={!qcard} />")
    const line = parts.slice(parts.indexOf('function WhereLine('), parts.indexOf('export function urgencyFlagOf('))
    expect(line).toContain('<DeptChip dept={dept} />')
    expect(line).toContain("{held && <StopChipPart chip={{ kind: 'held' }}")
    expect(line).toContain('{dots && steps.length > 0 && <DeptDots steps={steps} />}') // owr-s2-39b: the bar on every face but the phone qcard
    expect(line).toContain('title={title || undefined}')
    expect(line).not.toMatch(/HealthPill|fw-sheet-wi-pcs|stopChipOf/)
    const css = read('../../../../lib/order-cells/order-cells.css')
    expect(css).toMatch(/\.fw-sheet-wi\.is-line \{\s*gap: var\(--nds-space-6\) var\(--nds-space-8\);/)
    expect(css).toMatch(/\.fw-sheet-wi\.is-line > \.fw-osh-dots \{\s*width: 96px;/)
  })
})

describe('owr-s2-34 the sheet draws the design\'s grid only for a host that asks (preset.design), and the design bar', () => {
  const view = read('./view/OrdersListView.tsx')
  it('Number becomes "Picture · order" (the 30 px picture and the number\'s door in one line, no PO line); Sales › Orders keeps its Number', () => {
    expect(view).toContain("headerName: design ? s('design.col.pictureOrder') : t('col.number'), field: 'number', minWidth: 128, flex: 1, cellRenderer: design ? PictureOrderCell : NumberCell")
    const cell = view.slice(view.indexOf('const PictureOrderCell = '), view.indexOf('const UrgencyColumn = '))
    expect(cell).toContain('size="log"')
    expect(cell).toContain('{numberDoor(data)}')
    expect(cell).not.toContain('customerRef')
  })
  it('Where it is draws its ONE line, New messages its flag, Urgency is an opt-in column (Customise) with its file value', () => {
    expect(view).toContain('line={design /* owr-s2-34: the design\'s ONE line */}')
    expect(view).toContain('cellRenderer: design ? NewMessagesFlagCell /* owr-s2-34 */ : NewMessagesCell')
    expect(view).toContain("later({ colId: 'urgency', headerName: s('design.col.urgency')")
    expect(view).toContain("valueGetter: ({ data }: { data?: OrderRow }) => (data ? (urgencyFlagOf(data) ?? '') : '')")
    expect(view).toContain("urgency: { role: 'hidden' as const }")
  })
  it('the design bar: "<title> · N orders", the order in words at its right, the tools only while open, "N rows" in the foot', () => {
    // owr-s2-42 item 8 (pin moved): + the order in words on a phone's card head (the table's bar keeps it in `right`).
    expect(view).toContain('<DesignBarCount title={designBar.title} count={countWords(items.length, count, !!model.list.more, model.countOf, t, s)} sort={designBar && phone && !designBar.tools ? sortWords : undefined')
    expect(view).toContain('search={toolsOn ? searchField : undefined}')
    expect(view).toContain("right: designBar.tools ? undefined : <span className=\"fw-so-dbar-sort\">{sortWords}</span>, toolsShown: designBar.tools")
    expect(view).toContain("foot: s('design.rows', { count: items.length })")
    expect(view).toContain('const toolsOn = !designBar || designBar.tools')
    expect(view).toContain('...(designBar ? { under: true, exportPlain: true } : {}),') // the bar stays above the strip, "Export" plain
  })
  it('the flags: the office cards\' flag look in a DS group tone, never a raw colour; the New messages flag is a door with a focus ring', () => {
    const parts = read('./sheet/parts.tsx')
    expect(parts).toContain("className={`fw-oc-flag ${departmentToneClass('red')}`}")
    expect(parts).toContain("const look = `fw-oc-flag fw-sheet-flagbtn ${departmentToneClass('blue')}`")
    expect(parts).toContain('onClick={(event) => dockClick(event, href, onOpen)}')
    const css = read('./sheet/chips.css')
    expect(css).toMatch(/\.fw-sheet-flagbtn:focus-visible \{\s*outline: 2px solid var\(--nds-primary\);/)
    const block = css.slice(css.indexOf('owr-s2-34'))
    expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i)
  })
  it('every new word in en AND it (the design block of the sheet\'s words); no "⋯" in a message value', () => {
    for (const locale of LOCALES) {
      for (const key of ['design.col.pictureOrder', 'design.col.urgency', 'design.col.urgencyHint', 'design.restricted', 'design.restrictedHint', 'design.rows_one', 'design.rows_other', 'office.chip.late', 'office.chip.new_one', 'office.chip.new_other', 'office.chip.newHint_one', 'office.chip.newHint_other']) {
        const value = CATALOGUE[locale][SHEET_NS]?.[key]
        expect(value, `${locale} ${key}`).toBeTruthy()
        expect(String(value)).not.toContain('⋯')
      }
    }
    expect(CATALOGUE.en[SHEET_NS]?.['design.col.pictureOrder']).toBe('Picture · order')
    expect(CATALOGUE.en[SHEET_NS]?.['design.col.urgency']).toBe('Urgency')
  })
})
