import { Decimal } from 'decimal.js'

/**
 * The names and units of body measures. They are typed by hand in two places, the size list of a product and the record of a person: `chest`,
 * "Chest", `chest_girth` and "Giro petto" are the same place on the body, 1000 mm is 100 cm. Compared by the letters alone, a body that is known
 * to be outside would look as if nobody had measured it. A name that nobody knows stays itself. Pure.
 */
const SAID: Readonly<Record<string, string>> = Object.freeze({
  chest: 'chest', petto: 'chest', torace: 'chest',
  bust: 'bust', seno: 'bust',
  waist: 'waist', vita: 'waist',
  hip: 'hip', hips: 'hip', fianchi: 'hip', bacino: 'hip', seat: 'hip',
  thigh: 'thigh', coscia: 'thigh',
  calf: 'calf', polpaccio: 'calf',
  neck: 'neck', collo: 'neck',
  biceps: 'biceps', bicipite: 'biceps',
})
const TALL = new Set(['height', 'stature', 'altezza', 'statura'])
/** Words that say how it is measured: around. Only the places above are always measured around; a hand or a foot also has a length. */
const AROUND = new Set(['girth', 'circumference', 'circ', 'around', 'giro', 'circonferenza'])
/** Words that name no place: also the unit some people write into the name ("Chest (cm)"). */
const FILLER = new Set(['body', 'of', 'the', 'del', 'della', 'corpo', 'cm', 'mm', 'in', 'inch', 'inches'])

const plain = (name: string): string => name.normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '')

/** One code for one place on the body, whatever it is called in the list or in the record. */
export function pointCodeOf(name: string): string {
  const whole = plain(name)
  const words = whole.split('_').filter((word) => !FILLER.has(word))
  if (words.length === 1 && TALL.has(words[0]!)) return 'height'
  const place = words.filter((word) => !AROUND.has(word))
  return (place.length === 1 && Object.hasOwn(SAID, place[0]!) ? SAID[place[0]!] : undefined) ?? whole
}

/** The measures a certificate's range of bodies stands on: the chest, the bust or the waist; of a glove the hand, of a boot the foot. */
export const MAIN_POINTS: ReadonlySet<string> = new Set(['chest', 'bust', 'waist', 'hand', 'hand_girth', 'hand_circumference', 'hand_length', 'foot', 'foot_length', 'foot_girth'])

const WORDS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  chest: ['chest', 'petto'], bust: ['bust', 'seno'], waist: ['waist', 'vita'], hip: ['hip', 'fianchi'], height: ['height', 'altezza'], thigh: ['thigh', 'coscia'],
  calf: ['calf', 'polpaccio'], neck: ['neck', 'collo'], biceps: ['biceps', 'bicipite'], sleeve: ['sleeve', 'manica'], hand: ['hand', 'mano'], foot: ['foot', 'piede'],
})
/** The place on the body in words; one that nobody knows as it is written. */
export const pointWords = (code: string): { readonly en: string; readonly it: string } => {
  const words = Object.hasOwn(WORDS, code) ? WORDS[code]! : ([code.replaceAll('_', ' '), code.replaceAll('_', ' ')] as const)
  return { en: words[0], it: words[1] }
}

const MILLIMETRES: Readonly<Record<string, string>> = Object.freeze({ mm: '1', cm: '10', m: '1000', in: '25.4', inch: '25.4', inches: '25.4', '"': '25.4', '″': '25.4' })
const unitOf = (unit: string): string => unit.trim().toLowerCase().replace(/\.$/, '')

/** Two measures can be compared: lengths in units that are known, or the same unit. */
export const comparable = (a: string, b: string): boolean => (Object.hasOwn(MILLIMETRES, unitOf(a)) && Object.hasOwn(MILLIMETRES, unitOf(b))) || unitOf(a) === unitOf(b)
/** A measure as a number: a length in millimetres, anything else as it is written. */
export const measureOf = (value: string, unit: string): Decimal => new Decimal(value).times(Object.hasOwn(MILLIMETRES, unitOf(unit)) ? MILLIMETRES[unitOf(unit)]! : 1)
