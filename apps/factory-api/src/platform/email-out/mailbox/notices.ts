import { INTEGRATIONS_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { events as emailEvents } from '@nexus/factory-domain/email/events'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../notifications/fan-out'
import { openNoticesOn } from '../../notifications/store'
import { mailboxOf } from './account'

/**
 * The factory's own mailbox stopped, said at once (the bell): its mail service no longer lets us in, or the day's mails are used up.
 * To every ACTIVE office person who manages the connections of the whole factory (integrations.manage) and reaches Home — the people
 * who can repair it; it opens Connections. When mail goes again, or the mailbox was disconnected, what the bell still said is done.
 * What a person did themselves (pause, disconnect) tells nobody. Today says the same while it lasts (insights/sources/mail-stopped.ts).
 */

const changed = emailEvents.find((event) => event.type === 'email.mailbox_changed')!
const KEYS = { STOPPED: 'notifications.mailbox.stopped', LIMIT: 'notifications.mailbox.full' } as const
type Payload = { readonly accountId: string; readonly change: string }

export const MAILBOX_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'email.mailboxStopped',
    events: [changed.type],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const { accountId, change } = changed.payload.parse(raw) as Payload
      if (change !== 'STOPPED' && change !== 'LIMIT') return []
      const mailbox = await mailboxOf(context.tx)
      if (!mailbox || mailbox.id !== accountId || mailbox.status !== 'ACTIVE') return []
      const { address } = mailbox.settings
      const drafts: Draft[] = []
      for (const userId of await context.people()) {
        const reader = await context.reader(userId)
        if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, INTEGRATIONS_MANAGE, {})) continue
        drafts.push({ userId, category: 'ALERT', record: { type: 'Mailbox', id: accountId, label: address }, companyId: null, anchor: null, messageKey: KEYS[change], params: { title: address }, actorId: null })
      }
      return drafts
    },
    async settles(context: RuleContext, raw: unknown): Promise<string[]> {
      const { accountId, change } = changed.payload.parse(raw) as Payload
      if (change !== 'CONNECTED' && change !== 'RESUMED' && change !== 'DISCONNECTED') return []
      return (await openNoticesOn(context.tx, { eventTypes: [changed.type], messageKeys: Object.values(KEYS), recordType: 'Mailbox', recordIds: [accountId] })).map((row) => row.id)
    },
  },
])
