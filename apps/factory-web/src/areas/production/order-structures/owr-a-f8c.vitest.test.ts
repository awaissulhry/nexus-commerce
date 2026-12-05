import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tellOrderTeamsChanged, useOrderTeamsChanged } from '../teams/teams-changed'
import type { StructureRow } from './api'
import { ORDER_ONE, STRUCTURES } from './fixtures'
import { noTeamNoteOf } from './model'

/**
 * owr-a-f8c (the lead's YES on the two f8b follow-ups, 2026-12-05):
 *   (1) "confirmed before the rule" exact — the structures read says per team whether Confirm gives it (`takesOrders`: of the structure's
 *       company, ACTIVE, taking orders); the note names only such teams, and a structure naming none gives no note;
 *   (2) the reverse event — the Order structure part tells "the order's teams changed" after a structure saved, back to the rules and a rule
 *       saved (each re-plans a confirmed order's teams); the Team part below reads its teams again. Made-up data (fixtures.ts).
 * No DOM here (node): React's useEffect runs its effect at once, so the hook's listener is the real one on a plain event target.
 */

const effects = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect()
    if (cleanup) effects.cleanups.push(cleanup)
  },
}))

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const NONE = { rows: [], version: 1 }
const race = STRUCTURES.find((row) => row.id === 's-race')!
const noor = race.teams[0]!
const kian = STRUCTURES.find((row) => row.id === 's-gloves')!.teams[0]!
const withTeams = (teams: StructureRow['teams']): readonly StructureRow[] => STRUCTURES.map((row) => (row.id === 's-race' ? { ...row, teams } : row))

describe('(1) the note names only a team Confirm gives', () => {
  it('a structure naming only a closed team (or one taking no orders): no note', () => {
    expect(noTeamNoteOf(ORDER_ONE, withTeams([{ ...noor, takesOrders: false }]), NONE)).toBeNull()
  })
  it('one taking team + one closed: only the taking team named; "before" as f8b says it', () => {
    expect(noTeamNoteOf(ORDER_ONE, withTeams([{ ...kian, takesOrders: false }, { ...noor, takesOrders: true }]), NONE)).toEqual({ teams: ['Team Noor'], before: true })
    expect(noTeamNoteOf(ORDER_ONE, withTeams([{ ...kian, takesOrders: false }, { ...noor, takesOrders: true }]), { rows: [], version: 2 })).toEqual({ teams: ['Team Noor'], before: false })
  })
  it('an older server (no takesOrders): the team counts, as before', () => {
    expect(noTeamNoteOf(ORDER_ONE, STRUCTURES, NONE)).toEqual({ teams: ['Team Noor'], before: true })
  })
  it('the residual named in the model: only the seconds before the worker\'s structuresAtConfirm', () => {
    const model = source('./model.ts')
    expect(model).toContain('team.takesOrders !== false && !named.has(team.id)')
    expect(model).toContain('The one residual left')
    expect(model).not.toContain('Left as it is (no web fact for it)')
  })
})

describe('(2) the Team part reads its teams again when the Order structure part tells it', () => {
  const saved = globalThis.window
  afterEach(() => {
    for (const cleanup of effects.cleanups.splice(0)) cleanup()
    ;(globalThis as { window?: unknown }).window = saved
  })

  it('the event fired for its order → its read runs again; another order\'s → nothing; gone with the part → nothing', () => {
    // a server-side test: the helper's window is a plain event target here
    ;(globalThis as { window?: unknown }).window = new EventTarget()
    let reads = 0
    useOrderTeamsChanged('order-100', () => {
      reads += 1
    })
    tellOrderTeamsChanged('order-100')
    expect(reads).toBe(1)
    tellOrderTeamsChanged('order-200')
    expect(reads).toBe(1)
    for (const cleanup of effects.cleanups.splice(0)) cleanup()
    tellOrderTeamsChanged('order-100')
    expect(reads).toBe(1)
  })

  it('the Team part listens with its stable read and skips its own tell; the structure part tells at its three points, one read each', () => {
    const team = source('../teams/parts/OrderTeamPart.tsx')
    expect(team).toContain('const load = useCallback(() => {')
    expect(team).toContain('useOrderTeamsChanged(orderId, changedElsewhere)')
    expect(team).toContain('if (!telling.current) load()')
    expect(team).toContain('tellOrderTeamsChanged(answer.orderId)')
    const part = source('./parts/OrderStructurePart.tsx')
    // save, back to the rules, a rule saved
    expect(part.match(/tellOrderTeamsChanged\(orderId\)/g)?.length).toBe(3)
    expect(part).toContain('onSaved: () => {\n      load(false)\n      tellOrderTeamsChanged(orderId)\n    },')
    expect(part).toContain('if (withTeams) void readTeams(id)')
    // the only direct read left is the listener's
    expect(part.match(/void readTeams\(readId\.current\)/g)?.length).toBe(1)
  })
})
