import { describe, expect, it } from 'vitest'
import { boxPhotosBefore, photoBackRefusal } from './box-photo'

const now = new Date('2026-12-22T10:00:00.000Z')
const ago = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000)

describe('a photo of the packed box', () => {
  it('is taken back by its maker within the hour, by nobody else', () => {
    expect(photoBackRefusal({ makerId: 'pia', at: ago(59), officeUses: false }, 'pia', now)).toBeNull()
    expect(photoBackRefusal({ makerId: 'pia', at: ago(60), officeUses: false }, 'pia', now)).toBeNull()
    expect(photoBackRefusal({ makerId: 'pia', at: ago(61), officeUses: false }, 'pia', now)).toBe('TOO_LATE')
    expect(photoBackRefusal({ makerId: 'pia', at: ago(1), officeUses: false }, 'omar', now)).toBe('NOT_YOURS')
    // Nobody knows who took it: nobody on the floor takes it back.
    expect(photoBackRefusal({ makerId: null, at: ago(1), officeUses: false }, 'pia', now)).toBe('NOT_YOURS')
  })

  it('is not taken back once the office uses it', () => {
    expect(photoBackRefusal({ makerId: 'pia', at: ago(1), officeUses: true }, 'pia', now)).toBe('OFFICE_USES')
    expect(photoBackRefusal({ makerId: 'pia', at: ago(1), officeUses: true }, 'omar', now)).toBe('NOT_YOURS')
  })

  it('is deleted a year after it was made', () => {
    expect(boxPhotosBefore(now).toISOString()).toBe('2025-12-22T10:00:00.000Z')
  })
})
