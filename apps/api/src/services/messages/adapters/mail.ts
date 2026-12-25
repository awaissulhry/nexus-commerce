/**
 * Messages by e-mail. Two ways out, one transport (services/email/transport.ts):
 *
 *   AMAZON_MAIL  an answer to an Amazon buyer: from the address Amazon knows as ours to the buyer's masked address, plain
 *                text, the same subject, no signature: Amazon refuses a mail with a link, a logo or another sender.
 *   EMAIL        an answer to a buyer of the own shop: as the business, plain text, answers come back to our reading address.
 *
 * The mail provider gets the message's id and the number of the try as its idempotency key. The same key = one mail, however often
 * it is asked. A mail that surely did not arrive (refused, or thrown back later) is a new try with a new key: with the old one the
 * provider would only repeat its old answer, and "Sent" would be wrong. After "no answer" the number stays (send.service.ts).
 */
import { sendEmail } from '../../email/transport.js'
import { resolveBusinessIdentity } from '../../business-identity.service.js'
import { isEmailSuppressed } from '../../reviews/email-suppression.service.js'
import { getFile } from '../file-store.js'
import type { SendResult } from '../send-outcome.js'
import { readSettings } from '../settings-store.js'
import { failed, unsure, type ChannelAdapter, type OutgoingMessage } from './types.js'

const SUPPRESSION_CHANNEL = 'agent-customer-message'
const answerSubject = (subject: string | null, fallback: string) => (!subject ? fallback : /^(re|r|aw|sv)\s*:/i.test(subject) ? subject : `Re: ${subject}`)
const threadHeaders = (id: string | null): Record<string, string> => (id && /^<[^<>\s]+@[^<>\s]+>$/.test(id) ? { 'In-Reply-To': id, References: id } : {})

async function deliver(mail: Parameters<typeof sendEmail>[0]): Promise<SendResult> {
  const sent = await sendEmail(mail)
  if (!sent.ok) return sent.noAnswer ? unsure(sent.error ?? 'The mail service gave no answer.') : failed('REFUSED', sent.error ?? 'The mail service refused it.')
  return { outcome: sent.dryRun ? 'DRY_RUN' : 'SENT', providerRef: sent.messageId ?? null }
}
const keyOf = (message: OutgoingMessage) => `buyer-message-${message.id}${message.attempt > 1 ? `-${message.attempt}` : ''}`

export const amazonMailAdapter: ChannelAdapter = {
  route: 'AMAZON_MAIL',
  async send(message) {
    if (!message.to || !message.sendingAddress) return failed('NO_ADDRESS', 'Nexus does not know the buyer’s Amazon address or our sending address.')
    return deliver({ to: message.to, from: message.sendingAddress, subject: answerSubject(message.subject, message.order ? `Order ${message.order.number}` : 'Your message'), text: message.body, headers: threadHeaders(message.inReplyTo), idempotencyKey: keyOf(message), tag: 'buyer-message' })
  },
}

export const mailAdapter: ChannelAdapter = {
  route: 'EMAIL',
  async send(message) {
    if (!message.to) return failed('NO_ADDRESS', 'There is no e-mail address of this buyer.')
    const [identity, suppressed, settings] = await Promise.all([resolveBusinessIdentity(), isEmailSuppressed(message.to, SUPPRESSION_CHANNEL), readSettings()])
    if (suppressed.suppressed) return { outcome: 'SUPPRESSED', errorCode: 'OPTED_OUT', words: 'This buyer wants no mails.' }
    if (identity.ok === false) return failed('NO_IDENTITY', identity.reason)
    const attachments: { filename: string; content: Buffer; contentType: string }[] = []
    for (const file of message.files) {
      const content = await getFile(file.storageKey).catch(() => null)
      if (!content) return failed('FILE_GONE', `The file "${file.name}" could not be read. Add it again. Nothing left.`)
      attachments.push({ filename: file.name, content, contentType: file.mime })
    }
    const signature = settings.signatureOn && settings.signature ? `\n\n${settings.signature}` : ''
    return deliver({
      to: message.to, ...(identity.identity.emailFrom ? { from: identity.identity.emailFrom } : {}), replyTo: message.readingAddress ?? identity.identity.supportEmail,
      subject: answerSubject(message.subject, message.order ? `${identity.identity.brandName}: ${message.order.forBuyer}` : identity.identity.brandName), text: `${message.body}${signature}`,
      headers: threadHeaders(message.inReplyTo), idempotencyKey: keyOf(message), tag: 'buyer-message', ...(attachments.length ? { attachments } : {}),
    })
  },
}
