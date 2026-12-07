import { describe, expect, it } from 'vitest'
import { FINISHED } from './demo/fixtures'
import { dailyCan, finishHeld, finishRows, reportHeld } from './model'

/**
 * gh-s4 (glitch hunt WO-3, WO-6): "Report finished" was offered where the route refuses it — a RELEASED work order (it takes
 * garments from a work order in progress only), a COMPLETED one on quality hold, a size with no SKU yet — and the refusal came back
 * as "Someone changed it meanwhile" or "check the values". The dialog also picked the first finished-goods place by itself when the
 * site has several. Now each waits with the true reason, and the place is the person's choice.
 */

const can = dailyCan(['production.finish'])
const inProgress = { status: 'IN_PROGRESS', kind: 'SIZE_GRID' } as const

describe('gh-s4 — Report finished says why it waits', () => {
  it('a RELEASED work order waits until it is in progress', () => {
    expect(finishHeld({ status: 'RELEASED', kind: 'SIZE_GRID' }, FINISHED, can)).toEqual({ key: 'held.notStarted' })
    expect(finishHeld(inProgress, FINISHED, can)).toBeNull()
  })

  it('what else the route refuses it for is said in its own words (a quality hold on a COMPLETED work order)', () => {
    const why = 'Work order WO-DEMO-1 is on quality hold (QH-1): its garments go into finished goods once the hold is released.'
    expect(finishHeld({ status: 'COMPLETED', kind: 'SIZE_GRID' }, { ...FINISHED, status: 'COMPLETED', blockers: [why], reportable: false }, can)).toEqual({ key: 'held.notReportable', params: { why } })
  })

  it('a size with no SKU yet asks none by default, and asked anyway it waits with what to do', () => {
    const cells = FINISHED.cells.map((cell, index) => (index === 0 ? { ...cell, sku: null, canReport: 2 } : cell))
    const finished = { ...FINISHED, cells }
    const rows = finishRows(finished, {})
    expect(rows[0]!.asked).toBe(0)
    const first = cells[0]!
    const typed = finishRows(finished, { [first.cellId]: 1 })
    expect(reportHeld(typed, FINISHED.places[0]!.id, false)).toEqual({ key: 'finish.held.noSku', params: { cell: `${first.colourwayCode} ${first.size}` } })
  })
})

describe('gh-s4 — the finished-goods place is chosen, never guessed', () => {
  it('without a place the dialog waits (a site with several places and no default)', () => {
    const rows = finishRows(FINISHED, {})
    expect(FINISHED.places.length).toBeGreaterThan(1)
    expect(reportHeld(rows, null, false)).toEqual({ key: 'finish.held.place' })
  })
})
