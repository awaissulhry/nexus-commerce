import prisma from '../../db.js'
import { visitActiveWorkspaces } from '../../lib/workspace-sweep.js'

/**
 * Cloudinary says that a file was deleted there. One Cloudinary account serves every business and its message names none, so the
 * photo is marked in each business that has it. The mark is added: what Nexus knows about the photo (its size, its source) stays.
 */
export async function markPhotoGone(publicId: string, requestId: string | null): Promise<void> {
  const mark = { cloudinaryDeletedAt: new Date().toISOString(), cloudinaryDeletedRequestId: requestId }
  await visitActiveWorkspaces(async () => {
    const assets = await prisma.digitalAsset.findMany({ where: { storageProvider: 'cloudinary', storageId: publicId }, select: { id: true, metadata: true } })
    for (const asset of assets) await prisma.digitalAsset.update({ where: { id: asset.id }, data: { metadata: { ...(asset.metadata as object | null), ...mark } } })
  })
}
