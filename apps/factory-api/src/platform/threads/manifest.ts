import { defineManifest } from '../../core/manifest'

/**
 * The record threads' routes (plan A1 §3.2 step 2, §3.7). A thread belongs to its record's company, site and party, so
 * the handlers check each one with can() (`record`). Portal and link sessions read only the messages shared with their
 * party (a link: of its own record); the timeline, notes and the thread's status are office only. The floor has no
 * thread route.
 */
export const manifest = defineManifest({
  'GET /threads/:recordType/:recordId': { audiences: ['office', 'partner', 'link'], permission: 'threads.read', scope: 'record' },
  'GET /threads/:recordType/:recordId/timeline': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'POST /threads/:recordType/:recordId/notes': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // ---- B-TH-044 (G15): a reply the record's party reads in its portal, with no mail — whoever may write on the record (threads.post).
  'POST /threads/:recordType/:recordId/replies': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/uploads/:fileId/discard': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'GET /threads/:recordType/:recordId/replies/files': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/:recordType/:recordId/replies/waiting': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/waiting/:waitId/undo': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/waiting/:waitId/send': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // "They wrote a mail…": a mail of the customer, put in by hand (./brought-mail.ts): whoever may answer them here.
  'POST /threads/:recordType/:recordId/mails': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/:recordType/:recordId/mails/read': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/:recordType/:recordId/mails/file': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/:recordType/:recordId/mails/invoices': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'GET /threads/:recordType/:recordId/people': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'PUT /threads/:recordType/:recordId/status': { audiences: ['office'], permission: 'threads.manage', scope: 'record' },
  // B-W2a-20 (COL-011): followers. Reading and my own follow need threads.read over the record; adding a colleague
  // threads.post (as mentioning them does), and they must be able to read it.
  'GET /threads/:recordType/:recordId/followers': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'PUT /threads/:recordType/:recordId/followers/me': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'POST /threads/:recordType/:recordId/followers': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // ---- B-TH-027 (G10): each person's own read mark. The counts of a page of records for office and portal people (a read in a
  // POST: up to 200 records in the body); marking read or unread the office's here (the portal's: POST /portal/threads/…/read).
  'POST /threads/unread': { audiences: ['office', 'partner'], permission: 'threads.read', scope: 'record' },
  'POST /threads/:recordType/:recordId/read': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'POST /threads/:recordType/:recordId/unread': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  // ---- end B-TH-027
  // ---- B-TH-028: who answers the conversation — whoever may write on it (threads.post over the record).
  'PUT /threads/:recordType/:recordId/owner': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // ---- B-TH-047: the conversations waiting on us across records (Customer replies, Supplier replies) — office only; each row also
  // asks its record type's own view permission over the record (factory-domain threads/view-gates).
  'GET /threads/waiting': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  // ---- session 5 (Owner round 2026-12-17, N24): the floor's questions no office person answered yet — office only; each row asks its
  // conversation's walls and view gate (waiting-list.ts listFloorQuestions).
  'GET /threads/floor-questions': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  // ---- B-TH-076: one summary row for any record (type, label, state, parent) — the office in its scope (threads.read over the
  // record), a portal session through the record type's partner view only.
  'GET /records/:recordType/:recordId/summary': { audiences: ['office', 'partner'], permission: 'threads.read', scope: 'record' },
  // ---- end B-TH-076
  // ---- B-TH-091: pins — read by the office and a portal reader (its own customer's pins only); pinned and unpinned by whoever may
  // write on the record (threads.post); a request's note moved into a pinned office note (threads.post, and the handler asks
  // sales.inquiries.manage over the request).
  'GET /threads/:recordType/:recordId/pins': { audiences: ['office', 'partner'], permission: 'threads.read', scope: 'record' },
  'PUT /threads/:recordType/:recordId/pins/:messageId': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'DELETE /threads/:recordType/:recordId/pins/:messageId': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/Inquiry/:recordId/pins/note': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // ---- end B-TH-091
  // ---- B-TH-092: the person's own draft of a record they may write on (threads.post over it), and their drafts (the lists' "Draft").
  'GET /threads/drafts': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'GET /threads/:recordType/:recordId/draft': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'PUT /threads/:recordType/:recordId/draft': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'DELETE /threads/:recordType/:recordId/draft': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // ---- end B-TH-092
  // ---- B-TH-093: Done — whoever may write on the conversation marks it done or opens it again (office only).
  'PUT /threads/:recordType/:recordId/done': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // ---- end B-TH-093
  // ---- owr-s1-1 (S1 THE CHAT, server A; LF2 plan/S1-contract.md § 2): every chat the reader may read and the top-bar count; each row
  // and count behind the order wall (#2209), the group wall (D2 a, inside mayOnThread) and the brand wall.
  'GET /chat/conversations': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /chat/count': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /portal/chat/conversations': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  'GET /portal/chat/count': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  // The ONE people read of a chat (the office band's faces, the portal order band's People button).
  'GET /chat/threads/:recordType/:recordId/people': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /portal/chat/threads/:recordType/:recordId/people': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  // ---- end owr-s1-1
  // ---- owr-s1-2 (S1 THE CHAT, server A; LF2 plan/S1-contract.md § 3): groups (R25, D2 a) — the pick list, New group, change, delete
  // (a mark); each handler asks the group wall and the rights of factory-domain threads/chat/rules over the group's own scope.
  'GET /chat/pick-list': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'GET /portal/chat/pick-list': { audiences: ['partner'], permission: 'portal.chatGroups.manage', scope: 'party' },
  'POST /chat/groups': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  // owr-s1-c5 (finish audit CHAT row 10): New group for every customer person — the buyer's portal.chatGroups.manage or any customer
  // role's portal.chatGroups.start (a group of its own, only its maker), asked by the handler; the route asks only threads.read.
  'POST /portal/chat/groups': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  'PATCH /chat/groups/:groupId': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'PATCH /portal/chat/groups/:groupId': { audiences: ['partner'], permission: 'portal.chatGroups.manage', scope: 'party' },
  // The owner alone deletes (threads.groups.manage, asked by the handler): sales is refused in words (403 refusal/NOT_YOUR_GROUP).
  'DELETE /chat/groups/:groupId': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'DELETE /portal/chat/groups/:groupId': { audiences: ['partner'], permission: 'portal.chatGroups.manage', scope: 'party' },
  // The people of a chat, written (orders + groups): the office's group rights (threads.groups.manageOwn; the owner's .manage asked by
  // the handler); the portal's by the chat's kind (portal.chatGroups.manage for a group, portal.orderPeople.manage for an order —
  // asked by the handler, so the route asks only the person may read: threads.read).
  'POST /chat/threads/:recordType/:recordId/people': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'DELETE /chat/threads/:recordType/:recordId/people/:userId': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'POST /portal/chat/threads/:recordType/:recordId/people': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  'DELETE /portal/chat/threads/:recordType/:recordId/people/:userId': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  // Delete for everyone / for me (R18, D1 a): the Owner any message (threads.erased.read); the customer's buyer its own for everyone and
  // any it reads for itself (portal.chatGroups.manage); nobody else gets the bin; never the floor or a link.
  'POST /chat/messages/:messageId/ok': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /portal/chat/messages/:messageId/ok': { audiences: ['partner'], permission: 'portal.comment', scope: 'party' },
  'POST /chat/messages/:messageId/delete': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'POST /portal/chat/messages/:messageId/delete': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  // ---- end owr-s1-2
  // ---- session 5 (Owner round 2026-12-17, N23; Q1 = A): a chat the office opens with a brand AND its team leaders (chat/bridges.ts) —
  // the group rights (threads.groups.manageOwn; the owner's .manage and "its own bridge" asked by the handler, behind the group wall).
  'GET /chat/floor-pick-list': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'POST /chat/bridges': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'GET /chat/bridges/:groupId': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'PUT /chat/bridges/:groupId/status': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'POST /chat/bridges/:groupId/floor-people': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'DELETE /chat/bridges/:groupId/floor-people/:memberId': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  // "Show to the brand" · "Show to the floor" on a waiting paper (chat/bridge-files.ts): the group rights over the chat's company and
  // customer, or files.manage — asked by the handler behind the group wall, so the route asks only the person may read: threads.read.
  'POST /chat/bridges/:groupId/files/:fileId/show': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  // Next round PR-11 (D2 = A): "Hide from the brand" · "Hide from the floor" — the way back of Show, for the same people (the same rule,
  // asked by the handler behind the group wall).
  'POST /chat/bridges/:groupId/files/:fileId/hide': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  // ---- end session 5
  // ---- session 5 (N24): "Floor · everybody" and the team rooms in the office's chat panel (chat/floor-rooms.ts) — the thread rights over
  // the room's company and site, every customer (no new permission); the gate FLOOR_CHAT open at the site.
  'GET /chat/floor-rooms': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'POST /chat/floor-rooms': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // ---- end session 5 N24
  // ---- owr-s1-3 (owr- S1 the chat, server B; S1-contract § 4): search across the reader's own chats, the office's voice messages (the
  // handler also asks threads.post over the chat), small previews, the chat's and a person's profile, and "For the floor" from the office
  // order chat. Office routes check each chat with can() (record: the order wall, the group wall), portal routes through the record's
  // partner view (party). Out of reach = 404 "Chat not found.".
  'GET /chat/search': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /portal/chat/search': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  'POST /chat/threads/:recordType/:recordId/voice': { audiences: ['office'], permission: 'files.upload', scope: 'record' },
  'POST /chat/thumbnails': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'POST /portal/chat/thumbnails': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  'GET /chat/threads/:recordType/:recordId/info': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /portal/chat/threads/:recordType/:recordId/info': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  'GET /chat/threads/:recordType/:recordId/media': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /portal/chat/threads/:recordType/:recordId/media': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  'GET /chat/people/:personKey': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'GET /portal/chat/people/:personKey': { audiences: ['partner'], permission: 'threads.read', scope: 'party' },
  'POST /chat/threads/SalesOrder/:recordId/floor-notes': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  // ---- end owr-s1-3
  // ---- the designer's wall (./designer): the contact of a factory designer with a customer, opened and stopped by whoever may add people to its
  // chats; and what goes between them through the office (a designer's own things with threads.post on the order; the rest: whoever may pass on).
  'GET /designer-contacts': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'GET /designer-contacts/open': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'PUT /designer-contacts': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'POST /designer-contacts/stop': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'POST /designer-contacts/acts/:actId/undo': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'GET /threads/:recordType/:recordId/designer-passes': { audiences: ['office'], permission: 'threads.read', scope: 'record' },
  'POST /threads/:recordType/:recordId/designer-passes': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /threads/:recordType/:recordId/designer-passes/show': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'POST /designer-passes/:passId/send': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'POST /designer-passes/:passId/decline': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  'POST /designer-passes/:passId/take-back': { audiences: ['office'], permission: 'threads.post', scope: 'record' },
  'POST /designer-passes/:passId/undo': { audiences: ['office'], permission: 'threads.groups.manageOwn', scope: 'record' },
  // ---- end the designer's wall
})
