/**
 * Messages › Automatic — the four messages Nexus knows, as they stand before anybody changed them: all OFF, with a general
 * text in five languages. Nothing is in the database until a person changes one (its id then starts with "new:" no more).
 * The texts pass every channel's check (defaults are tested against message-check.ts): a question, no link, no phone.
 */
import { RULE_KIND_WORDS, RULE_KINDS, type RuleKind, type RuleView, type SavedTexts } from '@nexus/shared/messages'

type Words = Record<'it' | 'de' | 'fr' | 'es' | 'en', string>
const saved = (words: Words): SavedTexts => Object.fromEntries(Object.entries(words).map(([language, text]) => [language, { text }]))

export const DEFAULT_TEXTS: Record<RuleKind, SavedTexts> = {
  SIZE_CHECK: saved({
    it: 'Buongiorno {first name}, abbiamo ricevuto il suo ordine: {product}, {colour}, taglia {size}. {size help} La taglia è giusta? Se sì, non deve fare nulla: spediamo noi. Se desidera un’altra taglia, ci scriva entro {answer until}.',
    de: 'Guten Tag {first name}, wir haben Ihre Bestellung erhalten: {product}, {colour}, Größe {size}. {size help} Ist die Größe richtig? Wenn ja, müssen Sie nichts tun: Wir versenden. Wenn Sie eine andere Größe möchten, schreiben Sie uns bitte bis {answer until}.',
    fr: 'Bonjour {first name}, nous avons bien reçu votre commande : {product}, {colour}, taille {size}. {size help} Est-ce la bonne taille ? Si oui, vous n’avez rien à faire : nous expédions. Si vous souhaitez une autre taille, écrivez-nous avant {answer until}.',
    es: 'Hola {first name}, hemos recibido su pedido: {product}, {colour}, talla {size}. {size help} ¿Es la talla correcta? Si es así, no tiene que hacer nada: lo enviamos nosotros. Si quiere otra talla, escríbanos antes del {answer until}.',
    en: 'Hello {first name}, we have your order: {product}, {colour}, size {size}. {size help} Is this the right size? If yes, you do not need to do anything: we ship it. If you want another size, please write to us before {answer until}.',
  }),
  ADDRESS_CHECK: saved({
    it: 'Buongiorno {first name}, nel suo indirizzo per l’ordine {order number} manca {missing part}. Può scriverlo qui entro {answer until}? Così il corriere trova l’indirizzo.',
    de: 'Guten Tag {first name}, in Ihrer Adresse zur Bestellung {order number} fehlt {missing part}. Können Sie uns das bitte bis {answer until} schreiben? Dann findet der Fahrer die Adresse.',
    fr: 'Bonjour {first name}, dans votre adresse pour la commande {order number}, il manque {missing part}. Pouvez-vous nous l’écrire avant {answer until} ? Ainsi, le livreur trouvera l’adresse.',
    es: 'Hola {first name}, en su dirección para el pedido {order number} falta {missing part}. ¿Puede escribirlo aquí antes del {answer until}? Así el repartidor encuentra la dirección.',
    en: 'Hello {first name}, in your address for the order {order number} {missing part} is missing. Can you write it here before {answer until}? Then the driver finds the address.',
  }),
  ORDER_RECEIVED: saved({
    it: 'Buongiorno {first name}, grazie per il suo ordine {order number}: {product}. Lo prepariamo adesso e lo spediamo presto. Ha una domanda? Ci scriva qui.',
    de: 'Guten Tag {first name}, vielen Dank für Ihre Bestellung {order number}: {product}. Wir packen sie jetzt und versenden sie bald. Haben Sie eine Frage? Schreiben Sie uns hier.',
    fr: 'Bonjour {first name}, merci pour votre commande {order number} : {product}. Nous la préparons et l’expédions bientôt. Une question ? Écrivez-nous ici.',
    es: 'Hola {first name}, gracias por su pedido {order number}: {product}. Lo preparamos ahora y lo enviamos pronto. ¿Tiene una pregunta? Escríbanos aquí.',
    en: 'Hello {first name}, thank you for your order {order number}: {product}. We pack it now and ship it soon. Do you have a question? Write to us here.',
  }),
  AFTER_DELIVERY: saved({
    it: 'Buongiorno {first name}, il suo ordine {order number} è arrivato: {product}. Va tutto bene? Se qualcosa non va, ci scriva qui: troviamo una soluzione.',
    de: 'Guten Tag {first name}, Ihre Bestellung {order number} ist angekommen: {product}. Ist alles in Ordnung? Wenn etwas nicht stimmt, schreiben Sie uns hier: Wir finden eine Lösung.',
    fr: 'Bonjour {first name}, votre commande {order number} est arrivée : {product}. Est-ce que tout va bien ? Si quelque chose ne va pas, écrivez-nous ici : nous trouvons une solution.',
    es: 'Hola {first name}, su pedido {order number} ha llegado: {product}. ¿Está todo bien? Si algo no está bien, escríbanos aquí: buscamos una solución.',
    en: 'Hello {first name}, your order {order number} has arrived: {product}. Is everything all right? If something is wrong, write to us here: we find a solution.',
  }),
}

export type RuleSettings = Omit<RuleView, 'id' | 'version' | 'numbers' | 'returns' | 'products' | 'covers' | 'missing' | 'alone'>
const NOWHERE = { all: false, types: [], familyIds: [], lineIds: [], productIds: [], never: [] }
const base = { isOn: false, mode: 'INHERIT' as const, markets: [], delayMinutes: 15, twoSizes: false, onSilence: 'SHIP' as const, skipWhen: [], sendFrom: 8, sendTo: 21, dailyCap: 20 }
export const DEFAULT_RULES: Record<RuleKind, RuleSettings> = {
  // No product is picked on purpose: the first ones are the Owner's choice.
  SIZE_CHECK: { ...base, kind: 'SIZE_CHECK', name: RULE_KIND_WORDS.SIZE_CHECK, channels: ['AMAZON', 'EBAY', 'SHOPIFY'], startsAt: 'PAID', scope: NOWHERE, twoSizes: true, waitHours: 2, skipWhen: ['SIZE_BEFORE'] },
  ADDRESS_CHECK: { ...base, kind: 'ADDRESS_CHECK', name: RULE_KIND_WORDS.ADDRESS_CHECK, channels: ['EBAY', 'SHOPIFY'], startsAt: 'ADDRESS_GAP', scope: { ...NOWHERE, all: true }, waitHours: 6, onSilence: 'TELL_ME' },
  ORDER_RECEIVED: { ...base, kind: 'ORDER_RECEIVED', name: RULE_KIND_WORDS.ORDER_RECEIVED, channels: ['EBAY', 'SHOPIFY'], startsAt: 'PAID', delayMinutes: 0, scope: { ...NOWHERE, all: true }, waitHours: null },
  AFTER_DELIVERY: { ...base, kind: 'AFTER_DELIVERY', name: RULE_KIND_WORDS.AFTER_DELIVERY, channels: ['EBAY', 'SHOPIFY'], startsAt: 'DELIVERED', delayMinutes: 3 * 24 * 60, scope: { ...NOWHERE, all: true }, waitHours: null },
}
export const NEW_PREFIX = 'new:'
/** The kind behind an id of a rule nobody changed yet; null for a real id. */
export const kindOfNew = (id: string): RuleKind | null => RULE_KINDS.find((kind) => id === NEW_PREFIX + kind) ?? null
