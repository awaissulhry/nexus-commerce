import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import { LATE_INTEREST_MODES, REMINDER_ACTIONS, SWITCH_BLOCKERS } from '../../receivables/api'

/**
 * The reminder steps and the switch (GET | PUT /receivables/settings, PUT …/switch): the company's own row wins whole over the one of
 * every company; the first change makes the company its own. Switching on is the Owner's and asks a fresh code; off always works.
 */
const ownText = z.object({ en: z.string().nullable(), it: z.string().nullable() })
const step = z.object({ level: z.number(), offsetDays: z.number(), action: z.enum(REMINDER_ACTIONS), template: z.string().nullable(), ownText: ownText.nullable() })
const row = z.object({
  id: z.string(),
  companyId: z.string().nullable(),
  version: z.number(),
  remindersEnabled: z.boolean(),
  ladder: z.array(step),
  lateInterestMode: z.enum(LATE_INTEREST_MODES),
  lateInterestAgreedPct: z.string().nullable(),
  recoveryChargeAmount: z.number().nullable().optional(),
  minimumAmount: z.number().nullable().optional(),
})
export const reminderRulesSchema = z.object({
  companyId: z.string().nullable(),
  source: z.enum(['COMPANY', 'TENANT', 'NONE']),
  effective: row.nullable(),
  company: row.nullable(),
  switch: z.object({ on: z.boolean(), blockers: z.array(z.object({ code: z.enum(SWITCH_BLOCKERS) })), mayChange: z.boolean() }),
  interest: z.object({ statutory: z.object({ ratePct: z.string().nullable() }) }),
  mayManage: z.boolean(),
})
export type ReminderRules = z.infer<typeof reminderRulesSchema>

export interface RulesBody {
  readonly companyId: string
  readonly version?: number
  readonly ladder: readonly { readonly offsetDays: number; readonly action: (typeof REMINDER_ACTIONS)[number]; readonly template: string | null; readonly ownText: { readonly en: string | null; readonly it: string | null } | null }[]
  readonly lateInterestMode: (typeof LATE_INTEREST_MODES)[number]
  readonly lateInterestAgreedPct: string | null
  readonly recoveryChargeAmount: number | null
  readonly minimumAmount: number | null
}

export const getReminderRules = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<ReminderRules> => api.get('/receivables/settings', { query: { companyId }, schema: reminderRulesSchema, signal })
export const putReminderRules = (api: ApiClient, body: RulesBody, idempotencyKey: string): Promise<ReminderRules> => api.request('PUT', '/receivables/settings', { body, schema: reminderRulesSchema, idempotencyKey })
export const switchReminders = (api: ApiClient, body: { readonly companyId: string; readonly on: boolean; readonly version?: number }, idempotencyKey: string): Promise<ReminderRules> =>
  api.request('PUT', '/receivables/settings/switch', { body, schema: reminderRulesSchema, idempotencyKey })
