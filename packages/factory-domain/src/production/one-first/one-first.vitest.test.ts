import { describe, expect, it } from 'vitest'
import { nowRowOf, type NowFacts } from '../now/rows'
import { FIRST_REFUSALS, firstRefusal, firstStepOf, linesToStart, type StartLine } from './rules'

const facts = { status: 'CONFIRMED', startable: ['CONFIRMED', 'IN_PRODUCTION'], printed: false, live: false, open: 12, openHere: 4 }

describe('one piece first', () => {
  it('of a confirmed order that is not started, one at a time, of a piece that is still to make', () => {
    expect(firstRefusal(facts)).toBeNull()
    expect(firstRefusal({ ...facts, live: true })).toBe('ONE_ALREADY')
    expect(firstRefusal({ ...facts, printed: true })).toBe('STARTED')
    expect(firstRefusal({ ...facts, status: 'DRAFT' })).toBe('NOT_CONFIRMED')
    expect(firstRefusal({ ...facts, openHere: 0 })).toBe('NOTHING_OPEN')
    expect(firstRefusal({ ...facts, open: 1, openHere: 1 })).toBe('ONLY_ONE')
    for (const words of Object.values(FIRST_REFUSALS)) expect(words.en !== words.it && words.en.length > 0 && words.it.length > 0).toBe(true)
  })

  it('speaks for its own product and colour: the others start, and its yes starts only what waited for it', () => {
    const line = (id: string, thing: string, open = true): StartLine => ({ id, thing, open })
    const lines = [line('black-1', 'suit|black'), line('black-2', 'suit|black'), line('red', 'suit|red'), line('trousers', 'trousers|black')]
    const facts = { lines, together: [], asked: new Set(['suit|black']), waits: new Set(['suit|black']), printed: false }
    expect(linesToStart(facts)).toEqual({ starts: ['red', 'trousers'], left: ['black-1', 'black-2'], ask: [] })
    // Started without them: later only the rest of the first piece is left, with its question until the customer said yes.
    expect(linesToStart({ ...facts, printed: true })).toEqual({ starts: ['black-1', 'black-2'], left: [], ask: ['black-1', 'black-2'] })
    expect(linesToStart({ ...facts, printed: true, waits: new Set() })).toEqual({ starts: ['black-1', 'black-2'], left: [], ask: [] })
    // Trousers that had no size when the others were printed start too; without a first piece anywhere, they alone.
    expect(linesToStart({ ...facts, printed: true, missed: new Set(['trousers']) })).toEqual({ starts: ['trousers'], left: ['black-1', 'black-2'], ask: [] })
    expect(linesToStart({ ...facts, printed: true, waits: new Set(), asked: new Set(), missed: new Set(['trousers']) })).toEqual({ starts: ['trousers'], left: [], ask: [] })
    // Two first pieces, one yes: the red one goes on waiting for its own.
    expect(linesToStart({ ...facts, asked: new Set(['suit|black', 'suit|red']), waits: new Set(['suit|red']) })).toEqual({ starts: ['black-1', 'black-2', 'trousers'], left: ['red'], ask: [] })
    // Without the yes, on purpose: all of it, and the press asks why.
    expect(linesToStart({ ...facts, anyway: true })).toEqual({ starts: ['black-1', 'black-2', 'red', 'trousers'], left: [], ask: ['black-1', 'black-2'] })
    // Nothing else to start: the press asks.
    expect(linesToStart({ ...facts, lines: lines.map((one) => ({ ...one, open: one.thing === 'suit|black' })) })).toMatchObject({ left: [], ask: ['black-1', 'black-2'] })
    // One work order was prepared for both colours: they wait together.
    expect(linesToStart({ ...facts, together: [['black-1', 'red']] })).toEqual({ starts: ['trousers'], left: ['black-1', 'black-2', 'red'], ask: [] })
  })

  it('where it stands: on the floor, waiting for the answer, answered; gone when the rest is started or it was taken back', () => {
    const piece = { state: 'MAKING' as const, ready: false, restStarted: false }
    expect(firstStepOf(piece)).toBe('MAKING')
    expect(firstStepOf({ ...piece, ready: true })).toBe('WAITS')
    expect(firstStepOf({ ...piece, state: 'SAID_YES' })).toBe('YES')
    expect(firstStepOf({ ...piece, state: 'CHANGE', ready: true })).toBe('CHANGE')
    expect(firstStepOf({ ...piece, state: 'SAID_YES', restStarted: true })).toBeNull()
    expect(firstStepOf({ ...piece, state: 'TAKEN_BACK' })).toBeNull()
    expect(firstStepOf(null)).toBeNull()
  })

  it('Production › Now: a call goes first, then the answer; one ready piece is never an order that is ready', () => {
    const basket = { bundleId: 'b1', departmentId: null, ready: true, state: 'WAITING' as const, given: false, held: false, since: null }
    const row: NowFacts = { calls: [], floorDays: null, late: null, started: true, noTeam: false, givesToPeople: true, officeGives: true, leftToStart: 0, baskets: [basket] }
    expect(nowRowOf(row).reason).toBe('READY')
    expect(nowRowOf({ ...row, first: 'WAITS' })).toMatchObject({ reason: 'FIRST_WAITS', act: 'FIRST', group: 'DO' })
    expect(nowRowOf({ ...row, first: 'WAITS' }).filters).not.toContain('READY')
    expect(nowRowOf({ ...row, first: 'YES' })).toMatchObject({ reason: 'FIRST_YES', act: 'REST', group: 'DO' })
    expect(nowRowOf({ ...row, first: 'YES' }).filters).toContain('START')
    expect(nowRowOf({ ...row, first: 'CHANGE', calls: ['2027-01-01T08:00:00.000Z'] }).reason).toBe('CALL')
    expect(nowRowOf({ ...row, first: 'MAKING', baskets: [{ ...basket, ready: false, departmentId: 'cut' }] }).reason).toBe('NOBODY')
  })
})
