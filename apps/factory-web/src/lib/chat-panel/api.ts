import { withAnyway } from '../window-shell/ask-anyway'
import { browserAddress } from '../api/browser-address'
import type { ApiClient } from '../api/client'
import { designerContactApiOf } from '../designer-contact/api'
import { bridgeSchema, floorPickListSchema, floorQuestionsSchema, floorRoomsSchema, openBridgeSchema, openRoomSchema } from './bridge/schemas'
import type { ChatFloorApi, ChatPanelApi } from './index'
import type { ChatKey } from './model'
import {
  chatCountSchema,
  conversationsSchema,
  customersSchema,
  deleteAnswerSchema,
  groupAnswerSchema,
  infoSchema,
  mediaSchema,
  peopleSchema,
  personSchema,
  pickListSchema,
  searchSchema,
  thumbnailsSchema,
} from './schemas'

/**
 * owr-s1-4 — the chat's port for a door: every route of the contract (S1-contract.md § 2–4, names exact) as one object the panel and the
 * slots call (`ChatPanelApi`). The office's routes are `/chat/…`, the portal's `/portal/chat/…`; the shapes are the same (zod,
 * cp/schemas.ts). The office and portal containers build it with their own client; a view never imports `lib/api`. A route the server
 * has not built yet answers 404: the caller shows its error state, never a crash.
 */
export function chatPanelApiOf(client: ApiClient, door: 'office' | 'portal'): ChatPanelApi {
  const base = door === 'office' ? '/chat' : '/portal/chat'
  const chatPath = (chat: ChatKey) => `${base}/threads/${encodeURIComponent(chat.recordType)}/${encodeURIComponent(chat.recordId)}`
  return {
    door,
    conversations: (query, signal) => client.get(`${base}/conversations`, { query: { tab: query.tab, cursor: query.cursor ?? undefined, limit: query.limit ?? undefined }, schema: conversationsSchema, signal }),
    count: (signal) => client.get(`${base}/count`, { schema: chatCountSchema, signal }),
    people: (chat, signal) => client.get(`${chatPath(chat)}/people`, { schema: peopleSchema, signal }),
    pickList: (partyId, signal) => client.get(`${base}/pick-list`, { query: door === 'office' ? { partyId: partyId ?? undefined } : {}, schema: pickListSchema, signal }),
    createGroup: (body) => client.post(`${base}/groups`, { body: door === 'office' ? body : { ...body, partyId: undefined }, schema: groupAnswerSchema }),
    updateGroup: (groupId, body) => client.request('PATCH', `${base}/groups/${encodeURIComponent(groupId)}`, { body, schema: groupAnswerSchema }),
    deleteGroup: async (groupId, version) => {
      await client.request('DELETE', `${base}/groups/${encodeURIComponent(groupId)}`, { query: { version } })
    },
    addPerson: (chat, userId) => client.post(`${chatPath(chat)}/people`, { body: { userId }, schema: peopleSchema }),
    removePerson: (chat, userId) => client.request('DELETE', `${chatPath(chat)}/people/${encodeURIComponent(userId)}`, { schema: peopleSchema }),
    deleteMessage: (messageId, forWhom) => client.post(`${base}/messages/${encodeURIComponent(messageId)}/delete`, { body: { for: forWhom }, schema: deleteAnswerSchema }),
    search: (query, signal) => client.get(`${base}/search`, { query: { ...query }, schema: searchSchema, signal }),
    // owr-s1-w1 (finish walk 12-03): a local store's preview is a path on the API (`/local-files?token=…`): through the app's /api.
    thumbnails: async (fileIds, signal) => {
      const answer = await client.post(`${base}/thumbnails`, { body: { fileIds }, schema: thumbnailsSchema, signal, reread: true /* PR-14: a read */ })
      return { ...answer, items: answer.items.map((item) => ({ ...item, url: item.url === null ? null : browserAddress(item.url) })) }
    },
    info: (chat, signal) => client.get(`${chatPath(chat)}/info`, { schema: infoSchema, signal }),
    media: (chat, query, signal) => client.get(`${chatPath(chat)}/media`, { query: { kind: query.kind, cursor: query.cursor ?? undefined, limit: query.limit ?? undefined }, schema: mediaSchema, signal }),
    person: (personKey, signal) => client.get(`${base}/people/${encodeURIComponent(personKey)}`, { schema: personSchema, signal }),
    ...(door === 'office'
      ? {
          customers: async (q: string, signal?: AbortSignal) => {
            const answer = await client.get('/parties', { query: { role: 'CUSTOMER,BRAND', status: 'ACTIVE', q: q.trim() || undefined }, schema: customersSchema, signal })
            return answer.parties.map((party) => ({ id: party.id, name: party.tradeName ?? party.legalName }))
          },
          floor: chatFloorApiOf(client), // session 5 N23 N24
          designer: designerContactApiOf(client), // the designer's wall
        }
      : {}),
  }
}

/** Session 5 of the Owner round 2026-12-17 — the office's routes about the floor: a chat with the floor, its floor people, the rooms the floor reads, its questions. */
export function chatFloorApiOf(client: ApiClient): ChatFloorApi {
  const bridge = (groupId: string) => `/chat/bridges/${encodeURIComponent(groupId)}`
  return {
    pickList: (partyId, signal) => client.get('/chat/floor-pick-list', { query: { partyId }, schema: floorPickListSchema, signal }),
    open: (body, idempotencyKey) => client.post('/chat/bridges', { body: { ...body, tone: 'violet', icon: 'factory' }, schema: openBridgeSchema, idempotencyKey }),
    read: (groupId, signal) => client.get(bridge(groupId), { schema: bridgeSchema, signal }),
    add: (groupId, people) => client.post(`${bridge(groupId)}/floor-people`, { body: { floorPeople: people }, schema: bridgeSchema }),
    takeOut: (groupId, memberId) => client.request('DELETE', `${bridge(groupId)}/floor-people/${encodeURIComponent(memberId)}`, { schema: bridgeSchema }),
    setStatus: async (groupId, status, version) => {
      await client.request('PUT', `${bridge(groupId)}/status`, { body: { status, version } })
    },
    showFile: async (groupId, fileId, to, version) => {
      await withAnyway((override) => client.post(`${bridge(groupId)}/files/${encodeURIComponent(fileId)}/show`, { body: { to, version, ...(override ? { override } : {}) } }))
    },
    hideFile: async (groupId, fileId, from, version) => {
      await client.post(`${bridge(groupId)}/files/${encodeURIComponent(fileId)}/hide`, { body: { from, version } })
    },
    rooms: (signal) => client.get('/chat/floor-rooms', { schema: floorRoomsSchema, signal }),
    openRoom: (body) => client.post('/chat/floor-rooms', { body, schema: openRoomSchema }),
    questions: (signal) => client.get('/threads/floor-questions', { schema: floorQuestionsSchema, signal }),
  }
}
