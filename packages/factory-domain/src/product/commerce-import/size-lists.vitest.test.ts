import { describe, expect, it } from 'vitest'
import { SIZE_CODE } from '../sizes/rules'
import { listCode, listFromWords, listWords, personOf, sizeCodeOf, sizeListsOf } from './size-lists'

/** The lists of sizes that a shop's file needs. Every product is made up. */
const lists = (...families: [string, string, string[]][]) => sizeListsOf(families.map(([name, kind, sizes]) => ({ key: name, words: `${kind} ${name}`, kind, sizes })))
const named = (...families: [string, string, string[]][]) => Object.fromEntries([...lists(...families)].map(([key, list]) => [key, listWords(list)]))
const from = (first: number, last: number, step = 1) => Array.from({ length: (last - first) / step + 1 }, (_, index) => String(first + index * step))

describe('a size as the shop writes it', () => {
  it('has a safe code beside its words; only what says no size has none', () => {
    const codes = { '39-42': '39_42', 'S/M': 'S_M', 'XL/XXL': 'XL_XXL', 'W32 L34': 'W32_L34', '6-8 years': '6_8Y', '6-8 anni': '6_8Y', '85 cm': '85CM', '40½': '40.5', '40,5': '40.5', '55-56 cm': '55_56CM', '48R': '48R', 'Taglia 52': '52', '2XL': '2XL', '200 ml': '200ML', '90x150': '90X150' }
    for (const [size, code] of Object.entries(codes)) expect(sizeCodeOf(size), size).toBe(code)
    for (const size of [...Object.keys(codes), 'Extra large and tall', 'Größe 42', 'für Kinder']) expect(sizeCodeOf(size), size).toMatch(SIZE_CODE)
    // Two long words keep two codes.
    expect(sizeCodeOf('Extra large tall')).not.toBe(sizeCodeOf('Extra large short'))
    // Another country's number is not ours, and a comma between words is none in a number.
    expect(['US 44', 'UK 8', 'EU 44', 'W32, L34', '38,5'].map(sizeCodeOf)).toEqual(['US_44', 'UK_8', '44', 'W32_L34', '38.5'])
    expect(named(['Jeans', 'jeans', ['W32, L34', 'W30, L32']]).Jeans).toBe('W30 L32 to W32 L34: W30 L32, W32 L34')
    for (const size of ['', '--', '/', 'MTM', 'Su misura', 'This is a whole sentence about the size']) expect(sizeCodeOf(size), size).toBeNull()
  })
})

describe('whose body', () => {
  it('reads who it is for in five languages; nobody or both: not said', () => {
    for (const words of ['Giacca Donna', 'Lady Race', "Women's jacket", 'Damenjacke', 'Veste femme', 'Chaqueta mujer', 'Race Jacket W', 'Gonna', 'Giacca Femminile', 'Chaqueta femenina', 'Jacke für Sie', 'Veste féminine']) expect(personOf(words), words).toBe('WOMAN')
    for (const words of ['Giacca Uomo', "Men's jacket", 'Herrenjacke', 'Veste homme', 'Chaqueta hombre', 'Giacca maschile', 'Jacke für Männer']) expect(personOf(words), words).toBe('MAN')
    for (const words of ['Giacca Bambino', 'Kids suit', 'Kinderjacke', 'Junior Race', 'Tuta Ragazza', 'Combinaison enfant', 'Traje niño']) expect(personOf(words), words).toBe('CHILD')
    for (const words of ['Giacca Race', 'Uomo/Donna', 'Unisex', 'Isle of Man', 'Race leather w/ stickers']) expect(personOf(words), words).toBe('')
    expect(personOf('Giacca', ['4 anni', '6 anni'])).toBe('CHILD')
  })
})

describe('the lists', () => {
  it('one list for what belongs together, small to large, named plainly', () => {
    const boots = from(36, 47)
    expect(named(['Race', 'boots', boots], ['Tour', 'boots', from(40, 45)], ['Pro', 'boots', ['43', '41', '42']])).toEqual({ Race: `Boots 36 to 47: ${boots.join(', ')}`, Tour: `Boots 36 to 47: ${boots.join(', ')}`, Pro: `Boots 36 to 47: ${boots.join(', ')}` })
    // Two ranges for feet that share the sizes in the middle; whose feet they are makes two lists.
    expect(named(['Race', 'boots', from(36, 41)], ['Tour', 'boots', from(40, 47)]).Race).toBe(`Boots 36 to 47: ${boots.join(', ')}`)
    expect(Object.values(named(['Donna', 'boots', from(36, 41)], ['Uomo', 'boots', from(40, 47)], ['Bimbo', 'boots', from(28, 37)])).map((list) => list.split(':')[0]!).sort()).toEqual(['Boots 28 to 37, children', 'Boots 36 to 41, women', 'Boots 40 to 47, men'])
    // The shop's word is taken only where it says the part: a back protector of the kind "accessories" is a protector.
    expect(named(['Paraschiena inserto', 'accessories', ['S', 'M', 'L']])['Paraschiena inserto']).toBe('Protectors S to L: S, M, L')
    expect(named(['Calze', 'socks', ['43-46', '35-38', '39-42']]).Calze).toBe('Socks 35-38 to 43-46: 35-38, 39-42, 43-46')
    expect(named(['Cintura', 'belts', ['105 cm', '85 cm', '95 cm']]).Cintura).toBe('Belts 85 to 105 cm: 85 cm, 95 cm, 105 cm')
    expect(named(['Jeans', 'jeans', ['W34 L34', 'W32 L34', 'W32 L32']]).Jeans).toBe('W32 L32 to W34 L34: W32 L32, W32 L34, W34 L34')
  })

  it('letters are one list, by letter, and "2XL" is "XXL"', () => {
    const made = named(['Felpa', 'x', ['XL', 'S', '3XL', 'M', '2XL', 'L']], ['Leggings', 'y', ['XXS', 'XS', 'XXL']])
    expect(made.Felpa).toBe('XXS to 3XL: XXS, XS, S, M, L, XL, 2XL, 3XL')
    expect(made.Leggings).toBe(made.Felpa)
  })

  it('bodies that are not the same keep two lists: women and men, shoes and shirts, a child', () => {
    const made = named(['Donna', 'jacket', from(38, 46, 2)], ['Donna corta', 'skirt', ['40', '42']], ['Uomo', 'jacket', from(44, 58, 2)], ['Camicia', 'shirt', from(37, 44)], ['Stivali', 'boots', from(37, 44)], ['Bambino', 'jacket', ['128', '140', '152']])
    expect(made['Donna corta']).toBe(made.Donna)
    expect(new Set(Object.values(made)).size).toBe(5)
    expect(made.Donna).toMatch(/^38 to 46, women: /)
    expect(made.Uomo).toMatch(/^44 to 58, men: /)
    // The same sizes for feet and for a chest: the names tell them apart.
    expect(made.Camicia).not.toBe(made.Stivali)
  })

  it('words that are no numbers and no letters keep the order of the file; more than 60 sizes make no list', () => {
    expect(named(['Bandiera', 'flags', ['small', 'large', '90x150']]).Bandiera).toBe('small to 90x150: small, large, 90x150')
    expect(lists(['Viti', 'screws', from(1, 61)]).size).toBe(0)
  })

  it('goes with the product as words and comes back the same; its code is safe and not taken', () => {
    const list = lists(['Calze', 'socks', ['35-38', '39-42']]).get('Calze')!
    expect(listFromWords(listWords(list))).toEqual(list)
    expect([listFromWords('no list'), listFromWords('Boots: ')]).toEqual([null, null])
    expect([listCode(list), listCode(list, new Set(['SOCKS-35-38-39-42'])), listCode({ name: '…', sizes: [] })]).toEqual(['SOCKS-35-38-39-42', 'SOCKS-35-38-39-42-2', 'SIZES'])
  })
})
