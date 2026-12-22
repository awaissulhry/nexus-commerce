import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import type { AddressBody, TaxIdentityBody } from '../../../parties/_shared/api'

/**
 * A new customer from one window (apps/factory-api modules/parties/new-customer): what a login still misses, the look while typing, the
 * one command that makes the brand, the person and the login, and its undo. Only the container calls these. The link is answered once and
 * lives in the open window's state alone.
 */

export const DELIVERIES = ['sent', 'not_sent', 'link', 'already_sent', 'link_given'] as const
export type Delivery = (typeof DELIVERIES)[number]

const ready = z.object({
  company: z.object({ id: z.string(), name: z.string() }).nullable(),
  rulesPublished: z.boolean(),
  mayPublish: z.boolean(),
  ask: z.object({ id: z.string(), name: z.string() }).nullable(),
  mayInvite: z.boolean(),
  everyCompany: z.boolean(),
  codeUntil: z.string().nullable(),
  mailReady: z.boolean(),
  me: z.string(),
})
export type Ready = z.infer<typeof ready>
export const readReady = (api: ApiClient, companyId: string | null, signal?: AbortSignal) => api.get('/parties/new-customer/ready', { query: { companyId: companyId ?? undefined }, schema: ready, signal })

const look = z.object({
  parties: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), country: z.string(), customer: z.boolean() })),
  address: z.enum(['NONE', 'OFFICE', 'OTHER_CUSTOMER']),
})
export type Look = z.infer<typeof look>
export const lookWhileTyping = (api: ApiClient, body: { name?: string; country?: string; email?: string }, signal?: AbortSignal) => api.post('/parties/new-customer/look', { body, schema: look, signal })

export interface NewBrandBody {
  type: 'BRAND' | 'SHOP' | 'RIDER'
  name: string
  country: string
  companyId?: string | null
  taxIdentity?: TaxIdentityBody
  address?: AddressBody
  paymentTerms?: string
  person?: { name: string; email: string | null; phone: string | null; language: 'it' | 'en' }
  login?: { roleKey?: string }
}

const made = z.object({
  party: z.object({ id: z.string(), code: z.string(), name: z.string(), version: z.number() }),
  login: z
    .object({ userId: z.string(), displayName: z.string(), email: z.string(), expiresAt: z.string(), version: z.number(), delivery: z.enum(DELIVERIES), link: z.string().optional() })
    .nullable(),
})
export type Made = z.infer<typeof made>
export const createNewBrand = (api: ApiClient, body: NewBrandBody, idempotencyKey: string) => api.post('/parties/new-customer', { body, idempotencyKey, schema: made })

export const undoNewBrand = (api: ApiClient, partyId: string, version: number, idempotencyKey: string) =>
  api.post(`/parties/${encodeURIComponent(partyId)}/new-customer/undo`, { body: { version }, idempotencyKey, schema: z.object({ party: z.object({ id: z.string() }), linksStopped: z.number() }) })

/** A task for who may publish the portal rules (their own list and Today show it). */
export const askToPublish = (api: ApiClient, body: { title: string; description: string; assigneeId: string }, idempotencyKey: string) => api.post('/tasks', { body, idempotencyKey, schema: z.looseObject({}) })
