/**
 * Platform health — messages with buyers (2026-12-24). Two ways a buyer waits without anybody knowing it:
 *
 *   messages-silent   an account brings no messages any more: a mail forward that stopped, a sign-in that ended, a read that
 *                     breaks, an answer the channel refused. The words are those of Messages › Settings (source-health.ts)
 *   messages-stuck    a message stands between "send" and "sent" for more than 5 minutes, or a mail that came in was not
 *                     read for an hour, or was given up on
 *
 * Read only. Counts, dates and account names; never a buyer's name or word.
 */
import type { HealthView } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { DAY, HOUR, MINUTE, plural, type CheckStatus, type HealthCheck, type Verdict } from '../types.js'

export interface SilentFacts { accounts: (Pick<HealthView, 'name' | 'tone' | 'words'> & { channel: string })[] }

const BAD: Partial<Record<HealthView['tone'], CheckStatus>> = { danger: 'fail', warning: 'warn' }
export function judgeSilent(facts: SilentFacts): Verdict {
  const bad = facts.accounts.filter((account) => BAD[account.tone])
  const evidence = { accounts: facts.accounts.map(({ channel, name, words, tone }) => ({ channel, name, words, status: BAD[tone] ?? 'ok' })) }
  if (!bad.length) return { status: 'ok', message: facts.accounts.length ? `Messages come in from ${plural(facts.accounts.length, 'account')}.` : 'No account is set up for messages yet.', likelyCause: null, nextStep: null, evidence }
  return {
    status: bad.some((account) => account.tone === 'danger') ? 'fail' : 'warn',
    message: `Messages of buyers may be missing: ${bad.map((account) => `${account.channel} ${account.name}: ${account.words}`).join('; ')}.`,
    likelyCause: 'The mails are not forwarded any more, the sign-in of the account ended, or the channel refused our sending address.',
    nextStep: 'Open Messages › Settings: the account shows what is missing and what to do. Until then look at the messages on the channel itself.', evidence,
  }
}

export const messagesSilentCheck: HealthCheck<SilentFacts> = {
  id: 'messages-silent',
  subsystem: 'data-feeds',
  title: 'Messages: accounts bring messages',
  watches: 'Every account that is set up for messages was read or brought a mail in its normal time, and its last answer was not refused.',
  async gather({ now }) {
    const [{ readSourceFacts }, { healthOf, SOURCE_CHANNEL }, { channelName }] = await Promise.all([import('../../messages/source-read.js'), import('../../messages/source-health.js'), import('@nexus/shared/messages')])
    const facts = (await readSourceFacts(now)).filter((source) => source.isOn && !source.notSetUp && !source.id.startsWith('new:'))
    return { accounts: facts.map((source) => { const { name, tone, words } = healthOf(source, now); return { name, tone, words, channel: channelName(SOURCE_CHANNEL[source.kind]) } }) }
  },
  judge: judgeSilent,
}

export interface StuckFacts { sending: number; oldestSendAt: Date | null; waitingMails: number; lostMails: number }
export function judgeStuck(facts: StuckFacts, now: Date): Verdict {
  const evidence = { sending: facts.sending, oldestSendMinutes: facts.oldestSendAt ? Math.round((now.getTime() - facts.oldestSendAt.getTime()) / MINUTE) : null, waitingMails: facts.waitingMails, lostMails: facts.lostMails }
  const parts = [
    ...(facts.sending ? [`${plural(facts.sending, 'message')} to buyers did not leave for more than 5 minutes`] : []),
    ...(facts.lostMails ? [`Nexus gave up on ${plural(facts.lostMails, 'mail')} in the last 7 days`] : []),
    ...(facts.waitingMails ? [`${plural(facts.waitingMails, 'mail')} came in and wait for more than an hour`] : []),
  ]
  if (!parts.length) return { status: 'ok', message: 'No message is stuck.', likelyCause: null, nextStep: null, evidence }
  return {
    status: facts.sending || facts.lostMails ? 'fail' : 'warn', message: `${parts.join('; ')}.`,
    likelyCause: facts.sending ? 'The worker that sends messages does not run, or NEXUS_ENABLE_MESSAGES is off in one of the three services.' : 'The mail service did not hand the mails out, its key may not read mails, or reading mails is switched off (NEXUS_ENABLE_INBOUND_MAIL).',
    nextStep: facts.sending ? 'Look at the chats marked "Not sent" and "Not sure", and at the processes check.' : 'Open Messages › Settings: the account says why. A mail Nexus gave up on can be run again in Sync Logs › Webhooks.', evidence,
  }
}

export const messagesStuckCheck: HealthCheck<StuckFacts> = {
  id: 'messages-stuck',
  subsystem: 'queues',
  title: 'Messages: nothing is stuck',
  watches: 'No message to a buyer waits for more than 5 minutes to leave, and no mail that came in waits for more than an hour to be read.',
  async gather({ now }) {
    const late = new Date(now.getTime() - 5 * MINUTE)
    const mail = { channel: 'MAIL', eventType: 'email.received', signatureOk: true, archivedAt: null }
    const [sends, waitingMails, lostMails] = await Promise.all([
      prisma.buyerMessage.aggregate({ where: { direction: 'OUT', deletedAt: null, OR: [{ status: 'QUEUED', sendAfter: { lt: late } }, { status: 'SENDING', sendingAt: { lt: late } }] }, _count: { _all: true }, _min: { sendAfter: true } }),
      prisma.webhookEvent.count({ where: { ...mail, status: { in: ['pending', 'failed'] }, nextAttemptAt: { not: null }, createdAt: { lt: new Date(now.getTime() - HOUR) } } }),
      prisma.webhookEvent.count({ where: { ...mail, status: 'dlq', createdAt: { gte: new Date(now.getTime() - 7 * DAY) } } }),
    ])
    return { sending: sends._count._all, oldestSendAt: sends._min.sendAfter, waitingMails, lostMails }
  },
  judge: judgeStuck,
}
