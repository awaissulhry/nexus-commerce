import { describe, expect, it } from 'vitest'
import { emergencyLink, emergencyNumberOf, emergencyStart, emergencyText } from './emergency'

describe('the number to call when someone is badly hurt', () => {
  it("starts with the one of the site's country, and the office's own wins", () => {
    expect(['PK', 'pk', 'IT', 'DE', 'XX', '', null].map(emergencyStart)).toEqual(['1122', '1122', '112', '112', '112', '112', '112'])
    expect(emergencyNumberOf(null, 'PK')).toBe('1122')
    expect(emergencyNumberOf('115', 'PK')).toBe('115')
  })

  it('is one a phone can dial', () => {
    expect(emergencyText('  +92  42 1122 ')).toBe('+92 42 1122')
    expect(['112', '1122', '15'].map(emergencyText)).toEqual(['112', '1122', '15'])
    for (const bad of ['', '1', '+', 'help', '112a', '1'.repeat(21)]) expect(emergencyText(bad), bad).toBeNull()
    expect(emergencyLink('+92 42-1122')).toBe('tel:+92421122')
  })
})
