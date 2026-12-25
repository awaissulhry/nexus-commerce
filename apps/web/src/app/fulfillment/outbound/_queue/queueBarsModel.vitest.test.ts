import { describe, expect, it } from 'vitest'
import { dueEmptyWords, dueSegments, dueSummary, earnedAllClear, todayFrom, todayFullWords, todaySegments, todayToGo } from './queueBarsModel'

const counts = { overdue: 2, today: 4, tomorrow: 3, thisWeek: 2, later: 0, unknown: 1, byChannel: {}, tabs: { ready: 12, waiting: 4, held: 2, snoozed: 2, unpaid: 0 } }
const todayBody = {
  done: { picked: 1, packed: 1, labelled: 3, shipped: 2, shippedLate: 0 },
  due: { total: 12, shipped: 2, labelled: 3, inProgress: 3, noParcel: 4, overdueOpen: 2 },
}

describe('Due bar (board O02)', () => {
  it('six parts in ship-by order, a zero part held with its reason', () => {
    const segs = dueSegments({ counts })
    expect(segs.map((s) => `${s.label} ${s.value}`)).toEqual(['Overdue 2', 'Today 4', 'Tomorrow 3', 'This week 2', 'Later 0', 'No ship-by date 1'])
    expect(segs.map((s) => s.tone)).toEqual(['bad', 'warn', 'seq-4', 'seq-3', 'seq-2', 'neutral'])
    expect(segs[4].heldReason).toBe('No orders due later')
    expect(segs.map((s) => s.id)).toEqual(['overdue', 'today', 'tomorrow', 'this-week', 'later', 'unknown'])
  })
  it('"12 ready · 2 late"; the tab names the noun; before a read: null and zero parts', () => {
    expect(dueSummary({ counts }, 'ready')).toEqual({ total: 12, noun: 'ready', late: 2 })
    expect(dueSummary({ counts }, 'held')?.noun).toBe('on hold')
    expect(dueSummary(null, 'ready')).toBeNull()
    expect(dueSegments(null).every((s) => s.value === 0)).toBe(true)
    expect(dueEmptyWords('ready')).toBe('No orders to ship in this tab')
    expect(dueEmptyWords('waiting')).toBe('No orders waiting for stock in this tab')
  })
})

describe('Today bar (GET /outbound/today, ruling V03)', () => {
  it('reads the due parts and the parcels shipped today', () => {
    const t = todayFrom(todayBody)!
    expect(t).toEqual({ shipped: 2, labelled: 3, inProgress: 3, notStarted: 4, due: 12, lateBefore: 2, shippedToday: 2 })
    expect(todayToGo(t)).toBe(7)
    expect(todaySegments(t).map((s) => `${s.label} ${s.value}`)).toEqual(['Shipped 2', 'Labelled 3', 'In progress 3', 'Not started 4'])
    expect(todayFullWords(t)).toBe('Today: 2 shipped, 3 labelled, 7 to go of 12 due, 2 late from before')
  })
  it('an answer of another shape is not read (the bar says "—", never 0)', () => {
    expect(todayFrom(null)).toBeNull()
    expect(todayFrom({ due: { total: 1 } })).toBeNull()
    expect(todayFrom({ ...todayBody, due: { ...todayBody.due, shipped: -1 } })).toBeNull()
  })
  it('nothing due today says so', () => {
    const t = todayFrom({ done: { ...todayBody.done }, due: { total: 0, shipped: 0, labelled: 0, inProgress: 0, noParcel: 0, overdueOpen: 0 } })!
    expect(todayFullWords(t)).toBe('Nothing due today')
  })
})

describe('earned all-clear (board O05)', () => {
  const t = todayFrom({ ...todayBody, done: { ...todayBody.done, shipped: 23 } })
  it('an empty, unfiltered Ready tab after parcels left today earns it', () => {
    expect(earnedAllClear('ready', 0, false, t)).toBe(23)
  })
  it('not on another tab, with rows, with a filter, before a read, or with nothing shipped', () => {
    expect(earnedAllClear('waiting', 0, false, t)).toBeNull()
    expect(earnedAllClear('ready', 1, false, t)).toBeNull()
    expect(earnedAllClear('ready', 0, true, t)).toBeNull()
    expect(earnedAllClear('ready', 0, false, null)).toBeNull()
    expect(earnedAllClear('ready', 0, false, todayFrom(todayBody) && { ...todayFrom(todayBody)!, shippedToday: 0 })).toBeNull()
  })
})
