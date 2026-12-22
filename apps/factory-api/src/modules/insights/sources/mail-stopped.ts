import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { mailStoppedWords } from '@nexus/factory-domain/insights/words'
import { mailboxOf, stopOf } from '../../../platform/email-out/mailbox/account'
import type { Source } from './common'

/**
 * The factory's own mailbox lets no mail out: its mail service no longer takes the password (a mailbox a person paused is their own
 * choice, so no row), or the day's mails are used up and some wait. One row, for whoever manages the connections of the whole factory
 * (insights/attention's act: integrations.manage, over no single company), opened on Connections where one press repairs it; it goes as
 * soon as mail goes again. The bell said it once (platform/email-out/mailbox/notices.ts); this stays while it lasts.
 */
export const mailStopped: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const mailbox = await mailboxOf(db)
    if (!mailbox || mailbox.status !== 'ACTIVE' || mailbox.settings.connectedAt === null) return { kind: 'MAIL_STOPPED', candidates: [], complete: true }
    const stop = stopOf(mailbox, viewer.now)
    const oldest = stop === 'SIGN_IN' ? null : await db.emailOutbound.findFirst({ where: { status: 'QUEUED', waitingFor: 'DAILY_LIMIT', identity: { accountId: mailbox.id } }, orderBy: [{ waitingSince: 'asc' }, { id: 'asc' }], select: { waitingSince: true } })
    const { settings } = mailbox
    const since = stop === 'SIGN_IN' ? settings.problemAt : stop === 'DAILY_LIMIT' ? settings.limitHitAt : (oldest?.waitingSince?.toISOString() ?? null)
    if (since === null) return { kind: 'MAIL_STOPPED', candidates: [], complete: true }
    const state = stop === 'SIGN_IN' ? ('SIGN_IN' as const) : ('LIMIT' as const)
    const candidate: AttentionCandidate = {
      kind: 'MAIL_STOPPED',
      state,
      severity: state === 'SIGN_IN' ? 'HIGH' : 'MEDIUM',
      record: { type: 'Mailbox', id: mailbox.id, label: settings.address },
      scope: { companyId: null, siteId: null, partyId: null },
      ...mailStoppedWords({ state, address: settings.address }),
      due: null,
      since: new Date(since),
    }
    return { kind: 'MAIL_STOPPED', candidates: [candidate], complete: true }
  })
