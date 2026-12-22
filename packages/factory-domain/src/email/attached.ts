import { isPicture, isStrippable } from '../files/thumbs/strip'
import { customerNumberOf, type CustomerNumberKind } from '../sales/customer-numbers'
import type { Locale } from './rules'

/**
 * What a file becomes when a mail takes it out of the factory, pure.
 *
 *   a photo   goes only without where and with what it was taken (files/thumbs/strip.ts); a kind of photo that cannot be cleaned (HEIC), and
 *             any film, never goes: it is said before the press. Every other file (PDF, Office, ZIP, design files) goes as it is, with what
 *             stands inside it
 *   its name  is neutral: a name somebody gave a file can hold another customer's name, a person's, or a price. A paper the app made
 *             (an order confirmation, a DDT) keeps its own name.
 */

/** May this kind of file go with a mail: anything but a photo that cannot be cleaned and a film. */
export const mayGoByMail = (contentType: string): boolean => !/^video\//i.test(contentType.trim()) && (!isPicture(contentType) || isStrippable(contentType))

/** The record types a customer counts for itself, by its own number. */
export const CUSTOMER_RECORDS: Readonly<Record<string, CustomerNumberKind>> = Object.freeze({ Inquiry: 'REQUEST', Quote: 'QUOTE', SalesOrder: 'ORDER', ReturnAuthorisation: 'RETURN', Complaint: 'COMPLAINT' })

const PICTURE_ENDS: Readonly<Record<string, string>> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }
/** The ending of a file: a picture's by its type, any other's as it is named (letters and digits only). */
const endOf = (file: { readonly name: string; readonly contentType: string }): string => PICTURE_ENDS[file.contentType.toLowerCase()] ?? /\.[a-z0-9]{1,8}$/i.exec(file.name)?.[0].toLowerCase() ?? ''

export interface GoingFile {
  readonly name: string
  readonly contentType: string
  /** The app made it: it keeps its name. */
  readonly ownPaper: boolean
}

/** The files' names in the mail, in their order: "Photo 1 of your order 15.jpg", "File 1.pdf", a paper's own. */
export function namesInMail(files: readonly GoingFile[], locale: Locale, about: { readonly recordType: string; readonly customerSeq: number | null }): string[] {
  const kind = CUSTOMER_RECORDS[about.recordType]
  const own = kind ? (customerNumberOf(kind, about.customerSeq)?.words[locale] ?? null) : null
  // "Your order 15" → " of your order 15"; "Il vostro ordine 15" → " del vostro ordine 15"; "La vostra richiesta 7" → " della vostra richiesta 7".
  const of = !own ? '' : locale === 'it' ? ` ${own.replace(/^Il /, 'del ').replace(/^La /, 'della ')}` : ` of ${own.charAt(0).toLowerCase()}${own.slice(1)}`
  const count = { photo: 0, file: 0 }
  return files.map((file) => {
    if (file.ownPaper) return file.name
    const photo = isPicture(file.contentType)
    const number = photo ? ++count.photo : ++count.file
    return `${photo ? (locale === 'it' ? 'Foto' : 'Photo') : 'File'} ${number}${of}${endOf(file)}`
  })
}
