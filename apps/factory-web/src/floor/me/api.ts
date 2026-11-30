import { z } from 'zod'
import type { ApiClient } from '../../lib/api/client'
import { kindOf, uploadTo } from '../basket/help/api'
import { onlineFirst, type KeepsActions } from '../queue/online-first'
import { floorRead, floorWrite, type TaskOutcome } from '../tasks/shared/task-api'

/**
 * owb-fl8 step 4 — the Me page's calls (server B's fl3, agreed 2026-11-28):
 *
 *   profile      GET /floor/me/profile: my team and its leader (names per the site's scanSubject), the departments I may work in,
 *                the site's floor languages (GET /floor/me stays the operator FloorApp reads: untouched)
 *   suggestion   POST /floor/suggestions { kind, words?, voiceFileId?, withName, clientEventId }: online first; a NAMED one waits on
 *                the phone when the network is gone (`floor.suggestion`), one without the name goes only online
 *   voice        POST /floor/suggestions/files (+ …/complete), AUDIO only, online
 *
 * This web's own zod: only what the page draws is required.
 */

export const PROFILE_PATH = '/floor/me/profile'

const department = z.object({
  id: z.string(),
  number: z.number().int(),
  name: z.string(),
  shortName: z.string().nullable().optional(),
  nameI18n: z.record(z.string(), z.string()).nullable().optional(),
  tone: z.string(),
  icon: z.string(),
})

export const profileSchema = z.object({
  team: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** owr-s5-20 step 8: `self` — the leader is this person (a server before it: false). */
  leader: z.object({ name: z.string().nullable(), self: z.boolean().catch(false) }).nullable(),
  departments: z.array(department),
  /** SKILLS: the person's own; ALL: no skill set, every open department of the site. */
  departmentsFrom: z.enum(['SKILLS', 'ALL']).optional(),
  floorLocales: z.array(z.string()),
})
export type FloorProfile = z.infer<typeof profileSchema>

export const readProfile = (api: ApiClient): Promise<TaskOutcome<FloorProfile>> => floorRead(api, PROFILE_PATH, { schema: profileSchema })

/**
 * owb-fl-lm8 (look row 14; the lead's settle: counts only, no money, no PIN) — GET /floor/me/day: My day's three numbers for the
 * signed-in worker's own eyes (Started · Done · Problems, today); `counts` null at a site that records stations (no person's count).
 */
export const MY_DAY_PATH = '/floor/me/day'
export const myDaySchema = z.object({ counts: z.object({ started: z.number().int(), done: z.number().int(), problems: z.number().int() }).nullable() })
export type MyDayCounts = NonNullable<z.infer<typeof myDaySchema>['counts']>

export const readMyDay = (api: ApiClient): Promise<TaskOutcome<z.infer<typeof myDaySchema>>> => floorRead(api, MY_DAY_PATH, { schema: myDaySchema })

/**
 * owr-s5-19 step 5 (look row W-84 (2); P/floor.js floorMe `day`: the numbers stand with no network): ONE kept My day per person on this
 * phone (page memory only, as the profile below; never another person's) — Me opened without the network draws the last numbers read,
 * never a made-up zero (nothing read yet: the tiles without a number, as before).
 */
let keptDay: { readonly person: string; readonly counts: MyDayCounts | null } | null = null

/** The last My day read for this person on this visit, or null. */
export const keptDayOf = (person: string | null): MyDayCounts | null => (person && keptDay?.person === person ? keptDay.counts : null)

/** Read My day again and keep it for this person. */
export async function wantMyDay(api: ApiClient, person: string): Promise<TaskOutcome<z.infer<typeof myDaySchema>>> {
  const answer = await readMyDay(api)
  if (answer.ok) keptDay = { person, counts: answer.value.counts }
  return answer
}

// owb-fl-lm1: ONE kept profile per person on this phone (page memory only): Me draws it at once, the floor head takes the team badge.
let kept: { readonly person: string; readonly profile: FloorProfile } | null = null

/** The profile read for this person on this visit, or null. */
export const keptProfileOf = (person: string | null): FloorProfile | null => (person && kept?.person === person ? kept.profile : null)

/** Read the profile again and keep it for this person. */
export async function wantProfile(api: ApiClient, person: string): Promise<TaskOutcome<FloorProfile>> {
  const answer = await readProfile(api)
  if (answer.ok) kept = { person, profile: answer.value }
  return answer
}

const sentSchema = z.object({ suggestion: z.object({ id: z.string() }).passthrough(), replayed: z.boolean().optional() })

/** The queue kind server B adds in factory-domain floor-sync (fl3). */
export const SUGGESTION_KIND = kindOf('floor.suggestion')

/** A named suggestion: online first, else kept on the phone under the same id. */
export function sendNamedSuggestion(api: ApiClient, queue: KeepsActions, online: boolean, payload: Readonly<Record<string, unknown>>) {
  return onlineFirst(queue, { online, kind: SUGGESTION_KIND, payload, attempt: (clientEventId) => postSuggestion(api, payload, clientEventId) })
}

/** One try, online only (a suggestion without the name never waits on the phone). */
export function postSuggestion(api: ApiClient, payload: Readonly<Record<string, unknown>>, clientEventId: string): Promise<TaskOutcome<z.infer<typeof sentSchema>>> {
  return floorWrite(api, 'POST', '/floor/suggestions', { body: { ...payload, clientEventId }, schema: sentSchema, idempotencyKey: clientEventId })
}

/** The voice note of a suggestion (AUDIO only, online). */
export const uploadSuggestionVoice = (api: ApiClient, blob: Blob, name: string, seconds: number) => uploadTo(api, '/floor/suggestions/files', blob, name, seconds)
