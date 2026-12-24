import { describe, expect, it } from 'vitest'
import { readSizeAnswer, type SizeAnswerKind } from './size-answer.js'

const LETTERS = ['S', 'M', 'L', 'XL', 'XXL', '3XL']
const SHOES = ['41', '42', '43', '44', '45']
const SUITS = ['46', '48', '50', '52', '54']

const CASES: [string, SizeAnswerKind, string | undefined, (string | string[])?, string[]?][] = [
  // the ordered size is right
  ['Sì, va bene la M grazie', 'RIGHT', undefined], ['Si confermo', 'RIGHT', undefined], ['Perfetto, la M va bene. Grazie!', 'RIGHT', undefined],
  ['Ja, Größe M ist richtig.', 'RIGHT', undefined], ['Passt, danke.', 'RIGHT', undefined], ['Oui c’est la bonne taille', 'RIGHT', undefined], ['Sí, correcto', 'RIGHT', undefined],
  ['Yes, M is right', 'RIGHT', undefined], ['Ok', 'RIGHT', undefined], ['Ja, Größe 50 ist richtig.', 'RIGHT', undefined, '50', SUITS],
  // another size, with its name
  ['Buongiorno, meglio la L grazie. Sono alto 1,84 e peso 86 kg. La L è disponibile?', 'OTHER', 'L'], ['Buongiorno, meglio la l grazie', 'OTHER', 'L'],
  ['Non la M ma la L per favore', 'OTHER', 'L'], ['Ho ordinato la M ma vorrei la XL', 'OTHER', 'XL'], ['Vorrei una L invece della M', 'OTHER', 'L'],
  ['I need size L instead of M', 'OTHER', 'L'], ['please send large', 'OTHER', 'L'], ['No, 2XL please', 'OTHER', 'XXL'], ['3xl bitte', 'OTHER', '3XL'],
  ['Dann nehme ich lieber die 44.', 'OTHER', '44', '43', SHOES], ['Ich möchte Größe 44 statt 43', 'OTHER', '44', '43', SHOES],
  ['Je voudrais la taille L au lieu de M', 'OTHER', 'L'], ['Les deux en L, s’il vous plaît.', 'OTHER', 'L', ['M', 'L']], ['Prefiero la talla XL', 'OTHER', 'XL'], ['Mejor la L en vez de la M', 'OTHER', 'L'],
  // another size, nobody said which
  ['La taglia è sbagliata', 'OTHER', undefined], ['Ho bisogno di una più grande', 'OTHER', undefined], ['Ich brauche eine Nummer größer', 'OTHER', undefined], ['The M is wrong', 'OTHER', undefined],
  // they ask
  ['Avete la L?', 'QUESTION', 'L'], ['Is the L better for 1.84 m?', 'QUESTION', 'L'], ['Che taglia mi consigliate?', 'QUESTION', undefined], ['Ich habe normal 43, manchmal 44. Was passt?', 'QUESTION', undefined, '42', SHOES],
  ['Quelle taille pour 86 kg ?', 'QUESTION', undefined],
  // never a guess
  ['Ich habe normal 43, manchmal 44.', 'UNCLEAR', undefined, '43', SHOES], ['M oppure L', 'UNCLEAR', undefined], ['L o XL', 'UNCLEAR', undefined], ['Vorrei annullare l’ordine', 'UNCLEAR', undefined],
  ['L’altezza è 184 cm', 'UNCLEAR', undefined], ["l'ordine non è arrivato", 'UNCLEAR', undefined], ['Sono alto 1,84 m', 'UNCLEAR', undefined], ['Peso 52 kg', 'UNCLEAR', undefined, '48', SUITS],
  ['Consegna il 44 di via', 'UNCLEAR', undefined, 'M'], ['No', 'UNCLEAR', undefined], ['', 'UNCLEAR', undefined], ['Quando arriva', 'UNCLEAR', undefined],
]

describe('readSizeAnswer', () => {
  it.each(CASES)('%s → %s %s', (text, kind, size, ordered = 'M', sizes = LETTERS) => {
    expect(readSizeAnswer({ text, ordered, sizes })).toEqual({ kind, ...(size ? { size } : {}), by: 'RULE' })
  })
  it('a hostile text costs no time', () => {
    const started = Date.now()
    for (const word of ['M ', 'la m ', 'non m ', '? ']) readSizeAnswer({ text: word.repeat(100_000 / word.length), ordered: 'M', sizes: LETTERS })
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})
