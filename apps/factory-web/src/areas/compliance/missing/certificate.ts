import type { Certificate, CertificateDetail, CoverageInput, PickedFile, StatusMove, StyleFacts, CertificateInput } from '../certificates/api'
import type { NotifiedBody } from '../certificates/depth/api'
import { blankDraft, draftProblems, firstProblem, grantedClass, inputOf, STANDARD_SUGGESTIONS, type CertificateDraft, type DraftField, type FieldProblem } from '../certificates/model'
import type { Product } from './api'

/**
 * A product's certificate from its paper to the register in one window: the product is known here, so nothing is looked for a second time.
 * It runs the register's own steps, each with its own checks — the draft, the notified body, the PDF, what it covers, "register" — and adds
 * no rule and skips none. Without React, so the order of the steps and their resume are tested as they are.
 */

export interface CertificateWindow {
  readonly product: Product
  readonly draft: CertificateDraft
  readonly bodyId: string | null
  readonly bodies: readonly NotifiedBody[]
  readonly touched: readonly DraftField[]
  readonly file: File | null
  /** The product may be made to measure, and the certificate says that it covers that too: read there, never guessed here. */
  readonly mtmOffered: boolean
  readonly mtm: boolean
}

/**
 * The part of the standard the product's certificate is of: the part the product names ("EN 17092-3"), else the part that grants its class
 * ("AA" is EN 17092-3). A product that says neither gets no suggestion: the person reads it on the paper.
 */
export function standardOf(style: Pick<StyleFacts, 'ppeStandard' | 'ppeClass'>): string | null {
  const named = style.ppeStandard?.trim() ?? ''
  const part = /-\d/.test(named) ? STANDARD_SUGGESTIONS.find((standard) => standard === named || standard.startsWith(`${named}:`)) : undefined
  return part ?? STANDARD_SUGGESTIONS.find((standard) => style.ppeClass !== null && grantedClass(standard) === style.ppeClass) ?? null
}

/** The body most certificates come from: the only one of the directory, else the one of the newest certificate. */
export function usualBody(bodies: readonly NotifiedBody[], register: readonly Pick<Certificate, 'notifiedBodyNumber' | 'createdAt'>[]): NotifiedBody | null {
  if (bodies.length === 1) return bodies[0]!
  const newest = [...register].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).find((one) => bodies.some((body) => body.number === one.notifiedBodyNumber))
  return newest ? (bodies.find((body) => body.number === newest.notifiedBodyNumber) ?? null) : null
}

export function openWindow(product: Product, companyId: string | null, facts: { readonly style: StyleFacts | null; readonly bodies: readonly NotifiedBody[]; readonly register: readonly Certificate[] }): CertificateWindow {
  const body = usualBody(facts.bodies, facts.register)
  const standard = facts.style ? standardOf(facts.style) : null
  const draft = blankDraft(product.style.companyId ?? companyId)
  return {
    product,
    draft: { ...draft, standard: standard ?? '', ...(body ? { notifiedBodyName: body.name, notifiedBodyNumber: body.number } : {}) },
    bodyId: body?.id ?? null,
    bodies: facts.bodies,
    touched: [],
    file: null,
    mtmOffered: facts.style?.mtmAllowed === true,
    mtm: false,
  }
}

/** Why it cannot be registered yet: the paper itself first, then the first field that is not right. */
export function windowHeld(window: Pick<CertificateWindow, 'draft' | 'file'>): 'file' | FieldProblem | null {
  if (!window.file) return 'file'
  return firstProblem(draftProblems(window.draft))
}

/** How far it came: pressed again after a stop, it goes on from there and never makes a second draft. */
export interface Progress {
  certificate: Pick<CertificateDetail, 'id' | 'version'> | null
  input: string | null
  body: boolean
  pdf: File | null
  covered: boolean
}
export const freshProgress = (): Progress => ({ certificate: null, input: null, body: false, pdf: null, covered: false })

export interface Steps {
  create(input: CertificateInput): Promise<CertificateDetail>
  update(certificate: Pick<CertificateDetail, 'id' | 'version'>, input: CertificateInput): Promise<CertificateDetail>
  body(certificate: Pick<CertificateDetail, 'id' | 'version'>, bodyId: string): Promise<number>
  pdf(certificateId: string, file: PickedFile): Promise<CertificateDetail>
  cover(certificate: Pick<CertificateDetail, 'id' | 'version'>, input: CoverageInput): Promise<CertificateDetail>
  move(certificate: Pick<CertificateDetail, 'id' | 'version'>, move: StatusMove, reason: null): Promise<CertificateDetail>
}

export async function register(steps: Steps, window: CertificateWindow, progress: Progress, picked: (file: File) => Promise<PickedFile>): Promise<void> {
  const input = inputOf(window.draft)
  const written = JSON.stringify(input)
  const at = () => progress.certificate!
  const keep = (certificate: CertificateDetail) => (progress.certificate = { id: certificate.id, version: certificate.version })
  if (!progress.certificate) keep(await steps.create(input))
  // Something was corrected after a stop: the draft that is there is corrected too.
  else if (progress.input !== written) {
    keep(await steps.update(at(), input))
    progress.body = false
  }
  progress.input = written
  if (window.bodyId && !progress.body) progress.certificate = { id: at().id, version: await steps.body(at(), window.bodyId) }
  progress.body = true
  if (progress.pdf !== window.file) {
    keep(await steps.pdf(at().id, await picked(window.file!)))
    progress.pdf = window.file
  }
  if (!progress.covered) {
    // Every colour and size of the product, as the window says. A paper that names only some is filled in step by step in the register.
    keep(await steps.cover(at(), { styleId: window.product.style.id, colourwayIds: [], sizes: [], allowsMadeToMeasure: window.mtm, note: null }))
    progress.covered = true
  }
  keep(await steps.move(at(), 'issue', null))
}
