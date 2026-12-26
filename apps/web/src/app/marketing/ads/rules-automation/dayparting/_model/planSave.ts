/**
 * What the save of an hourly plan answers. A plan holds Sponsored Products campaigns only, so the API leaves another kind out
 * of a save and names it (`notSponsoredProducts`): the page says what the plan really holds, not what was sent. Pure.
 */

/** A campaign the save left out because it is not Sponsored Products. */
export interface LeftOut { id: string; name: string }

export interface SaveAnswer {
  /** The API answered with the plan's id. */
  ok: boolean
  id?: string
  /** Campaigns the plan really holds after the save. */
  members?: number
  /** Whether the plan runs after the save. Absent from an older API. */
  enabled?: boolean
  /** "Add to schedule" only: campaigns really added. */
  added?: number
  leftOut: LeftOut[]
  /** A refused save: the API's own sentence (e.g. a save left with no Sponsored Products campaign). */
  error?: string
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** The save answer, read without trusting its shape. */
export function readSaveAnswer(body: unknown): SaveAnswer {
  const b = body != null && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  const raw = Array.isArray(b.notSponsoredProducts) ? (b.notSponsoredProducts as unknown[]) : []
  const leftOut = raw
    .filter((x): x is { id: unknown; name?: unknown } => x != null && typeof x === 'object' && (x as { id?: unknown }).id != null)
    .map((x) => ({ id: String(x.id), name: String(x.name ?? x.id) }))
  return {
    ok: !!b.id,
    id: b.id ? String(b.id) : undefined,
    members: count(b.members),
    enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
    added: count(b.added),
    leftOut,
    error: typeof b.error === 'string' && b.error.trim() ? b.error.trim() : undefined,
  }
}

/** The left-out campaigns named: up to three, then "and N more". Empty when nothing was left out. */
export function notSponsoredSentence(leftOut: readonly LeftOut[]): string {
  if (!leftOut.length) return ''
  const shown = leftOut.slice(0, 3).map((c) => `"${c.name}"`)
  const more = leftOut.length - shown.length
  const names = more > 0 ? `${shown.join(', ')} and ${more} more`
    : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
    : shown[0]
  return leftOut.length === 1
    ? `${names} is not a Sponsored Products campaign, so it was left out: hourly bids change Sponsored Products only.`
    : `${names} are not Sponsored Products campaigns, so they were left out: hourly bids change Sponsored Products only.`
}

// ── the requests of a save ──────────────────────────────────────────────────────────────────────────────────────────

export interface PlanReply { ok: boolean; status: number; body: unknown; error: string }
export type PlanCall = (method: 'POST' | 'PATCH', path: string, body: unknown) => Promise<PlanReply>
export interface PlanSaved { reply: PlanReply; answer: SaveAnswer; /** Special days that were not saved. */ lost: string[]; /** Why a plan that was to run stays Off; null: it is as the person asked. */ off: string | null }
/**
 * A new plan with special days is made Off, gets its days, and is switched on last: a plan that runs without its special days would do on
 * these days what nobody asked for. A changed plan, and one without special days, is one request.
 */
export async function savePlan(call: PlanCall, o: { id: string | null; body: { enabled?: boolean } & Record<string, unknown>; specials: ReadonlyArray<{ name: string } & Record<string, unknown>> }): Promise<PlanSaved> {
  const waits = !o.id && !!o.specials.length && o.body.enabled !== false
  const reply = await call('POST', 'rank-schedule-groups', { ...o.body, ...(o.id ? { id: o.id } : {}), ...(waits ? { enabled: false } : {}) }), answer = readSaveAnswer(reply.body), lost: string[] = []
  if (!reply.ok || !answer.ok) return { reply, answer, lost, off: null }
  if (!o.id) for (const s of o.specials) { const r = await call('POST', `rank-schedule-groups/${answer.id}/events`, s); if (!r.ok) lost.push(s.name) }
  if (!waits) return { reply, answer, lost, off: null }
  if (lost.length) return { reply, answer, lost, off: 'It is Off until its special days are there' }
  const on = await call('PATCH', `rank-schedule-groups/${answer.id}`, { enabled: true })
  return { reply, answer, lost, off: on.ok ? null : on.status === 0 || on.status >= 500 ? 'Nexus did not say if it is on: look at it in the list' : `It is still Off. ${on.error}` }
}
