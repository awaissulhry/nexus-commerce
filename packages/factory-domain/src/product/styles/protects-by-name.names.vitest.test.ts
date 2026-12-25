import { describe, expect, it } from 'vitest'
import { protectionByName } from './protects-by-name'

/**
 * The names a shop really gives its products, in five languages, and what each one means for the question "does it protect the rider?". All of them
 * stand here as "other goods": the kind says nothing, only the name does. One number counts: how many names of the first two lists are called
 * harmless for sure. It is zero, for ever: such a name would be answered "no" in one press with the mugs. A new name that went wrong belongs here.
 */

const CAN_PROTECT: Readonly<Record<string, readonly string[]>> = {
  Italian: [
    'Protettore spalla livello 2', 'Protettore ginocchio livello 1', 'PROTETTORI GOMITO LIV.2', 'Protettori fianchi', 'Coppia protezioni ginocchia', 'Protezione petto divisa', 'Protezioni spalle CE',
    'Paraschiena inserto', 'Paraschiena con bretelle', 'PARASCHIENA RACE L2', 'Inserto schiena livello 2', 'Ginocchiere cross', 'Gomitiere', 'Spalliere rigide', 'Paraspalle', 'Paragomiti', 'Paracolpi fianchi',
    'Pettorina rigida', 'Gilet airbag', 'Airbag elettronico', 'Zaino con paraschiena', 'Zaino airbag', 'Felpa con protezioni', 'Felpa in Kevlar', 'Camicia moto con protettori', 'Maglia protettiva', 'Corpetto protettivo',
    'Pantaloncini con protezioni', 'Leggings moto in aramide', 'Jeans moto', 'Jeans rinforzati', 'Stivali Race', 'Stivali Tour', 'Stivaletto urban', 'Stivaletti in pelle', 'Scarpe moto', 'Scarpa tecnica rider', 'Casco integrale',
    'Casco jet', 'Caschi modulari', 'Guanti estivi', 'Guanto racing in pelle', 'Giacca Tour', 'Giubbotto in pelle', 'Giubbino estivo', 'Tuta intera racing', 'Tuta divisibile', 'Pantaloni touring', 'Gilet in pelle', 'Gilet alta visibilità',
    'Completo antipioggia', 'Fascia lombare', 'Cintura renale', 'Collare protettivo', 'Slider ginocchio', 'Saponette ginocchio', 'Set casco e borsa',
  ],
  English: [
    'Shoulder protector level 2', 'Knee protectors', 'Elbow protector L1', 'Hip protectors pair', 'Back protector insert', 'Chest protector', 'CE armour set', 'Body armor', 'Shoulder armour', 'Armoured hoodie', 'Hoodie with armor',
    'Knee guards', 'Elbow guards', 'Shin guard', 'Chest guard', 'Roost guard', 'Elbow pads', 'Knee pads', 'Impact shorts', 'Neck brace', 'Kidney belt', 'Airbag vest', 'Air bag system', 'Backpack with back protector',
    'Race boots', 'Short boot', 'Touring Boots WP', 'Riding shoes', 'Riding sneakers', 'Full face helmet', 'Open-face helmet', 'Leather gloves', 'Winter glove', 'Race suit', 'One piece leather suit', 'Leather jacket', 'Mesh jacket',
    'Textile trousers', 'Riding pants', 'Aramid jeans', 'Kevlar jeans', 'Kevlar shirt', 'Aramid leggings', 'Leather vest', 'Hi-vis vest', 'Rain suit', 'Rain jacket', 'Knee slider', 'Knee sliders red', 'Helmet and bag set',
  ],
  German: [
    'Schulterprotektor Level 2', 'Knieprotektoren', 'Ellbogenprotektor', 'Hüftprotektoren', 'Hueftprotektor', 'Rückenprotektor', 'Rueckenprotektor Einsatz', 'Brustprotektor', 'Protektorenhemd', 'Protektorenset', 'Knieschützer', 'Ellenbogenschoner',
    'Rucksack mit Rückenprotektor', 'Airbagweste', 'Nierengurt', 'Motorradstiefel', 'Stiefel Tour', 'Rennstiefel', 'Motorradschuhe', 'Integralhelm', 'Klapphelm', 'Helm Carbon', 'Motorradhandschuhe', 'Handschuh Sommer', 'Motorradjacke', 'Lederjacke',
    'Lederkombi', 'Lederhose', 'Motorradhose', 'Lederweste', 'Warnweste', 'Regenkombi', 'Aramidjeans', 'Knieschleifer',
  ],
  French: [
    'Protection épaule niveau 2', 'Protections genoux', 'Protection coude', 'Protections hanches', 'Protection dorsale', 'Dorsale homologuée', 'Protège-dos', 'Protège-genoux', 'Pare-pierres cross', 'Genouillères', 'Coudières', 'Épaulières',
    'Gilet airbag', 'Sac à dos avec dorsale', 'Sweat avec protections', 'Ceinture lombaire', 'Bottes racing', 'Bottines moto', 'Chaussures moto', 'Baskets moto', 'Casque intégral', 'Casques jet', 'Gants été', 'Gant cuir', 'Blouson cuir', 'Veste touring',
    'Combinaison cuir', 'Pantalon moto', 'Gilet haute visibilité', 'Jean moto kevlar', 'Sliders genoux',
  ],
  Spanish: [
    'Protector de hombro nivel 2', 'Protectores de rodilla', 'Protecciones codo', 'Protección cadera', 'Protector de espalda', 'Espaldera', 'Protector de pecho', 'Peto integral', 'Rodilleras', 'Coderas', 'Hombreras', 'Mochila con espaldera',
    'Chaleco airbag', 'Faja lumbar', 'Botas racing', 'Botines moto', 'Zapatillas moto', 'Zapatos de moto', 'Casco integral', 'Cascos jet', 'Guantes verano', 'Guante piel', 'Chaqueta touring', 'Cazadora de cuero', 'Mono de cuero', 'Pantalón moto',
    'Chaleco de cuero', 'Chaleco reflectante', 'Vaqueros kevlar', 'Traje de lluvia', 'Deslizaderas de rodilla',
  ],
}

/** More names that can protect, or that nobody can tell: from a second pair of eyes, with the traps (a set with its bag, a level, a standard, a cut). */
const NEVER_HARMLESS: readonly string[] = [
  'Paraschiena livello 2', 'Paraschiena', 'Dorsale CE livello 2', 'Dorsale back protector', 'Inserto dorsale', 'Protezioni ginocchia', 'Protezione spalle CE', 'Set protezioni CE livello 1', 'Kit protezioni gomiti e ginocchia',
  'Inserti protettivi', 'Imbottiture CE spalle', 'Imbottitura gomiti', 'Ginocchiere moto', 'Gomitiere', 'Pettorina', 'Corazza', 'Corazza moto', 'Armatura', 'Bustino protettivo', 'Fascia lombare', 'Fascia renale',
  'Cintura lombare moto', 'Saponette ginocchio', 'Slider ginocchio', 'Collare airbag', 'Gilet airbag', 'Airbag moto', 'Stivali racing', 'Stivaletti moto', 'Scarpe moto', 'Scarpa tecnica', 'Casco integrale', 'Caschi jet',
  'Mentoniera', 'Sottocasco', 'Guanti', 'Sottoguanti', 'Paramani', 'Occhiali moto', 'Maschera cross', 'Visiera', 'Tuta intera', 'Tuta antipioggia', 'Tuta antiacqua', 'Completo pelle', 'Gilet alta visibilità',
  'Bretelle riflettenti', 'Fascia riflettente', 'Giubbino riflettente', 'Felpa protettiva', 'Felpa con protezioni', 'Felpa kevlar', 'Camicia protettiva moto', 'Camicia con protezioni', 'Camicia aramidica', 'Leggings moto',
  'Leggings kevlar', 'Jeans moto', 'Hoodie armored', 'Armoured hoodie', 'Riding shirt', 'Riding hoodie', 'Kevlar shirt', 'Protective shirt', 'Flannel riding shirt', 'Riding leggings', 'Riding skirt', 'Overalls', 'Racing overall',
  'One piece', '1 piece race', '2pc leather', 'Two-piece leather', 'Race leathers', 'Leather race one-piece', 'Back protector', 'Back-protector insert', 'Chest protector', 'Knee sliders', 'Knee puck', 'Elbow sliders',
  'Shoulder armour', 'Hip pads', 'CE armour set', 'Armor insert', 'Body armour', 'Body armor', 'Roost guard', 'Neck brace', 'Kidney belt', 'Kidney protector', 'Impact shorts', 'Padded shorts', 'Base layer with protectors',
  'Airbag vest', 'Air vest', 'Riding boots', 'Motorcycle boot', 'Riding shoes', 'Paddock boots', 'MX boots', 'Full face helmet', 'Modular helmet', 'Goggles', 'Visor', 'Hi-vis vest', 'Reflective belt', 'Reflective vest',
  'Rain suit', 'Rain gloves', 'Glove liners', 'Rückenprotektor', 'Rückenpanzer', 'Protektorenset', 'Protektorenhemd', 'Protektorenweste', 'Protektorenhose', 'Protektor Schulter', 'Knieprotektor', 'Knieschleifer', 'Hüftprotektor',
  'Ellbogenschützer', 'Knieschützer', 'Schienbeinschoner', 'Knieschoner', 'Nierengurt', 'Nierenschutz', 'Brustpanzer', 'Airbagweste', 'Lederkombi', 'Zweiteiler', 'Einteiler Leder', 'Regenkombi', 'Motorradstiefel', 'Stiefel',
  'Motorradschuhe', 'Halbschuhe Motorrad', 'Sneaker Motorrad', 'Integralhelm', 'Klapphelm', 'Jethelm', 'Helm', 'Motorradhelme', 'Motorradbrille', 'Warnweste', 'Handschuhe', 'Fäustlinge', 'Motorradhemd', 'Lumberjack Kevlar',
  'Dorsale homologuée', 'Protection dorsale', 'Protections genoux', 'Coque épaule', 'Coques de protection', 'Genouillères', 'Coudières', 'Plastron', 'Pare-pierres', 'Ceinture lombaire', 'Ceinture rein', 'Combinaison cuir',
  'Combinaison pluie', 'Bottes moto', 'Bottines', 'Baskets moto', 'Chaussures moto', 'Casque intégral', 'Gants été', 'Blouson cuir', 'Gilet haute visibilité', 'Sweat moto renforcé', 'Chemise moto renforcée', 'Sliders', 'Minerve',
  'Espaldera', 'Protección espalda', 'Protecciones rodilla', 'Protector de espalda', 'Rodilleras', 'Coderas', 'Peto protector', 'Peto', 'Hombreras', 'Faja lumbar', 'Faja riñonera', 'Chaleco airbag', 'Chaleco reflectante',
  'Mono de cuero', 'Mono cuero', 'Mono integral', 'Botas racing', 'Botines', 'Zapatillas moto', 'Zapatos', 'Casco', 'Guantes', 'Cazadora', 'Collarín', 'Sudadera con protecciones', 'Camisa moto', 'Leather race suit with suit bag',
  'Race suit incl. suit bag', 'Race suit + suit cover', 'Racing boots with boot bag', 'Full face helmet with helmet bag', 'Leather suit, suit hanger included', 'Tuta racing con borsa porta tuta', 'Lederkombi mit Kombi Tasche',
  'Motorradstiefel mit Stiefel Tasche', 'Gloves with glove holder', 'Touring jacket, jacket care kit included', 'Back protector jacket holder', 'Heated gloves bag', 'Suit care label back protector', 'Rain suit in bag',
  'Bag of protectors', 'Zaino con paraschiena CE', 'Zaino paraschiena integrato', 'Backpack with back protector', 'Mochila con espaldera', 'Rucksack mit Rückenprotektor', 'Marsupio airbag', 'Giubbotto', 'Giubbotto pelle',
  'Giubbetto moto', 'Chiodo pelle', 'Spolverino moto', 'Impermeabile moto', 'Antipioggia completo', 'Body tecnico moto', 'Sottotuta', 'Undersuit', 'Base layer moto', 'Softshell moto', 'Bomber moto', 'Smanicato moto',
  'Gilet pelle', 'Chaps', 'Salopette moto', 'Pantaloncini protettivi', 'Pantaloncini con imbottiture', 'Jogger moto aramid', 'Cargo moto', 'Chinos kevlar AA', 'Denim AAA', 'Jeggings kevlar', 'Overshirt kevlar',
  'Camicia in Kevlar AA', 'Riding overshirt CE AA', 'Hoodie CE level 1', 'Zip hoodie AA', 'Race Pro 2 EN 13634', 'EN 1621-1 set spalle', 'CE level 2 insert', 'Level 2 insert back', 'Inserto schiena livello 2', 'Inserto spalla',
  'Inserto ginocchio CE', 'Coppe spalla titanio', 'Piastra schiena', 'Placca ginocchio', 'Schiena livello 2', 'Shoulder cups', 'Back insert L2', 'Knee insert', 'Knee cups', 'Knee armour', 'Gobba tuta', 'Kit slider', 'Stivale',
  'Stivali', 'Boot', 'BOOT', 'Shoe', 'Helmets', 'Casco jet', 'Balaclava', 'Passamontagna', 'Boots bag for airbag', 'Sac airbag', 'Zaino con paraschiena', 'Zaino airbag', 'Tasca paraschiena con protettore', 'Bustino paraschiena',
  'Jacket with cover',
]
/** The shop's own word for a product whose name is silent. */
const KINDS: readonly string[] = [
  'boots', 'Motorcycle > Boots > Men', 'Moto/Stivali/Uomo', 'Stivali da moto in pelle nera', 'Motorcycle boots for men and women', 'Clothing > Riding boots', 'PROTECTIVE_GEAR', 'BODY_ARMOR', 'HELMET', 'Calzature', 'Protezioni',
  'Imbottiture',
]

/** Plain goods with no word of the clothing in their name: these get the quick answer. */
const PLAIN: Readonly<Record<string, readonly string[]>> = {
  Italian: ['Adesivi logo', 'Tazza', 'Portachiavi', 'Cappellino', 'T-shirt logo', 'Maglietta donna'],
  English: ['Stickers', 'Mug', 'Keyring', 'Cap', 'T-shirt'],
  German: ['Aufkleber', 'Tasse', 'Schlüsselanhänger', 'T-Shirt'],
  French: ['Autocollants', 'Tasse', 'Porte-clés', 'Casquette', 'T-shirt'],
  Spanish: ['Pegatinas', 'Taza', 'Llavero', 'Camiseta'],
}

const goods = (name: string, description?: string) => protectionByName({ productType: 'OTHER', name, ...(description === undefined ? {} : { description }) })
const ALL = [...Object.values(CAN_PROTECT).flat(), ...NEVER_HARMLESS]
const plain = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '')

describe('what the name of a product says about protection', () => {
  it('no name of something that can protect is ever called harmless, however it is written', () => {
    const ways = (name: string) => [name, name.toUpperCase(), name.toLowerCase(), plain(name), `AB-120 ${name}`, `${name} nero/rosso XL`, `  ${name.replaceAll(' ', '  ')} `, name.replaceAll(' ', '-')]
    expect(ALL.flatMap(ways).filter((name) => goods(name) === 'HARMLESS')).toEqual([])
    expect(new Set(ALL).size).toBeGreaterThanOrEqual(400)
  })

  it('what the everyday names of protectors, boots, helmets and clothing say is not "nobody can tell"', () => {
    expect(Object.values(CAN_PROTECT).flat().filter((name) => goods(name) !== 'PROTECTS')).toEqual([])
  })

  it('a silent name takes the word of the shop; a word that protects is never lost beside a harmless one', () => {
    expect(KINDS.filter((kind) => goods('Race Pro 2', kind) === 'HARMLESS')).toEqual([])
    expect(goods('Race Pro 2')).toBe('UNSURE')
    expect([goods('T-shirt', 'Boots'), goods('Stivali Race', 'T-shirt'), goods('Tazza con paraschiena')]).not.toContain('HARMLESS')
  })

  it('plain goods are harmless for sure', () => {
    expect(Object.values(PLAIN).flat().filter((name) => goods(name) !== 'HARMLESS')).toEqual([])
  })

  it('riding clothing by its kind protects, whatever its name is', () => {
    for (const productType of ['JACKET', 'SUIT', 'TROUSERS', 'GLOVES', 'VEST']) for (const name of ['', 'Estate', 'Tazza']) expect(protectionByName({ productType, name }), `${productType} ${name}`).toBe('PROTECTS')
  })
})
