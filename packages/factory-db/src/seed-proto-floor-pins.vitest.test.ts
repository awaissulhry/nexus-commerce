import { describe, expect, it } from 'vitest'
import { hashPin, pinKeyring, pinProblems, verifyPin } from '@nexus/factory-domain/auth/floor/pin'
import { SEED_PIN_PEPPER, SEED_WORKER_PIN } from '../seed/floor-auth'
import { FLOOR_ROLES, FLOOR_SIGN_IN as ROUND_1 } from '../seed-proto/10-people'
import { FLOOR_SIGN_IN as ROUND_2 } from '../seed-proto/65-structure'

/**
 * owr-s1-pack3 (the data pack's ROUND 3; the lead 2026-12-03): every floor person of the pack signs in on the floor — a floor role as P
 * names them and a made-up PIN that passes the app's PIN rules and opens with the LOCAL pepper only (the base seed's way,
 * seed/floor-auth.ts). The real sign-in through the floor API is proved on a copy of the look copy (the READY's trial).
 */
const ALL = { ...ROUND_1, ...ROUND_2 }
const COST = { logN: 12, r: 8, p: 1 } as const

describe('the pack floor people: a floor role and a PIN each (round 3)', () => {
  it('all 14 floor people of rounds 1 and 2, with P\'s roles: three team leaders, two quality checkers, the rest operators', () => {
    expect(Object.keys(ROUND_1).sort()).toEqual(['carla', 'lena', 'omar', 'pavel', 'petra', 'pia', 'quinn', 'stan', 'tilde'])
    expect(Object.keys(ROUND_2).sort()).toEqual(['chen', 'tariq', 'wade', 'wes', 'willa'])
    const byRole = (role: string) => Object.entries(ALL).filter(([, entry]) => entry.role === role).map(([first]) => first).sort()
    expect(byRole('team_leader')).toEqual(['lena', 'tariq', 'tilde'])
    expect(byRole('floor_inspector')).toEqual(['chen', 'quinn'])
    expect(byRole('operator')).toEqual(['carla', 'omar', 'pavel', 'petra', 'pia', 'stan', 'wade', 'wes', 'willa'])
    for (const entry of Object.values(ALL)) expect(FLOOR_ROLES).toContain(entry.role)
  })

  it('every PIN passes the app\'s PIN rules for its own employee code; each is its own, never the seed workers\' PIN', () => {
    for (const [first, entry] of Object.entries(ALL)) expect(pinProblems(entry.pin, { employeeCode: `PROTO-A1-${first.toUpperCase()}` }), first).toEqual([])
    const pins = Object.values(ALL).map((entry) => entry.pin)
    expect(new Set(pins).size).toBe(pins.length)
    expect(pins).not.toContain(SEED_WORKER_PIN)
  })

  it('a PIN hashed the pack\'s way opens with the local pepper and with no other', async () => {
    const pin = ROUND_1.omar!.pin
    const hash = await hashPin(pin, pinKeyring(SEED_PIN_PEPPER), COST)
    expect(await verifyPin(pin, hash, pinKeyring(SEED_PIN_PEPPER))).toEqual({ ok: true, needsRehash: true })
    expect((await verifyPin(pin, hash, pinKeyring('a-made-up-pin-pepper-of-at-least-thirty-two-chars'))).ok).toBe(false)
  })
})
