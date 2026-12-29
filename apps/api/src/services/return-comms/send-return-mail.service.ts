/**
 * A mail to the buyer of a return (POST /fulfillment/returns/:id/send-email). Only when a person asks for it; nothing
 * sends by itself. Every mail says only what is true (24 December 2026):
 *
 *   refunded     only when the money is paid.
 *   label_ready  only with a real label, and it carries its link; then "Emailed" is set.
 *   rejected     only with a reason of ours: the buyer's own reason was sent back to them as if it were ours.
 *
 * The language is the one of the market the order came from (`Marketplace.languages`, the only authority), else of the
 * country the parcel went to. The texts exist in Italian and English; for every other language the answer says so and
 * a person chooses (`locale`). The answer says whether the mail went out: `sent`.
 */
import { readNumberForBuyer } from '../orders/number-for-buyer.js'
import prisma from '../../db.js'
import { AnswerReply, answered, type RouteAnswer } from '../../lib/route-answer.js'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { auditLogService } from '../audit-log.service.js'
import { shipToOf } from '../orders/ship-to.js'
import { marketLanguages } from '../pim/market-languages.js'
import { resolveReturnPolicy } from '../return-policies/resolver.service.js'
import type { ReturnWho } from '../returns/return-actions.service.js'
import { labelIsTest, moneyOf } from '../returns/return-facts.js'
import { sendReturnEmail, type ReturnEmailKind } from './return-emails.service.js'

export const RETURN_MAIL_KINDS = ['received', 'refunded', 'rejected', 'authorized', 'label_ready'] as const
/** The languages the return texts exist in. */
export const RETURN_MAIL_LOCALES = ['it', 'en'] as const
type Locale = (typeof RETURN_MAIL_LOCALES)[number]

export interface ReturnMailBody {
  kind?: ReturnEmailKind
  locale?: string
  /** Our reason, for `rejected`. */
  reason?: string
  toOverride?: string
}

const languageName = (code: string) => new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code

/** The buyer's language as a two-letter code, or null when Nexus cannot tell. */
export async function buyerLanguage(ret: { channel: string; marketplace: string | null }, order: Parameters<typeof shipToOf>[0] & { marketplace: string | null }): Promise<string | null> {
  const market = normalizeMarketplaceCode(ret.marketplace ?? order.marketplace, '')
  const country = shipToOf(order).countryCode?.toUpperCase() ?? ''
  const rows = await prisma.marketplace.findMany({
    where: { OR: [{ channel: ret.channel, code: market || '-' }, { code: country === 'GB' ? 'UK' : country || '-' }] }, orderBy: { channel: 'asc' }, select: { channel: true, code: true, languages: true, language: true },
  })
  const row = rows.find((r) => r.channel === ret.channel && r.code === market) ?? rows[0]
  return row ? marketLanguages(row.channel, row.code, [row])[0].slice(0, 2).toLowerCase() : null
}

export async function sendReturnMail(id: string, body: ReturnMailBody, who: ReturnWho): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const no = (status: number, code: string, error: string, extra: Record<string, unknown> = {}) => reply.code(status).send({ ok: false, sent: false, code, error, ...extra })
  const kind = body.kind
  if (!kind || !RETURN_MAIL_KINDS.includes(kind)) return no(400, 'BAD_KIND', 'kind must be received | refunded | rejected | authorized | label_ready')
  if (body.locale !== undefined && !(RETURN_MAIL_LOCALES as readonly string[]).includes(body.locale)) return no(400, 'BAD_LOCALE', `The texts exist in Italian and English. ${body.locale} is neither.`)

  const ret = await prisma.return.findUnique({
    where: { id },
    include: {
      refunds: { select: { channelStatus: true } },
      order: { select: { id: true, channel: true, marketplace: true, channelOrderId: true, customerName: true, customerEmail: true, shippingAddress: true, shippingAddressOverride: true } },
    },
  })
  if (!ret) return reply.code(404).send({ error: 'Return not found' })

  const reason = body.reason?.trim() || null
  if (kind === 'rejected' && !reason) return no(400, 'REASON_REQUIRED', 'Write your own reason first. The buyer reads it. Nothing was sent.')
  if (kind === 'refunded' && moneyOf(ret) !== 'paid') return no(409, 'NOT_PAID', 'The refund is not paid yet, so the mail would not be true. Nothing was sent.')
  if (kind === 'label_ready') {
    if (!ret.returnLabelUrl) return no(409, 'NO_LABEL', 'This return has no label yet. Make or attach one first. Nothing was sent.')
    if (labelIsTest(ret)) return no(409, 'TEST_LABEL', 'This is a test label: no carrier takes it. Nothing was sent.')
  }

  const to = body.toOverride?.trim() || ret.order?.customerEmail?.trim()
  // eBay often gives no address; the order then holds a placeholder that reaches nobody.
  if (!to || /\.invalid$/i.test(to)) return no(400, 'NO_EMAIL', 'Nexus has no e-mail address of this buyer. Write to them through the channel, or give an address.')

  const language = body.locale ?? (ret.order ? await buyerLanguage(ret, ret.order) : null)
  if (!language || !(RETURN_MAIL_LOCALES as readonly string[]).includes(language)) {
    return no(409, 'NO_TEXT_IN_LANGUAGE', language
      ? `This buyer's language is ${languageName(language)}, and there is no ${languageName(language)} text yet. Choose Italian or English. Nothing was sent.`
      : 'Nexus does not know this buyer\'s language. Choose Italian or English. Nothing was sent.', { language, languages: RETURN_MAIL_LOCALES })
  }

  const policy = await resolveReturnPolicy({ channel: ret.channel, marketplace: ret.marketplace })
  const result = await sendReturnEmail(kind, {
    to,
    customerName: ret.order?.customerName ?? null,
    rmaNumber: ret.rmaNumber,
    channelOrderId: ret.order ? await readNumberForBuyer(ret.order) : null,
    channel: ret.channel,
    refundCents: ret.refundCents,
    currencyCode: ret.currencyCode,
    reason,
    labelUrl: kind === 'label_ready' ? ret.returnLabelUrl : null,
    refundDeadlineDays: policy.refundDeadlineDays,
    locale: language as Locale,
  })
  const sent = result.ok && !result.dryRun
  if (sent && kind === 'label_ready') await prisma.return.update({ where: { id }, data: { returnLabelEmailedAt: new Date() } })

  void auditLogService.write({
    ...who,
    entityType: 'Return',
    entityId: id,
    action: sent ? `email-${kind}` : 'email-not-sent',
    after: { kind, to, locale: language, provider: result.provider, dryRun: result.dryRun, ok: result.ok, sent },
  })
  if (!result.ok) return reply.code(502).send({ ...result, sent: false, code: 'MAIL_FAILED', error: `The mail was not sent: ${result.error ?? 'the mail service gave no reason'}` })
  return answered({ ...result, sent, locale: language, ...(sent ? {} : { message: 'Not sent: mails to buyers are switched off here (test mode).' }) })
}
