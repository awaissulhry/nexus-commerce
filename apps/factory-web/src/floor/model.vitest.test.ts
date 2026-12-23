import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pinProblems, PIN_RULES } from '@nexus/factory-domain/auth/floor/pin'
import { CATALOGUE, URDU } from '../lib/i18n/messages'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { formatScanId, tenantTag } from '@nexus/factory-domain/numbering/scan-id'
import { readScan } from './scan/scan-model'
import { taskForScan } from './tasks/routes'
import { enrolmentCodeOf, floorLocale, signedOutLocale, homeTiles, IDLE_WARN_MS, idleWarnAfterMs, isBadgeCode, MAX_TILES, modeOf, newPinProblem, noticePages, tilePage, NOTICE_PAGE_CHARS, rosterLetters, TILE_RULES } from './model'

const OPERATOR = ['floor.work', 'print.view', 'print.labels', 'inventory.locations.view', 'inventory.transfer', 'inventory.issue', 'production.cut', 'production.bundles', 'production.scan', 'shipping.pack']

describe('the station\'s mode (design floor.home: from the work centre)', () => {
  it('maps every work centre kind; no station is a warehouse device; subcontract has none', () => {
    expect(modeOf({ workCentreKind: 'CUTTING' })).toBe('cutting')
    expect(modeOf({ workCentreKind: 'SEWING' })).toBe('sewing')
    expect(modeOf({ workCentreKind: 'ASSEMBLY' })).toBe('sewing')
    expect(modeOf({ workCentreKind: 'FINISHING' })).toBe('packing')
    expect(modeOf({ workCentreKind: 'PACKING' })).toBe('packing')
    expect(modeOf({ workCentreKind: 'INSPECTION' })).toBe('inspection')
    expect(modeOf({ workCentreKind: 'SUBCONTRACT' })).toBeNull()
    expect(modeOf(null)).toBe('warehouse')
    // B-W2b-67: a line tablet or a person's own phone with no station is no warehouse device.
    expect(modeOf(null, 'STATION')).toBe('warehouse')
    expect(modeOf(null, 'LINE')).toBeNull()
    expect(modeOf(null, 'PHONE')).toBeNull()
    expect(modeOf({ workCentreKind: 'SEWING' }, 'LINE')).toBe('sewing')
  })
})

describe('the home tiles: mode AND permission, fail closed, only built pages open', () => {
  it('Clock is on every tablet, a phone too; the worker notice does not hold it', () => {
    // owb-fl-safety (walk fix, the Owner 2026-11-29): Call for help on a phone with no station's mode too.
    expect(homeTiles(null, ['floor.work'], false, 'PHONE').map((tile) => tile.key)).toEqual(['clock', 'myday', 'help', 'incident', 'scan'])
    expect(homeTiles('sewing', ['floor.work'], true)).toEqual([
      { key: 'mywork', held: null },
      { key: 'clock', held: null },
      { key: 'myday', held: null },
      { key: 'training', held: null },
      { key: 'help', held: null },
      { key: 'incident', held: null },
      { key: 'scan', held: 'notice' },
    ])
    // A line tablet's Home: no station's tiles, no warehouse tile; My day (design Modes: sewing, phone) stays in the operator's menu.
    expect(modeOf(null, 'LINE')).toBeNull()
    expect(homeTiles(null, ['floor.work', 'floor.lead'], false, 'LINE').map((tile) => tile.key)).toEqual(['clock', 'training', 'help', 'incident', 'lineview', 'scan'])
    expect(homeTiles(null, ['floor.work', 'floor.lead'], false, 'PHONE').map((tile) => tile.key)).toEqual(['clock', 'myday', 'help', 'incident', 'lineview', 'scan'])
    // owb-fl-safety: a line tablet's Home stays ONE page (six tiles, no More) with Call for help on it.
    expect(tilePage(homeTiles(null, ['floor.work', 'floor.lead'], false, 'LINE'), 0)).toMatchObject({ pages: 1, more: 0 })
    for (const device of ['LINE', 'PHONE']) for (const tile of homeTiles(null, [...OPERATOR, 'inventory.receive', 'sales.returns.receive', 'purchasing.subcontract.kit'], false, device)) expect(['receive', /* B-W2b-308 */ 'move', 'pick', 'returnsin', 'kits']).not.toContain(tile.key)
  })

  it('B-W2b-73: nothing falls off a full Home: five tiles and More, the kept tiles first, Back on the last page', () => {
    const lead = [...OPERATOR, 'plant.report', 'floor.lead']
    const pageOf = (mode: 'cutting' | 'packing' | 'warehouse' | 'sewing' | 'inspection', page: number) => tilePage(homeTiles(mode, lead, false), page)
    // B-W2b-137: Report an incident is kept on the first page with the Line view and Scan anything.
    expect(pageOf('cutting', 0).tiles.map((tile) => tile.key)).toEqual(['mywork', 'operation', 'incident', 'lineview', 'scan'])
    expect(pageOf('cutting', 0)).toMatchObject({ page: 0, pages: 3, more: 5 })
    // B-W2b-145: Training & PPE sign-off makes a lead's cutting Home three pages. B-W2b-121: Fabric cutting after Cut a hide.
    expect(pageOf('cutting', 1).tiles.map((tile) => tile.key)).toEqual(['cut', 'fabriccut', 'bundles', 'machine', 'clock'])
    // owr-s5-4 (R6 D8): owb-fl5's Baskets tile is gone (a production station's tablet opens the basket home itself): the last page is one shorter.
    expect(pageOf('cutting', 1)).toMatchObject({ page: 1, pages: 3, more: 3 })
    // B-W2b-232: Spec & instructions (tile family Work) before Call for help.
    expect(pageOf('cutting', 2).tiles.map((tile) => tile.key)).toEqual(['training', 'instructions', 'help'])
    expect(pageOf('cutting', 2)).toMatchObject({ page: 2, pages: 3, more: 0 })
    // A page past the end (a person with fewer tiles took over) is the last one.
    expect(pageOf('cutting', 9).page).toBe(2)
    for (const mode of ['cutting', 'packing', 'warehouse', 'sewing', 'inspection'] as const) {
      const all = homeTiles(mode, lead, false)
      const seen = [0, 1, 2].flatMap((page) => (page < tilePage(all, page).pages ? tilePage(all, page).tiles : []))
      expect(seen.map((tile) => tile.key).sort()).toEqual(all.map((tile) => tile.key).sort())
      expect(seen.map((tile) => tile.key)).toEqual(expect.arrayContaining(['clock', 'help', 'incident', 'lineview', 'scan']))
      const pages = tilePage(all, 0).pages
      for (let page = 0; page < pages; page++) expect(tilePage(all, page).tiles.length + (pages > 1 ? 1 : 0)).toBeLessThanOrEqual(MAX_TILES)
    }
    // Six fit one page, with no More tile; seven do not.
    // B-W2b-145: a cutter with only Cut a hide now has seven (Training & PPE sign-off). B-W2b-308: a warehouse operator has eight
    // (My work, Move & put away): a warehouse person with floor work alone has six.
    const six = homeTiles('warehouse', ['floor.work'], false)
    expect(tilePage(six, 0)).toEqual({ tiles: six, page: 0, pages: 1, more: 0 })
    expect(tilePage(homeTiles('cutting', ['floor.work', 'production.cut'], false), 0).pages).toBe(2)
    const many = Array.from({ length: 13 }, (_, at) => ({ key: at === 12 ? ('scan' as const) : ('help' as const), held: null }))
    expect(tilePage(many, 0).pages).toBe(3)
    expect(tilePage(many, 2).tiles).toHaveLength(3)
  })

  it('a cutting operator sees My work, Operation (the cutting operation\'s report), Cut a hide, Bundles and Scan (all open)', () => {
    expect(homeTiles('cutting', OPERATOR, false)).toEqual([
      { key: 'mywork', held: null },
      { key: 'operation', held: null },
      { key: 'cut', held: null },
      // B-W2b-121
      { key: 'fabriccut', held: null },
      { key: 'bundles', held: null },
      { key: 'clock', held: null },
      { key: 'training', held: null },
      // B-W2b-232
      { key: 'instructions', held: null },
      // owr-s5-4: no Baskets tile (owb-fl5's, gone)
      { key: 'help', held: null },
      { key: 'incident', held: null },
      { key: 'scan', held: null },
    ])
  })

  // B-W2b-203: the Owner's answer of 2026-11-09 to B-W2b-151's question 1 (B: the inspection bench's own jobs on page one).
  it('at the inspection bench a floor inspector\'s first page is My work, Incoming, Final, Report an incident, Scan + More; other stations keep theirs', () => {
    const roleOf = (key: string) => [...templateOf(key)!.permissions] as string[]
    const pageKeys = (mode: 'cutting' | 'sewing' | 'packing' | 'inspection' | 'warehouse', role: string, page: number) => tilePage(homeTiles(mode, roleOf(role), false), page).tiles.map((tile) => tile.key)
    expect(pageKeys('inspection', 'floor_inspector', 0)).toEqual(['mywork', 'incoming', 'final', 'incident', 'scan'])
    expect(tilePage(homeTiles('inspection', roleOf('floor_inspector'), false), 0)).toMatchObject({ pages: 3, more: 5 })
    expect(pageKeys('inspection', 'floor_inspector', 1)).toEqual(['inline', 'operation', 'machine', 'clock', 'training'])
    expect(pageKeys('inspection', 'floor_inspector', 2)).toEqual([/* B-W2b-232 */ 'instructions', /* owr-s5-4: no Baskets tile */ 'help'])
    // Every other station but the packing bench (B-W2b-F50, below): today's order (B-W2b-151's walk), Operation second.
    expect(pageKeys('cutting', 'cutting_operator', 0)).toEqual(['mywork', 'operation', 'cut', 'incident', 'scan'])
    expect(pageKeys('cutting', 'cutting_operator', 1)[0]).toBe('fabriccut') // Owner answer 2: Fabric cutting stays first on page two.
    // B-W2b-F50: was `for (const mode of ['sewing', 'packing'])` (Operation second at the packing bench too); now sewing only.
    expect(pageKeys('sewing', 'operator', 0).slice(0, 2)).toEqual(['mywork', 'operation'])
    // An operator at the bench holds no inspection tile: Operation keeps its place.
    expect(homeTiles('inspection', roleOf('operator'), false).map((tile) => tile.key).slice(0, 2)).toEqual(['mywork', 'operation'])
    // The scan router reads every tile, whatever its page: a bundle still opens Operation at the bench, a work order Final.
    const bench = homeTiles('inspection', roleOf('floor_inspector'), false)
    const tag = tenantTag('0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10')
    expect(taskForScan('inspection', readScan(formatScanId({ type: 'BUNDLE', tenantTag: tag, ref: 123 }), tag), bench)).toBe('operation')
    expect(taskForScan('inspection', readScan('WO-0042', tag), bench)).toBe('final')
  })

  // 2026-12-22: a factory that was just made has no station at all.
  it('a tablet, a line tablet and a phone without a station pack too, for whoever may; page one of a warehouse tablet stays as it was', () => {
    const roleOf = (key: string) => [...templateOf(key)!.permissions] as string[]
    for (const device of [null, 'STATION', 'LINE', 'PHONE']) {
      const keys = (permissions: readonly string[]) => homeTiles(modeOf(null, device), permissions, false, device).map((tile) => tile.key)
      expect(keys(['floor.work', 'shipping.pack']), String(device)).toContain('pack')
      expect(keys(['floor.work']), String(device)).not.toContain('pack')
    }
    const lead = tilePage(homeTiles('warehouse', roleOf('team_leader'), false), 1).tiles.map((tile) => tile.key)
    expect(lead).toContain('pack')
    expect(tilePage(homeTiles('warehouse', roleOf('team_leader'), false), 0).tiles.map((tile) => tile.key)).not.toContain('pack')
    expect(homeTiles('sewing', ['floor.work', 'shipping.pack'], false).map((tile) => tile.key)).not.toContain('pack')
  })

  // B-W2b-F50: the Owner's answer of 2026-11-15 to B-W2b-437's question 1 (B: the packing bench's own jobs on page one).
  it('at the packing bench an operator\'s first page is My work, Garment labels, Pack, Report an incident, Scan + More; a team leader\'s My work, Garment labels', () => {
    const roleOf = (key: string) => [...templateOf(key)!.permissions] as string[]
    const pageKeys = (role: string, page: number) => tilePage(homeTiles('packing', roleOf(role), false), page).tiles.map((tile) => tile.key)
    expect(pageKeys('operator', 0)).toEqual(['mywork', 'labels', 'pack', 'incident', 'scan'])
    expect(tilePage(homeTiles('packing', roleOf('operator'), false), 0).more).toBeGreaterThan(0)
    // Operation first on page two (the bench's own jobs first, as at the inspection bench).
    expect(pageKeys('operator', 1)[0]).toBe('operation')
    expect(pageKeys('team_leader', 0)).toEqual(['mywork', 'labels', 'incident', 'lineview', 'scan'])
    expect(pageKeys('team_leader', 1).slice(0, 2)).toEqual(['pack', 'operation'])
    // The scan router reads every tile, whatever its page: a bundle still opens Operation at the bench, a serial or a pack slip Pack.
    const tag = tenantTag('0190f0e2-4c1d-7a3b-9e55-2f1c8d7a6b10')
    for (const role of ['operator', 'team_leader']) {
      const bench = homeTiles('packing', roleOf(role), false)
      expect(taskForScan('packing', readScan(formatScanId({ type: 'BUNDLE', tenantTag: tag, ref: 123 }), tag), bench), role).toBe('operation')
      expect(taskForScan('packing', readScan(formatScanId({ type: 'SERIAL', tenantTag: tag, ref: 77 }), tag), bench), role).toBe('pack')
      expect(taskForScan('packing', readScan('SH-0012', tag), bench), role).toBe('pack')
    }
  })

  it('owb-fl-safety (walk fix, the Owner\'s "Put them back now" 2026-11-29; B-W2b-137, D.Lgs. 81/2008): every device reaches Call for help and Report an incident, a phone with no station too; neither is held by the worker notice', () => {
    for (const device of ['LINE', 'PHONE']) {
      const tiles = homeTiles(null, ['floor.work'], true, device)
      expect(tiles.find((tile) => tile.key === 'help'), device).toEqual({ key: 'help', held: null })
      expect(tiles.find((tile) => tile.key === 'incident'), device).toEqual({ key: 'incident', held: null })
    }
    // without floor.work: nothing to do here, no tile at all (fail closed, unchanged)
    expect(homeTiles(null, [], false, 'PHONE')).toEqual([])
  })

  it('a tile asks the permission its page\'s API needs (fail closed)', () => {
    expect(homeTiles('cutting', ['floor.work', 'production.cut'], false).map((tile) => tile.key)).toEqual(['mywork', 'cut', /* B-W2b-121 */ 'fabriccut', 'clock', 'training', 'help', 'incident', 'scan'])
    // B-W2b-203: at the bench Operation comes after the inspection tiles (Owner answer 2026-11-09).
    expect(homeTiles('inspection', ['floor.work', 'production.scan', 'quality.inspections.view'], false).map((tile) => tile.key)).toEqual(['mywork', 'final', 'operation', 'clock', 'training', /* B-W2b-232 */ 'instructions', 'help', 'incident', 'scan'])
    expect(homeTiles('sewing', ['floor.work'], false).map((tile) => tile.key)).toEqual(['mywork', 'clock', 'myday', 'training', 'help', 'incident', 'scan'])
    expect(homeTiles('sewing', ['floor.work', 'production.scan'], false).map((tile) => tile.key)).toEqual(['mywork', 'operation', 'clock', 'myday', 'training', /* B-W2b-232 */ 'instructions', 'help', 'incident', 'scan'])
    expect(homeTiles('inspection', ['floor.work', 'quality.inspections.view'], false)).toEqual([
      { key: 'mywork', held: null },
      { key: 'final', held: null },
      { key: 'clock', held: null },
      { key: 'training', held: null },
      { key: 'help', held: null },
      { key: 'incident', held: null },
      { key: 'scan', held: null },
    ])
    // Garment labels at the packing station (SCR-096) ask production.serials, the permission of its API; Pack is built (SCR-098).
    // B-W2b-F50: at the packing bench Operation comes after Garment labels and Pack (Owner answer 2026-11-15).
    expect(homeTiles('packing', OPERATOR, false)).toEqual([
      { key: 'mywork', held: null },
      { key: 'pack', held: null },
      { key: 'operation', held: null },
      { key: 'clock', held: null },
      { key: 'training', held: null },
      { key: 'instructions', held: null },
      { key: 'help', held: null },
      { key: 'incident', held: null },
      { key: 'scan', held: null },
    ])
    expect(homeTiles('packing', [...OPERATOR, 'production.serials'], false)).toEqual([
      { key: 'mywork', held: null },
      { key: 'labels', held: null },
      { key: 'pack', held: null },
      { key: 'operation', held: null },
      { key: 'clock', held: null },
      { key: 'training', held: null },
      { key: 'instructions', held: null },
      { key: 'help', held: null },
      { key: 'incident', held: null },
      { key: 'scan', held: null },
    ])
  })

  it('drops a tile whose permission the person lacks (Receive needs an office permission)', () => {
    // B-W2b-308: My work (the task inbox) and Move & put away at the warehouse. B-W2b-F37: Pick & issue before Move & put away.
    expect(homeTiles('warehouse', OPERATOR, false).map((tile) => tile.key)).toEqual(['mywork', /* B-W2b-F37 */ 'pick', /* 2026-12-22: no station is needed to pack */ 'pack', 'move', 'clock', 'training', 'help', 'incident', 'scan'])
    expect(homeTiles('packing', ['floor.work', 'print.labels'], false).map((tile) => tile.key)).toEqual(['mywork', 'clock', 'training', 'help', 'incident', 'scan'])
    expect(homeTiles('packing', ['floor.work', 'production.serials'], false).map((tile) => tile.key)).toEqual(['mywork', 'labels', 'clock', 'training', 'help', 'incident', 'scan'])
    // A subcontract station: Scan only.
    expect(homeTiles(null, OPERATOR, false, 'STATION').map((tile) => tile.key)).toEqual(['scan'])
  })

  it('shows nothing without floor.work; at most six tiles on a page', () => {
    expect(homeTiles('cutting', ['production.cut'], false)).toEqual([])
    expect(MAX_TILES).toBe(6)
    for (const mode of ['cutting', 'sewing', 'packing', 'inspection', 'warehouse'] as const) {
      const shown = tilePage(homeTiles(mode, OPERATOR, false), 0)
      expect(shown.tiles.length + (shown.pages > 1 ? 1 : 0)).toBeLessThanOrEqual(MAX_TILES)
    }
  })

  it('holds every scan tile with "Read the notice first" while the notice blocks scans (My work only reads: never held)', () => {
    // B-W2b-121: Fabric cutting takes scans (its ticket, rolls, bundles): held too.
    // B-W2b-232: Spec & instructions too (Seen names the person).
    expect(homeTiles('cutting', OPERATOR, true).map((tile) => tile.held)).toEqual([null, 'notice', 'notice', 'notice', 'notice', null, null, 'notice', /* owr-s5-4: no Baskets tile */ null, null, 'notice'])
  })

  it('the floor tasks are built: receive (SCR-092) and garment labels (SCR-096) too', () => {
    expect(TILE_RULES.filter((rule) => rule.built).map((rule) => rule.key)).toEqual(['mywork', 'operation', 'cut', /* B-W2b-121 */ 'fabriccut', 'bundles', 'receive', /* B-W2b-F37 */ 'pick', /* B-W2b-308 */ 'move', /* B-W2b-310 */ 'count', /* B-W2a-76 */ 'returnsin', 'kits', 'labels', 'pack', /* B-W2b-115 */ 'incoming', 'final', /* B-W2b-105 */ 'inline', 'machine', 'clock', /* B-W2b-68 */ 'myday', /* B-W2b-145 */ 'training', /* B-W2b-232 */ 'instructions', /* B-W2b-70 */ 'help', /* B-W2b-137 */ 'incident', 'lineview', 'scan'])
  })

  it('B-W2a-73: Machine problem at every station mode for whoever may report (plant.report), never held by the worker notice', () => {
    const reporter = [...OPERATOR, 'plant.report']
    expect(homeTiles('sewing', reporter, false).map((tile) => tile.key)).toEqual(['mywork', 'operation', 'machine', 'clock', 'myday', 'training', /* B-W2b-232 */ 'instructions', 'help', 'incident', 'scan'])
    expect(homeTiles('warehouse', reporter, false).map((tile) => tile.key)).toEqual([/* B-W2b-308 */ 'mywork', /* B-W2b-F37 */ 'pick', /* 2026-12-22 */ 'pack', 'move', 'machine', 'clock', 'training', 'help', 'incident', 'scan'])
    // A safety report never waits for the privacy notice (the station is named instead of the worker).
    expect(homeTiles('cutting', reporter, true).find((tile) => tile.key === 'machine')).toEqual({ key: 'machine', held: null })
    // A subcontract station (no floor mode): Scan only; without plant.report: no tile.
    expect(homeTiles(null, reporter, false, 'STATION').map((tile) => tile.key)).toEqual(['scan'])
    expect(homeTiles('sewing', OPERATOR, false).map((tile) => tile.key)).not.toContain('machine')
  })

  it('B-W2b-137: Report an incident on every Home, a line tablet and a phone, on the first page, never held by the notice', () => {
    const lead = [...OPERATOR, 'plant.report', 'floor.lead', 'inventory.receive', 'sales.returns.receive', 'purchasing.subcontract.kit', 'production.serials', 'quality.inspections.view']
    for (const mode of ['cutting', 'sewing', 'packing', 'inspection', 'warehouse'] as const) {
      for (const permissions of [['floor.work'], OPERATOR, lead]) {
        expect(tilePage(homeTiles(mode, permissions, false), 0).tiles.map((tile) => tile.key), `${mode}`).toContain('incident')
        expect(homeTiles(mode, permissions, true).find((tile) => tile.key === 'incident'), mode).toEqual({ key: 'incident', held: null })
      }
    }
    for (const device of ['LINE', 'PHONE']) expect(tilePage(homeTiles(null, lead, false, device), 0).tiles.map((tile) => tile.key)).toContain('incident')
    // A subcontract station (no floor mode): Scan only; without floor.work: nothing.
    expect(homeTiles(null, lead, false, 'STATION').map((tile) => tile.key)).toEqual(['scan'])
    expect(homeTiles('sewing', ['plant.report'], false)).toEqual([])
  })
})

describe('the screen\'s language (PLT-062)', () => {
  it('follows the person, else the one picked, else the tenant\'s, else Italian', () => {
    expect(floorLocale({ person: 'en', picked: 'it', tenant: 'it' })).toBe('en')
    expect(floorLocale({ person: 'ro', picked: 'en', tenant: 'it' })).toBe('en')
    expect(floorLocale({ person: 'ro', tenant: 'en' })).toBe('en')
    expect(floorLocale({ picked: 'en', tenant: 'it' })).toBe('en')
    expect(floorLocale({ tenant: 'it-IT' })).toBe('it')
    expect(floorLocale({})).toBe('it')
  })

  it('nobody signed in: an own phone speaks its person\'s language, a new phone its own, a shared tablet the factory\'s', () => {
    const site = ['it', 'en', 'ur']
    // Every morning on the own phone: Urdu for who reads Urdu, whatever this browser was used in before.
    expect(signedOutLocale({ own: 'ur', used: 'it', phone: ['en-GB'], tenant: 'it', site })).toBe('ur')
    // Chosen on the screen now: that one.
    expect(signedOutLocale({ chosen: 'en', own: 'ur', tenant: 'it', site })).toBe('en')
    // Not enrolled yet: the phone's own language, else the factory's; one we do not speak is passed over.
    expect(signedOutLocale({ used: 'it', phone: ['ur-PK', 'en'], site: null })).toBe('ur')
    expect(signedOutLocale({ phone: ['pa', 'en-GB'], site: null })).toBe('en')
    expect(signedOutLocale({ phone: ['pa'], site: null })).toBe('it')
    // A shared tablet: the phone's own language says nothing about who comes next.
    expect(signedOutLocale({ phone: ['ur-PK'], tenant: 'en', site })).toBe('en')
    // Urdu only where the site has it.
    expect(signedOutLocale({ own: 'ur', tenant: 'en', site: ['it', 'en'] })).toBe('en')
  })
})

describe('badges and set-up codes', () => {
  it('knows a badge by its shape (26 Crockford base32 characters, grouped or not)', () => {
    expect(isBadgeCode('0123456789ABCDEFGHJKMNPQRS')).toBe(true)
    expect(isBadgeCode('0123-4567-89AB-CDEF-GHJK-MNPQ-RS')).toBe(true)
    expect(isBadgeCode('O123456789abcdefghjkmnpqrs')).toBe(true)
    expect(isBadgeCode('HD-7K-0003RJ-M')).toBe(false)
    expect(isBadgeCode('0123456789ABCDEFGHJKMNPQR')).toBe(false)
    expect(isBadgeCode('0123456789ABCDEFGHJKMNPQRU')).toBe(false)
  })

  it('reads the set-up code from the QR code\'s link or from the code itself', () => {
    const code = 't.s.e.secret'
    expect(enrolmentCodeOf(`https://factory.example/floor/enrol#token=${code}`)).toBe(code)
    expect(enrolmentCodeOf(`#token=${code}`)).toBe(code)
    expect(enrolmentCodeOf(`  ${code} `)).toBe(code)
    expect(enrolmentCodeOf('https://factory.example/floor/enrol')).toBeNull()
    expect(enrolmentCodeOf('#other=1')).toBeNull()
    expect(enrolmentCodeOf('not a code')).toBeNull()
    expect(enrolmentCodeOf('')).toBeNull()
  })
})

describe('the worker notice\'s pages', () => {
  it('groups short paragraphs, never cuts one, keeps the order', () => {
    const body = ['A one.', 'B two.', 'C three.', 'D four.', 'E five.'].join('\n\n')
    const pages = noticePages(body)
    expect(pages).toEqual(['A one.\n\nB two.', 'C three.\n\nD four.', 'E five.'])
    expect(pages.join('\n\n')).toBe(body)
  })

  it('gives a long paragraph a page of its own; an empty text is one empty page', () => {
    const long = 'x'.repeat(NOTICE_PAGE_CHARS + 10)
    expect(noticePages(`short\n\n${long}\n\nend`)).toEqual(['short', long, 'end'])
    expect(noticePages('one\r\n\r\ntwo')).toEqual(['one\n\ntwo'])
    expect(noticePages('  ')).toEqual([''])
  })
})

describe('idle sign-out and the new PIN', () => {
  // Fix round 21 Dec (FR-8, R3 #10): a 1-minute site signs out after exactly 1 minute (30 s of quiet + the 30-second countdown), no longer 90 s.
  it('warns 30 seconds before the site\'s idle minutes end, never before 30 seconds; the sign-out comes at exactly the idle minutes', () => {
    expect(idleWarnAfterMs(10)).toBe(10 * 60_000 - 30_000)
    expect(idleWarnAfterMs(1)).toBe(30_000)
    expect(idleWarnAfterMs(Number.NaN)).toBe(10 * 60_000 - 30_000)
    for (const minutes of [1, 2, 4, 10, 120]) expect(idleWarnAfterMs(minutes) + IDLE_WARN_MS, `${minutes} min`).toBe(minutes * 60_000)
  })

  it('says the two rules before the API checks the rest', () => {
    expect(newPinProblem('12345')).toBe('length')
    expect(newPinProblem('111111')).toBe('repeat')
    expect(newPinProblem('123456')).toBe('run')
    expect(newPinProblem('987654')).toBe('run')
    expect(newPinProblem('482913')).toBeNull()
  })

  // Fix round 21 Dec (FR-5, R3 #13): the pad runs the API's OWN rules (factory-domain auth/floor/pin-rules) at the first typing and names
  // the reason — a PIN the API refuses is never found only after it was typed twice ("too easy to guess").
  it('agrees with the API\'s rules on a table of PINs, and names the first rule each breaks', () => {
    const table: readonly [string, string | null, string | null][] = [
      ['482913', null, null],
      ['730561', null, null],
      ['905218', null, null],
      ['12345', null, 'length'],
      ['111111', null, 'repeat'],
      ['000000', null, 'repeat'],
      ['121212', null, 'repeat'],
      ['123123', null, 'repeat'],
      ['123456', null, 'run'],
      ['987654', null, 'run'],
      ['890123', null, 'run'],
      ['123321', null, 'mirror'],
      ['112233', null, 'common'],
      ['159753', null, 'common'],
      ['482913', 'E-482913', 'employee'],
      ['482913', 'SEED-A1-1', null],
      ['482913', '7', null],
    ]
    for (const [pin, employeeCode, rule] of table) {
      expect(newPinProblem(pin, employeeCode), `${pin} ${employeeCode ?? ''}`).toBe(rule)
      // the same verdict as the API's (pin.ts re-exports the rules): refused there exactly when the pad names a reason
      expect(pinProblems(pin, { employeeCode }).length > 0, `${pin} ${employeeCode ?? ''}`).toBe(rule !== null)
    }
    // no employee number known (an older API): the pad passes it, the API still checks it
    expect(newPinProblem('482913')).toBeNull()
  })

  it('every reason the pad names has its words in en, it and ur; the short rules line stays as it was (floor pages stay short)', () => {
    for (const locale of ['en', 'it', 'ur'] as const) {
      const words = (locale === 'ur' ? URDU : CATALOGUE[locale]).floor!
      for (const rule of PIN_RULES.filter((rule) => rule !== 'length')) expect(words[`signIn.change.problem.${rule}`], `${locale} ${rule}`).toBeTruthy()
      expect(words['signIn.change.problem.same'], locale).toBeTruthy()
    }
    expect(CATALOGUE.en.floor!['signIn.change.rules']).toBe('Six digits. Not one digit six times, not digits in a row (like 123456), not your employee number.')
    expect(CATALOGUE.en.floor!['signIn.change.problem.repeat']).toBe('Not the same digits over and over (like 111111 or 121212). Choose another.')
    expect(CATALOGUE.en.floor!['signIn.change.problem.employee']).toBe('Not your employee number. Choose another.')
    expect(CATALOGUE.it.floor!['signIn.change.problem.employee']).toBe('Non il tuo numero di matricola. Scegline un altro.')
  })

  it('the PIN step names the reason after the FIRST typing, with the worker\'s own employee number (GET /floor/me)', () => {
    const signIn = readFileSync(new URL('./sign-in/SignIn.tsx', import.meta.url), 'utf8')
    expect(signIn).toContain('const rule = newPinProblem(pin, me?.worker.employeeCode)')
    expect(signIn).toContain("if (rule && rule !== 'length') {")
    expect(signIn).toContain("return setChangeProblem('same')")
    expect(readFileSync(new URL('./api.ts', import.meta.url), 'utf8')).toContain('const meWorker = workerRef.extend({ employeeCode: z.string().nullable().optional() })')
  })

  it('names the letters of the roster for the letter strip', () => {
    expect(rosterLetters([{ name: 'luca' }, { name: 'Ada' }, { name: 'Bea' }, { name: 'Adele' }])).toEqual(['A', 'B', 'L'])
  })
})
