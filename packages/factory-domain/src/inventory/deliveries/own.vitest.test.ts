import { describe, expect, it } from 'vitest'
import { MATERIAL_CODE, newMaterialAtTheDoor } from '../../product/materials/rules'
import { PARTY_CODE } from '../../parties/rules'
import { DOOR_KINDS, doorCode, doorUnits, guessKind, sameName } from './own'

describe('what comes in at the door', () => {
  it('gets a code its record takes, whatever the name', () => {
    expect(doorCode('material', 'Zip, nera 60 cm')).toBe('ZIP-NERA-60-CM')
    expect(doorCode('material', 'Zip, nera 60 cm', 3)).toBe('ZIP-NERA-60-CM-3')
    expect(doorCode('party', '  Conceria dell’Adda & Figli S.r.l. di Città  ')).toBe('CONCERIA-DELL-ADDA-F')
    for (const name of ['皮革', '--', 'È', 'A'.repeat(200), 'x y '.repeat(40)]) {
      for (const turn of [1, 50]) {
        expect(doorCode('material', name, turn)).toMatch(MATERIAL_CODE)
        expect(doorCode('party', name, turn)).toMatch(PARTY_CODE)
      }
    }
  })

  it('is made of every kind in each of its units', () => {
    for (const kind of DOOR_KINDS) for (const uom of doorUnits(kind)) expect(newMaterialAtTheDoor({ code: 'X-1', name: 'Made-up', kind, baseUom: uom }), `${kind} ${uom}`).toMatchObject({ ok: true })
  })

  it('leather may say later what it is, but always waits for its test; in pieces it is refused', () => {
    expect(newMaterialAtTheDoor({ code: 'P-1', name: 'Pelle', kind: 'LEATHER', baseUom: 'FT2' })).toMatchObject({ ok: true, material: { tannage: null, requiresCrViTest: true, crViLimitMgKg: '3', tracking: 'HIDE' } })
    expect(newMaterialAtTheDoor({ code: 'P-1', name: 'Pelle', kind: 'LEATHER', baseUom: 'PCS' })).toMatchObject({ ok: false, issues: [{ path: 'baseUom' }] })
  })

  it('guesses the kind from the name only by a whole word', () => {
    expect(['Pelle nera', 'Zip nera 60 cm', 'Fodera in rete', 'Fodera in pelle', 'Bottoni a pressione', 'Black leather', 'Filo rosso'].map(guessKind)).toEqual(['LEATHER', 'TRIM', 'LINING', 'LINING', 'HARDWARE', 'LEATHER', 'THREAD'])
    expect(['Articolo 77', 'Profilo', '', 'Zippo'].map(guessKind)).toEqual([null, null, null, null])
  })

  it('knows a name however it was typed', () => {
    expect(sameName(' Conceria  Rossi', 'conceria rossi ')).toBe(true)
    expect(sameName('Conceria Rossi', 'Conceria Rosso')).toBe(false)
  })
})
