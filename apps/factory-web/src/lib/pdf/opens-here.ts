import { openPdf } from '@nexus/ui/components/PdfViewer/index'
import { loadPdfJs } from './load-pdfjs'

/** Whether a PDF opens without a word from anybody: one that asks for a password is drawn nowhere and printed by nobody here. Browser only. */
export async function opensHere(bytes: Uint8Array): Promise<'YES' | 'PASSWORD' | 'NO'> {
  try {
    const document = await openPdf(loadPdfJs, bytes.slice()).promise
    void document.destroy?.()
    return 'YES'
  } catch (error) {
    return error instanceof Error && error.name === 'PasswordException' ? 'PASSWORD' : 'NO'
  }
}

/** The file asks for a password: it goes nowhere, and the person reads what to do. */
export class AsksPassword extends Error {
  constructor(readonly fileName: string) {
    super('The PDF asks for a password.')
  }
}
/** Before a design goes up. A PDF that does not open for another reason goes on: only the person knows whether it is right. */
export async function refusePassword(file: File): Promise<void> {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return
  if ((await opensHere(new Uint8Array(await file.arrayBuffer()))) === 'PASSWORD') throw new AsksPassword(file.name)
}
