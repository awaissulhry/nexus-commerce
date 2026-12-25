import { z } from 'zod'
import { viewStateSchema } from '@nexus/factory-domain/views/state'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { POINT_IDS, type PointId } from '../model'

/**
 * "Later" of "Get the factory ready": the points one person does not want to be asked for now. Kept on the server as that person's own view of
 * the list (platform/views, ONLY_ME), so that it is the same on the desk and on the phone, and nobody else's list changes by it.
 */
const LIST = 'admin.ready'
const NAME = 'Later'
const TERM = 'later'

const views = z.object({
  views: z.array(z.object({ id: z.string(), mine: z.boolean(), name: z.string(), state: viewStateSchema, version: z.number() })),
  can: z.object({ save: z.boolean() }),
})

export interface LaterKept {
  readonly ids: readonly PointId[]
  /** The person may keep views: without it there is no "Later" to press. */
  readonly may: boolean
}

const own = (api: ApiClient) =>
  api.get('/views', { query: { listKey: LIST }, schema: views }).then(({ views: rows, can }) => ({ view: rows.find((row) => row.mine && row.name === NAME) ?? null, may: can.save }))
const idsOf = (query: string): PointId[] => {
  const kept = new Set((new URLSearchParams(query).get(TERM) ?? '').split('.'))
  return POINT_IDS.filter((id) => kept.has(id))
}

export const readLater = (api: ApiClient): Promise<LaterKept> => own(api).then(({ view, may }) => ({ ids: view ? idsOf(view.state.query) : [], may }))

/** Puts one point on Later, or back. Read again first: another window of the same person may have put another one there. */
export async function putLater(api: ApiClient, id: PointId, on: boolean): Promise<LaterKept> {
  const { view, may } = await own(api)
  const ids = [...(view ? idsOf(view.state.query) : []).filter((each) => each !== id), ...(on ? [id] : [])]
  const state = { query: ids.length > 0 ? new URLSearchParams({ [TERM]: ids.join('.') }).toString() : '' }
  const send = { idempotencyKey: newIdempotencyKey(), schema: z.unknown() }
  if (view) await api.request('PATCH', `/views/${view.id}`, { ...send, body: { version: view.version, state } })
  else await api.post('/views', { ...send, body: { listKey: LIST, name: NAME, state } })
  return { ids, may }
}
