import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { SAY_LEFT } from '@nexus/factory-domain/product/styles/say-protection'
import type { ApiClient } from '../../lib/api/client'

/** "Does it protect the rider?", for one product or many in one press, and its Undo (who may edit each product; checked by the server). */
const named = { id: z.string(), code: z.string(), name: z.string() }
const saidSchema = z.object({ said: z.array(z.object({ ...named, version: z.number() })), left: z.array(z.object({ ...named, because: z.enum(SAY_LEFT) })) })
export type Said = z.infer<typeof saidSchema>
const backSchema = z.object({ open: z.array(z.object(named)), stands: z.array(z.object(named)), kept: z.array(z.object(named)) })
export type SaidBack = z.infer<typeof backSchema>

export const sayProtection = (api: ApiClient, body: { readonly styleIds: readonly string[]; readonly protects: boolean; readonly override?: OverrideInput }, idempotencyKey: string): Promise<Said> =>
  api.request('POST', '/product/styles/say-protection', { body, schema: saidSchema, idempotencyKey })
export const sayProtectionBack = (api: ApiClient, styles: readonly { readonly id: string; readonly version: number }[], idempotencyKey: string): Promise<SaidBack> =>
  api.request('POST', '/product/styles/say-protection/undo', { body: { styles }, schema: backSchema, idempotencyKey })
