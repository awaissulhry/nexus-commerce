import { events as authEvents, type ToldCodeLink } from '@nexus/factory-domain/auth/events'
import { holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../notifications/fan-out'

/**
 * user.code_tries_ended: five wrong codes ended a mailed link (office/password-reset.ts proveToldCode). ALERT to the person who sent the link:
 * they can ask at once "was it you?", and a no means that somebody else reads the mail. When they are not here any more, to everybody who
 * may invite.
 */

const ended = authEvents.find((event) => event.type === 'user.code_tries_ended')!

async function senderOf({ tx }: RuleContext, { userId, link, linkId }: { readonly userId: string; readonly link: ToldCodeLink; readonly linkId: string }): Promise<string | null> {
  if (link === 'INVITATION') return (await tx.invitation.findUnique({ where: { id: linkId }, select: { invitedById: true } }))?.invitedById ?? null
  // A password link keeps who sent it on its mail.
  const mail = await tx.emailOutbound.findFirst({ where: { recordType: 'User', recordId: userId, templateKey: 'auth.password_reset', createdById: { not: null } }, orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }], select: { createdById: true } })
  return mail?.createdById ?? null
}

export const LOGIN_NOTICE_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'auth.codeTriesEnded',
    events: [ended.type],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = ended.payload.parse(raw) as { userId: string; link: ToldCodeLink; linkId: string }
      const person = await context.tx.user.findUnique({ where: { id: payload.userId }, select: { displayName: true } })
      if (!person) return []
      const helps = async (id: string) => {
        const reader = await context.reader(id)
        return reader !== null && holds(reader.actor, HOME_VIEW) && (holds(reader.actor, 'users.invite') || holds(reader.actor, 'users.resetPassword'))
      }
      const sender = await senderOf(context, payload)
      const tell: string[] = []
      if (sender && (await helps(sender))) tell.push(sender)
      else for (const id of await context.people()) if (id !== payload.userId && (await helps(id))) tell.push(id)
      return tell.map((userId) => ({ userId, category: 'ALERT', record: { type: 'User', id: payload.userId, label: person.displayName }, companyId: null, anchor: null, messageKey: 'notifications.logins.codeTries', params: { title: person.displayName }, actorId: null }))
    },
  },
])
