import type { ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { designScreen } from '../record/fixtures'

vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** "Send back" says before the press who of the customer hears it, or that nobody does and why. */

const send = designScreen.cases.find((item) => item.id === 'repair-send')!.model as unknown as { model: { repair: { party: { legalName: string } } } }
const says = (hearsOfIt: { people: number; inPortal: number } | null, locale: 'en' | 'it' = 'en') =>
  textOf(renderView(designScreen.view as ComponentType<{ model: unknown }>, { ...send, model: { ...send.model, repair: { ...send.model.repair, hearsOfIt } } }, locale))

describe('who hears that a repaired garment goes back', () => {
  const customer = send.model.repair.party.legalName
  it('counts them; with nobody it says why, and what to do', () => {
    expect(says({ people: 1, inPortal: 4 })).toContain(`1 person of ${customer} hears it a few seconds later`)
    expect(says({ people: 3, inPortal: 4 })).toContain(`3 people of ${customer} hear it a few seconds later`)
    expect(says({ people: 0, inPortal: 4 })).toContain(`Nobody of ${customer} may read returns in the portal, so nobody is told. Tell them yourself.`)
    expect(says({ people: 0, inPortal: 0 })).toContain(`Nobody of ${customer} uses the portal, so nobody is told. Tell them yourself.`)
    expect(says({ people: 0, inPortal: 4 }, 'it')).toContain(`Nessuno di ${customer} può leggere i resi nel portale`)
    expect(says(null)).not.toMatch(/hears? it a few seconds later|nobody is told/)
  })

  it('has a way back: said before the press, and in the menu of a garment that was sent', () => {
    expect(says(null)).toContain('Pressed by mistake? Take it back with Undo')
    expect(says(null, 'it')).toContain('Riprendilo con Annulla')
    const sent = (dialog: object | null, annulled = true) =>
      textOf(renderView(designScreen.view as ComponentType<{ model: unknown }>, { ...send, model: { ...send.model, repair: { ...send.model.repair, stage: 'SHIPPED', hearsOfIt: null, backNote: { number: 'DDT-7', annulled } }, dialog } }, 'en'))
    const asked = sent({ kind: 'takeBack', reason: '' })
    expect(asked).toContain('DDT DDT-7 is annulled and keeps its number: take its paper out of the box. The next sending gets a new one.')
    expect(sent({ kind: 'takeBack', reason: '' }, false)).toContain('DDT DDT-7 stays as it is and goes with the next sending.')
    expect(asked).toContain('Whoever of the customer was told that it is on its way hears that it has not left yet.')
  })
})
