/** Listing rows that Nexus made as drafts only to hold a text or a choice: Undo takes them away again when nothing else happened to them. */
import prisma from '../../db.js'

export async function deleteTouchedDrafts(ids: readonly string[]): Promise<number> {
  // Never a listing that a channel knows, that was sent, or that somebody published meanwhile.
  const { count } = await prisma.channelListing.deleteMany({ where: { id: { in: [...ids] }, listingStatus: 'DRAFT', isPublished: false, OR: [{ externalListingId: null }, { externalListingId: '' }], outboundSyncQueue: { none: {} }, translations: { none: {} } } })
  return count
}
