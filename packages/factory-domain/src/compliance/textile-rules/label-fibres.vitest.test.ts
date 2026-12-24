import { describe, expect, it } from 'vitest'
import { labelFibres, type LineFacts } from './composition'

/** What a garment label prints of its fibres, and which textile parts nobody named fibres for (made-up materials). */
const line = (seq: number, kind: string, fibres: readonly { fibre: string; percent: string }[] | null): LineFacts =>
  ({ seq, placement: null, qty: '1', uom: 'M2', material: { id: `m${seq}`, code: `T-${seq}`, name: `Material ${seq}`, kind, composition: fibres, animalOrigin: kind === 'LEATHER', attributes: null, units: { baseUom: 'M2' } } }) as unknown as LineFacts
const POLYESTER = [{ fibre: 'polyester', percent: '100' }]
const LEATHER = line(10, 'LEATHER', null)

describe('the fibres of a garment label', () => {
  it('a leather product without a textile part waits for nothing', () => {
    expect(labelFibres([], [LEATHER, line(20, 'TRIM', null), line(30, 'PROTECTOR', null), line(40, 'THREAD', null)])).toEqual({ composition: [], missing: [], materials: [] })
  })

  it('a lining without fibres is said, with its material; filled in on the material, the label prints it', () => {
    expect(labelFibres([], [LEATHER, line(20, 'LINING', null)])).toEqual({ composition: [], missing: ['LINING'], materials: [{ id: 'm20', code: 'T-20', name: 'Material 20', part: 'LINING', lacks: 'FIBRES', key: 'LINING|FIBRES|m20' }] })
    expect(labelFibres([], [LEATHER, line(20, 'LINING', POLYESTER)])).toEqual({ composition: [{ part: 'lining', fibres: POLYESTER }], missing: [], materials: [] })
  })

  it("the label's own words stand; only the part it does not name is read from the materials", () => {
    const typed = [{ part: 'Fodera', fibres: [{ fibre: 'cotton', percent: '100' }] }]
    expect(labelFibres(typed, [line(10, 'TEXTILE', POLYESTER), line(20, 'LINING', null)])).toEqual({ composition: [...typed, { part: 'outer fabric', fibres: POLYESTER }], missing: [], materials: [] })
    expect(labelFibres(typed, [line(10, 'TEXTILE', null), line(20, 'LINING', null)]).missing).toEqual(['SHELL'])
  })

  it('two fabrics with fibres in one part, one without a weight: the weight is what is missing', () => {
    const cotton = [{ fibre: 'cotton', percent: '100' }]
    const said = labelFibres([], [line(10, 'TEXTILE', POLYESTER), line(20, 'TEXTILE', cotton)])
    expect(said.missing).toEqual(['SHELL'])
    expect(said.materials.map(({ code, lacks }) => [code, lacks])).toEqual([['T-10', 'WEIGHT'], ['T-20', 'WEIGHT']])
  })

  it('a cotton substitute for a polyester lining: the label never says polyester by itself, whether the list says it or the label was written from it', () => {
    const cotton = line(21, 'LINING', [{ fibre: 'cotton', percent: '100' }]).material
    const swapped = { ...line(20, 'LINING', POLYESTER), replacedBy: [cotton] }
    for (const typed of [[], [{ part: 'lining', fibres: POLYESTER }], [{ part: 'Inserti', fibres: POLYESTER }]]) {
      const said = labelFibres(typed, [LEATHER, swapped])
      expect(JSON.stringify(said.composition)).not.toContain('polyester')
      expect(said.missing).toEqual(['LINING'])
      expect(said.materials).toMatchObject([{ name: 'Material 20', by: 'Material 21', lacks: 'SUBSTITUTE', key: 'LINING|SUBSTITUTE|m20|m21' }])
    }
    // The other parts keep their words; a substitute made of the same changes nothing.
    expect(labelFibres([{ part: 'outer', fibres: POLYESTER }], [line(10, 'TEXTILE', POLYESTER), swapped]).composition).toEqual([{ part: 'outer', fibres: POLYESTER }])
    expect(labelFibres([], [{ ...swapped, replacedBy: [line(22, 'LINING', POLYESTER).material] }])).toMatchObject({ composition: [{ part: 'lining' }], missing: [] })
  })

  it('a cotton in place of leather: the garment has a textile part that its list does not know, and the label is not silent about it', () => {
    const cotton = line(11, 'TEXTILE', [{ fibre: 'cotton', percent: '100' }]).material
    const swapped = { ...LEATHER, replacedBy: [cotton] }
    expect(labelFibres([], [swapped])).toMatchObject({ composition: [], missing: ['SHELL'], materials: [{ id: 'm10', by: 'Material 11', part: 'SHELL', lacks: 'SUBSTITUTE', key: 'SHELL|SUBSTITUTE|m10|m11' }] })
    // Beside a polyester shell: "100 % polyester" is no longer true of the outer fabric; the lining keeps its words.
    for (const typed of [[], [{ part: 'outer fabric', fibres: POLYESTER }]]) {
      const said = labelFibres(typed, [swapped, line(20, 'TEXTILE', POLYESTER), line(30, 'LINING', POLYESTER)])
      expect(said.composition).toEqual([{ part: 'lining', fibres: POLYESTER }])
      expect(said.missing).toEqual(['SHELL'])
    }
    // Leather in place of leather asks nothing.
    expect(labelFibres([], [{ ...LEATHER, replacedBy: [line(12, 'LEATHER', null).material] }])).toEqual({ composition: [], missing: [], materials: [] })
  })

  it('a part in the words of the writer that nobody here knows: nothing is said missing, and nothing is added', () => {
    const own = [{ part: 'Inserti', fibres: POLYESTER }]
    expect(labelFibres(own, [line(10, 'TEXTILE', null)])).toEqual({ composition: own, missing: [], materials: [] })
  })
})
