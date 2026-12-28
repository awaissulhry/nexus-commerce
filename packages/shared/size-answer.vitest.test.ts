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

/**
 * What buyers really write under "is the size right?". RIGHT may release a parcel, so it stands only for a yes without a
 * doubt; "La taglia non va bene" was once read as RIGHT.
 */
const PLAIN_YES = [
  'Sì', 'si', 'ok', 'Ok grazie', 'Va bene', 'Sì, va bene così', 'Confermo la taglia M', 'È giusta, grazie mille!', 'La M è giusta', 'Tutto ok 👍', '👍', 'm', 'Taglia M', 'Va benissimo, potete spedire. Buona giornata',
  'Yes', 'Yes please', 'Yes, that’s right. Thank you!', 'M is fine', 'It’s correct', 'I confirm', 'Perfect, thanks 🙂', 'All good, please ship it',
  'Ja', 'Ja, genau', 'Passt', 'M passt', 'Alles gut, danke', 'Ja, die Größe ist richtig. Viele Grüße', 'Stimmt so',
  'Oui', 'C’est bon', 'Oui, c’est la bonne taille, merci', 'Je confirme', 'Parfait, merci beaucoup', 'Sí', 'Vale', 'Sí, la talla está bien', 'Correcto, gracias', 'Todo perfecto',
  'Buonasera, confermo.\nCordiali saluti\nMaria Rossi', 'Todo bien con la M, gracias', 'Bonjour, M c’est parfait. Bonne soirée',
]
const A_PERSON_READS = [
  // the good word stands behind a "not"
  'La taglia non va bene', 'Buongiorno, la taglia che ho scelto non va bene', 'La taglia non è giusta', 'Non va bene la taglia M', 'Mi dispiace ma la taglia non va bene', 'Non sono sicuro', 'Non credo che vada bene',
  'Die Größe passt nicht', 'Das passt leider nicht', 'Die Größe ist nicht richtig', 'passt nicht', 'La taille ne convient pas', 'La taille n’est pas bonne', 'Ce n’est pas la bonne taille',
  'La talla no está bien', 'La talla no es correcta', 'The size is not correct', 'M is not right', 'The size is no good', 'That size does not look right', 'It won’t fit, not good', 'Unfortunately the size is not ok',
  // a yes with a "but", a wish or a doubt behind it
  'Sì, ma il colore non è giusto', 'sì ma…', 'Sì, vorrei cambiarla', 'perfetto, ma vorrei cambiare taglia', 'Tutto perfetto tranne la taglia', 'Ok, ma quando arriva', 'Yes please change it', 'Yes, but in black', 'Ja, bitte ändern', 'Ja, aber in Rot', 'Oui, je veux changer', 'Oui mais en noir', 'Sí, pero en rojo',
  'Io porto la L di solito ma qui M', 'I usually wear L but M is fine for this one', 'Je fais du M en général', 'M o L', 'La M va bene, però se avete la L preferisco la L', 'Vorrei la L ma se non c’è va bene la M', 'M va bene ma vorrei L', 'No, la M va bene',
  // a yes-word that asks for something
  'Please send the right size', 'Mandate la taglia giusta', 'Merci d’envoyer la bonne taille', 'Please correct the size', 'Mi conferma la taglia', 'Please confirm', 'La M dovrebbe andare bene', 'Penso di sì', 'Yes M is right, my height is 1.75',
  // no wish for another size either
  'Please do not change to L', 'La L non la voglio', 'Non cambiate in L', 'No, è sbagliata la taglia L, ho ordinato la M', 'Mi chiamo L. Rossi, la taglia va bene', 'Sì, grazie. S.', 'The size is right but the color is wrong', 'La taglia non è sbagliata', 'ok l', 'Grazie', '😡', 'Sì, è troppo grande', 'Oui, mais ma taille est L ou XL',
]
describe('what a buyer really writes', () => {
  it.each(PLAIN_YES)('a plain yes: %s', (text) => expect(readSizeAnswer({ text, ordered: 'M', sizes: LETTERS }).kind).toBe('RIGHT'))
  it.each(A_PERSON_READS)('a person reads: %s', (text) => expect(readSizeAnswer({ text, ordered: 'M', sizes: LETTERS })).toEqual({ kind: 'UNCLEAR', by: 'RULE' }))
  it.each([
    'Va bene se la cambio?', 'La M è troppo piccola?', 'Is M right?', 'size is ok, but where is my parcel?', 'Sì è giusta?', 'La taglia va bene? Ho dei dubbi',
  ])('a question never releases: %s', (text) => expect(readSizeAnswer({ text, ordered: 'M', sizes: LETTERS }).kind).toBe('QUESTION'))
  it.each(['È troppo grande', 'La taglia non è corretta, mi serve più grande', 'Ho sbagliato taglia', 'Too small', 'Zu klein', 'Trop grande', 'Die M ist zu eng'])('another size, nobody said which: %s', (text) => expect(readSizeAnswer({ text, ordered: 'M', sizes: LETTERS })).toEqual({ kind: 'OTHER', by: 'RULE' }))
  it.each([
    ['Vorrei la L se non è un problema', 'L'], ['No, la L', 'L'], ['L', 'L'], ['Bitte die L, nicht die M', 'L'], ['Ich nehme lieber L statt M', 'L'], ['Ja, aber lieber L', 'L'], ['Meglio la L. Grazie', 'L'], ['Je préfère la L', 'L'], ['Yes please change to L', 'L'],
  ])('another size: %s → %s', (text, size) => expect(readSizeAnswer({ text, ordered: 'M', sizes: LETTERS })).toEqual({ kind: 'OTHER', size, by: 'RULE' }))
  it.each(['Sono alto 180 e peso 52', 'consegna al numero 52 di via Roma', 'Via Roma 52', 'Il mio numero è 52 12 34', 'Hauptstraße 52', 'I weigh 52'])('a weight, a street, a telephone is no size: %s', (text) => expect(readSizeAnswer({ text, ordered: '50', sizes: SUITS }).kind).toBe('UNCLEAR'))
  it.each([['Meglio la 52', '52'], ['52', '52'], ['Taglia 52 per favore', '52'], ['Vorrei il numero 52', '52']])('and a size is one: %s', (text, size) => expect(readSizeAnswer({ text, ordered: '50', sizes: SUITS })).toEqual({ kind: 'OTHER', size, by: 'RULE' }))
  it('two sizes were ordered on purpose', () => expect(readSizeAnswer({ text: 'Sì, è giusto così', ordered: ['M', 'L'], sizes: LETTERS }).kind).toBe('RIGHT'))
})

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
