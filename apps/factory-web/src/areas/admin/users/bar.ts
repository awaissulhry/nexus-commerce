import { businessDate } from '@nexus/factory-domain/core/time'
import { FLOOR_USER_FILTERS, OFFICE_USER_FILTERS, PARTNER_USER_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin'
import { readTerm, rowTest } from '@nexus/factory-domain/views/filters/spec'
import { addressBar, termOfAddress } from '../../../list-frame/filters/model'
import type { User, Worker } from '../shared/api'
import type { Organisation } from './partners/api'

/**
 * N33 — the filter bars of Admin › Users: office people, floor workers, partner people, each list read whole by the page, so each bar
 * works in the page. The address holds the list, its tile and its bar (`?audience=&tile=&f=`); another list drops the two of the last.
 */

/** The list's tile (`all`: none is pressed) and its bar. */
export interface TileAddress {
  tile: string
  f: string
}

/** The tiles that are one state are the bar's state; "Two-factor off" holds only active people and speaks about two-factor. */
export const OFFICE_BAR = addressBar<typeof OFFICE_USER_FILTERS, TileAddress>(OFFICE_USER_FILTERS, {
  views: {
    key: 'tile',
    field: 'status',
    states: { invited: 'INVITED', suspended: 'SUSPENDED', deactivated: 'DEACTIVATED' },
    all: 'all',
    base: 'all',
    excludes: { noTwoFactor: ['INVITED', 'SUSPENDED', 'DEACTIVATED'] },
    about: { noTwoFactor: 'twoFactor' },
  },
})
export const FLOOR_BAR = addressBar<typeof FLOOR_USER_FILTERS, TileAddress>(FLOOR_USER_FILTERS, {
  views: { key: 'tile', field: 'status', states: { inactive: 'INACTIVE' }, all: 'all', base: 'all', excludes: { noPin: ['INACTIVE'], noBadge: ['INACTIVE'] }, about: { noPin: 'pin' } },
})
export const PARTNER_BAR = addressBar<typeof PARTNER_USER_FILTERS, TileAddress>(PARTNER_USER_FILTERS, {
  views: {
    key: 'tile',
    field: 'status',
    states: { invited: 'INVITED', suspended: 'SUSPENDED', deactivated: 'DEACTIVATED' },
    all: 'all',
    base: 'all',
    excludes: { endsSoon: ['INVITED', 'DEACTIVATED'] },
    about: { endsSoon: 'accessEnds' },
  },
})

const day = (instant: string | null | undefined): string | null => (instant ? businessDate(new Date(instant)) : null)

/** What a bar asks of a row; `anyStatus`: it asks the state, so the people who left show too. */
export interface BarTest<Row> {
  passes: (row: Row) => boolean
  anyStatus: boolean
}

export function officeTest(address: TileAddress, companyIds: readonly string[], now: Date = new Date()): BarTest<User> {
  const { asks } = readTerm(OFFICE_USER_FILTERS, OFFICE_BAR.term(address), () => true)
  return {
    anyStatus: asks.has('status'),
    passes: rowTest<typeof OFFICE_USER_FILTERS, User>(
      OFFICE_USER_FILTERS,
      asks,
      {
        role: (user) => (user.roles.length > 0 ? user.roles.map((role) => role.roleId) : 'NONE'),
        status: (user) => user.status,
        // As the column says it: an invited or a deactivated person has none.
        twoFactor: (user) => (user.status === 'INVITED' || user.status === 'DEACTIVATED' ? null : user.mfaEnabled ? 'ON' : 'OFF'),
        // A role for all companies applies in each.
        company: (user) => user.roles.flatMap((role) => (role.allCompanies ? companyIds : role.companyIds)),
        lastSignIn: (user) => day(user.lastSignInAt),
      },
      businessDate(now),
    ),
  }
}

export function floorTest(address: TileAddress): BarTest<Worker> {
  const { asks } = readTerm(FLOOR_USER_FILTERS, FLOOR_BAR.term(address), () => true)
  return {
    anyStatus: asks.has('status'),
    passes: rowTest<typeof FLOOR_USER_FILTERS, Worker>(
      FLOOR_USER_FILTERS,
      asks,
      {
        role: (worker) => (worker.roles.length > 0 ? worker.roles.map((role) => role.roleId) : 'NONE'),
        site: (worker) => worker.siteId,
        status: (worker) => worker.status,
        pin: (worker) => (worker.pinMustChange ? 'MUST_CHANGE' : worker.hasPin ? 'SET' : 'NONE'),
        language: (worker) => worker.locale,
      },
      businessDate(new Date()),
    ),
  }
}

/** The portal role a partner person holds (the `partner-…` ones are what they may do beside it). */
export const portalRoleOf = (user: Pick<User, 'roles'>): string | null => user.roles.find((held) => !held.roleKey.startsWith('partner-'))?.roleKey ?? null

export function partnerTest(address: TileAddress, organisations: readonly Pick<Organisation, 'party'>[], now: Date): BarTest<User> {
  const { asks } = readTerm(PARTNER_USER_FILTERS, PARTNER_BAR.term(address), () => true)
  // An organisation the person may not see is no choice, and a link that names one finds nothing.
  const seen = new Set(organisations.map((entry) => entry.party.id))
  return {
    anyStatus: asks.has('status'),
    passes: rowTest<typeof PARTNER_USER_FILTERS, User>(
      PARTNER_USER_FILTERS,
      asks,
      {
        organisation: (user) => (user.partyId && seen.has(user.partyId) ? user.partyId : null),
        kind: (user) => user.partnerKind,
        role: portalRoleOf,
        status: (user) => user.status,
        accessEnds: (user) => ({ day: day(user.accessUntil), open: user.status !== 'DEACTIVATED' }),
        lastSignIn: (user) => day(user.lastSignInAt),
      },
      businessDate(now),
    ),
  }
}

export interface UsersAddress<Audience extends string = string> extends TileAddress {
  audience: Audience
}

/** The tile and the bar of the address; the list itself is the page's to choose (its rights). A tile of another list is none. */
export function tileAddressOf(params: { get(name: string): string | null } | null | undefined, tiles: readonly string[]): TileAddress {
  const tile = params?.get('tile') ?? ''
  return { tile: tiles.includes(tile) ? tile : 'all', f: termOfAddress(params) }
}

/** The address's query (`first`: the list the page opens with, left out); the page's other terms (`new`) go. */
export function usersQueryOf(address: UsersAddress, first: string): string {
  const out = new URLSearchParams()
  if (address.audience !== first) out.set('audience', address.audience)
  if (address.tile !== 'all') out.set('tile', address.tile)
  if (address.f) out.set('f', address.f)
  return out.toString()
}
