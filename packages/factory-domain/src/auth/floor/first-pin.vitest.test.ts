import { describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '../roles/templates'
import { signsOnFloor } from './first-pin'

describe('the ready-made floor roles that sign with the PIN', () => {
  it('are these three: a new one here means that the PIN of every holder stops with the release', () => {
    const floor = ROLE_TEMPLATES.filter((role) => role.audience === 'floor')
    expect(floor.length).toBeGreaterThan(3)
    // Red? Read the note at floorTemplate (auth/roles/templates.ts): every holder's PIN stops with that release, and each needs a new one.
    expect(floor.filter((role) => signsOnFloor([role])).map((role) => role.key).sort()).toEqual(['floor_inspector', 'team_leader', 'technician'])
  })
})
