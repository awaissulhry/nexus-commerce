/**
 * The language of a text, guessed from its own words. Used for reviews the AI never read (to say "Italian (from the
 * text)") and for messages (which side of the write box a pasted answer belongs on; "this looks like English, the buyer
 * reads Italian"). A guess is only shown or used to choose a side: it is never sent anywhere.
 *
 * It counts common short words of English, Italian, German, French and Spanish and answers only when one language clearly
 * leads (at least two of its words, and more than any other); else null ("not known"). Pure.
 */

export const MESSAGE_LANGUAGES = ['it', 'de', 'fr', 'es', 'en'] as const
export type MessageLanguage = (typeof MESSAGE_LANGUAGES)[number]
export const MESSAGE_LANGUAGE_NAMES: Record<MessageLanguage, string> = { it: 'Italian', de: 'German', fr: 'French', es: 'Spanish', en: 'English' }

export const isMessageLanguage = (value: unknown): value is MessageLanguage => (MESSAGE_LANGUAGES as readonly unknown[]).includes(value)

/** "it" → "Italian"; another ISO code by its English name; "Not known" for nothing or "und". */
export function languageName(code: string | null | undefined): string {
  if (!code || code === 'und') return 'Not known'
  if (isMessageLanguage(code)) return MESSAGE_LANGUAGE_NAMES[code]
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code } catch { return code }
}

const WORDS: Record<string, readonly string[]> = {
  en: ['the', 'and', 'with', 'very', 'good', 'great', 'item', 'order', 'delivered', 'on', 'time', 'no', 'issues', 'seller', 'fast', 'was', 'is', 'it', 'as', 'described', 'thanks', 'thank', 'you', 'product', 'quality', 'recommend', 'excellent', 'perfect', 'nice', 'of', 'to', 'for', 'my',
    'hello', 'hi', 'dear', 'your', 'we', 'have', 'please', 'size', 'can', 'this', 'that', 'not', 'when', 'where', 'would', 'will', 'are', 'parcel', 'if', 'i', 'does', 'do', 'need', 'want', 'in', 'yes', 'right', 'better', 'fit', 'be'],
  it: ['il', 'lo', 'la', 'e', 'di', 'che', 'con', 'per', 'molto', 'ottimo', 'ottima', 'venditore', 'prodotto', 'come', 'da', 'descrizione', 'tutto', 'arrivato', 'consigliato', 'grazie', 'non', 'perfetto', 'veloce', 'serio', 'una', 'un', 'del', 'della', 'sono', 'è', 'taglia', 'ma', 'anche', 'bello', 'qualità',
    'buono', 'buona', 'buongiorno', 'buonasera', 'salve', 'ciao', 'gentile', 'ordine', 'quando', 'dove', 'pacco', 'vorrei', 'posso', 'avete', 'suo', 'mio', 'giacca', 'meglio', 'sì', 'nostro', 'spediamo', 'misura', 'questa', 'questo', 'alto', 'peso', 'oggi', 'domani', 'cordiali', 'saluti', 'le', 'ci', 'mi', 'gli', 'i', 'dal', 'nel', 'disponibile'],
  de: ['der', 'die', 'das', 'und', 'ist', 'sehr', 'gut', 'mit', 'nicht', 'ich', 'ein', 'eine', 'schnell', 'alles', 'artikel', 'verkäufer', 'danke', 'top', 'wie', 'beschrieben', 'zu', 'auch', 'für', 'lieferung', 'gerne', 'wieder',
    'hallo', 'guten', 'tag', 'bestellung', 'größe', 'wann', 'wo', 'paket', 'bitte', 'kann', 'können', 'haben', 'habe', 'sie', 'wir', 'ihre', 'ihr', 'noch', 'lieber', 'passt', 'ja', 'nein', 'jacke', 'grüßen', 'grüße', 'freundlichen', 'normal', 'manchmal', 'heute', 'morgen', 'oder', 'aber', 'sind', 'den', 'dem', 'dann', 'nehme'],
  fr: ['le', 'la', 'les', 'et', 'est', 'très', 'bien', 'avec', 'pas', 'je', 'un', 'une', 'vendeur', 'produit', 'merci', 'conforme', 'rapide', 'qualité', 'prix', 'rapport', 'bon', 'parfait', 'des', 'du', 'pour', 'au',
    'bonjour', 'bonsoir', 'commande', 'taille', 'quand', 'où', 'colis', 'votre', 'vos', 'nous', 'vous', 'mon', 'avez', 'plaît', 'oui', 'cordialement', 'blouson', 'cette', 'ce', 'suis', 'voudrais', 'deux', 'reçu', 'beaucoup', 'sont', 'dans', 'mais', 'plutôt', 'demain'],
  es: ['el', 'la', 'los', 'las', 'y', 'es', 'muy', 'bien', 'con', 'no', 'un', 'una', 'vendedor', 'producto', 'gracias', 'todo', 'rápido', 'perfecto', 'calidad', 'como', 'descrito', 'para', 'del', 'llegó', 'bueno',
    'hola', 'buenos', 'días', 'buenas', 'tardes', 'pedido', 'talla', 'cuándo', 'cuando', 'dónde', 'donde', 'paquete', 'mi', 'su', 'quiero', 'quisiera', 'puede', 'tienen', 'por', 'favor', 'sí', 'chaqueta', 'esta', 'este', 'necesito', 'lo', 'sale', 'saludos', 'mejor', 'pero', 'hoy', 'mañana', 'devolver', 'que', 'en'],
}
const SETS = Object.entries(WORDS).map(([lang, words]) => ({ lang, set: new Set(words) }))

/** The language a text is most likely in ('en', 'it', 'de', 'fr', 'es'), or null when the words do not say. Pure. */
export function guessLanguage(text: string | null | undefined): string | null {
  const tokens = (text ?? '').toLowerCase().match(/[\p{L}]+/gu) ?? []
  if (tokens.length === 0) return null
  const [best, next] = SETS.map(({ lang, set }) => ({ lang, score: tokens.filter((t) => set.has(t)).length })).sort((a, b) => b.score - a.score)
  if (!best || best.score < 2 || best.score <= (next?.score ?? 0)) return null
  return best.lang
}

const LANGUAGE_OF_PLACE: Record<string, MessageLanguage> = {
  IT: 'it', SM: 'it', VA: 'it', DE: 'de', AT: 'de', LI: 'de', FR: 'fr', MC: 'fr', LU: 'fr', ES: 'es', MX: 'es', AD: 'es',
  UK: 'en', GB: 'en', IE: 'en', US: 'en', AU: 'en', CA: 'en', NZ: 'en', MT: 'en',
}

/**
 * The language a buyer is written to: the market's ("DE", "EBAY_DE", "AMAZON.DE"), else the country the parcel goes to,
 * else English. Belgium and Switzerland speak several, so they answer English.
 */
export function languageOfPlace(market: string | null | undefined, country?: string | null): MessageLanguage {
  const code = (market ?? '').trim().toUpperCase().split(/[^A-Z]+/).filter((part) => part.length === 2).pop()
  return (code && LANGUAGE_OF_PLACE[code]) || LANGUAGE_OF_PLACE[(country ?? '').trim().toUpperCase()] || 'en'
}
