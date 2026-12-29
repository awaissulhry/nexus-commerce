import { customerNumberOf, type CustomerNumberKind } from '../sales/customer-numbers'
import { floorFileName } from '../threads/chat/floor-chat'

/**
 * How a customer reads a file WE put there: what it is, the how-manieth, and the customer's own number of the record ("Photo 1 of your order 15.jpg",
 * "Design 2 of your order 15, line 3.pdf"). Never the name it was uploaded with: that one can hold another customer, a person, a place or a price, and it
 * goes to the customer's own disk with the download. The office keeps reading the uploaded name; the customer's own files and the papers the app makes
 * (an invoice, a delivery note) keep theirs. Who put it there, and which way out it takes: factory-api platform/files/shown-names.ts.
 */

export type ShownNoun = 'PHOTO' | 'VOICE' | 'DESIGN' | 'CERTIFICATE' | 'DOCUMENT'

type Words = { readonly en: string; readonly it: string }
const NOUNS: Readonly<Record<ShownNoun, Words>> = Object.freeze({
  PHOTO: { en: 'Photo', it: 'Foto' },
  VOICE: { en: 'Voice message', it: 'Messaggio vocale' },
  DESIGN: { en: 'Design', it: 'Design' },
  CERTIFICATE: { en: 'Certificate', it: 'Certificato' },
  DOCUMENT: { en: 'Document', it: 'Documento' },
})
const OF: Readonly<Record<CustomerNumberKind, Words>> = Object.freeze({
  REQUEST: { en: 'of your request', it: 'della vostra richiesta' },
  QUOTE: { en: 'of your quote', it: 'della vostra offerta' },
  ORDER: { en: 'of your order', it: 'del vostro ordine' },
  RETURN: { en: 'of your return', it: 'del vostro reso' },
  COMPLAINT: { en: 'of your complaint', it: 'del vostro reclamo' },
  REPAIR: { en: 'of your repair', it: 'della vostra riparazione' },
})
const LINE: Words = { en: 'line', it: 'riga' }

/** What a file is to who gets it. `design`: it was asked about as a design, or is filed as artwork. */
export function shownNounOf(file: { readonly kind: string; readonly contentType: string }, design: boolean): ShownNoun {
  if (/^audio\//i.test(file.contentType)) return 'VOICE'
  if (design) return 'DESIGN'
  if (/^image\//i.test(file.contentType)) return 'PHOTO'
  return file.kind === 'CERTIFICATE' ? 'CERTIFICATE' : 'DOCUMENT'
}

/** The endings an uploaded name may keep (its program opens it by them); any other ending is dropped: it is free text too. */
const ENDINGS = /\.(jpe?g|png|webp|heic|heif|gif|avif|svg|tiff?|pdf|docx?|odt|xlsx?|ods|csv|txt|pptx?|zip|ai|eps|psd|cdr|dxf|dst|emb|pes|mp4|mov|webm|ogg|m4a|mp3|aac|wav)$/i
function endingOf(contentType: string, uploaded: string): string {
  const kept = ENDINGS.exec(uploaded)?.[0]
  if (kept) return kept.toLowerCase()
  const plain = floorFileName(contentType)
  const dot = plain.lastIndexOf('.')
  return dot < 0 ? '' : plain.slice(dot)
}

/** The customer's own number of the record it stands on, and the line of it. */
export interface ShownPlace {
  readonly kind: CustomerNumberKind
  readonly seq: number | null
  readonly line?: number | null
}

export function shownFileName(file: { readonly contentType: string; readonly originalName: string }, noun: ShownNoun, nth: number, place: ShownPlace | null, locale: string | null): string {
  const language = locale?.toLowerCase().startsWith('it') ? 'it' : 'en'
  const own = place ? customerNumberOf(place.kind, place.seq) : null
  const of = own ? ` ${OF[place!.kind][language]} ${own.seq}${place!.line ? `, ${LINE[language]} ${place!.line}` : ''}` : ''
  return `${NOUNS[noun][language]} ${nth}${of}${endingOf(file.contentType, file.originalName)}`
}

const MAKER_NOUNS: Readonly<Record<'PHOTO' | 'VOICE' | 'DRAWING', Words>> = Object.freeze({
  PHOTO: { en: 'photo', it: 'foto' },
  VOICE: { en: 'voice message', it: 'messaggio vocale' },
  DRAWING: { en: 'drawing', it: 'disegno' },
})
export type MakerNoun = keyof typeof MAKER_NOUNS
export const makerNounOf = (file: { readonly kind: string; readonly contentType: string }): MakerNoun => (/^audio\//i.test(file.contentType) ? 'VOICE' : file.kind === 'PHOTO' ? 'PHOTO' : 'DRAWING')

/**
 * How a supplier or a workshop reads a file a CUSTOMER sent us and we passed on ("BX-204, drawing 2.pdf"): our own code of the product and which one it
 * is. A maker never learns from a file whose product it is; two drawings still differ to the eye. A file our people named keeps its name there.
 */
export function makerFileName(file: { readonly contentType: string; readonly originalName: string }, noun: MakerNoun, nth: number, product: string | null, locale: string | null): string {
  const language = locale?.toLowerCase().startsWith('it') ? 'it' : 'en'
  const what = MAKER_NOUNS[noun][language]
  return `${product ? `${product}, ${what}` : what.charAt(0).toUpperCase() + what.slice(1)} ${nth}${endingOf(file.contentType, file.originalName)}`
}

/** A text that reads like a file's name: an ending with a letter in it ("jacket.jpg"; never "12.50"). */
export const looksLikeFileName = (text: string): boolean => text.length <= 400 && /\.(?=[a-z0-9]*[a-z])[a-z0-9]{2,8}$/i.test(text)
