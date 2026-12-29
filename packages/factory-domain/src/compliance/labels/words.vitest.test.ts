import { describe, expect, it } from 'vitest'
import { readFibre } from '../textile-rules/fibres'
import type { CompositionPart } from './rules'
import { STANDARD_LABEL_HEIGHTS, standardSize } from './standard'
import { eachOnce, fibresOnLabel, pointOnLabel } from './words'

const said = (composition: readonly CompositionPart[], languages: readonly string[]) => fibresOnLabel(composition, languages, (value) => value)
const part = (name: string, ...fibres: readonly (readonly [string, string])[]): CompositionPart => ({ part: name, fibres: fibres.map(([percent, fibre]) => ({ percent, fibre })) })

describe('the fibres of a garment label, in the languages of the label', () => {
  it('one language: the label says them in it, whatever language they were typed in', () => {
    expect(said([part('outer fabric', ['88', 'polyamide'], ['12', 'elastane'])], ['it'])).toEqual({ lines: ['tessuto esterno: 88% poliammide, 12% elastan'], unnamed: [] })
    expect(said([part('fodera', ['100', 'poliestere'])], ['en'])).toEqual({ lines: ['lining: 100% polyester'], unnamed: [] })
  })

  it('a first suit of a maker who sells in Italy: the material was typed in Italian, is on file by its English name, and is Italian again on the label', () => {
    expect(readFibre('poliestere')).toMatchObject({ kind: 'ANNEX', fibre: { key: 'polyester' } })
    expect(said([part('lining', ['100', 'polyester'])], ['it'])).toEqual({ lines: ['fodera: 100% poliestere'], unnamed: [] })
    expect(['chest', 'waist', 'height'].map((point) => pointOnLabel(point, ['it']))).toEqual(['petto', 'vita', 'altezza'])
  })

  it('two languages: both, in the order of the label, and a word that is the same in both once', () => {
    expect(said([part('lining', ['100', 'polyester'])], ['it', 'en']).lines).toEqual(['fodera / lining: 100% poliestere / polyester'])
    expect(said([part('padding', ['60', 'cashmere'], ['40', 'wool'])], ['en', 'it']).lines).toEqual(['padding / imbottitura: 60% cashmere, 40% wool / lana'])
  })

  it('a trade mark or an old word gives the official name', () => {
    expect(said([part('shell', ['88', 'Cordura'], ['12', 'Lycra'])], ['it', 'en']).lines).toEqual(['tessuto esterno / outer fabric: 88% poliammide / polyamide, 12% elastan / elastane'])
  })

  it('a language whose official name is not on file is told to the office, never made up', () => {
    expect(said([part('lining', ['100', 'polyester'])], ['it', 'de'])).toEqual({ lines: ['fodera: 100% poliestere'], unnamed: [{ language: 'de', fibres: ['polyester'] }] })
    expect(said([part('lining', ['100', 'polyester'])], ['de'])).toEqual({ lines: ['lining: 100% polyester'], unnamed: [{ language: 'de', fibres: ['polyester'] }] })
    // Italian has no certain name of this one: the whole part is said in English, never half of it in each.
    expect(said([part('outer fabric', ['70', 'polyethylene'], ['30', 'cotton'])], ['it', 'en'])).toEqual({ lines: ['outer fabric: 70% polyethylene, 30% cotton'], unnamed: [{ language: 'it', fibres: ['polyethylene'] }] })
  })

  it('what somebody typed by hand stands as it was typed', () => {
    const typed = [part('lining', ['100', 'polyester']), part('Xxxxxx', ['100', 'Xxxxxxxxx'])]
    expect(said(typed, ['it', 'de'])).toEqual({ lines: ['fodera: 100% poliestere', 'Xxxxxx: 100% Xxxxxxxxx'], unnamed: [] })
    expect(said([part('shell', ['100', 'seed fibre'])], ['it']).lines).toEqual(['shell: 100% seed fibre'])
  })
})

describe('the measures of the body, in the languages of the label', () => {
  it('known places in each language, once; an unknown one as it was typed', () => {
    expect(pointOnLabel('chest', ['it', 'en'])).toBe('petto / chest')
    expect(pointOnLabel('Giro petto', ['en'])).toBe('chest')
    expect(pointOnLabel('hand_girth', ['it', 'en'])).toBe('hand girth')
    expect(pointOnLabel('height', ['de'])).toBe('Körpergröße')
    expect(pointOnLabel('height', ['sv'])).toBe('height')
  })
  it('each word once, whatever its capitals', () => {
    expect(eachOnce(['Polyester', 'polyester', 'poliestere'])).toBe('Polyester / poliestere')
  })
})

describe('the standard label takes the height that it needs', () => {
  const holds = (from: number) => ({ heightMm }: { readonly heightMm: string }) => (Number(heightMm) >= from ? [] : [{ path: 'heightMm' }])
  it('the shortest that holds everything; none: the usual one', () => {
    expect(standardSize(holds(60))).toEqual({ widthMm: '50.00', heightMm: '80.00' })
    expect(standardSize(holds(81))).toEqual({ widthMm: '50.00', heightMm: '100.00' })
    expect(standardSize(holds(150))).toEqual({ widthMm: '50.00', heightMm: STANDARD_LABEL_HEIGHTS.at(-1) })
    expect(standardSize(holds(151))).toEqual({ widthMm: '50.00', heightMm: '80.00' })
    expect(standardSize(() => [{ path: 'makerName' }])).toEqual({ widthMm: '50.00', heightMm: '80.00' })
  })
})
