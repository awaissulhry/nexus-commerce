/**
 * Content 2026-12-24 — the ONE way A+ content and Brand Stories reach Amazon: the page's send job (aplus-send.service.ts) and
 * Claude's change tools (agents/tools/aplus-change.tools.ts) both write through these four steps, and nothing else calls
 * Amazon's A+ writes (aplus-one-writer.vitest.test.ts). Each step asks the switch (aplus-switch.ts) again right before it
 * writes; the channel gateway asks the publish mode, the account and the rate after that.
 */
import {
  AplusError, createContentDocument, postContentDocumentApprovalSubmission, postContentDocumentAsinRelations, postContentDocumentSuspendSubmission,
  updateContentDocument, validateContentDocumentAsinRelations, type AplusDocument, type AplusMessage, type AplusTarget,
} from './aplus-client.js'
import { finalizeAplusDocument, uploadAplusImages, type InspectedImage } from './aplus-images.js'
import type { CheckedAplusDocument } from './aplus-modules.js'
import { aplusSendRefusal, type AplusSender } from './aplus-switch.js'

/** The ASINs named in Amazon's check of a document. */
export const CHECK_ASINS = 100

function allowed(sender: AplusSender, asins: readonly string[], operation: string) {
  const refusal = aplusSendRefusal(sender, asins)
  if (refusal) throw new AplusError('refused', refusal, 0, operation)
}

export type WriteAnswer =
  | { ok: true; key: string; document: AplusDocument; uploaded: Record<string, string> }
  /** Amazon's check refused it: nothing was made or changed. */
  | { ok: false; refused: AplusMessage[] }
  /** The write itself failed; with `no_answer` nobody knows whether Amazon did it. */
  | { ok: false; error: unknown }

/** The new photos go to Amazon first; then Amazon checks the whole document as it is sent; then it is made, or changed. */
export async function writeAplusDocument(sender: AplusSender, target: AplusTarget, input: { key: string | null; checked: CheckedAplusDocument; images: readonly InspectedImage[]; asins: readonly string[] }): Promise<WriteAnswer> {
  allowed(sender, input.asins, 'aplus.writeDocument')
  const uploaded = input.images.length ? await uploadAplusImages(target, input.images) : {}
  const document = finalizeAplusDocument(input.checked, input.images, uploaded)
  const on = input.asins.slice(0, CHECK_ASINS)
  const check = await validateContentDocumentAsinRelations(target, document, on.length ? on : undefined)
  if (check.errors.length) return { ok: false, refused: check.errors }
  try {
    if (input.key) { await updateContentDocument(target, input.key, document); return { ok: true, key: input.key, document, uploaded } }
    return { ok: true, key: (await createContentDocument(target, document)).contentReferenceKey, document, uploaded }
  } catch (error) {
    return { ok: false, error }
  }
}

/** Replaces the whole set of ASINs a document is on. */
export async function writeAplusAsins(sender: AplusSender, target: AplusTarget, key: string, asins: string[], touched: readonly string[] = asins) {
  allowed(sender, touched, 'aplus.postContentDocumentAsinRelations')
  return postContentDocumentAsinRelations(target, key, asins)
}
/** Sends a document for Amazon's check. */
export async function submitAplus(sender: AplusSender, target: AplusTarget, key: string, asins: readonly string[]) {
  allowed(sender, asins, 'aplus.postContentDocumentApprovalSubmission')
  return postContentDocumentApprovalSubmission(target, key)
}
/** Takes a document off every ASIN. */
export async function suspendAplus(sender: AplusSender, target: AplusTarget, key: string, asins: readonly string[]) {
  allowed(sender, asins, 'aplus.postContentDocumentSuspendSubmission')
  return postContentDocumentSuspendSubmission(target, key)
}
