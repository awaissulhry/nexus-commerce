/**
 * A photo of an iPhone may be a HEIC. Our own machine cannot open one, so it cannot be made ready for a supplier (its place and its camera
 * taken out). The browser that shows one can write it again as a JPEG; one that cannot leaves it as it is, and the window says that it stays.
 */
type Picked = Pick<File, 'type' | 'name'>
export const isHeic = (photo: Picked): boolean => /^image\/hei[cf]/i.test(photo.type) || /\.hei[cf]$/i.test(photo.name)
/** How many of them cannot go to a supplier. */
export const cannotGo = (photos: readonly Picked[]): number => photos.filter(isHeic).length

const SIDE = 2400

/** Each HEIC as a JPEG where this browser can; every other photo, and one that does not open, as it was. */
export async function asJpegs(photos: readonly File[]): Promise<readonly File[]> {
  return Promise.all(photos.map((photo) => (isHeic(photo) ? asJpeg(photo).catch(() => photo) : photo)))
}

async function asJpeg(photo: File): Promise<File> {
  const picture = await createImageBitmap(photo)
  const scale = Math.min(1, SIDE / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(picture.width * scale)
  canvas.height = Math.round(picture.height * scale)
  const pen = canvas.getContext('2d')
  if (!pen) return photo
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  const body = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9))
  return body ? new File([body], photo.name.replace(/\.hei[cf]$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: photo.lastModified }) : photo
}
