import { z } from 'zod'
import { brandingView, type BrandingBody, type BrandingView } from '@nexus/factory-domain/branding/contracts'
import { LOGO_CONTENT_TYPES } from '@nexus/factory-domain/branding/rules'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { presignedSchema, type Presigned } from '../../../../record-panels/api'
import { putToStore, sha256Hex } from '../../../../record-panels/store'

/**
 * Branding's calls (B-W2b-161; apps/factory-api platform/branding): the company's branding, the save (the API asks a fresh
 * step-up: the container runs it through useStepUp), and a logo's upload (announced, its bytes straight to the store,
 * confirmed and checked by its first bytes: it becomes the logo only when the branding is saved). Every answer is checked
 * against factory-domain's own shapes.
 */

const seg = (value: string) => encodeURIComponent(value)

export const getBranding = (api: ApiClient, companyId: string): Promise<BrandingView> =>
  api.get('/branding', { query: { companyId }, schema: z.object({ branding: brandingView }) }).then((answer) => answer.branding)

export const saveBranding = (api: ApiClient, companyId: string, body: BrandingBody, idempotencyKey: string): Promise<{ branding: BrandingView; changed: string[] }> =>
  api.request('PUT', `/branding/${seg(companyId)}`, { body, schema: z.object({ branding: brandingView, changed: z.array(z.string()) }), idempotencyKey })

const announced = z.object({ file: z.object({ id: z.string() }).loose(), upload: presignedSchema })
const completed = z.object({ file: z.object({ id: z.string(), originalName: z.string() }).loose(), logo: z.object({ fileId: z.string(), contentType: z.enum(LOGO_CONTENT_TYPES) }) })

/** A picked logo: what the store is told, and its bytes. */
export interface PickedLogo {
  readonly name: string
  readonly contentType: string
  readonly size: number
  readonly bytes: ArrayBuffer
}

export async function pickedLogo(file: File): Promise<PickedLogo> {
  return { name: file.name, contentType: file.type, size: file.size, bytes: await file.arrayBuffer() }
}

/** Announces a picture at `base` and sends its bytes to the store; where it is confirmed. */
async function sent(api: ApiClient, base: string, picture: PickedLogo): Promise<string> {
  const sha256 = await sha256Hex(picture.bytes)
  const answer = await api.post(base, { body: { originalName: picture.name, contentType: picture.contentType, sizeBytes: picture.size, sha256 }, schema: announced, idempotencyKey: newIdempotencyKey() })
  await putToStore(answer.upload as Presigned, picture.bytes)
  return `${base}/${seg(answer.file.id)}/complete`
}

/** A logo of the company: its file id as the API keeps it (written again; not the company's logo until saved). */
export async function uploadLogo(api: ApiClient, companyId: string, logo: PickedLogo): Promise<{ fileId: string; name: string }> {
  const done = await api.post(await sent(api, `/branding/${seg(companyId)}/logo`, logo), { schema: completed, idempotencyKey: newIdempotencyKey() })
  return { fileId: done.logo.fileId, name: done.file.originalName }
}

/** A picture put into a draft of how the papers look: seen by who may see that look (documents/looks/pictures). */
export async function uploadLookPicture(api: ApiClient, lookId: string, picture: PickedLogo): Promise<{ fileId: string; name: string }> {
  const done = await api.post(await sent(api, `/documents/looks/${seg(lookId)}/pictures`, picture), { schema: z.object({ picture: z.object({ fileId: z.string(), name: z.string() }) }), idempotencyKey: newIdempotencyKey() })
  return done.picture
}

/** A logo's public path as this browser reaches it (the API's `/branding/public/…` through `/api`). */
export const logoSrc = (path: string): string => `/api${path}`
