/**
 * The photos on the report of a delivery's problems (inbound-discrepancy-pdf.service.ts): a few for each problem, made small for a mail
 * by the same reader as the print sheets (products-tabs/sheet-pdf.ts photoFor: only public addresses, 8 seconds, turned the right way).
 * A photo that does not come is null: the paper says so and stands without it.
 */
import { photoFor } from '../products-tabs/sheet-pdf.js'

export const PHOTOS_EACH = 4
/** The whole paper carries at most this many, so that it still fits into a mail. */
export const PHOTOS_IN_ALL = 24
export interface ReportPhotos { photos: Array<Buffer | null>; more: number }

export async function reportPhotos(problems: ReadonlyArray<readonly string[]>, load: (url: string) => Promise<Buffer | null> = photoFor): Promise<ReportPhotos[]> {
  let room = PHOTOS_IN_ALL
  const picked = problems.map((urls) => {
    const own = [...new Set(urls.map((u) => u.trim()).filter(Boolean))], n = Math.min(own.length, PHOTOS_EACH, room)
    room -= n
    return { urls: own.slice(0, n), more: own.length - n }
  })
  const wanted = [...new Set(picked.flatMap((p) => p.urls))], came = new Map<string, Buffer | null>()
  for (let i = 0; i < wanted.length; i += 6) await Promise.all(wanted.slice(i, i + 6).map(async (url) => { came.set(url, await load(url).catch(() => null)) }))
  return picked.map((p) => ({ photos: p.urls.map((url) => came.get(url) ?? null), more: p.more }))
}
