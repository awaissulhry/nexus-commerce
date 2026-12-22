import { z } from 'zod'
import { logoUploadBody } from '@nexus/factory-domain/branding/contracts'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { createLookBody, lookAnswer, lookPage, lookParams, looksPage, lookWithDesign, resumeLooksBody, saveLookBody, stopLooksBody, stoppedAnswer, usedAnswer, useLookBody, useReadyBody } from '@nexus/factory-domain/documents/look/contracts'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import { DOCUMENT_LANGUAGES } from '@nexus/factory-domain/documents/model'
import { fileView, presignedView } from '../../files/contract'

/** The looks routes' contracts (looks.ts); the shapes are factory-domain's documents/look/contracts, shared with the web. Office only. */

const company = input({ companyId: id() })

export const looksPageContract = defineContract({ querystring: company, response: { 200: looksPage } })
export const lookVersionsContract = defineContract({ querystring: input({ companyId: id(), partyId: id().optional() }), response: { 200: output({ looks: z.array(lookWithDesign) }) } })
export const getLookContract = defineContract({ params: lookParams, response: { 200: lookPage } })
export const createLookContract = defineContract({ body: createLookBody, response: { 200: lookAnswer, 201: lookAnswer } })
export const saveLookContract = defineContract({ params: lookParams, body: saveLookBody, response: { 200: lookAnswer } })
export const useLookContract = defineContract({ params: lookParams, body: useLookBody, response: { 200: usedAnswer } })
export const useReadyLookContract = defineContract({ body: useReadyBody, response: { 201: usedAnswer } })
export const useLookAgainContract = defineContract({ params: lookParams, response: { 201: usedAnswer } })
export const takeLookBackContract = defineContract({
  params: lookParams,
  /** `discard`: a version made and used in one press leaves no draft behind. */
  body: input({ discard: z.boolean().optional() }),
  response: { 200: output({ state: z.enum(['DRAFT', 'STOPPED', 'DELETED']) }) },
})
export const stopLooksContract = defineContract({ body: stopLooksBody, response: { 200: stoppedAnswer } })
export const resumeLooksContract = defineContract({ body: resumeLooksBody, response: { 200: stoppedAnswer } })
export const deleteLookContract = defineContract({ params: lookParams, querystring: input({ version: z.coerce.number().int().min(1) }), response: { 200: output({ deleted: id() }) } })
/** The PDF itself (a made-up paper; stored nowhere). */
export const previewLookContract = defineContract({ params: lookParams, querystring: input({ paper: z.enum(PAPERS), language: z.enum(DOCUMENT_LANGUAGES) }), response: {} })
/** A picture for a draft: announced, sent to the store, then opened and written again. */
export const announceLookPictureContract = defineContract({ params: lookParams, body: logoUploadBody, response: { 201: output({ file: fileView, upload: presignedView }) } })
export const completeLookPictureContract = defineContract({ params: input({ lookId: id(), fileId: id() }), response: { 200: output({ picture: output({ fileId: id(), name: z.string() }) }) } })
/** The picture itself (PNG or JPEG). */
export const lookPictureContract = defineContract({ params: input({ companyId: id(), fileId: id() }), response: {} })
