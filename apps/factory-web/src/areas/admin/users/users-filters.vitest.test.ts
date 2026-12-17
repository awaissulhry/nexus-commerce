import { describe, expect, it } from 'vitest'
import { SITES, USERS, WORKERS } from '../shared/fixtures'
import { FLOOR_BAR, floorTest, OFFICE_BAR, officeTest, PARTNER_BAR, partnerTest, tileAddressOf, usersQueryOf } from './bar'
import { FLOOR_TILES, floorRows, OFFICE_TILES, officeRows, tileCounts } from './model'
import { ORGANISATIONS, PARTNER_USERS } from './partners/fixtures'
import { PARTNER_TILES, partnerTileCounts, partnerUserRows } from './partners/model'

/** N33: Admin › Users — each list's bar, its tiles under the bar and the search, and the address that keeps them. */

const NONE = { tile: 'all', f: '' }
const loaded = <T>(items: readonly T[]) => ({ items, problem: null }) as never

describe('N33: Users', () => {
  it('office: role, state, two-factor, where, last sign-in; the people who left show when the state is asked', () => {
    const role = USERS[2]!.roles[0]!.roleId
    const rows = (f: string) => officeRows(USERS, null, '', officeTest({ tile: 'all', f }, ['c']))
    expect(rows(`role:${role}`).every((user) => user.roles.some((held) => held.roleId === role))).toBe(true)
    expect(rows('status:DEACTIVATED')).toHaveLength(1)
    expect(rows('twoFactor:OFF').map((user) => user.mfaEnabled)).not.toContain(true)
    expect(rows('lastSignIn:none').every((user) => user.lastSignInAt === null)).toBe(true)
  })

  it('every tile counts under the bar and the search what it shows when it is pressed', () => {
    for (const f of ['', 'role:NONE', 'twoFactor:ON', 'lastSignIn:last-30-days', 'status:ACTIVE']) {
      const counts = tileCounts({ users: loaded(USERS), workers: loaded(WORKERS), f, query: 'a' })
      for (const tile of OFFICE_TILES) expect(counts[tile], `${f} ${tile}`).toBe(officeRows(USERS, tile, 'a', officeTest({ ...NONE, ...OFFICE_BAR.view({ tile: 'all', f }, tile) }, [])).length)
    }
    for (const f of ['', 'pin:NONE', `site:${SITES[0]!.id}`]) {
      const counts = tileCounts({ users: loaded(USERS), workers: loaded(WORKERS), f })
      for (const tile of FLOOR_TILES) expect(counts[tile], `${f} ${tile}`).toBe(floorRows(WORKERS, tile, '', [], floorTest({ ...NONE, ...FLOOR_BAR.view({ tile: 'all', f }, tile) })).length)
    }
    const now = new Date('2026-10-29T09:42:00.000Z')
    const organisations = ORGANISATIONS.organisations
    for (const f of [`organisation:${organisations[0]!.party.id}`, 'kind:SUPPLIER', 'accessEnds:none']) {
      const counts = partnerTileCounts(PARTNER_USERS, ORGANISATIONS.counts, now, { organisations, tile: null, query: '', f })
      for (const tile of PARTNER_TILES) expect(counts[tile], `${f} ${tile}`).toBe(partnerUserRows(PARTNER_USERS, organisations, tile, '', now, PARTNER_BAR.view({ tile: 'all', f }, tile).f).length)
    }
  })

  it('a tile that is one state is the bar’s state; "Two-factor off" gives way to the two-factor picked', () => {
    expect(OFFICE_BAR.term({ tile: 'suspended', f: '' })).toBe('status:SUSPENDED')
    expect(OFFICE_BAR.change({ tile: 'noTwoFactor', f: '' }, 'twoFactor:ON')).toEqual({ tile: 'all', f: 'twoFactor:ON' })
    expect(OFFICE_BAR.change({ tile: 'suspended', f: '' }, '')).toEqual({ tile: 'all', f: '' })
  })

  it('an organisation the person may not see is no filter that finds its people', () => {
    const person = PARTNER_USERS.find((user) => user.partyId)!
    expect(partnerTest({ tile: 'all', f: `organisation:${person.partyId}` }, [], new Date()).passes(person)).toBe(false)
  })

  it('the address keeps the list, the tile and the bar; a tile of another list is none', () => {
    const query = usersQueryOf({ audience: 'floor', tile: 'noPin', f: 'language:it' }, 'office')
    expect(tileAddressOf(new URLSearchParams(query), FLOOR_TILES)).toEqual({ tile: 'noPin', f: 'language:it' })
    expect(tileAddressOf(new URLSearchParams(query), OFFICE_TILES).tile).toBe('all')
    expect(usersQueryOf({ audience: 'office', ...NONE }, 'office')).toBe('')
  })
})
