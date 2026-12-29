import { describe, expect, it } from 'vitest'
import { lineOfWorker, pickStation, STATION_TAKEN_BY, stationFor, stationsOfDepartment, workStationId, type SiteStation } from './station-pick'

/**
 * owr-s5-42 (full list row 6) — the department pick's station, pure: the team's line picks it; the window's second step only where it
 * cannot. Made-up sites, lines and stations, as the seed (packages/factory-db/seed/_core.ts) lays them out: plant A1 with its line L1
 * (two sewing stations) and a second line L2 (one sewing station), a cutting table and an inspection bench standing alone; plant B1.
 * Written, run at the end (Owner rule).
 */

const A1 = 'site-a1'
const B1 = 'site-b1'
const L1 = 'line-a1-l1'
const L2 = 'line-a1-l2'
const L3 = 'line-a1-l3'

const station = (id: string, over: Partial<SiteStation> = {}): SiteStation => ({ id, name: `Station ${id}`, siteId: A1, lineId: null, kind: 'SEWING', active: true, ...over })

const SEW_01 = station('sew-01', { lineId: L1 })
const SEW_02 = station('sew-02', { lineId: L1 })
const SEW_L2 = station('sew-l2', { lineId: L2 })
const CUT_01 = station('cut-01', { kind: 'CUTTING' })
const QC_01 = station('qc-01', { kind: 'INSPECTION' })
const PRESS_L2 = station('press-l2', { lineId: L2, kind: 'FINISHING' })
const OLD_L3 = station('old-l3', { lineId: L3, active: false })
const SEW_L3 = station('sew-l3', { lineId: L3 })
/** Another site's station — even one that names A1's line (the database never lets it; the rule refuses it all the same). */
const B1_ON_L2 = station('b1-sew', { siteId: B1, lineId: L2 })

const SITE = [SEW_01, SEW_02, SEW_L2, CUT_01, QC_01, PRESS_L2, OLD_L3, SEW_L3, B1_ON_L2]
const SEWING = { workCentreKind: 'SEWING' }
const CUTTING = { workCentreKind: 'CUTTING' }
const PACKING = { workCentreKind: 'PACKING' }
const at = (lineId: string | null) => ({ siteId: A1, lineId })

describe('the department\'s stations at the site (the owb-fl1 rule, unchanged)', () => {
  it('active, of the department\'s kind, on the device\'s site — in the order given', () => {
    expect(stationsOfDepartment(SEWING, A1, SITE).map((one) => one.id)).toEqual(['sew-01', 'sew-02', 'sew-l2', 'sew-l3'])
    expect(stationsOfDepartment(CUTTING, A1, SITE).map((one) => one.id)).toEqual(['cut-01'])
    expect(stationsOfDepartment(PACKING, A1, SITE)).toEqual([])
    // another site's station, an archived one, another department's: never
    expect(stationsOfDepartment(SEWING, A1, SITE).map((one) => one.id)).not.toContain('b1-sew')
    expect(stationsOfDepartment(SEWING, A1, SITE).map((one) => one.id)).not.toContain('old-l3')
    expect(stationsOfDepartment(SEWING, A1, SITE).map((one) => one.id)).not.toContain('press-l2')
  })
})

describe('stationFor — THE rule: the ONE station of the department on the team\'s line, else null', () => {
  it('one on the line: that station (another department\'s station on the same line does not count)', () => {
    expect(stationFor(SEWING, at(L2), SITE)).toBe(SEW_L2)
  })

  it('an archived station on the line does not count: the one active station is taken', () => {
    expect(stationFor(SEWING, at(L3), SITE)).toBe(SEW_L3)
  })

  it('several on the line: null (the window asks)', () => {
    expect(stationFor(SEWING, at(L1), SITE)).toBeNull()
  })

  it('none on the line: null — a station standing alone or on another line is never taken', () => {
    expect(stationFor(CUTTING, at(L1), SITE)).toBeNull()
    expect(stationFor(SEWING, at('line-a1-empty'), SITE)).toBeNull()
  })

  it('no line (no team, or a team with no line): null', () => {
    expect(stationFor(SEWING, at(null), SITE)).toBeNull()
  })

  it('another site\'s station never, even one that names the line', () => {
    expect(stationFor(SEWING, at(L2), [B1_ON_L2])).toBeNull()
    expect(stationFor(SEWING, { siteId: B1, lineId: L2 }, SITE)).toBe(B1_ON_L2)
    expect(stationFor(SEWING, at(L2), SITE)).not.toBe(B1_ON_L2)
  })
})

describe('lineOfWorker — the line the worker works on now', () => {
  it('their live team\'s line', () => {
    expect(lineOfWorker({ loanLineIds: [], teamLineIds: [L1] })).toBe(L1)
    // the same line twice (two live rows of one team on a move day): that line
    expect(lineOfWorker({ loanLineIds: [], teamLineIds: [L1, L1] })).toBe(L1)
  })

  it('no team: null; a team with no line (a team of the site): null', () => {
    expect(lineOfWorker({ loanLineIds: [], teamLineIds: [] })).toBeNull()
    expect(lineOfWorker({ loanLineIds: [], teamLineIds: [null] })).toBeNull()
  })

  it('two live rows naming two lines (a move day): null — never a guess', () => {
    expect(lineOfWorker({ loanLineIds: [], teamLineIds: [L1, L2] })).toBeNull()
    expect(lineOfWorker({ loanLineIds: [], teamLineIds: [L1, null] })).toBeNull()
  })

  it('a running loan\'s line wins over the team\'s (the worker stands on the line they are lent to)', () => {
    expect(lineOfWorker({ loanLineIds: [L2], teamLineIds: [L1] })).toBe(L2)
    expect(lineOfWorker({ loanLineIds: [L2], teamLineIds: [] })).toBe(L2)
    // two running loans cannot be (they never overlap): no guess
    expect(lineOfWorker({ loanLineIds: [L2, L3], teamLineIds: [L1] })).toBeNull()
  })
})

describe('pickStation — what the session takes when its department is picked', () => {
  it('several at the site, ONE on the team\'s line: taken by the team\'s line — one tap, no second window', () => {
    expect(pickStation(SEWING, at(L2), SITE)).toEqual({ kind: 'TAKEN', station: SEW_L2, by: 'TEAM_LINE' })
  })

  it('several on the team\'s line: choose, the department\'s stations at the site in their order (the window asks once)', () => {
    expect(pickStation(SEWING, at(L1), SITE)).toEqual({ kind: 'CHOOSE', stations: [SEW_01, SEW_02, SEW_L2, SEW_L3] })
  })

  it('none on the team\'s line, or no line: choose (never a station of another line)', () => {
    expect(pickStation(SEWING, at('line-a1-empty'), SITE)).toEqual({ kind: 'CHOOSE', stations: [SEW_01, SEW_02, SEW_L2, SEW_L3] })
    expect(pickStation(SEWING, at(null), SITE)).toEqual({ kind: 'CHOOSE', stations: [SEW_01, SEW_02, SEW_L2, SEW_L3] })
  })

  it('the department\'s only station at the site: taken whatever the line (one tap, as before)', () => {
    expect(pickStation(CUTTING, at(L1), SITE)).toEqual({ kind: 'TAKEN', station: CUT_01, by: 'ONLY' })
    expect(pickStation(CUTTING, at(null), SITE)).toEqual({ kind: 'TAKEN', station: CUT_01, by: 'ONLY' })
  })

  it('no station of the department at the site: none (the phone says so in words)', () => {
    expect(pickStation(PACKING, at(L1), SITE)).toEqual({ kind: 'NONE' })
  })

  it('a hand pick wins — even over the team\'s line', () => {
    expect(pickStation(SEWING, at(L2), SITE, 'sew-02')).toEqual({ kind: 'TAKEN', station: SEW_02, by: 'HAND' })
    expect(pickStation(SEWING, at(null), SITE, 'sew-01')).toEqual({ kind: 'TAKEN', station: SEW_01, by: 'HAND' })
  })

  it('a hand pick of another department\'s, another site\'s or an archived station is refused', () => {
    expect(pickStation(SEWING, at(L1), SITE, 'cut-01')).toEqual({ kind: 'NOT_ITS_STATION' })
    expect(pickStation(SEWING, at(L2), SITE, 'b1-sew')).toEqual({ kind: 'NOT_ITS_STATION' })
    expect(pickStation(SEWING, at(L3), SITE, 'old-l3')).toEqual({ kind: 'NOT_ITS_STATION' })
    expect(pickStation(SEWING, at(L1), SITE, 'not-a-station')).toEqual({ kind: 'NOT_ITS_STATION' })
  })

  it('never a station of another site: the team\'s line of a site with none of the department\'s stations there gives none', () => {
    expect(pickStation(SEWING, at(L2), [B1_ON_L2])).toEqual({ kind: 'NONE' })
  })

  it('work is written at the picked department\'s station when the tablet\'s own does other work, else at the tablet\'s own', () => {
    const own = { id: 'cut-01', kind: 'CUTTING' }
    const bench = { id: 'qc-01', kind: 'INSPECTION', active: true }
    expect(workStationId({ own, picked: null })).toBe('cut-01')
    expect(workStationId({ own, picked: bench })).toBe('qc-01')
    expect(workStationId({ own, picked: { id: 'cut-02', kind: 'CUTTING', active: true } })).toBe('cut-01')
    expect(workStationId({ own, picked: { ...bench, active: false } })).toBe('cut-01')
    expect(workStationId({ own, picked: { ...bench, kind: null } })).toBe('cut-01')
    // A person's own phone, or a tablet that goes around: no station, whatever was picked.
    expect(workStationId({ own: null, picked: bench })).toBeNull()
  })

  it('the reasons the answer says', () => {
    expect([...STATION_TAKEN_BY]).toEqual(['HAND', 'ONLY', 'TEAM_LINE'])
  })
})
