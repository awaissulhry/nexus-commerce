import { describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '../roles/templates'
import { signsOnFloor } from './first-pin'

describe('the ready-made floor roles that sign with the PIN', () => {
  it('are these three: a new one here means that people who chose their PIN with a badge alone would sign with it', () => {
    const floor = ROLE_TEMPLATES.filter((role) => role.audience === 'floor')
    expect(floor.length).toBeGreaterThan(3)
    // Red? Read the note at floorTemplate (auth/roles/templates.ts): the release has to clear the PINs of who holds the role already.
    expect(floor.filter((role) => signsOnFloor([role])).map((role) => role.key).sort()).toEqual(['floor_inspector', 'team_leader', 'technician'])
  })
})
