/**
 * A made-up Meta for tests of the chats: conversations by Page, answers in the shape of Meta's own pages. It stands in the place of the
 * channel gateway's one call (`gatewayCall`), and each call is judged by the gateway's REAL rules first (meta-calls.ts): a question the
 * gateway would refuse fails the test. No network, invented names and numbers only.
 *
 *   vi.mock('…/gateway/gateway.js', async (original) => ({ ...(await original<object>()), gatewayCall: (await import('…/test-support/fake-meta.js')).fakeMetaCall }))
 */
import type { GatewayRequest, GatewayResponse } from '../services/gateway/gateway.js'

export interface FakeMetaPerson { id: string; name?: string; username?: string }
export interface FakeMetaMessage { id: string; created_time: string; from: FakeMetaPerson | null; message?: string; attachments?: { data: object[] }; shares?: { data: object[] }; story?: object; is_unsupported?: boolean }
export interface FakeMetaChat { id: string; platform: 'messenger' | 'instagram'; pageId: string; people: FakeMetaPerson[]; messages: FakeMetaMessage[] }
export interface FakeMetaCall { method: string; connectionId: string | null; path: string; query: URLSearchParams; body: URLSearchParams | null }

export const fakeMeta = {
  calls: [] as FakeMetaCall[],
  chats: [] as FakeMetaChat[],
  /** Fields that Meta refuses, by name. */
  refused: [] as string[],
  /** Another answer for a call; null = the ordinary one. An Error is thrown, as the gateway does before it sends. */
  answer: null as null | ((call: FakeMetaCall) => GatewayResponse | Error | null),
  reset(): void { this.calls = []; this.chats = []; this.refused = []; this.answer = null },
  reads(): number { return this.calls.filter((call) => call.path.endsWith('/messages') && call.method === 'GET').length },
  sent(): FakeMetaCall[] { return this.calls.filter((call) => call.method === 'POST') },
}

export function metaAnswer(status: number, body: unknown, verdict: Record<string, unknown> | null = null): GatewayResponse {
  return { outcome: 'sent', ok: status >= 200 && status < 300, status, headers: new Headers(), text: JSON.stringify(body), url: '', attempts: 1, verdict: verdict as never, rate: { remaining: null, limit: null }, json: <T,>() => body as T }
}
/** Meta says no: its code ("200", "10/2018278"), its class in the gateway's words, its words. */
export const metaRefuses = (code: string, errorClass: string, message: string, status = 400): GatewayResponse => metaAnswer(status, { error: { message } }, { errorClass, channelCode: code, channelMessage: message })

const newestFirst = (chat: FakeMetaChat) => [...chat.messages].sort((a, b) => b.created_time.localeCompare(a.created_time))
const names = (fields: string | null) => (fields ?? '').replace(/\{[^}]*\}/g, '').split(',')

export async function fakeMetaCall(req: GatewayRequest): Promise<GatewayResponse> {
  const { metaCallVerdict, metaWriteVerdict } = await import('../services/gateway/meta-calls.js')
  const url = new URL(req.url)
  const path = url.pathname.replace(/^\/v[\d.]+\//, '')
  const call: FakeMetaCall = { method: req.method ?? 'GET', connectionId: req.connectionId ?? null, path, query: url.searchParams, body: typeof req.body === 'string' ? new URLSearchParams(req.body) : null }
  if (req.channel !== 'META') throw new Error(`No other channel may be asked in this test: ${req.channel}`)
  fakeMeta.calls.push(call)
  if (call.method === 'GET') {
    const verdict = metaCallVerdict({ method: 'GET', url: req.url, kind: req.kind, auth: req.auth })
    if (verdict.problem) throw new Error(`The gateway would refuse this read: ${verdict.problem}`)
  } else {
    const verdict = metaWriteVerdict({ method: call.method, url: req.url, kind: req.kind, body: req.body, auth: req.auth, objectKind: req.metaObjectKind })
    if ('problem' in verdict && verdict.problem) throw new Error(`The gateway would refuse this change: ${verdict.problem}`)
  }
  const special = fakeMeta.answer?.(call)
  if (special instanceof Error) throw special
  if (special) return special
  const refused = names(call.query.get('fields')).find((field) => fakeMeta.refused.includes(field))
  if (refused) return metaRefuses('100', 'validation', `(#100) Tried accessing nonexisting field (${refused})`)
  const limit = Number(call.query.get('limit') ?? 25)

  if (call.method === 'POST') {
    const to = (JSON.parse(call.body!.get('recipient')!) as { id: string }).id
    const chat = fakeMeta.chats.find((c) => `${c.pageId}/messages` === path && c.people.some((p) => p.id === to))
    if (!chat) return metaRefuses('100', 'validation', '(#100) No matching user found')
    const id = `m_sent${fakeMeta.sent().length}`
    chat.messages.push({ id, created_time: new Date().toISOString(), from: chat.people[0], message: (JSON.parse(call.body!.get('message')!) as { text: string }).text })
    return metaAnswer(200, { recipient_id: to, message_id: id })
  }
  if (path.endsWith('/conversations')) {
    const mine = fakeMeta.chats.filter((c) => `${c.pageId}/conversations` === path && c.platform === call.query.get('platform')).sort((a, b) => newestFirst(b)[0].created_time.localeCompare(newestFirst(a)[0].created_time))
    const from = Number(call.query.get('after')?.slice(1) ?? 0)
    const rows = mine.slice(from, from + limit).map((c) => ({ id: c.id, updated_time: newestFirst(c)[0].created_time, participants: { data: c.people }, message_count: c.messages.length }))
    return metaAnswer(200, { data: rows, paging: { cursors: { after: `c${from + limit}` }, ...(mine.length > from + limit ? { next: 'https://graph.facebook.com/next' } : {}) } })
  }
  const chat = fakeMeta.chats.find((c) => `${c.id}/messages` === path)
  if (!chat) return metaRefuses('100/33', 'not_found', 'Unsupported get request. Object does not exist')
  const asked = names(call.query.get('fields'))
  const rows = newestFirst(chat).slice(0, Math.min(limit, 20)).map((m) => Object.fromEntries(Object.entries(m).filter(([field]) => asked.includes(field))))
  return metaAnswer(200, { data: rows, paging: { cursors: { after: 'c20' }, ...(chat.messages.length > 20 ? { next: 'https://graph.facebook.com/next' } : {}) } })
}

/** The rows a business gets when a person connects Meta and chooses a Page and an Instagram account (Settings › Channels › Meta). */
export const META_RIGHTS = ['ads_read', 'pages_messaging', 'pages_manage_metadata', 'pages_read_engagement', 'instagram_basic', 'instagram_manage_messages']
export async function connectMeta(db: { channelConnection: { create: (args: never) => Promise<unknown> }; metaAccountLink: { create: (args: never) => Promise<unknown> } }, input: { id: string; authStatus: string; pageId?: string; instagramId?: string; userName?: string; connection?: Record<string, unknown> }): Promise<void> {
  await db.channelConnection.create({ data: { id: input.id, channelType: 'META', managedBy: 'oauth', isActive: true, authStatus: input.authStatus, grantedScopes: META_RIGHTS, displayName: 'Meta', externalAccountId: `user-${input.id}`, ...input.connection } } as never)
  const link = (product: string, externalId: string, label: string, metadata: object) => db.metaAccountLink.create({ data: { connectionId: input.id, product, externalId, label, metadata, selectedByUserId: 'test' } } as never)
  if (input.pageId) await link('PAGE', input.pageId, 'Test Riders', { name: 'Test Riders' })
  if (input.instagramId) await link('INSTAGRAM', input.instagramId, `@${input.userName ?? 'test_riders'}`, { username: input.userName ?? 'test_riders' })
}
