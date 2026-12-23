import { describe, expect, it } from 'vitest'
import { withoutName } from './person-left-out'

const out = (text: string, name: string) => withoutName(text, name).text

describe('a name goes, the wish stays', () => {
  it('a sentence whose words are only words of a name by chance stays whole, and says nothing of a name', () => {
    const whole: readonly (readonly [string, string])[] = [
      ['Maniche più lunghe di 2 cm', 'Paolo Di Stefano'],
      ['Protezione della schiena: la più alta', 'Marco La Rosa'],
      ['Longer sleeves, black zip', 'Max Black'],
      ['Fodera rosa', 'Rosa Bianchi'],
      ['Een zip van leer', 'Jan van Dijk'],
      ['Van leer, met een zip', 'Jan van Dijk'],
      ['Max 2 cm longer', 'Max Black'],
    ]
    for (const [text, name] of whole) expect(withoutName(text, name), text).toEqual({ text, left: false })
  })

  it('first and last name together, in either order, however they are written', () => {
    expect(withoutName('Bianchi Rosa, 2 cm', 'Rosa Bianchi')).toEqual({ text: '…, 2 cm', left: true })
    expect(out('for rosa bianchi: longer sleeves', 'Rosa Bianchi')).toBe('for …: longer sleeves')
    expect(out('Bianchi, Rosa - red zips', 'Rosa Bianchi')).toBe('… - red zips')
    expect(out('Tuta per jose garcia lopez.', 'José García López')).toBe('Tuta per ….')
  })

  it('the last name alone where it is written with a capital, with its small words; the rest of the sentence stays', () => {
    expect(out('Rossi wants longer sleeves', 'Marco Rossi')).toBe('… wants longer sleeves')
    expect(out('For TESTONI, race of May', 'Orlando Testoni')).toBe('For …, race of May')
    expect(out('Per Di Stefano: maniche più lunghe di 2 cm', 'Paolo Di Stefano')).toBe('Per …: maniche più lunghe di 2 cm')
    expect(out('Suit of Garcia-Lopez', 'José García López')).toBe('Suit of …')
    expect([out("Rossi's suit: longer sleeves", 'Marco Rossi'), out('ROSSI’S suit', 'Marco Rossi')]).toEqual(["…'s suit: longer sleeves", '…’S suit'])
    expect(out("Collo di D’Angelo più basso", "Ugo D'Angelo")).toBe('Collo di … più basso')
  })

  it('a record that writes the last name first, with a comma, or only one name', () => {
    expect(out('Rossi: red zips, Marco said', 'Rossi, Marco')).toBe('…: red zips, Marco said')
    expect(out('Ronaldo: red zips', 'Ronaldo')).toBe('…: red zips')
    expect(withoutName('Red zips', '')).toEqual({ text: 'Red zips', left: false })
  })

  it('a remark in brackets is no name', () => {
    expect(withoutName('Made to measure', 'Rider 8 A (made-up)')).toEqual({ text: 'Made to measure', left: false })
    expect(out('Team colours for Rossi', 'Marco Rossi (Team B)')).toBe('Team colours for …')
  })

  it('never a part of another word, and never a name of two letters', () => {
    expect(out('Rossini cut, Li said', 'Mei Li')).toBe('Rossini cut, Li said')
    expect(out('Rossini cut', 'Marco Rossi')).toBe('Rossini cut')
  })
})
