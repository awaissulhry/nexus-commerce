import type { FloorDeviceWord } from '../../lib/floor-offline/FloorOfflineLine'
import type { FloorLocale } from '../../lib/i18n/locales'
import type { LocaleMessages } from '../../lib/i18n/messages'

/**
 * What the floor's texts call the device in the hand. They are written for a tablet; on a phone each "this tablet" (and "the tablet", when it
 * is the one in the hand) reads "this phone", in the three languages, by one rule for every text: no page asks the device's kind for a word,
 * and a new text is right on both. A text about ANOTHER device keeps its word: "another tablet", "a shared tablet", "the line tablet".
 * A text that says "this device" says the same name, so one page never has two words for the one thing in the hand; a computer stays "this device".
 *
 * The Italian and Urdu words for the two have one gender and one form, so nothing else in the sentence changes.
 */

const RULES: Readonly<Record<FloorLocale, readonly (readonly [RegExp, string])[]>> = {
  en: [
    [/\b([Tt]his|[Tt]he) tablet\b/g, '$1 phone'],
    [/\(tablet time\)/g, '(phone time)'],
  ],
  it: [[/\b([Qq]uesto|[Ii]l|[Ss]ul|[Dd]al|[Dd]el|[Aa]l|[Nn]el) tablet\b(?! (?:sbagliato|della|di)\b)/g, '$1 telefono']],
  // "Tablet" with no word before it that names another one: shared, the line's, another, somebody's, one of two.
  ur: [[/(^|[^\u0600-\u06FF])(?<!(?:مشترکہ|غلط|دونوں|لائن|دوسرے|دوسرا|کسی اور|ایک|دو|کے|کا|کی|کوئی|ہر) )ٹیبلٹ(?![\u0600-\u06FF])/g, '$1فون']],
}

/** "This device" by the name of the one in the hand. Urdu only where the words after it do not agree with it (in, on, from, to): the words have two genders. */
const NAMES: Readonly<Record<FloorLocale, { readonly from: RegExp; readonly phone: string; readonly tablet: string }>> = {
  en: { from: /\b([Tt]his) device\b/g, phone: '$1 phone', tablet: '$1 tablet' },
  it: { from: /\b([Qq]uesto) dispositivo\b/g, phone: '$1 telefono', tablet: '$1 tablet' },
  ur: { from: /اس ڈیوائس(?= (?:میں|پر|سے|کو)(?![\u0600-\u06FF]))/g, phone: 'اس فون', tablet: 'اس ٹیبلٹ' },
}
const named = (text: string, locale: FloorLocale, device: 'phone' | 'tablet'): string => text.replace(NAMES[locale].from, NAMES[locale][device])

const onPhone = (text: string, locale: FloorLocale): string => RULES[locale].reduce((words, [from, to]) => words.replace(from, to), text)

/** The floor's texts for this device: "this tablet" on a tablet, "this phone" on a phone, as written on a computer. Urdu's catalogue holds English where it has no word yet. */
export function wordsForDevice(messages: LocaleMessages, locale: FloorLocale, device: FloorDeviceWord): LocaleMessages {
  if (device === 'device') return messages
  const inWords = (text: string, spoken: FloorLocale) => named(device === 'phone' ? onPhone(text, spoken) : text, spoken, device)
  return Object.fromEntries(
    Object.entries(messages).map(([namespace, words]) => [namespace, Object.fromEntries(Object.entries(words).map(([key, text]) => [key, inWords(locale === 'ur' ? inWords(text, 'en') : text, locale)]))]),
  )
}
