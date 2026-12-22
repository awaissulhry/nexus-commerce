import { customerNumberOf, type CustomerNumberKind } from '../../sales/customer-numbers'
import { floorFileName } from './floor-chat'

/**
 * How a customer reads a photo, a voice message or a paper the office sent in its chat: what it is, the how-manieth, and the customer's own number of the
 * record ("Photo 1 of your order 15.jpg"). Never the name it was uploaded with: that one can hold another customer, a person or a place, and it goes to
 * the customer's own disk with the download. The office keeps reading the uploaded name.
 */

/** What people send in a chat. A paper of the factory (a document, a certificate, a tax document) carries the name the factory gave it. */
export const SENT_FILE_KINDS: readonly string[] = ['PHOTO', 'AUDIO', 'ATTACHMENT']

export type SentFileNoun = 'PHOTO' | 'VOICE' | 'DOCUMENT'
export const sentFileNoun = (contentType: string): SentFileNoun => (/^image\//i.test(contentType) ? 'PHOTO' : /^audio\//i.test(contentType) ? 'VOICE' : 'DOCUMENT')

type Words = { readonly en: string; readonly it: string }
const NOUNS: Readonly<Record<SentFileNoun, Words>> = Object.freeze({
  PHOTO: { en: 'Photo', it: 'Foto' },
  VOICE: { en: 'Voice message', it: 'Messaggio vocale' },
  DOCUMENT: { en: 'Document', it: 'Documento' },
})
const OF: Readonly<Record<CustomerNumberKind, Words>> = Object.freeze({
  REQUEST: { en: 'of your request', it: 'della vostra richiesta' },
  QUOTE: { en: 'of your quote', it: 'del vostro preventivo' },
  ORDER: { en: 'of your order', it: 'del vostro ordine' },
  RETURN: { en: 'of your return', it: 'del vostro reso' },
  COMPLAINT: { en: 'of your complaint', it: 'del vostro reclamo' },
})

/** The endings an uploaded name may keep (its program opens it by them); any other ending is dropped: it is free text too. */
const ENDINGS = /\.(jpe?g|png|webp|heic|heif|gif|avif|svg|tiff?|pdf|docx?|odt|xlsx?|ods|csv|txt|pptx?|zip|ai|eps|psd|cdr|dxf|dst|emb|mp4|mov|webm|ogg|m4a|mp3|aac|wav)$/i
function endingOf(contentType: string, uploaded: string): string {
  const kept = ENDINGS.exec(uploaded)?.[0]
  if (kept) return kept.toLowerCase()
  const plain = floorFileName(contentType)
  const dot = plain.lastIndexOf('.')
  return dot < 0 ? '' : plain.slice(dot)
}

export function officeFileName(file: { readonly contentType: string; readonly originalName: string }, nth: number, of: { readonly kind: CustomerNumberKind; readonly seq: number | null } | null, locale: string | null): string {
  const language = locale === 'it' ? 'it' : 'en'
  const own = of ? customerNumberOf(of.kind, of.seq) : null
  return `${NOUNS[sentFileNoun(file.contentType)][language]} ${nth}${own ? ` ${OF[of!.kind][language]} ${own.seq}` : ''}${endingOf(file.contentType, file.originalName)}`
}
