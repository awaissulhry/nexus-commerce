/** A Shopify refund message about a refund that Nexus sent itself: it is that refund, not a second one (routes/shopify-webhooks.ts). */
import prisma from '../../db.js'

/** What a Shopify refund message says was paid back in all (its successful refund transactions), in cents. */
export function refundedInAll(refund: any): number | null {
  const paid = (Array.isArray(refund.transactions) ? refund.transactions : []).filter((t: any) => t.kind === 'refund' && t.status === 'success');
  const cents = paid.reduce((sum: number, t: any) => sum + Math.round(Math.abs(Number(t.amount)) * 100), 0);
  return Number.isFinite(cents) && cents > 0 ? cents : null;
}

/** The return whose refund, sent by Nexus, this message is about; null when somebody refunded in Shopify. */
export async function ownShopifyRefund(refundId: string, channelOrderId: string | null, refund: any): Promise<string | null> {
  const known = await prisma.refund.findFirst({ where: { channel: 'SHOPIFY', channelRefundId: { in: [refundId, `gid://shopify/Refund/${refundId}`] } }, select: { returnId: true } });
  if (known) return known.returnId;
  const amountCents = refundedInAll(refund);
  if (!channelOrderId || !amountCents) return null;
  const waiting = await prisma.refund.findFirst({
    where: { channel: 'SHOPIFY', channelStatus: { in: ['PENDING', 'UNKNOWN'] }, amountCents, createdAt: { gte: new Date(Date.now() - 86_400_000) }, return: { order: { channel: 'SHOPIFY', channelOrderId } } },
    orderBy: { createdAt: 'desc' }, select: { id: true, returnId: true, channelStatus: true },
  });
  if (!waiting) return null;
  // PENDING: its own answer is on the way and writes it.
  if (waiting.channelStatus === 'UNKNOWN') {
    const { confirmFoundRefund } = await import('./settle-refund.service.js');
    await confirmFoundRefund(waiting.returnId, waiting.id, { how: 'SHOPIFY', at: refund.created_at ? new Date(refund.created_at) : new Date(), amountCents, channelRefundId: `gid://shopify/Refund/${refundId}` });
  }
  return waiting.returnId;
}
