import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { drawerClosesOnEscape } from './drawerEscape'

describe('order drawer Esc', () => {
  it('an Esc the Edit address dialog took closes only the dialog; an Esc no one took closes the drawer', () => {
    // The page order: the DS Modal listens on document (runs first), the drawer on window (runs after it).
    const target = new EventTarget()
    let modalClosed = false
    let drawerClosed = false
    const modalOpen = true
    target.addEventListener('keydown', (e) => { if (modalOpen) { e.preventDefault(); modalClosed = true } })
    target.addEventListener('keydown', (e) => {
      if (drawerClosesOnEscape({ key: (e as Event & { key: string }).key, defaultPrevented: e.defaultPrevented })) drawerClosed = true
    })
    const esc = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' })
    target.dispatchEvent(esc)
    expect(modalClosed).toBe(true)
    expect(drawerClosed).toBe(false)

    expect(drawerClosesOnEscape({ key: 'Escape', defaultPrevented: false })).toBe(true)
    expect(drawerClosesOnEscape({ key: 'p', defaultPrevented: false })).toBe(false)
  })

  it('the DS Modal marks the Esc it takes as handled, and the drawer asks before it closes', () => {
    const modal = readFileSync(join(__dirname, '../../../../../../../packages/ui/src/components/Modal.tsx'), 'utf8')
    expect(modal).toMatch(/event\.key === 'Escape'[^\n]*event\.preventDefault\(\)/)
    const drawer = readFileSync(join(__dirname, '../OutboundOrderDrawer.tsx'), 'utf8')
    expect(drawer).toContain('if (drawerClosesOnEscape(e))')
  })
})
