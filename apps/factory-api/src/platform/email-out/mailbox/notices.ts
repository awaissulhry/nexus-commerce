import { INTEGRATIONS_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../notifications/fan-out'
import { openNoticesOn } from '../../notifications/store'
import { mailboxOf } from './account'

/**
 * The factory's own mailbox stopped, said at once (the bell): its mail service no longer lets us in or has not answered for ten minutes, or the
 * day's mails are used up.
 * To every ACTIVE office person who manages the connections of the whole factory (integrations.manage) and reaches Home — the people
 * who can repair it; it opens Connections. When mail goes again, or the mailbox was disconnected, what the bell still said is done.
 * What a person did (connected, paused, disconnected) is told to the OTHERS who manage the connections, by name: a mailbox changed by
 * somebody who should not have is seen the same minute. Today says the same while it lasts (insights/sources/mail-stopped.ts).
 */

const changed = emailEvents.find((event) => event.type === 'email.mailbox_changed')!
const KEYS = { STOPPED: 'notifications.mailbox.stopped', NO_ANSWER: 'notifications.mailbox.silent', LIMIT: 'notifications.mailbox.full', CODES: 'notifications.mailbox.codes', LINKS: 'notifications.mailbox.links', REFUSES: 'notifications.mailbox.refuses', RETURNS_STOPPED: 'notifications.mailbox.returnsStopped' } as const
const DONE_BY = { CONNECTED: 'notifications.mailbox.connected', CONNECTED_LOOKS: 'notifications.mailbox.connectedLooks', PAUSED: 'notifications.mailbox.paused', DISCONNECTED: 'notifications.mailbox.disconnected', LIMIT_SET: 'notifications.mailbox.limitSet', RETURNS_ON: 'notifications.mailbox.returnsOn', RETURNS_OFF: 'notifications.mailbox.returnsOff' } as const
type Payload = { readonly accountId: string; readonly change: string; readonly byId?: string | undefined; readonly looks?: boolean | undefined; readonly dailyLimit?: number | undefined }
const keyOf = (change: string, byId: string | undefined) => (change in KEYS ? KEYS[change as keyof typeof KEYS] : byId && change in DONE_BY ? DONE_BY[change as keyof typeof DONE_BY] : null)

export const MAILBOX_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'email.mailboxStopped',
    events: [changed.type],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const { accountId, change, byId, looks, dailyLimit } = changed.payload.parse(raw) as Payload
      const messageKey = keyOf(change === 'CONNECTED' && looks ? 'CONNECTED_LOOKS' : change, byId)
      const mailbox = messageKey ? await mailboxOf(context.tx) : null
      if (!messageKey || !mailbox || mailbox.id !== accountId) return []
      // A stop that is over before the bell rings is not told; what a person did always is.
      if (change in KEYS && mailbox.status !== 'ACTIVE') return []
      const { address } = mailbox.settings
      const drafts: Draft[] = []
      for (const userId of await context.people()) {
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, INTEGRATIONS_MANAGE, {})) continue
        drafts.push({ userId, category: 'ALERT', record: { type: 'Mailbox', id: accountId, label: address }, companyId: null, anchor: null, messageKey, params: { title: address, ...(byId ? { actor: byId } : {}), ...(dailyLimit === undefined ? {} : { count: dailyLimit }) }, actorId: byId ?? null })
      }
      return drafts
    },
    async settles(context: RuleContext, raw: unknown): Promise<string[]> {
      const { accountId, change } = changed.payload.parse(raw) as Payload
      // Another limit is another day: what was said of the full one is done. A stop that ended ends all of them.
      const over = change === 'LIMIT_SET' ? [KEYS.LIMIT, KEYS.CODES, KEYS.LINKS] : change === 'RETURNS_ON' || change === 'RETURNS_OFF' ? [KEYS.RETURNS_STOPPED] : change === 'CONNECTED' || change === 'DISCONNECTED' ? Object.values(KEYS) : change === 'RESUMED' ? Object.values(KEYS).filter((key) => key !== KEYS.RETURNS_STOPPED) : []
      if (over.length === 0) return []
      return (await openNoticesOn(context.tx, { eventTypes: [changed.type], messageKeys: over, recordType: 'Mailbox', recordIds: [accountId] })).map((row) => row.id)
    },
  },
])
