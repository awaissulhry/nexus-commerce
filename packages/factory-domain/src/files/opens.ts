/**
 * What is said of a file that arrived whole and is still of no use: a picture that no program opens, a PDF that is none (a page saved with a
 * wrong ending, a photo of an iPhone that calls itself a JPEG). Said at the upload, by the server, wherever a file is sent; whoever sent it
 * stands there and can send another one. Pure.
 */
export const DOES_NOT_OPEN_PATH = 'refusal/FILE_DOES_NOT_OPEN'

export const DOES_NOT_OPEN = Object.freeze({
  picture: {
    en: 'This picture cannot be opened. Save it as a JPEG or PNG, or take it again, and send that one.',
    it: 'Questa immagine non si può aprire. Salvarla come JPEG o PNG, o scattarla di nuovo, e inviare quella.',
  },
  pdf: {
    en: 'This PDF cannot be opened. Save it as a PDF again, and send that one.',
    it: 'Questo PDF non si può aprire. Salvarlo di nuovo come PDF e inviare quello.',
  },
})

/** The words for a file of this type; null: a type that is not looked at (a Word file, a drawing, a voice note). */
export function doesNotOpenWords(contentType: string): { readonly en: string; readonly it: string } | null {
  if (contentType === 'application/pdf') return DOES_NOT_OPEN.pdf
  return ['image/jpeg', 'image/png', 'image/webp', 'image/heic'].includes(contentType) ? DOES_NOT_OPEN.picture : null
}
