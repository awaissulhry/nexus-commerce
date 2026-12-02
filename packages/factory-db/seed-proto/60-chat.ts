import { createHash } from 'node:crypto'
import type { FactoryClient } from '../src/client'
import type { Prisma } from '../src/generated/prisma/client'
import type { ProtoContext } from './_proto'

/**
 * 60-chat (the data pack's step 8, S1; design/data-like-prototype-2026-12-02 BUILD-BRIEF, plan row 8) — the prototype's chat
 * (js/core.js:280 topics, :294-320 messages; "now" = the run, every time `ctx.ago`) on the Owner's test data, made up and harmless:
 *
 *   order 0107   4: Sam's confirmation (2600 min), Bianca (2550), Bianca's Sizes-race-suits-2027.xlsx (2500), Dina's photo
 *                "@Bianca Here is the design of suit 3…" (30, a ChatMention of Bianca)
 *   order 0104   2: Sam's photo "The print is done…" (200), Bianca (180) — its 3 floor messages are S5's, on the work order's thread
 *   General      Seed Racing · General: 3 (1500, 1440, 1400 = yesterday)
 *   leather      group "Leather samples for 2027" (orange, layers; made by Bianca: Bianca, Dario, Sam, Dina): Bianca (300), Dina's
 *                11 s voice (240), Sam's Leather-samples-2027.pdf (235), Sam's office note (45), Sam's answer quoting Bianca (40)
 *   airbag       group "New model 2028 — airbag suit" (violet, flag; made by Sam: Sam, Bianca, Rico, Dina): Sam (900), Sam's
 *                Airbag-suit-spec.pdf (880), Bianca's photo (870), Sam "@Bianca @Rico …" (860, two ChatMentions)
 *   read marks   Bianca 2 unread (0107: Dina's @ photo; leather: Sam's answer) — as the prototype; Sam 2 and Olivia 2 (0104: Bianca;
 *                leather: one) — the prototype's office 6 also counts the floor chat (OFF by law) and Petra's floor ask (S5's, on the
 *                work order's thread): the one known difference.
 *
 * Written as the app writes them (platform/threads): ours to the customer OUTBOUND · PARTNER · PORTAL by the office person; the
 * customer's INBOUND · PARTNER · PORTAL as PARTY with her name only, and its audit row `portal.postMessage` with her as the actor (the
 * portal's "mine", partner/service.ts POST_ACTION) in her own portal scope; an office note INTERNAL_NOTE · OFFICE · APP; a mention of a
 * shared message a ChatMention row (no bell: plan); a file through ctx.putFile (BASE: the manifest's bytes, the walls). The Owner's own
 * people are found by e-mail (ot.sales = Sam, ot.owner = Olivia, who speaks the prototype's Otto lines: the Owner's 1A; ot.brand =
 * Bianca); the made-up ones by 10-people's keys. Each row once (found by its id, else created): a second run adds nothing.
 */

/** A reply token like the API's (26 lower-case base32 characters), derived from the key (as seed/threads.ts). */
function replyToken(key: string): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  const bytes = createHash('sha256').update(`proto reply token ${key}`).digest()
  let bits = ''
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
  let token = ''
  for (let at = 0; token.length < 26; at += 5) token += alphabet[Number.parseInt(bits.slice(at, at + 5), 2)]
  return token
}

type Who = 'sam' | 'olivia' | 'bianca' | 'dina' | 'rico'
type Line = {
  readonly n: number
  readonly min: number
  readonly from: Who
  readonly kind: 'shared' | 'note'
  readonly text: string
  readonly file?: { readonly key: string; readonly kind: 'PHOTO' | 'DOCUMENT' | 'AUDIO'; readonly durationSeconds?: number }
  readonly mentions?: readonly Who[]
  readonly quotes?: number
}
type Chat = {
  readonly key: string
  readonly record: 'order:0107' | 'order:0104' | 'general' | 'group:leather-2027' | 'group:airbag-2028'
  readonly lines: readonly Line[]
}

const CHATS: readonly Chat[] = [
  {
    key: 'thread:order:0107',
    record: 'order:0107',
    lines: [
      { n: 1, min: 2600, from: 'sam', kind: 'shared', text: 'Thank you. Your order is confirmed. You can tell us the leather for suit 3 later.' },
      { n: 2, min: 2550, from: 'bianca', kind: 'shared', text: 'Perfect. I send the measurements of rider 3 this week.' },
      { n: 3, min: 2500, from: 'bianca', kind: 'shared', text: '', file: { key: 'xlsx:0107-sizes', kind: 'DOCUMENT' } },
      { n: 4, min: 30, from: 'dina', kind: 'shared', text: '@Bianca Here is the design of suit 3. Please confirm it.', file: { key: 'photo:0107-dina', kind: 'PHOTO' }, mentions: ['bianca'] },
    ],
  },
  {
    key: 'thread:order:0104',
    record: 'order:0104',
    lines: [
      { n: 1, min: 200, from: 'sam', kind: 'shared', text: 'The print is done. Here is a photo.', file: { key: 'photo:0104-sam', kind: 'PHOTO' } },
      { n: 2, min: 180, from: 'bianca', kind: 'shared', text: 'It looks great. Thank you!' },
    ],
  },
  {
    key: 'thread:general:seed-racing',
    record: 'general',
    lines: [
      { n: 1, min: 1500, from: 'sam', kind: 'shared', text: 'Welcome! Write here about anything that is not one order.' },
      { n: 2, min: 1440, from: 'bianca', kind: 'shared', text: 'Thank you. Do you close in December?' },
      { n: 3, min: 1400, from: 'sam', kind: 'shared', text: 'We work until 23 December. We open again on 4 January.' },
    ],
  },
  {
    key: 'thread:group:leather-2027',
    record: 'group:leather-2027',
    lines: [
      { n: 1, min: 300, from: 'bianca', kind: 'shared', text: 'Can you send us two kangaroo samples for next season?' },
      { n: 2, min: 240, from: 'dina', kind: 'shared', text: '', file: { key: 'voice:t2-dina', kind: 'AUDIO', durationSeconds: 11 } },
      { n: 3, min: 235, from: 'sam', kind: 'shared', text: '', file: { key: 'pdf:t2-leather', kind: 'DOCUMENT' } },
      { n: 4, min: 45, from: 'sam', kind: 'note', text: 'Inside note: the samples leave on Friday with the Milan box.' },
      { n: 5, min: 40, from: 'sam', kind: 'shared', text: 'Yes. Two samples leave on Friday.', quotes: 1 },
    ],
  },
  {
    key: 'thread:group:airbag-2028',
    record: 'group:airbag-2028',
    lines: [
      { n: 1, min: 900, from: 'sam', kind: 'shared', text: 'A group for the new airbag suit. We test the first sample in January.' },
      { n: 2, min: 880, from: 'sam', kind: 'shared', text: '', file: { key: 'pdf:t5-airbag', kind: 'DOCUMENT' } },
      { n: 3, min: 870, from: 'bianca', kind: 'shared', text: 'Our first idea for the colours.', file: { key: 'photo:t5-bianca', kind: 'PHOTO' } },
      { n: 4, min: 860, from: 'sam', kind: 'shared', text: '@Bianca @Rico can you send the logo files for the airbag suit?', mentions: ['bianca', 'rico'] },
    ],
  },
]

/** The groups (core.js:280 T2, T5): name, tone, icon, maker, people in the order they were added. */
const GROUPS = {
  'group:leather-2027': { name: 'Leather samples for 2027', tone: 'orange', icon: 'layers', maker: 'bianca', people: ['bianca', 'dario', 'sam', 'dina'], min: 320 },
  'group:airbag-2028': { name: 'New model 2028 — airbag suit', tone: 'violet', icon: 'flag', maker: 'sam', people: ['sam', 'bianca', 'rico', 'dina'], min: 920 },
} as const

/**
 * The read marks (key `read:<thread>:<person>`; the last message read): the prototype's seen times (core.js:317-322: the portal 60 min,
 * the office 240 min on orders and 600 on chats) over this app's ONE mark per person — the counts as the prototype's where the data
 * has them. Unread = newer messages of others the person may read.
 */
const MARKS: readonly { readonly who: Who; readonly thread: string; readonly upTo: number; readonly min: number }[] = [
  // Bianca: 2 — 0107 (Dina's @ photo), leather (Sam's answer); the office note is never hers.
  { who: 'bianca', thread: 'thread:order:0107', upTo: 3, min: 60 },
  { who: 'bianca', thread: 'thread:order:0104', upTo: 2, min: 60 },
  { who: 'bianca', thread: 'thread:general:seed-racing', upTo: 3, min: 60 },
  { who: 'bianca', thread: 'thread:group:leather-2027', upTo: 3, min: 60 },
  { who: 'bianca', thread: 'thread:group:airbag-2028', upTo: 4, min: 60 },
  // Sam: 2 — 0104 (Bianca), leather (Dina's voice).
  { who: 'sam', thread: 'thread:order:0107', upTo: 4, min: 25 },
  { who: 'sam', thread: 'thread:order:0104', upTo: 1, min: 195 },
  { who: 'sam', thread: 'thread:general:seed-racing', upTo: 3, min: 1390 },
  { who: 'sam', thread: 'thread:group:leather-2027', upTo: 1, min: 290 },
  { who: 'sam', thread: 'thread:group:airbag-2028', upTo: 4, min: 850 },
  // Olivia (the prototype's Otto): 2 — 0104 (Bianca), leather (Sam's answer).
  { who: 'olivia', thread: 'thread:order:0107', upTo: 4, min: 25 },
  { who: 'olivia', thread: 'thread:order:0104', upTo: 1, min: 195 },
  { who: 'olivia', thread: 'thread:general:seed-racing', upTo: 3, min: 1390 },
  { who: 'olivia', thread: 'thread:group:leather-2027', upTo: 4, min: 44 },
  { who: 'olivia', thread: 'thread:group:airbag-2028', upTo: 4, min: 850 },
]

export async function run(ctx: ProtoContext): Promise<void> {
  /** ONE row of the pack, written once: found by its id, else created (ChatMention, AuditLog are append-only: no upsert). */
  const once = <T>(table: string, key: string, find: (id: string) => Promise<T | null>, create: (id: string) => Promise<T>): Promise<T> =>
    ctx.put(table, key, async (id) => (await find(id)) ?? (await create(id)))

  // --- who and where: the Owner's people by e-mail, the pack's by key, Seed Racing by code, S2's orders by key -----------------
  const facts = await ctx.inTenant(async (client) => {
    const byMail = async (local: string): Promise<{ id: string; displayName: string }> => {
      const user = await client.user.findFirst({ where: { email: { startsWith: `${local}@` } }, select: { id: true, displayName: true } })
      if (!user) throw new Error(`60-chat: no ${local}@… person (the Owner's test people)`)
      return user
    }
    const byKey = async (first: string): Promise<{ id: string; displayName: string }> => {
      const user = await client.user.findUnique({ where: { id: ctx.key(`person:${first}`) }, select: { id: true, displayName: true } })
      if (!user) throw new Error(`60-chat: no person:${first} (10-people runs first)`)
      return user
    }
    const party = await client.party.findFirst({ where: { code: 'SEED-C1' }, select: { id: true, companyId: true } })
    if (!party) throw new Error('60-chat: Seed Racing (SEED-C1) is not in this database')
    const order = async (key: 'order:0107' | 'order:0104') => {
      const row = await client.salesOrder.findUnique({ where: { id: ctx.key(key) }, select: { id: true, companyId: true, partyId: true } })
      if (!row) throw new Error(`60-chat: no ${key} (S2's 30-orders runs first)`)
      if (row.partyId !== party.id) throw new Error(`60-chat: ${key} is not Seed Racing's`)
      return row
    }
    return {
      people: { sam: await byMail('ot.sales'), olivia: await byMail('ot.owner'), bianca: await byMail('ot.brand'), dina: await byKey('dina'), dario: await byKey('dario'), rico: await byKey('rico') },
      party,
      orders: { 'order:0107': await order('order:0107'), 'order:0104': await order('order:0104') },
    }
  })
  const person = (who: Who | 'dario') => facts.people[who]
  const p1 = facts.party.id

  // --- the groups and their people (as the app makes them: the maker, then each person added by the maker) ------------------
  await ctx.inTenant(async (client) => {
    for (const [key, group] of Object.entries(GROUPS)) {
      const made = ctx.ago({ minutes: group.min })
      const groupId = (
        await once('ChatGroup', key, (id) => client.chatGroup.findUnique({ where: { id }, select: { id: true } }), (id) =>
          client.chatGroup.create({ data: { id, companyId: facts.party.companyId, partyId: p1, name: group.name, tone: group.tone, icon: group.icon, createdById: person(group.maker).id, createdAt: made, updatedAt: made }, select: { id: true } }),
        )
      ).id
      for (const [index, first] of group.people.entries()) {
        await once('ChatGroupMember', `${key}:member:${first}`, (id) => client.chatGroupMember.findUnique({ where: { id }, select: { id: true } }), (id) =>
          client.chatGroupMember.create({ data: { id, groupId, partyId: p1, userId: person(first).id, addedById: person(group.maker).id, addedAt: new Date(made.getTime() + index * 1000) }, select: { id: true } }),
        )
      }
    }
  })

  // --- the chats: the thread, its messages (with their files), the mentions, the customer's own posts' audit rows ----------
  const messageIds = new Map<string, string>()
  for (const chat of CHATS) {
    const scope =
      chat.record === 'general'
        ? { recordType: 'Party', recordId: p1, companyId: facts.party.companyId, siteId: null }
        : chat.record.startsWith('group:')
          ? { recordType: 'ChatGroup', recordId: ctx.key(chat.record), companyId: facts.party.companyId, siteId: null }
          : { recordType: 'SalesOrder', recordId: facts.orders[chat.record as 'order:0107'].id, companyId: facts.orders[chat.record as 'order:0107'].companyId, siteId: null }
    const first = ctx.ago({ minutes: chat.lines[0]!.min })
    const last = ctx.ago({ minutes: chat.lines[chat.lines.length - 1]!.min })
    const ownPosts: { key: string; id: string; at: Date }[] = []

    await ctx.inTenant((client) =>
      client.$transaction(async (tx) => {
        const threadId = (
          await once('Thread', chat.key, (id) => tx.thread.findUnique({ where: { id }, select: { id: true } }), (id) =>
            tx.thread.create({ data: { id, companyId: scope.companyId, siteId: scope.siteId, partyId: p1, recordType: scope.recordType, recordId: scope.recordId, replyToken: replyToken(chat.key), lastMessageAt: last, createdAt: first, updatedAt: last, createdById: person(chat.lines[0]!.from).id }, select: { id: true } }),
          )
        ).id
        for (const line of chat.lines) {
          const key = `msg:${chat.key}:${line.n}`
          const at = ctx.ago({ minutes: line.min })
          const writer = person(line.from)
          const customer = line.from === 'bianca'
          const attachments: string[] = []
          if (line.file) {
            const file = await ctx.putFile(tx as unknown as FactoryClient, {
              lane: 's1',
              key: line.file.key,
              companyId: scope.companyId,
              recordType: scope.recordType,
              recordId: scope.recordId,
              kind: line.file.kind,
              visibility: line.kind === 'note' ? ['OFFICE'] : ['OFFICE', 'PARTNER'],
              partyId: line.kind === 'note' ? null : p1,
              at,
              createdById: writer.id,
              ...(line.file.durationSeconds ? { more: { durationSeconds: line.file.durationSeconds } } : {}),
            })
            attachments.push(file.id)
          }
          const row: Prisma.MessageUncheckedCreateInput =
            line.kind === 'note'
              ? { id: '', threadId, direction: 'INTERNAL_NOTE', audience: 'OFFICE', channel: 'APP', authorKind: 'USER', authorId: writer.id, authorName: writer.displayName, bodyText: line.text, attachmentFileIds: attachments, at, createdAt: at }
              : customer
                ? { id: '', threadId, partyId: p1, direction: 'INBOUND', audience: 'PARTNER', channel: 'PORTAL', authorKind: 'PARTY', authorName: writer.displayName, bodyText: line.text, attachmentFileIds: attachments, at, createdAt: at }
                : { id: '', threadId, partyId: p1, direction: 'OUTBOUND', audience: 'PARTNER', channel: 'PORTAL', authorKind: 'USER', authorId: writer.id, authorName: writer.displayName, bodyText: line.text, attachmentFileIds: attachments, at, createdAt: at }
          const quoted = line.quotes ? messageIds.get(`msg:${chat.key}:${line.quotes}`) : undefined
          const message = await once('Message', key, (id) => tx.message.findUnique({ where: { id }, select: { id: true } }), (id) =>
            tx.message.create({ data: { ...row, id, ...(quoted ? { replyToMessageId: quoted } : {}) }, select: { id: true } }),
          )
          messageIds.set(key, message.id)
          for (const who of line.mentions ?? []) {
            await once('ChatMention', `${key}:mention:${who}`, (id) => tx.chatMention.findUnique({ where: { id }, select: { id: true } }), (id) =>
              tx.chatMention.create({ data: { id, threadId, messageId: message.id, partyId: p1, userId: person(who).id, createdAt: at }, select: { id: true } }),
            )
          }
          if (customer) ownPosts.push({ key, id: message.id, at })
        }
      }),
    )

    // The customer's own posts: the audit row that makes each "mine" in the portal — written in her own portal scope (seed/audit.ts's
    // way), looked for in the office scope (which reads every audit row of the tenant: a second run finds it and writes nothing).
    for (const post of ownPosts) {
      await once(
        'AuditLog',
        `${post.key}:audit`,
        (id) => ctx.inTenant((client) => client.auditLog.findUnique({ where: { id }, select: { id: true } })),
        (id) =>
          ctx.db.withScope({ audience: 'partner', tenantId: ctx.tenantId, actorId: facts.people.bianca.id, partyId: p1 }, (client) =>
            client.auditLog.create({
              data: { id, companyId: scope.companyId, siteId: null, partyId: p1, at: post.at, audience: 'PARTNER', actorId: facts.people.bianca.id, action: 'portal.postMessage', recordType: 'Message', recordId: post.id, after: { recordType: scope.recordType, recordId: scope.recordId, direction: 'INBOUND', audience: 'PARTNER', channel: 'PORTAL' }, requestId: `proto-${post.key}` },
              select: { id: true },
            }),
          ),
      )
    }
  }

  // --- the read marks (one per person and chat) ------------------------------------------------------------------------------
  await ctx.inTenant(async (client) => {
    for (const mark of MARKS) {
      const threadId = ctx.key(mark.thread)
      const userId = person(mark.who).id
      const lastReadMessageId = messageIds.get(`msg:${mark.thread}:${mark.upTo}`)!
      await once('ThreadRead', `read:${mark.thread}:${mark.who}`, (id) => client.threadRead.findUnique({ where: { id }, select: { id: true } }), (id) =>
        client.threadRead.create({ data: { id, threadId, userId, key: `read:${threadId}:${userId}`, partyId: mark.who === 'bianca' ? p1 : null, lastReadMessageId, readAt: ctx.ago({ minutes: mark.min }) }, select: { id: true } }),
      )
    }
  })
}
