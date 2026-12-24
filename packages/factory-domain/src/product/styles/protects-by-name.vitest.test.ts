import { describe, expect, it } from 'vitest'
import { productTypeOf } from '../commerce-import/importer'
import { alsoCalled, goodsByName, kindKept, protectionGroup, usuallyProtects } from './protects-by-name'

/** The words of a product where its type says only "other". When in doubt it is asked with what protects. */
const other = (name: string, description?: string) => ({ productType: 'OTHER', name, ...(description === undefined ? {} : { description }) })
/** As the shop's file makes it: its type from its words. */
const made = (name: string) => protectionGroup({ productType: productTypeOf(name) ?? 'OTHER', name })

describe('what protects by its words', () => {
  it('protectors, boots, airbags, helmets and shoes never stand among the rest', () => {
    for (const name of [
      'Protettore spalla livello 2', 'Protettore ginocchio livello 1', 'Paraschiena inserto', 'Paraschiena per giacca', 'Inserto protettivo spalla', 'Back protector insert', 'Kit paraschiena e spalle',
      'Stivali Race', 'Stivali Tour', 'Racing Boots', 'Scarpe Urban', 'Casco integrale', 'Ginocchiere cross', 'Neck brace', 'Knee slider', 'Saponette ginocchio', 'Sacca airbag di ricambio', 'Maglia porta protezioni',
      // German, French, Spanish: an accent or one long word hides nothing.
      'Rückenprotektor Level 2', 'Schulterprotektoren', 'Knieschutz', 'Motorradstiefel Race', 'Helm Integral', 'Dorsale niveau 2', 'Bottes Racing', 'Casque intégral', 'Genouillères', 'Protector de espalda', 'Botas Racing', 'Casco integral', 'Rodilleras', 'Espaldera nivel 2',
    ])
      expect(made(name), name).toBe('NAMED')
  })

  it('a bag that comes with a protector or an airbag protects; a mug with a helmet on it does not; a T-shirt with boots on it neither', () => {
    for (const name of ['Zaino con paraschiena', 'Backpack with back protector', 'Rucksack mit Rückenprotektor', 'Sac à dos avec dorsale', 'Mochila con espaldera', 'Zaino airbag', 'T-shirt protettiva', 'Felpa in Kevlar']) expect(made(name), name).toBe('NAMED')
    for (const name of ['Tazza con casco', 'T-shirt boots print', 'Zaino', 'Boot polish', 'Helmet keyring', 'Schlüsselanhänger Helm', 'Casquette']) expect(made(name), name).toBe('REST')
  })

  it('riding clothing keeps its type, whatever it comes with', () => {
    for (const [name, type] of [['Giacca con borsa', 'JACKET'], ['Giacca protezioni CE', 'JACKET'], ['Patchwork Jacket', 'JACKET'], ['Protective jacket', 'JACKET'], ['Airbag Vest', 'VEST'], ['Tuta intera Race', 'SUIT'], ['Guanti da moto', 'GLOVES'], ['Pantaloni porta protezioni', 'TROUSERS'], ['Baggy jeans', 'TROUSERS'], ['Motorradjacke', 'JACKET'], ['Lederkombi zweiteilig', 'SUIT'], ['Lederhose', 'TROUSERS'], ['Handschuhe Sommer', 'GLOVES'], ['Combinaison cuir', 'SUIT'], ['Gants été', 'GLOVES'], ['Mono de cuero', 'SUIT'], ['Chaqueta moto', 'JACKET']] as const)
      expect([productTypeOf(name), made(name)], name).toEqual([type, 'RIDING'])
  })

  it('goods that only name a garment are no garment', () => {
    for (const name of ['Borsa porta tuta', 'Kit riparazione tuta', 'Suit bag', 'Race suit repair kit', 'Boot spray', 'Portacasco', 'Adesivi casco', 'Tazza Moto', 'Crema cura tute', 'Telo coprimoto', 'Spray protettivo pelle', 'T-shirt Logo', 'Cappellino con visiera', 'Buono regalo', 'Helmtasche', 'Stiefelspray', 'Aufkleber Logo', 'Sac à dos', 'Housse combinaison', 'Pegatinas', 'Camiseta', 'Hosenträger']) {
      expect(made(name), name).toBe('REST')
      expect(productTypeOf(name) ?? 'OTHER', name).toBe('OTHER')
    }
    expect([goodsByName('Suit bag'), goodsByName('Race suit')]).toEqual([true, false])
  })

  it('a garment that the shop files under accessories is still asked with what protects', () => {
    for (const name of ['Giacca Race', 'Completo due pezzi pelle', 'Leathers']) expect(protectionGroup(other(name)), name).toBe('NAMED')
  })

  it('the shop\'s own word counts where the name is silent, and is said beside it', () => {
    expect([usuallyProtects(other('Race Pro 2')), usuallyProtects(other('Race Pro 2', 'boots')), usuallyProtects(other('Spray Cura', 'boots'))]).toEqual([false, true, false])
    expect([alsoCalled(other('Race Pro 2', 'boots')), alsoCalled(other('Stivali Race', 'boots')), alsoCalled(other('Tee', 'cotton'))]).toEqual([{ alsoCalled: 'boots' }, {}, {}])
    // A text about the product is no kind.
    expect(usuallyProtects(other('Tee', 'A soft shirt that goes well with your boots'))).toBe(false)
    expect([kindKept('Clothing > Riding boots'), kindKept('boots')]).toEqual(['Riding boots', 'boots'])
  })
})
