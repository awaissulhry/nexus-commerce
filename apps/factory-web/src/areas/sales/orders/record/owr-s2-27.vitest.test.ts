import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { order } from '../_demo/fixtures'
import { abilitiesOf } from '../model'
import { rolePermissions } from '../../../../shell/design-data'
import { actsCanOf } from '../../../../lib/production/work-order-acts/model'
import { WORK, workActsRead } from './overview/fixtures'
import { holdHeadOf, holdOrderMoveOf, whereMovesOf } from './overview/where'
import { ADD_TERM, addDoorOf, withoutAddTerm } from './lines-add-door'
import { filesAnswerOfDesign } from './files-answer'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { flowWordsFor, ORDER_FLOW_NS } from './flow-words'

/**
 * owr-s2-27 — look round 3 on the office order page (LF2/look/S2.md "Real-side round 3" Batch B + F) and S4's `?tab=lines&add=1` door.
 * Written by the builder; run by the lead rule (heavy.sh), never during the build (Owner rule).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// ---- step 1: "Put on hold…" (M-46; prototype rec.js:461 `run && started`, mayRunProd = the owner) ----------------------------------
describe('owr-s2-27 step 1: Production › Problems & holds — "Put on hold…" only for who holds work, never a pale door', () => {
  const MANAGE = { manage: true, release: true, hold: true }
  const owner = actsCanOf(rolePermissions('owner'))
  const sales = actsCanOf(rolePermissions('sales'))
  const empty = { ...WORK, workOrders: [], mtm: [], workOrdersLeftOut: 0 }

  it('the reader\'s right: workorders.hold — the owner, the production manager and the planner; never Sales', () => {
    expect(abilitiesOf(rolePermissions('owner')).holdWork).toBe(true)
    expect(abilitiesOf(rolePermissions('production_manager')).holdWork).toBe(true)
    expect(abilitiesOf(rolePermissions('planner')).holdWork).toBe(true)
    expect(abilitiesOf(rolePermissions('sales')).holdWork).toBe(false)
    expect(abilitiesOf(['workorders.view']).holdWork).toBe(false)
  })

  it('Sales sees no hold at all (the design draws none): not on an order with no work order, not on one with work', () => {
    const can = abilitiesOf(rolePermissions('sales'))
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), empty, sales), can.holdWork)).toBeNull()
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), workActsRead(MANAGE).work, sales), can.holdWork)).toBeNull()
    // Overview's moves row follows the same right.
    const moves = whereMovesOf(order('IN_PRODUCTION'), { can, readOnly: false, elsewhere: null, work: empty, acts: sales })
    expect(moves?.shown.map((move) => move.id) ?? []).not.toContain('hold')
  })

  it('the owner: pressable on the plan (the ONE Hold dialog opens on its work orders), never pale with nothing behind it', () => {
    const can = abilitiesOf(rolePermissions('owner'))
    const live = holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), workActsRead(MANAGE).work, owner), can.holdWork)!
    expect(live.held).toBeNull()
    expect(live.hold!.plan.ids.length).toBeGreaterThan(0)
    // The look copy's SEED-SO-W39-02 (in production, no work order made): nothing to hold yet → not drawn (was a pale door, aria-disabled).
    expect(holdOrderMoveOf(order('IN_PRODUCTION'), empty, owner)!.hold!.plan.held!.code).toBe('NONE_YET')
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), empty, owner), can.holdWork)).toBeNull()
    expect(holdHeadOf(holdOrderMoveOf(order('CONFIRMED'), empty, owner), can.holdWork)).toBeNull()
    // Every open one on hold already: the hold strip's own Lift… is the door.
    const held = workActsRead(MANAGE).work!
    const allHeld = { ...held, workOrders: held.workOrders.filter((entry) => !entry.sharedWithOtherCustomers).map((entry) => ({ ...entry, held: true, status: 'ON_HOLD' })), workOrdersLeftOut: 0 }
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), allHeld, owner), can.holdWork)).toBeNull()
    // Still reading: held with its words for that moment only; made-to-measure units only: said where each is held.
    expect(holdHeadOf(holdOrderMoveOf(order('IN_PRODUCTION'), undefined, owner), can.holdWork)!.held).toEqual({ key: 'where.hold.reading' })
    expect(holdHeadOf(holdOrderMoveOf(order('CONFIRMED'), { ...empty, mtm: WORK.mtm }, owner), can.holdWork)!.held).toEqual({ key: 'where.hold.onlyUnits' })
    // Before the work (sent, a draft): nothing at all.
    expect(holdHeadOf(holdOrderMoveOf(order('PENDING_APPROVAL'), workActsRead(MANAGE).work, owner), can.holdWork)).toBeNull()
  })

  it('the section draws the head door through holdHeadOf with the page\'s right; the window stays the ONE Hold dialog (mounted once)', () => {
    const section = read('./view/production/ProblemsSection.tsx')
    expect(section).toContain('holdHeadOf(holdOrderMoveOf(order, read ? (read.work ?? null) : undefined, model.workOrderActs?.can ?? null), model.can.holdWork)')
    expect(section).toContain('actions?.workOrderActs?.onHoldOrder?.({ number: order.number, plan: holdMove.hold.plan, units: holdMove.hold.units })')
    expect(read('./view/OrderRecordView.tsx')).toContain('{model.workOrderActs && <WorkOrderActsDialogs model={model.workOrderActs} actions={actions?.workOrderActs} />}')
    expect(read('./overview/where.ts')).toContain('const hold = input.can.holdWork ? holdOrderMoveOf(order, input.work, input.acts ?? null) : null')
  })
})

// ---- step 2: S4's door `?tab=lines&add=1` (shared-asks 21:09; prototype sheet.js:127 sheetAddLine) ------------------------------------
describe('owr-s2-27 step 2: ?tab=lines&add=1 opens the first empty row once, only where a line may be added, then drops add=1', () => {
  const owner = abilitiesOf(rolePermissions('owner'))
  const readOnly = abilitiesOf(rolePermissions('read_only'))
  const open = order('CONFIRMED', { dailyActions: [] })

  it('the query name stays exactly add=1 with tab=lines', () => {
    expect(ADD_TERM).toBe('add')
    expect(addDoorOf({ tab: 'lines', add: '1' }, open, owner)).toBe('open')
  })

  it('opens only while the order may still change and the person may add lines; else the tab only (drop: no window, no error)', () => {
    expect(addDoorOf({ tab: 'lines', add: '1' }, order('CONFIRMED', { dailyActions: [] }), owner)).toBe('open')
    // Session 2 PR 4: the empty rows stand while the order may change (amendHeld) — printed or in production too.
    expect(addDoorOf({ tab: 'lines', add: '1' }, order('CONFIRMED', { dailyActions: [], chain: { ...order('CONFIRMED').chain, printedAt: '2026-11-20T09:00:00.000Z' } }), owner)).toBe('open')
    expect(addDoorOf({ tab: 'lines', add: '1' }, order('IN_PRODUCTION', { dailyActions: [] }), owner)).toBe('open')
    for (const status of ['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'] as const) expect(addDoorOf({ tab: 'lines', add: '1' }, order(status, { dailyActions: [] }), owner), status).toBe('drop')
    expect(addDoorOf({ tab: 'lines', add: '1' }, open, readOnly)).toBe('drop')
    // The daily rule holds the change (the order's own state): the tab only.
    expect(addDoorOf({ tab: 'lines', add: '1' }, order('CONFIRMED', { dailyActions: [{ action: 'amend', allowed: false }] as never }), owner)).toBe('drop')
    // Another tab or another value: dropped, never opened.
    expect(addDoorOf({ tab: 'overview', add: '1' }, open, owner)).toBe('drop')
    expect(addDoorOf({ tab: 'lines', add: 'yes' }, open, owner)).toBe('drop')
  })

  it('nothing asked: nothing; the order not read yet: decided once it is', () => {
    expect(addDoorOf({ tab: 'lines', add: null }, open, owner)).toBeNull()
    expect(addDoorOf({ tab: 'lines', add: '1' }, null, owner)).toBeNull()
  })

  it('the address loses add=1 only (every other term and the hash kept)', () => {
    expect(withoutAddTerm('/w/c1/sales/orders/o1?tab=lines&add=1')).toBe('/w/c1/sales/orders/o1?tab=lines')
    expect(withoutAddTerm('/w/c1/sales/orders/o1?add=1&tab=lines&thread=open#lines')).toBe('/w/c1/sales/orders/o1?tab=lines&thread=open#lines')
    expect(withoutAddTerm('http://localhost:3400/w/c1/sales/orders/o1?tab=lines&add=1')).toBe('/w/c1/sales/orders/o1?tab=lines')
  })

  it('the page: once (a ref), the Lines tab\'s own first empty row, the address replaced (no history entry)', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toContain('const addAsked = params?.get(ADD_TERM) ?? null')
    expect(page).toContain('if (addDone.current) return')
    expect(page).toContain("if (door === 'open') openAddLine?.()")
    expect(page).toContain('router.replace(withoutAddTerm(window.location.href), { scroll: false })')
    expect(page).not.toMatch(/router\.push\(withoutAddTerm/)
    expect(page).toContain('const openAddLine = officeLines.actions.onNewLine')
  })
})

// ---- step 3: Changes (M-48; prototype rec.js waitingGroups, changesTab) ------------------------------------------------------------------
describe('owr-s2-27 step 3: Changes as the design — no "Manage in the thread…" in a group head, no gate notice above Waiting', () => {
  it('the Waiting group head on the real page is its words and count only (the design\'s `.fg-h`); the older face keeps the link', () => {
    const view = read('./changes/view/WaitingSection.tsx')
    expect(view).toContain('{model.can.askCustomer && frame?.openDoor && !model.flow ? (')
    // ONE plain door per row stays (Answer… for a customer's ask, as the design's waitingOf `['modal', 'asks|…', 'Answer…']`).
    expect(view).toContain('{item.mine && request && <AnswerDoor request={request} model={model} plain={!!model.flow} />}')
  })
  it('the compliance gate notice: on the real page only on Overview (Production lists the same gates as rows); every tab on the older face', () => {
    const page = read('./view/OrderRecordView.tsx')
    expect(page).toContain("{!model.flow || model.tab === 'overview' ? <GateNotices model={model.links} prefix={model.prefix} /> : null}")
    expect(read('./view/production/ProblemsSection.tsx')).toContain('<GateRows model={model.links} prefix={model.prefix} />')
  })
})

// ---- step 4: Files (M-59; prototype files.js filesTab, dl.js fileRow) ----------------------------------------------------------------------
describe('owr-s2-27 step 4: the Files tab as the design — its answer line, its head, one low row per file', () => {
  const ask = (status: 'OPEN' | 'ARRIVED', lateDays = 0, words: string | null = 'The logo') => ({ status, lateDays, words }) as never

  it('the answer line: "<b>1 file.</b> No file is missing." emerald; waits yellow; to check blue; late red; none at all its own sentence', () => {
    expect(filesAnswerOfDesign({ total: 1, asks: [] })).toEqual({ tone: 'emerald', bold: [{ key: 'owr.files.count', params: { count: 1 } }], tail: { key: 'owr.files.complete' } })
    expect(filesAnswerOfDesign({ total: 7, asks: [ask('OPEN')] })).toEqual({ tone: 'yellow', bold: [{ key: 'owr.files.count', params: { count: 7 } }], tail: { key: 'owr.files.waits', params: { count: 1 } } })
    expect(filesAnswerOfDesign({ total: 7, asks: [ask('ARRIVED'), ask('OPEN')] }).tone).toBe('blue')
    expect(filesAnswerOfDesign({ total: 7, asks: [ask('ARRIVED'), ask('OPEN', 2)] })).toEqual({ tone: 'red', bold: [{ key: 'owr.files.check', params: { count: 1 } }, { key: 'owr.files.late', params: { count: 1 } }, { key: 'owr.files.count', params: { count: 7 } }], tail: { key: 'owr.files.waits', params: { count: 2 } } })
    expect(filesAnswerOfDesign({ total: 0, asks: [] })).toEqual({ tone: 'emerald', bold: [{ key: 'owr.files.none' }], tail: null })
    // A priced ask whose words this reader may not read is not counted (the same wall as the sections).
    expect(filesAnswerOfDesign({ total: 2, asks: [ask('OPEN', 0, null)] }).tail).toEqual({ key: 'owr.files.complete' })
  })

  it('the words exist in both languages and read as the design in English', () => {
    for (const locale of LOCALES) for (const key of ['none', 'check_one', 'check_other', 'late', 'count_one', 'count_other', 'waits_one', 'waits_other', 'complete']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[`owr.files.${key}`], `${locale} ${key}`).toBeTruthy()
    const f = flowWordsFor('en', 'office')
    expect(`${f('owr.files.count', { count: 7 })}.`).toBe('7 files.')
    expect(f('owr.files.waits', { count: 1 })).toBe('1 file still waits.')
    expect(f('owr.files.complete')).toBe('No file is missing.')
  })

  it('the head on the real page: the plain buttons (the picture, Download all, + Add a file…), no ⋯, no second answer while files exist', () => {
    const tab = read('./view/FilesTab.tsx')
    expect(tab).toContain("const plain = flow ? 'secondary' : 'quiet'")
    expect(tab).toContain('more={flow ? undefined : <LineMenuButton')
    expect(tab).toContain('answer={words.length > 0 && !(flow && answer && answer.count > 0) ?')
    expect(tab).toContain('more={marked ? undefined')
    expect(tab).toContain('const design = filesAnswerOfDesign(read, waits)') // owr-s2-f3 (row 34): the lines that still wait count too
  })

  // s3-files (owner round 12-17, N11 + N31 "Files like Gmail"; pin moved on purpose): the low row became a tile — the preview, the name,
  // ONE quiet line "from <who> · day · size", Download and the ⋯ at its end; no source chip (no groups, no "who can see").
  it('one tile per file: the preview, the name over ONE quiet line, then Download and the ⋯ at its end', () => {
    const view = read('../../../../lib/record-thread/files-view/view/FilesView.tsx')
    expect(view).toContain('<span className="fw-ft-meta">{meta}</span>')
    expect(view).toContain('<span className="fw-ft-acts">')
    expect(view).not.toContain("source.key !== 'order.source.order'")
    const css = read('../../../../lib/record-thread/files-view/view/files-tiles.css')
    expect(css).toContain('.fw-ft-tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));')
    expect(css).toContain('.fw-ft-meta { display: block; color: var(--nds-text-2); font-size: var(--nds-font-size-xs);')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgba?\(/)
  })
})

// ---- step 5: the Confirm window (S2-16 / M-2; prototype office.js:146-152) -----------------------------------------------------------------
describe('owr-s2-27 step 5: the Confirm window as the design — the promise note and the open details', () => {
  it('the note: its first sentence bold, then "…on the order: Production › “Change the promise…”." (no "tab"), a plain box', () => {
    const f = flowWordsFor('en', 'office')
    expect(f('owr.confirm.promiseNoteHead')).toBe('You promise this day. The customer sees it.')
    expect(f('owr.confirm.promiseNote')).toBe('The field holds the factory’s usual day. Change it here now, or later on the order: Production › “Change the promise…”.')
    for (const locale of LOCALES) for (const key of ['owr.confirm.promiseNoteHead', 'owr.confirm.promiseNote']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
    expect(String(CATALOGUE.it[ORDER_FLOW_NS]?.['owr.confirm.promiseNote'])).not.toContain('scheda')
    const view = read('../draft/view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('<Banner className="fw-od-promise" tone="info"')
    // owr-s2-30 (look round 5, the pin moved): no rule at all — the 1 px border all round is transparent (prototype base.css:203).
    expect(read('../../../../lib/order-draft/order-draft.css')).toContain('.fw-od-dialog .fw-od-promise.nds-banner {\n  border-width: 1px;\n  border-color: transparent;\n}')
  })
  it('an open detail is one semibold line (the name and what is open)', () => {
    const view = read('../draft/view/ConfirmOrderWindowView.tsx')
    // owr-s2-ov2a (pin moved): the same line, whatever its indentation (the window's body is wrapped once more).
    expect(view).toMatch(/<strong>\s*\{entry\.label\}\s*\{entry\.what \? `: \$\{entry\.what\}` : ''\}\s*<\/strong>/)
  })
})

// ---- step 6: Production › Dates & plan and Lines › Totals (S2-14, S2-13; prototype rec.js:453, linesTab Totals) ---------------------------
describe('owr-s2-27 step 6: "Promised d since dd/mm. Never moved." and the Totals two by two', () => {
  it('Dates & plan says since when the promise stands while it never moved (the order\'s own promise history)', () => {
    const section = read('./view/production/DatesSection.tsx')
    // owr-buildc-f5f6s (walk W15, pin moved): the SET row, else the order's confirm time (production/history.ts promiseSinceOf).
    expect(section).toContain('const setAt = keys.promised ? promiseSinceOf(order, keys.promised.moves) : null')
    expect(section).toContain("{setAt ? ` ${f('owr.dates.since', { date: formatDayTime(setAt, { locale }).slice(0, 5) })}` : ''}.")
    const f = flowWordsFor('en', 'office')
    expect(`${f('owr.dates.promised')} 22/12/2026 ${f('owr.dates.since', { date: '26/11' })}. ${f('owr.dates.never')}`).toBe('Promised 22/12/2026 since 26/11. Never moved.')
    for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['owr.dates.since'], locale).toBeTruthy()
  })
  it('the Lines tab\'s Totals: PIECES | LINES / CHARGES | TOTAL at every width', () => {
    expect(read('./view/lines/LinesMoney.tsx')).toContain('<dl className="fw-flow-kv fw-lt-tot2">')
    expect(read('./view/lines/lines.css')).toContain('.fw-flow-kv.fw-lt-tot2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }')
  })
})

// ---- step 7: the tab counts that need you, toned (r3b; prototype rec.js:54 orderTabsOf, :22 recTabs) -------------------------------------
describe('owr-s2-27 step 7: on the real page a tab count that needs you is a chip of the design\'s tone (the customer tabs\' NeedTabLabel)', () => {
  const view = read('./view/OrderRecordView.tsx')
  it('one part for both pages: the customer tabs\' NeedTabLabel; only on the real page (the flow\'s reads), the older face keeps its dots', () => {
    expect(view).toContain("import { NeedTabLabel, type TabNeedTone } from '../../../customers/record/view/CustomerBandParts'")
    expect(view).toContain('if (!model.flow) return null')
    expect(view).toContain('return need ? { ...item, label: <NeedTabLabel label={t(`tab.${item.id}`)} count={need.count} tone={need.tone} tip={need.tip} />, count: null } : item')
  })
  it('the tones: Overview red dot (late or at risk), Changes yellow (your turn), Files red / yellow, Production red (the floor asks), Money yellow', () => {
    expect(view).toContain("if (tab === 'overview' && attention) return { tone: 'red', tip: t('tab.attention'), count: null }")
    expect(view).toContain("if (tab === 'changes' && changesDot) return { tone: 'yellow', tip: t('badge.yourTurn'), count }")
    expect(view).toContain("return { tone: fileTone === 'red' ? 'red' : 'yellow', tip: f('owr.tabNeed.files'), count }")
    expect(view).toContain("if (tab === 'production' && floorAsks > 0) return { tone: 'red', tip: f('owr.tabNeed.floor'), count }")
    expect(view).toContain("if (tab === 'money' && paidNotices > 0) return { tone: 'yellow', tip: f('owr.tabNeed.paid'), count: paidNotices }")
    for (const locale of LOCALES) for (const key of ['files', 'floor', 'paid']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[`owr.tabNeed.${key}`], `${locale} ${key}`).toBeTruthy()
  })
})

// ---- owr-s2-34 (look round 5 r3b: "Money shows a grey 1 on SEED-SO-0001 / W39-02 · design a Money count only for 'the customer says it paid'
// (yellow, rec.js:59)"; pins of step 7 kept, the money ones moved to the new truth) ----
describe('owr-s2-34: on the real page Money counts ONLY the customer\'s open "I paid" notices, as the design (prototype rec.js:59 orderTabsOf)', () => {
  const view = read('./view/OrderRecordView.tsx')
  it('the yellow need chip with the open notices (the ONE rule openNoticesOf, the order\'s own notices read); no deposit dot, no grey count', () => {
    expect(view).toContain('const paidNotices = openNoticesOf(model.flow?.notices.rows)')
    expect(view).toContain("if (tab === 'money' && paidNotices > 0) return { tone: 'yellow', tip: f('owr.tabNeed.paid'), count: paidNotices }")
    expect(view).not.toContain("if (tab === 'money' && depositWaits) return { tone: 'yellow', tip: t('tab.depositOpen'), count: null }")
    expect(view).toContain(".map((item) => (model.flow && item.id === 'money' ? { ...item, count: null } : item))")
    // the order of the chain: the zero rule, then Money's own rule, then the need chip (which brings its own count)
    const zero = view.indexOf("count: zeroHidden(model.flow ? 'flow' : null, item.count ?? null)")
    const money = view.indexOf("model.flow && item.id === 'money' ? { ...item, count: null } : item")
    const need = view.indexOf('const need = needOf(item.id as RecordTab, item.count ?? null)')
    expect(zero).toBeGreaterThan(0)
    expect(money).toBeGreaterThan(zero)
    expect(need).toBeGreaterThan(money)
    // the older face (a design case without the flow's reads) keeps its own dot
    expect(view).toContain(") : tab === 'money' && depositWaits ? (")
    // the same rule as the customer page's Money count (the board's open "I paid" notices): state OPEN
    expect(read('./band/model.ts')).toContain("export const openNoticesOf = (rows: readonly { readonly state: string }[] | null | undefined): number => (rows ?? []).filter((row) => row.state === 'OPEN').length")
  })
})
