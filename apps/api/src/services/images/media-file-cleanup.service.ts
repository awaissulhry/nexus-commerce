import prisma from '../../db.js'
import { deleteFromCloudinary } from '../cloudinary.service.js'

/** Product-image rows may share uploaded bytes after a gallery copy. */
export async function cleanUpUnreferencedMedia(file: { publicId: string; url: string; mediaType: string }) {
  const references = await Promise.all([
    // An older crop is only an ADDRESS of these bytes (its row has no public id of its own): deleting them would leave a
    // photo that shows nothing. The public id is part of every such address.
    prisma.productImage.count({ where: { OR: [{ publicId: file.publicId }, { url: file.url }, { url: { contains: file.publicId } }] } }),
    prisma.listingImage.count({ where: { OR: [{ url: file.url }, { url: { contains: file.publicId } }] } }),
    prisma.digitalAsset.count({ where: { storageProvider: 'cloudinary', storageId: file.publicId } }),
  ])
  if (references.some(count => count > 0)) return false
  return deleteFromCloudinary(file.publicId, file.mediaType === 'VIDEO' ? 'video' : file.mediaType === 'IMAGE' ? 'image' : 'raw')
}
