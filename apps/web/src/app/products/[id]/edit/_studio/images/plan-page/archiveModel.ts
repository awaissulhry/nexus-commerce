import { z } from 'zod'

/**
 * Images rebuild P4d — the Amazon ZIP window's words and the preview's shape. The server builds the list
 * (`GET /media/amazon-archive`); this file only checks the answer and says what it means, so the text is tested.
 * Seller Central's names are Amazon's own (checked 2026-09-28 in Amazon's seller-forum announcements; the help pages
 * need a login): "Catalog → Upload images" for the bulk upload, "Country-Specific Upload" in Image Manager for photos
 * one country shows. Since 2026-09-29 an Amazon market may have photos of its own ("Only DE" on the Media page): its
 * country ZIP holds every photo it shows, and it is the only way those photos reach Amazon.
 */

export const archivePreviewSchema = z.object({
  market: z.string(),
  kind: z.enum(['slots', 'safety', 'country']),
  language: z.string().nullable(),
  apiLanguage: z.string(),
  apiMarket: z.string(),
  /** The market has photos of its own (a row changed on "Only <market>"). Optional: an API before 2026-09-29. */
  ownPhotos: z.boolean().optional(),
  /** A country ZIP left empty because the market shows exactly what the API sends. */
  sameAsApi: z.boolean().optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  filename: z.string().min(1),
  issues: z.array(z.string()),
  warnings: z.array(z.string()),
  skipped: z.array(z.string()),
  files: z.array(z.object({ name: z.string(), asin: z.string(), slot: z.string(), skus: z.array(z.string()), assetId: z.string(), photo: z.string() })),
  size: z.object({ bytes: z.number(), exact: z.boolean(), ready: z.number(), photos: z.number(), files: z.number(), limitBytes: z.number(), photoLimitBytes: z.number() }).optional(),
  photos: z.array(z.object({ assetId: z.string(), photo: z.string(), files: z.number(), slots: z.array(z.string()), state: z.enum(['READY', 'WAITING', 'FAILED']), asIs: z.boolean().nullable(), error: z.string().nullable(),
    source: z.object({ bytes: z.number().nullable(), width: z.number().nullable(), height: z.number().nullable() }), bytes: z.number().nullable(), width: z.number().nullable(), height: z.number().nullable() })).optional(),
})
export type ArchivePhoto = NonNullable<z.infer<typeof archivePreviewSchema>['photos']>[number]
export type ArchiveSize = NonNullable<z.infer<typeof archivePreviewSchema>['size']>
export type ArchivePreview = z.infer<typeof archivePreviewSchema>

/** "Germany" for `DE` (Amazon's country list); UK is GB for the browser. */
export function countryName(market: string): string {
  const code = market.toUpperCase() === 'UK' ? 'GB' : market.toUpperCase()
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? market } catch { return market }
}

/** The files by ASIN, in the preview's order, for the list in the window. */
export function filesByAsin(files: ArchivePreview['files']): Array<{ asin: string; skus: string[]; files: ArchivePreview['files'] }> {
  const groups = new Map<string, { asin: string; skus: string[]; files: ArchivePreview['files'] }>()
  for (const file of files) {
    const group = groups.get(file.asin) ?? { asin: file.asin, skus: [], files: [] }
    group.files.push(file)
    for (const sku of file.skus) if (!group.skus.includes(sku)) group.skus.push(sku)
    groups.set(file.asin, group)
  }
  return [...groups.values()]
}

/** What a photo of the ZIP is made for: small enough for every upload, or as big as Amazon takes. */
export type ArchiveProfile = 'SMALL' | 'MAX'

/** "60 MB", "1 GB". `about` in front while not every photo was measured. */
export function zipBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_073_741_824).toFixed(bytes % 1_073_741_824 ? 1 : 0)} GB`
  return bytes >= 1_000_000 ? `${Math.round(bytes / 1_000_000)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`
}
export const aboutBytes = (sizes: readonly ArchiveSize[]) => `${sizes.every(s => s.exact) ? '' : 'about '}${zipBytes(sizes.reduce((n, s) => n + s.bytes, 0))}`

/** The photos that are too big for Amazon: a smaller copy of each goes in, the original stays. */
export const shrunk = (preview: ArchivePreview): ArchivePhoto[] => (preview.photos ?? []).filter(p => p.asIs !== true && (p.source.bytes ?? 0) > (preview.size?.photoLimitBytes ?? 10_485_760))

/** "Black 9 × 6 sizes, Yellow 8 × 6 sizes": how the files come together. `valueOf` = the colour of a SKU. */
export function filesInWords(files: ArchivePreview['files'], valueOf: (sku: string) => string | null, unit: (n: number) => string): string {
  const asins = new Map<string, { value: string; count: number }>()
  for (const f of files) { const known = asins.get(f.asin); asins.set(f.asin, { value: known?.value ?? valueOf(f.skus[0]) ?? '', count: (known?.count ?? 0) + 1 }) }
  const values = [...new Set([...asins.values()].map(a => a.value))]
  if (values.length > 4) return `${asins.size} ASINs, up to ${Math.max(...[...asins.values()].map(a => a.count))} photos each`
  return values.map(value => {
    const mine = [...asins.values()].filter(a => a.value === value), counts = [...new Set(mine.map(a => a.count))].sort((a, b) => b - a)
    return `${value ? `${value} ` : 'The product '}${counts.length === 1 ? counts[0] : `${counts.at(-1)} to ${counts[0]}`} × ${mine.length} ${value ? unit(mine.length) : mine.length === 1 ? 'page' : 'pages'}`
  }).join(', ')
}

/**
 * Where each ZIP goes in Seller Central. A ZIP of one market through the normal upload would change the photos of ALL markets,
 * and the safety labels are always for all of them: two ZIPs, two ways.
 */
export function uploadSteps(kind: 'slots' | 'country', market: string, on: { photos: boolean; safety: boolean }): { steps: string[]; care: string | null } {
  const both = on.photos && on.safety, own = kind === 'country' && on.photos
  const steps = [both ? 'Download both ZIPs. Do not open them.' : 'Download the ZIP. Do not open it.',
    own ? `In Seller Central open Image Manager → Country-Specific Upload → ${countryName(market)}.` : 'In Seller Central open Catalog → Upload images.',
    `Drop ${own && both ? 'the photos ZIP' : both ? 'both ZIPs' : 'the ZIP'} there. Come back and press “Read again” to see it live.`]
  return { steps, care: own ? `Never use the normal upload for the photos of ${countryName(market)}: it changes the photos of all markets.${both ? ' Only the safety ZIP goes there: Catalog → Upload images.' : ''} Amazon does not promise to show them instead of the photos of all markets.` : 'These photos are for every market.' }
}

/** One line for each reason, with the photos it is about: the same sentence never stands there 16 times. */
export function unread(broken: ReadonlyArray<{ name: string; why: string }>, most = 8): string[] {
  const by = new Map<string, string[]>()
  for (const { name, why } of broken) by.set(why, [...(by.get(why) ?? []), name])
  return [...by].map(([why, names]) => `${names.slice(0, most).join(', ')}${names.length > most ? ` and ${names.length - most} more` : ''}: ${why}`)
}
