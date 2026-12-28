/**
 * Content 2026-12-24 — drafts of the old A+ and Brand Story pages in Amazon's own modules. The old pages had module kinds of
 * their own ("faq", "brand_header"); Amazon has 15 standard, 19 premium and 5 Brand Story kinds. Every text is kept; what
 * Amazon has no place for (a video by address, a 7th product to compare) is said in `lost`, never dropped in silence. Pure.
 */
import { isAplusModuleType, type AplusModuleType } from './aplus-modules.js'

export interface DraftModule { type: string; payload: Record<string, unknown> }
export interface TranslatedModules { modules: DraftModule[]; /** What could not come along, in words. */ lost: string[] }

type Old = Record<string, unknown>
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const list = (value: unknown): Old[] => (Array.isArray(value) ? value.map(v => (v && typeof v === 'object' ? (v as Old) : { headline: text(v) })) : [])
const line = (value: unknown) => (text(value) ? { value: text(value) } : undefined)
const lines = (...values: unknown[]) => { const all = values.map(text).filter(Boolean); return all.length ? { textList: all.map(value => ({ value })) } : undefined }
const bullets = (values: string[]) => ({ textList: values.slice(0, 8).map((value, i) => ({ position: i + 1, text: { value } })) })
/** Without the keys that hold nothing: Amazon refuses an empty text. */
const clean = <T extends Old>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null)) as T

function pictureOf(value: unknown, alt: unknown, lost: string[]): Old | undefined {
  const source = text(value)
  if (!source) return undefined
  if (/^https:\/\//.test(source)) return { url: source, altText: text(alt) }
  if (/^(da|pi)_[A-Za-z0-9_-]+$/.test(source)) return { assetId: source, altText: text(alt) }
  lost.push(`The picture "${source.slice(0, 60)}" is not in the library any more. Choose it again.`)
  return undefined
}

/** One old module as Amazon's module (or several, or none). */
function translate(type: string, p: Old, lost: string[]): DraftModule[] {
  const picture = (key: string) => pictureOf(p[key], p.alt ?? p.headline, lost)
  const block = (item: Old) => clean({ image: pictureOf(item.assetId ?? item.url, item.alt ?? item.headline, lost), headline: line(item.headline), body: lines(item.body) })
  const of = (kind: AplusModuleType, payload: Old): DraftModule[] => [{ type: kind, payload: clean(payload) }]
  const blocks = (items: Old[]) => of('STANDARD_MULTIPLE_IMAGE_TEXT', { blocks: items.map(item => ({ block: block(item) })) })
  const answers = () => of('STANDARD_TEXT', { headline: line(p.headline), body: lines(...list(p.items).flatMap(item => [item.question, item.answer])) ?? { textList: [] } })
  const compare = () => {
    const asins = (Array.isArray(p.asins) ? p.asins : []).map(text).filter(Boolean), rows = (Array.isArray(p.attributes) ? p.attributes : []).map(text).filter(Boolean)
    if (asins.length > 6) lost.push(`Amazon compares 6 products at most: ${asins.slice(6).join(', ')} did not fit.`)
    if (rows.length > 10) lost.push(`Amazon takes 10 lines at most: ${rows.slice(10).join(', ')} did not fit.`)
    return of('STANDARD_COMPARISON_TABLE', { productColumns: asins.slice(0, 6).map((asin, i) => ({ position: i + 1, asin, highlight: i === 0, metrics: [] })), metricRowLabels: rows.slice(0, 10).map((value, i) => ({ position: i + 1, value })) })
  }
  switch (type) {
    case 'image_header_with_text': return of('STANDARD_HEADER_IMAGE_TEXT', { headline: line(p.headline), block: clean({ image: picture('imageAssetId'), body: lines(p.subhead) }) })
    case 'standard_image_text': return of('STANDARD_SINGLE_SIDE_IMAGE', { imagePositionType: 'LEFT', block: clean({ image: picture('imageAssetId'), headline: line(p.headline), body: lines(p.body) }) })
    case 'single_image_sidebar': return of('STANDARD_SINGLE_IMAGE_HIGHLIGHTS', { image: picture('imageAssetId'), bulletedListBlock: clean({ headline: line(p.sidebarHeadline), block: bullets((Array.isArray(p.sidebarItems) ? p.sidebarItems : []).map(text).filter(Boolean)) }) })
    case 'multiple_image_text_panels': case 'image_gallery_4': {
      const items = list(p.panels ?? p.images)
      if (items.length > 4) return blocks(items)
      return of(items.length > 3 ? 'STANDARD_FOUR_IMAGE_TEXT' : 'STANDARD_THREE_IMAGE_TEXT', { headline: line(p.headline), ...Object.fromEntries(items.map((item, i) => [`block${i + 1}`, block(item)])) })
    }
    case 'bulleted_list_with_images': return blocks(list(p.items))
    case 'premium_dynamic_carousel': return blocks(list(p.slides))
    case 'premium_brand_story': return blocks(list(p.sections))
    case 'comparison_chart_3col': case 'comparison_chart_4col': case 'premium_comparison_chart_8col': return compare()
    case 'faq': case 'premium_qa': return answers()
    case 'premium_image_text_image': return of('STANDARD_IMAGE_SIDEBAR', { imageCaptionBlock: clean({ image: picture('leftAssetId') }), sidebarImageTextBlock: clean({ image: picture('rightAssetId') }), descriptionTextBlock: clean({ body: lines(p.body) }) })
    case 'premium_image_hotspots': return of('STANDARD_SINGLE_IMAGE_HIGHLIGHTS', { image: picture('imageAssetId'), bulletedListBlock: { block: bullets((Array.isArray(p.hotspots) ? p.hotspots : []).map(text).filter(Boolean)) } })
    case 'premium_text_overlay': return of('STANDARD_IMAGE_TEXT_OVERLAY', { overlayColorType: 'DARK', block: clean({ image: picture('imageAssetId'), headline: line(p.headline), body: lines(p.body) }) })
    case 'premium_video': {
      lost.push('A video goes into A+ content only in Seller Central. The title was kept as a text.')
      return text(p.headline) ? of('STANDARD_TEXT', { body: lines(p.headline) }) : []
    }
    case 'brand_header': return of('BRAND_STORY_ABOUT', { logoImage: pictureOf(p.logoAssetId, p.headline, lost), title: line(p.headline), slogan: lines(p.description) })
    case 'story_focus': return of('BRAND_STORY_MEDIA_ASSET', { image: picture('imageAssetId'), title: line(p.headline), description: lines(p.body ?? p.description) })
    case 'featured_asins': return of('BRAND_STORY_FOUR_ASIN', { title: line(p.description), asinImages: (Array.isArray(p.asins) ? p.asins : []).map(text).filter(Boolean).slice(0, 4).map(value => ({ asinImage: { productAsin: { value } } })) })
    case 'image_carousel': return list(p.images ?? p.slides).flatMap(item => of('BRAND_STORY_MEDIA_ASSET', { image: pictureOf(item.assetId ?? item.url, item.alt ?? item.headline, lost), title: line(item.headline), description: lines(item.body) }))
    default: {
      lost.push(`Amazon has no place for the old module "${type}". Its texts: ${JSON.stringify(p).slice(0, 300)}`)
      return []
    }
  }
}

/** Modules as the editor and Amazon take them: a module of Amazon's stays as it is, an old one is translated. */
export function inAmazonModules(rows: ReadonlyArray<{ type: string; payload: unknown }>): TranslatedModules {
  const lost: string[] = []
  const modules = rows.flatMap((row): DraftModule[] => {
    const payload = (row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload) ? row.payload : {}) as Old
    return isAplusModuleType(row.type) ? [{ type: row.type, payload }] : translate(row.type, payload, lost)
  })
  return { modules, lost }
}
export const hasOldModules = (rows: ReadonlyArray<{ type: string }>) => rows.some(row => !isAplusModuleType(row.type))
