import { LOGO_MAX_BYTES } from '@nexus/factory-domain/branding/rules'

/**
 * A picture for a paper as it is picked: PNG or JPEG as it is; an SVG is drawn once by this browser, as a picture (scripts and
 * outside links in it are dead there), and goes on as a PNG. So no SVG ever reaches the server or the PDF maker.
 */
export type PictureRefusal = 'type' | 'size' | 'unreadable'
export class PictureError extends Error {
  override name = 'PictureError'
  constructor(readonly refusal: PictureRefusal) {
    super(refusal)
  }
}

export const PICTURE_ACCEPT = '.png,.jpg,.jpeg,.svg'
/** An SVG is drawn this many points of the screen on its long side: sharp on paper at any size a look allows. */
const DRAWN = 1600

const isSvg = (file: { readonly type: string; readonly name: string }): boolean => file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)

/** The proportions an SVG names: its view box, else its width and height; square when it names none. */
export function svgProportions(source: string): { readonly width: number; readonly height: number } {
  const root = /<svg\b[^>]*>/i.exec(source)?.[0] ?? ''
  const box = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(root)
  const own = [/\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(root)?.[1], /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(root)?.[1]]
  const [width, height] = box ? [Number(box[1]), Number(box[2])] : [Number(own[0]), Number(own[1])]
  return width > 0 && height > 0 ? { width, height } : { width: 1, height: 1 }
}

/** The size an SVG is drawn at. */
export function drawnSize(proportions: { readonly width: number; readonly height: number }): { readonly width: number; readonly height: number } {
  const scale = DRAWN / Math.max(proportions.width, proportions.height)
  return { width: Math.max(1, Math.round(proportions.width * scale)), height: Math.max(1, Math.round(proportions.height * scale)) }
}

async function drawnAsPng(file: File): Promise<File> {
  const source = await file.text()
  const { width, height } = drawnSize(svgProportions(source))
  // The size is written into the root, so every browser draws it as big as the canvas.
  const sized = source.replace(/<svg\b([^>]*)>/i, (_whole, attributes: string) => `<svg${attributes.replace(/\s(width|height)\s*=\s*(".*?"|'.*?')/gi, '')} width="${width}" height="${height}">`)
  const address = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new PictureError('unreadable'))
      image.src = address
    })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new PictureError('unreadable')
    context.drawImage(image, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new PictureError('unreadable')
    return new File([blob], file.name.replace(/\.svg$/i, '') + '.png', { type: 'image/png' })
  } finally {
    URL.revokeObjectURL(address)
  }
}

/** The file to upload for a picked one; throws PictureError for one no paper can show. */
export async function pictureFor(file: File): Promise<File> {
  const picture = isSvg(file) ? await drawnAsPng(file).catch((error: unknown) => Promise.reject(error instanceof PictureError ? error : new PictureError('unreadable'))) : file
  if (picture.type !== 'image/png' && picture.type !== 'image/jpeg') throw new PictureError('type')
  if (picture.size > LOGO_MAX_BYTES) throw new PictureError('size')
  return picture
}

/** The picture as this browser holds it, to show before the server has it. */
export function dataUrlOf(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new PictureError('unreadable'))
    reader.readAsDataURL(file)
  })
}
