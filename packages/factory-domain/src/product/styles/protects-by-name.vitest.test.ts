import { describe, expect, it } from 'vitest'
import { productTypeOf } from '../commerce-import/importer'
import { alsoCalled, goodsByName, kindKept, protectionByName, protectionGroup } from './protects-by-name'

/** The words of a product where its type says only "other". What nobody knows is looked at by a person: it is never waved through. */
const other = (name: string, description?: string) => ({ productType: 'OTHER', name, ...(description === undefined ? {} : { description }) })
/** As the shop's file makes it: its type from its words. */
const made = (name: string) => protectionGroup({ productType: productTypeOf(name) ?? 'OTHER', name })
const says = (name: string) => protectionByName(other(name))
/** The same name as people type it. */
const typed = (name: string) => [name, name.toUpperCase(), name.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), `AB-120 ${name}`, `${name} nero/rosso XL`]

const PROTECTIVE = [
  'Protettore spalla livello 2', 'Paraschiena inserto', 'Inserto schiena livello 2', 'Paracolpi fianchi', 'Ginocchiere cross', 'Corazza moto', 'Armatura', 'Imbottiture CE spalle', 'Piastra schiena', 'Fascia lombare', 'Cintura renale',
  'Stivali Race', 'Scarpe moto', 'Casco integrale', 'Guanti estivi', 'Giacca Tour', 'Tuta divisibile', 'Gilet airbag', 'Felpa in Kevlar', 'Felpa con protezioni', 'Camicia moto con protettori', 'Leggings moto in aramide', 'Jeans rinforzati', 'Chiodo pelle',
  'Back protector insert', 'CE level 2 insert', 'EN 1621-1 set', 'D3O insert', 'Knee puck', 'Kidney belt', 'Roost guard', 'Impact shorts', 'Padded shorts', 'Hoodie with armor', 'Hoodie CE level 1', 'Riding shirt', 'Race Pro 2 EN 13634', '2pc leather', 'Hi-vis vest',
  'Rückenprotektor', 'Rückenpanzer', 'Knieschoner', 'Nierengurt', 'Motorradstiefel', 'Klapphelm', 'Lederkombi', 'Einteiler Leder', 'Zweiteiler', 'Motorradhemd', 'Warnweste',
  'Dorsale homologuée', 'Protège-dos', 'Pare-pierres cross', 'Coque épaule', 'Ceinture lombaire', 'Bottes racing', 'Gants été', 'Blouson cuir', 'Minerve',
  'Protector de espalda', 'Hombreras', 'Peto integral', 'Faja lumbar', 'Botas racing', 'Guantes verano', 'Mono de cuero', 'Traje de lluvia',
  // A bag that holds a protector, a suit that comes with its bag, clothes with armour in them.
  'Zaino con paraschiena', 'Backpack with back protector', 'Rucksack mit Rückenprotektor', 'Sac à dos avec dorsale', 'Mochila con espaldera', 'Zaino airbag', 'Leather race suit with suit bag', 'Gloves with glove holder', 'Lederkombi mit Kombi Tasche', 'T-shirt protettiva', 'T-shirt airbag',
]

describe('what the name of a product says about protection', () => {
  it('a protective word wins, wherever it stands and however it is typed: none of them is ever called harmless', () => {
    for (const name of PROTECTIVE) for (const variant of typed(name)) expect(says(variant), variant).toBe('PROTECTS')
    // Too strict is right: a suit on a mug is looked at once more.
    for (const name of ['Suit bag', 'Helmet stickers', 'T-shirt boots print', 'Tazza con casco', 'Schlüsselanhänger Helm']) expect(says(name), name).toBe('PROTECTS')
  })

  it('a thing is harmless when it is what is sold, whatever is printed on it', () => {
    for (const name of ['Adesivi logo', 'Tazza Speedster', 'Portachiavi', 'Calendario moto 2027', 'Buono regalo', 'Mug Race Team', 'Keyring', 'Umbrella', 'Gift card', 'Aufkleber', 'Schlüsselanhänger', 'Gutschein', 'Autocollants', 'Porte-clés', 'Carte cadeau', 'Pegatinas', 'Llavero'])
      expect(says(name), name).toBe('HARMLESS')
    for (const name of ['Race stickers', 'Mug and coaster', 'Poster Monza', 'Stickers logo 5 pack', 'AB-120 Mug']) expect(says(name), name).toBe('HARMLESS')
  })

  it('a gift beside a thing never makes the thing harmless', () => {
    for (const name of [
      'Occhiali con adesivi', 'Visor + stickers', 'Goggle case, keyring included',
      // Joined by another word, or by none.
      'Lederanzug inkl. Aufkleber', 'Lederanzug und Aufkleber', 'Lederanzug / Schlüsselanhänger', 'Race leather and stickers', 'Race leather - keyring', 'Race leather w/ stickers', 'Cuir racing et autocollants', 'Cuir moto - porte-clés offert', 'Occhiali moto e portachiavi', 'Visiera scura - adesivi',
      'Maschera cross e adesivi', 'Gafas moto y pegatinas', 'Antiacqua / portachiavi', 'Smanicato moto e adesivi', 'Race leather free stickers', 'Race leather stickers included', 'Visiera scura adesivi omaggio', 'Lederanzug Aufkleber gratis', 'Maschera cross adesivi inclusi',
      // The word of a thing that means another thing here.
      'Catarifrangenti adesivi', 'Cuscinetti adesivi 8 mm', 'Riding shell magnet closing', 'Checkered flag race top', 'Kill switch lanyard', 'Crash pads decals', 'Cheek pads magnet',
    ])
      for (const variant of typed(name)) expect(says(variant), variant).not.toBe('HARMLESS')
  })

  it('what is worn or carried is harmless only when every other word is a plain one', () => {
    for (const name of ['T-shirt', 'T-shirt nera uomo', 'Maglietta donna', 'Polo ricamata', 'Polo shirt', 'Cappellino', 'Zaino', 'Zaino 22L', 'Borsa', 'Calze lunghe', 'Socks 39-42', 'Backpack black', 'Rucksack', 'Mütze', 'Casquette', 'Gorra', 'Camiseta', 'Wallet']) expect(says(name), name).toBe('HARMLESS')
    // One word that nobody knows is enough to look at it.
    for (const name of [
      'Occhiali moto con custodia', 'Maschera cross con borsa', 'Motorradbrille mit Tasche', 'Lunettes moto avec housse', 'Race leather with bag', 'Smanicato moto con tasche', 'Anfibi moto con lacci', 'Riding shell full zip', 'Bump cap', 'Cap antiurto', 'Zaino idrico', 'T-shirt compressione', 'T-shirt Monza 2025',
      'T-shirt 17092', 'T-shirt 1621', 'Cap 20471', 'Socks 13634', 'Adesivo rifrangente', 'Adesivi catarifrangenti', 'Aufkleber reflektierend', 'Reflektierende Aufkleber', 'Autocollant réfléchissant', 'Adesivo fluorescente', 'Leuchtaufkleber', 'High visibility stickers', 'Riflettori adesivi',
      'Adesivi retroriflettenti', 'Pegatinas retrorreflectantes', 'Reflexaufkleber', 'Aufkleber Reflex', 'Stickers 3M Scotchlite',
      'Riding skirt', 'Lumbar support belt', 'Nieren-Gürtel', 'Cinturón lumbar', 'Cintura uomo lombare', 'Toe caps',
      // Always: riding clothes are sold under such names.
      'Hoodie', 'Hoodie Crow Pro', 'Felpa logo', 'Sweatshirt', 'Kapuzenpullover', 'Sudadera', 'Portafoglio in pelle', 'Leather belt',
    ])
      for (const variant of typed(name)) expect(says(variant), variant).not.toBe('HARMLESS')
  })

  it('a word that nobody knows is no harmless one', () => {
    for (const name of ['Race Pro 2', 'Tech-Air 5', 'Visiera', 'Maschera cross', 'Sottocasco', 'Impermeabile moto', 'Occhiali moto', 'Estate 2027', 'X1', '—']) expect(says(name), name).toBe('UNSURE')
  })

  it('its kind counts beside the name; a text about the product does not', () => {
    expect([protectionByName(other('Race Pro 2', 'boots')), protectionByName(other('Estate 2027', 'T-shirt')), protectionByName(other('Tee', 'boots')), protectionByName(other('Stivali', 'T-shirt'))]).toEqual(['PROTECTS', 'HARMLESS', 'PROTECTS', 'PROTECTS'])
    // Riding gear is sold under these kinds too: they say nothing.
    for (const kind of ['Belts', 'Underwear', 'Covers', 'Zip', 'Bags', 'Hoodies']) expect(protectionByName(other('Race Pro 2', kind)), kind).toBe('UNSURE')
    expect(protectionByName(other('Tee', 'A soft shirt that goes well with your boots'))).toBe('HARMLESS')
    expect([alsoCalled(other('Race Pro 2', 'boots')), alsoCalled(other('Stivali Race', 'boots')), alsoCalled(other('Tee', 'cotton'))]).toEqual([{ alsoCalled: 'boots' }, {}, {}])
    // Riding clothing by its type protects, whatever it is called.
    expect(protectionByName({ productType: 'JACKET', name: 'T-shirt' })).toBe('PROTECTS')
  })

  it('of the shop\'s kind the part is kept that says something, wherever it stands', () => {
    const kept = (kind: string, name = 'Race Pro 2') => kindKept(kind, name)
    expect([kept('Motorcycle > Boots > Men'), kept('Moto/Stivali/Uomo'), kept('Motorcycle boots for men and women'), kept('Clothing > Riding boots'), kept('boots')]).toEqual(['Boots', 'Stivali', 'Motorcycle boots for men', 'Riding boots', 'boots'])
    expect([kept('Merchandise > T-Shirts'), kept('OUTERWEAR'), kept('boots', 'Stivali Race'), kept('mugs', 'Tazza')]).toEqual(['T-Shirts', '', '', ''])
  })
})

describe('the type of a product from its words', () => {
  it('riding clothing keeps its type, whatever it comes with', () => {
    for (const [name, type] of [
      ['Giacca con borsa', 'JACKET'], ['Patchwork Jacket', 'JACKET'], ['Protective jacket', 'JACKET'], ['Airbag Vest', 'VEST'], ['Tuta intera Race', 'SUIT'], ['Pantaloni porta protezioni', 'TROUSERS'], ['Motorradjacke', 'JACKET'], ['Lederkombi zweiteilig', 'SUIT'], ['Combinaison cuir', 'SUIT'], ['Gants été', 'GLOVES'], ['Chaqueta moto', 'JACKET'],
      ['Leather race suit with suit bag', 'SUIT'], ['Race suit + suit cover', 'SUIT'], ['Leather suit, suit hanger included', 'SUIT'], ['Gloves with glove holder', 'GLOVES'], ['Touring jacket, jacket care kit included', 'JACKET'],
    ] as const)
      expect([productTypeOf(name), made(name)], name).toEqual([type, 'RIDING'])
  })

  it('goods and protectors that only name a garment have not its type', () => {
    for (const name of ['Borsa porta tuta', 'Kit riparazione tuta', 'Suit bag', 'Race suit repair kit', 'Boot spray', 'Adesivi casco', 'Crema cura tute', 'Helmtasche', 'Glove holder', 'Paraschiena per giacca']) expect(productTypeOf(name) ?? 'OTHER', name).toBe('OTHER')
    expect([goodsByName('Suit bag'), goodsByName('Race suit')]).toEqual([true, false])
  })
})
