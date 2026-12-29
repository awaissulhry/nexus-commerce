import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { headRoom } from './head-room'

describe('what has the focus stands below the head that stays at the top', () => {
  it('the room is as high as the head, and a little air; none where the head moves along', () => {
    expect(headRoom({ sticks: true, height: 49 })).toBe(57)
    expect(headRoom({ sticks: true, height: 120.4 })).toBe(129)
    expect(headRoom({ sticks: false, height: 96 })).toBe(0)
    expect(headRoom(null)).toBe(0)
  })

  it('the office and the portal ask it of the part that scrolls', () => {
    const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('../../shell/office/view/OfficeShellView.tsx')).toMatch(/useHeadRoom\(body, '\.fw-office-page', '\.fw-office-subheader', model\.path\)/)
    expect(read('../../portal/shell/view/PortalShellView.tsx')).toMatch(/useHeadRoom\(body, '\.fw-ppage', '\.fw-pband', model\.path\)/)
    expect(read('../../shell/office/office-shell.css')).toMatch(/\.fw-office-page \{[^}]*overflow: auto;/)
    expect(read('../../portal/shell/portal-shell.css')).toMatch(/\.fw-ppage \{[^}]*overflow: auto;/)
  })
})
