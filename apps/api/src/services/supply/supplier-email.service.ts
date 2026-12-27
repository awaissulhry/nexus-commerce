/**
 * MCP full control 08 S9 — an e-mail to a supplier, moved unchanged out of `POST /api/fulfillment/suppliers/:id/comms/email`
 * (routes/fulfillment.routes.ts), so the page and Claude's `email-supplier` send it the same way: through the shared
 * e-mail transport (a dry run that only logs it unless NEXUS_ENABLE_OUTBOUND_EMAILS=true), then one entry in the
 * supplier's comms log with whether it went out. The route keeps its own checks and default subject; it answers with
 * what this returns, byte for byte as before. `from` is the sender (the business's identity, 07 O3); left out, the
 * transport's own default.
 *
 * One mail for one wish (27 December 2026): the line in the log is written first, under the lock of the supplier, and the same words to
 * the same address within ten minutes are the same press (pressed two times, in two tabs, or once more after no answer). It gets the
 * answer of the first one. A mail whose answer never came goes again with the SAME key: the mail service sends one mail for one key.
 */
import type { SupplierComm } from '@prisma/client'
import prisma from '../../db.js'
import type { SendResult } from '../email/transport.js'

export interface SupplierEmail {
  supplierId: string
  to: string
  subject: string
  text: string
  contactId?: string | null
  /** The order it is about: it stands in that order's messages too. */
  purchaseOrderId?: string | null
  /** The person it is sent as: the comms log names them. */
  byUserId: string | null
  from?: string
}

const AGAIN_MS = 10 * 60_000
/** Longer than the mail service may take: after that a mail that waits is one whose server stopped. */
const WAITING_MS = 3 * 60_000

/** The line of this mail in the log: a new one, or the one of a moment ago. `went`: it is out, or on its way, by another press. */
async function takeMail(input: SupplierEmail, now: Date) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${input.supplierId} FOR UPDATE`
    const last = await tx.supplierComm.findFirst({
      where: { supplierId: input.supplierId, channel: 'EMAIL', direction: 'OUT', kind: null, emailTo: input.to, subject: input.subject, body: input.text, purchaseOrderId: input.purchaseOrderId ?? null, createdAt: { gt: new Date(now.getTime() - AGAIN_MS) }, OR: [{ mailState: { in: ['WAITING', 'SENT'] } }, { mailState: 'FAILED', mailError: 'NO_ANSWER' }] },
      orderBy: { createdAt: 'desc' },
    })
    if (last && (last.mailState === 'SENT' || (last.mailState === 'WAITING' && now.getTime() - last.createdAt.getTime() < WAITING_MS))) return { row: last, went: true }
    if (last) return { row: await tx.supplierComm.update({ where: { id: last.id }, data: { mailState: 'WAITING', mailError: null, createdAt: now } }), went: false }
    return { row: await tx.supplierComm.create({ data: {
      supplierId: input.supplierId, contactId: input.contactId ?? null, channel: 'EMAIL', direction: 'OUT', subject: input.subject, body: input.text, emailTo: input.to, mailState: 'WAITING', byUserId: input.byUserId,
      ...(input.purchaseOrderId ? { purchaseOrderId: input.purchaseOrderId } : {}),
    } }), went: false }
  })
}

export async function sendSupplierEmail(input: SupplierEmail): Promise<{ comm: SupplierComm; delivery: SendResult }> {
  const { row, went } = await takeMail(input, new Date())
  if (went) return { comm: row, delivery: { ok: true, provider: 'resend', dryRun: false } }
  const { sendEmail } = await import('../email/transport.js')
  const html = `<div style="font-family:Inter,-apple-system,sans-serif;font-size:14px;color:#0f172a;white-space:pre-wrap;">${input.text.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] as string))}</div>`
  const result = await sendEmail({ to: input.to, subject: input.subject, html, text: input.text, tag: `supplier-comms:${input.supplierId}`, idempotencyKey: `supplier-mail-${row.id}`, ...(input.from ? { from: input.from } : {}) })
    .catch((error: unknown): SendResult => ({ ok: false, provider: 'resend', dryRun: false, error: error instanceof Error ? error.message : String(error), noAnswer: true }))
  const comm = await prisma.supplierComm.update({
    where: { id: row.id },
    // Sending can be off on this server: then the time line says so, never "sent".
    data: { emailOk: result.ok, mailState: !result.ok ? 'FAILED' : result.dryRun ? 'OFF' : 'SENT', mailError: result.ok ? null : result.noAnswer ? 'NO_ANSWER' : 'REFUSED' },
  })
  return { comm, delivery: result }
}
