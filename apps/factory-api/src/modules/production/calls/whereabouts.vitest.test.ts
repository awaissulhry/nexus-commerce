import { describe, expect, it } from 'vitest'
import type { CommandCaller } from '../../../core/command'
import { pickedAt } from './whereabouts'

describe('when a department was picked', () => {
  it('is asked inside a press for a person hurt, so it never fails: what cannot be read is no pick of now', async () => {
    const broken = { withClient: () => Promise.reject(new Error('no answer of the database')) } as unknown as CommandCaller
    await expect(pickedAt(broken, { deviceId: 'd' })).resolves.toBeNull()
  })
})
