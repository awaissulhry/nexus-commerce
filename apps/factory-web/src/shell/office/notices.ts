import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'
import type { MailNow } from '../../lib/mail-now/context'
import { NO_TEST_MODES, type TestModeNotices } from './test-mode'

/** What every page of the office says above itself (GET /shell/notices), for the server that makes the page and for the browser that keeps it true. */
const noticesSchema = z.object({
  testModes: z.object({
    carrierSites: z.array(z.object({ siteId: z.string(), name: z.string() })),
    eInvoicingCompanies: z.array(z.object({ companyId: z.string(), name: z.string() })),
    // B-W2b-F58: the local test server hides the top bar (false everywhere else).
    bannerHidden: z.boolean().default(false),
  }),
  // B-W2b-F58: the API keeps a local mailbox (FACTORY_ENV=local only).
  localMailbox: z.boolean().default(false),
  // Can mail go now, and from which address (null from an API without it: nothing is said).
  mail: z.object({ ready: z.boolean(), from: z.string().nullable(), ownMailbox: z.boolean(), because: z.enum(['NOT_CONNECTED', 'PAUSED', 'STOPPED', 'NO_ANSWER']).nullable(), canConnect: z.boolean() }).nullable().default(null),
})

/** What the shell's notices say: the test modes, and whether this API keeps a local mailbox (B-W2b-F58). */
export interface ShellNotices {
  testModes: TestModeNotices
  localMailbox: boolean
  mail: Omit<MailNow, 'href'> | null
}

export const NO_NOTICES: ShellNotices = Object.freeze({ testModes: NO_TEST_MODES, localMailbox: false, mail: null })

/** B-W2b-F49: GET /shell/notices?companyId (any signed-in office person): what is in test mode where the person works. */
export const readShellNotices = (api: ApiClient, companyId: string | null, signal?: AbortSignal): Promise<ShellNotices> =>
  api.get('/shell/notices', { query: { companyId: companyId ?? undefined }, schema: noticesSchema, signal })

/** Longer than this the page does not wait for it: the browser asks then, as before. */
const FIRST_WITHIN_MS = 600

/** For the server, while it makes the page; null: not read in time, or not at all. */
export const firstShellNotices = (api: ApiClient, companyId: string | null): Promise<ShellNotices | null> => readShellNotices(api, companyId, AbortSignal.timeout(FIRST_WITHIN_MS)).catch(() => null)
