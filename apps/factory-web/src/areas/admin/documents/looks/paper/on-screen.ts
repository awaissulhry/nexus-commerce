import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { arrangePaper, type ArrangedPaper, type PictureBox } from '@nexus/factory-domain/documents/look/arrange'
import { attachLooks } from '@nexus/factory-domain/documents/look/attached'
import type { PaperBasics } from '@nexus/factory-domain/documents/look/contracts'
import type { PaperDesign } from '@nexus/factory-domain/documents/look/design'
import { paperOf, type Paper } from '@nexus/factory-domain/documents/look/papers'
import { lookSample } from '@nexus/factory-domain/documents/look/sample'
import { attachDocumentLogo, type CompanyLegal, type DocumentInput, type DocumentLanguage } from '@nexus/factory-domain/documents/model'

/**
 * A paper on the screen: composed and arranged by the very functions the PDF is made with (factory-domain documents/compose.ts,
 * documents/look/arrange.ts), so what a person sees is what is printed. Pure: the pictures are addresses (`pictureSrc`), read by the
 * browser from the company's own files.
 */
export interface PaperAsk {
  readonly basics: PaperBasics
  /** Null: no look dresses it, and the plain paper is drawn, as the PDF prints it. */
  readonly design: PaperDesign | null
  readonly paper: Paper
  readonly language: DocumentLanguage
  /** What a real paper says (`GET /invoicing/invoices/:id/paper`); null: a made-up one. */
  readonly document: Readonly<Record<string, unknown>> | null
  /** The day a made-up paper is dated (YYYY-MM-DD). */
  readonly today: string
}

export interface ScreenPaper {
  readonly arranged: ArrangedPaper
  /** The paper shown is made up: none was asked for, or the one asked for cannot be drawn yet (a draft without lines). */
  readonly madeUp: boolean
}

const DASH = '—'

/** The company as its papers name it; what it lacks is a dash here, so a look can be seen before the company is complete. */
export function legalForScreen(basics: PaperBasics): CompanyLegal {
  const legal = { ...basics.legal } as unknown as CompanyLegal
  if (basics.missing.length === 0) return legal
  const or = (value: string | null | undefined): string => (value?.trim() ? value : DASH)
  const address = legal.address
  return {
    ...legal,
    legalName: or(legal.legalName),
    vatNumber: or(legal.vatNumber),
    fiscalCode: or(legal.fiscalCode),
    reaOffice: or(legal.reaOffice),
    reaNumber: or(legal.reaNumber),
    shareCapital: legal.shareCapital ?? null,
    address: { ...address, line1: or(address?.line1), postalCode: or(address?.postalCode), city: or(address?.city), country: address?.country?.trim() || legal.country?.trim() || 'IT' },
  }
}

const never = async (): Promise<null> => null

export function paperOnScreen(ask: PaperAsk): ScreenPaper {
  const { basics, design, paper, language } = ask
  const company = attachDocumentLogo(legalForScreen(basics), basics.logoFileId ? { fileId: basics.logoFileId, load: never } : null)
  if (design) attachLooks(company, { [paper]: { id: null, revision: 1, design, colour: basics.colour, logoDark: basics.logoDarkFileId ? { fileId: basics.logoDarkFileId, load: never } : null } })
  const drawn = (input: DocumentInput): ArrangedPaper => arrangePaper(composeDocument(input))
  if (ask.document) {
    const input = { ...ask.document, company, language, sample: false } as unknown as DocumentInput
    try {
      if (paperOf(input) === paper) return { arranged: drawn(input), madeUp: false }
    } catch {
      // A draft the paper cannot be made of yet: the made-up one is shown, and said to be made up.
    }
  }
  return { arranged: drawn(lookSample(paper, language, company, ask.today, false)), madeUp: true }
}

/** The address of a company's own picture (`GET /documents/looks/pictures/…`). */
export const pictureHref = (companyId: string, fileId: string): string => `/api/documents/looks/pictures/${encodeURIComponent(companyId)}/${encodeURIComponent(fileId)}`

/** Where a picture of the paper is read from; null: there is none. `fresh`: pictures picked just now, by file id, as the browser holds them. */
export const pictureSrcOf =
  (basics: Pick<PaperBasics, 'companyId' | 'logoFileId' | 'logoDarkFileId'>, fresh: Readonly<Record<string, string>> = {}) =>
  (source: PictureBox['source']): string | null => {
    const fileId = source === 'LOGO' ? basics.logoFileId : source === 'LOGO_DARK' ? basics.logoDarkFileId : source.fileId
    return fileId ? (fresh[fileId] ?? pictureHref(basics.companyId, fileId)) : null
  }
export type PictureSrc = ReturnType<typeof pictureSrcOf>
