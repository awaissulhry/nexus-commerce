import { z } from 'zod'
import { artworkRowView, artworkView, scanView, stylePdfsView, techPackPdfView, techPackView, versionsView, type ArtworkPatchBody, type ArtworkView, type ScanView, type StylePdfsView, type TechPackPdfView, type TechPackView } from '@nexus/factory-domain/product/techpack/contracts'
import type { TechPackAudience, TechPackLanguage, TechPackSection } from '@nexus/factory-domain/product/techpack/rules'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'

/**
 * The tech pack's calls (B-W2b-243 on the API of B-W2b-230; SCR-305 the Style › Tech pack tab, SCR-306 the PDF window), each
 * answer checked against the API's own contract (factory-domain product/techpack/contracts):
 *
 *   GET  …/tech-pack?audience&language&sections&companyId   the live view of the revision for an audience (the preview: what
 *                                                         that audience never gets is ABSENT from the answer, left out on
 *                                                         the server)
 *   POST …/tech-pack/pdf                                    Make tech pack PDF (201 a new version; 200 `made: false`: the
 *                                                         newest of that audience and language says the same)
 *   GET  …/tech-pack/versions                               every stored version of the revision
 *   GET  …/tech-pack/versions/:documentId/pdf               one version's PDF (a plain link cannot send the company header,
 *                                                         so the window reads the bytes)
 *   GET  /product/tech-packs/scan/:code                     a printed page's QR: which version it is, and whether a newer
 *                                                         one exists
 *   GET  /product/styles/:id/tech-pack/pdfs                 owr-s4-7s: every PDF of the style (label N.x, Superseded, Draft
 *                                                         revision, parts, who) and what changed since each reader's newest
 *   GET|POST|PATCH /product/styles/:id/artwork[/:id[/take-out|put-back]]   owr-s4-7s: the logo rows (Logos and artwork); a write
 *                                                         answers the row and the whole list again
 *
 * A tenant-wide style's copy is the page's company's (`companyId`).
 */

export type { ArtworkPatchBody, ArtworkView, ScanView, StylePdfsView, TechPackPdfView, TechPackView }
export type StylePdf = StylePdfsView['pdfs'][number]
export type PdfChanges = StylePdfsView['changes'][number]
export type ArtworkRow = ArtworkView['rows'][number]
export type TechPackVersion = z.infer<typeof versionsView>['versions'][number]
export type TechPackBomLine = NonNullable<TechPackView['bom']>['sections'][number]['lines'][number]
export type TechPackPicture = NonNullable<TechPackView['sketches']>[number]

const enc = encodeURIComponent
const base = (styleId: string, revisionId: string) => `/product/styles/${enc(styleId)}/revisions/${enc(revisionId)}/tech-pack`

export interface TechPackAsk {
  audience: TechPackAudience
  language: TechPackLanguage
  /** Left out: every section. */
  sections?: readonly TechPackSection[]
  /** A tenant-wide style's company (the page's). */
  companyId?: string | null
}

const live = z.object({ techPack: techPackView })

export function getTechPack(api: ApiClient, styleId: string, revisionId: string, ask: TechPackAsk, signal?: AbortSignal): Promise<TechPackView> {
  return api
    .get(base(styleId, revisionId), {
      query: { audience: ask.audience, language: ask.language, sections: ask.sections && ask.sections.length > 0 ? ask.sections.join(',') : undefined, companyId: ask.companyId ?? undefined },
      schema: live,
      signal,
    })
    .then((answer) => answer.techPack)
}

export interface MakePdfInput {
  audience: TechPackAudience
  language: TechPackLanguage
  sections: readonly TechPackSection[]
  /** owr-s4-7 (round 38: no party pick): a private-label style's Customer copy names its brand by itself, on the server. */
  companyId: string | null
}

const made = z.object({ pdf: techPackPdfView })

export function makeTechPackPdf(api: ApiClient, styleId: string, revisionId: string, input: MakePdfInput): Promise<TechPackPdfView> {
  return api
    .post(`${base(styleId, revisionId)}/pdf`, {
      body: { audience: input.audience, language: input.language, sections: [...input.sections], ...(input.companyId ? { companyId: input.companyId } : {}) },
      schema: made,
      idempotencyKey: newIdempotencyKey(),
    })
    .then((answer) => answer.pdf)
}

export function listTechPackVersions(api: ApiClient, styleId: string, revisionId: string, signal?: AbortSignal): Promise<TechPackVersion[]> {
  return api.get(`${base(styleId, revisionId)}/versions`, { schema: versionsView, signal }).then((answer) => answer.versions)
}

/** One version's PDF (stored; inline). */
export function techPackPdfBytes(api: ApiClient, styleId: string, revisionId: string, documentId: string, signal?: AbortSignal): Promise<Uint8Array> {
  return api.bytes(`${base(styleId, revisionId)}/versions/${enc(documentId)}/pdf`, { signal })
}

const scanned = z.object({ scan: scanView })

export function scanTechPack(api: ApiClient, code: string, signal?: AbortSignal): Promise<ScanView> {
  return api.get(`/product/tech-packs/scan/${enc(code)}`, { schema: scanned, signal }).then((answer) => answer.scan)
}

// ---- owr-s4-7s: every PDF of the style, and the logo rows --------------------------------------------------------------------

export function listStylePdfs(api: ApiClient, styleId: string, signal?: AbortSignal): Promise<StylePdfsView> {
  return api.get(`/product/styles/${enc(styleId)}/tech-pack/pdfs`, { schema: stylePdfsView, signal })
}

const artworkBase = (styleId: string) => `/product/styles/${enc(styleId)}/artwork`
const written = z.object({ row: artworkRowView, artwork: artworkView })

export function readArtwork(api: ApiClient, styleId: string, signal?: AbortSignal): Promise<ArtworkView> {
  return api.get(artworkBase(styleId), { schema: artworkView, signal })
}

export function addArtwork(api: ApiClient, styleId: string): Promise<ArtworkView> {
  return api.post(artworkBase(styleId), { body: {}, schema: written, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.artwork)
}

export function patchArtwork(api: ApiClient, styleId: string, artworkId: string, body: ArtworkPatchBody): Promise<ArtworkView> {
  return api.request('PATCH', `${artworkBase(styleId)}/${enc(artworkId)}`, { body, schema: written, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.artwork)
}

export function moveArtwork(api: ApiClient, styleId: string, artworkId: string, to: 'take-out' | 'put-back', version: number): Promise<ArtworkView> {
  return api.post(`${artworkBase(styleId)}/${enc(artworkId)}/${to}`, { body: { version }, schema: written, idempotencyKey: newIdempotencyKey() }).then((answer) => answer.artwork)
}
