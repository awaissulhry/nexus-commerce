import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { promiseProblems } from '../model'
import { PROMISE_SAME_DAY } from './view/Dialogs'

/**
 * owr-s4-f7c (the lead's items after the last F9 / F7 walk, 2026-12-05; look/S4.md "Seen, not S4's rows"):
 *  3 the promise window with the same day closes, as P's promiseSet (no "It is the promise already");
 *  4 each act of the lines keeps a door: the band's ⋯, each row's menu, and above the grid for who plans the work and changes no line.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('3: the promise window with the same day closes, as P (rec.js promiseSet `to === o.promised`)', () => {
  it('the same day is promiseProblems\' "same" word', () => {
    expect(promiseProblems({ date: '2026-12-25', reasonCode: null, today: '2026-12-05', current: '2026-12-25', lineIds: [], allLines: true, pastWarns: true }).date).toBe(PROMISE_SAME_DAY)
  })
  it('the press closes the window before any other check; the date never says "It is the promise already" on the design face', () => {
    const dialogs = read('./view/Dialogs.tsx')
    const go = dialogs.slice(dialogs.indexOf('const flowGo = () => {'), dialogs.indexOf('const oddDay ='))
    expect(go.indexOf('if (sameDay && !problems.lines && !problems.reasonCode) return actions?.onDialog?.(null)')).toBeGreaterThan(-1)
    expect(go.indexOf('return actions?.onDialog?.(null)')).toBeLessThan(go.indexOf('if (firstProblem) return setTried(true)'))
    expect(dialogs).toContain('error={touched && problems.date && !sameDay /* owr-s4-f7c: P never says it */ ? t(problems.date) : undefined}')
  })
})

describe('4: each act of the lines keeps a door', () => {
  it('the doors: Close lines… and Reopen… in the band\'s ⋯ (the Overview\'s More ▾) and each line\'s ⋯; Make work orders… in each line\'s ⋯ and the band\'s ⋯', () => {
    const view = read('./view/OrderRecordView.tsx')
    expect(view).toContain("{ id: 'closeLines', label: t('action.closeLines'), disabled: !!closeLinesWait")
    expect(view).toContain("[{ id: 'reopenLines', label: t('action.reopenLines'), disabled: !!reopenWait")
    expect(view).toContain("...(makeInMenu(order, linesNotInProduction(order)) ? [{ id: 'make', label: t('bandMenu.makeWorkOrders')")
    const menu = read('./view/LineMenu.tsx')
    expect(menu).toContain("return actions?.onDialog?.({ kind: 'closeLines', lineIds: move.lineIds })")
    expect(menu).toContain("return actions?.onDialog?.({ kind: 'reopenLines', lineIds: move.lineIds })")
    expect(menu).toContain('return actions?.makeWorkOrders?.onOpenLine?.(move.lineId)')
    // owr-s4-f7c-more (the lead's pick A, 2026-12-05): the planner (workorders.manage, not orders.manage) has no other door on a confirmed order.
    expect(read('./view/LinesTab.tsx')).toContain(') : !can.manage && can.makeWorkOrders && MAKE_STATUSES.includes(order.status) ? (')
  })
})
