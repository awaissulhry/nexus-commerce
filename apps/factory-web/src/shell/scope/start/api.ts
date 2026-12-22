import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { readCookie, writeCookie } from '../../../lib/cookies'
import { forgetStart, SCOPE_COOKIE, type Person } from '../../../lib/session/scope-memory'

/** Keeps the page a person begins with, with the person (null: Today). The older choice of this computer alone is forgotten with it. */
export async function saveStartPage(api: ApiClient, person: Person, page: string | null): Promise<void> {
  await api.post('/auth/office/start-page', { body: { page }, schema: z.object({ startPage: z.string().nullable() }) })
  writeCookie(SCOPE_COOKIE, forgetStart(readCookie(SCOPE_COOKIE), person), 400)
}
