/**
 * Content 2026-12-24 — A+ content in plain words: the name of each module kind, and of a place inside a module. Pure.
 */
import { aplusParts, type AplusModuleType } from './aplus-modules.js'

export const KIND_NAMES: Readonly<Record<AplusModuleType, string>> = {
  STANDARD_IMAGE_TEXT_OVERLAY: 'Big picture with text box', STANDARD_HEADER_IMAGE_TEXT: 'Big picture with text', STANDARD_SINGLE_SIDE_IMAGE: 'Picture left or right, text',
  STANDARD_THREE_IMAGE_TEXT: 'Three pictures with text', STANDARD_FOUR_IMAGE_TEXT: 'Four pictures', STANDARD_FOUR_IMAGE_TEXT_QUADRANT: 'Four pictures, two by two',
  STANDARD_SINGLE_IMAGE_HIGHLIGHTS: 'Picture with points', STANDARD_SINGLE_IMAGE_SPECS_DETAIL: 'Picture with details', STANDARD_IMAGE_SIDEBAR: 'Picture with side column',
  STANDARD_MULTIPLE_IMAGE_TEXT: 'Pictures to click through', STANDARD_COMPARISON_TABLE: 'Compare table', STANDARD_TECH_SPECS: 'Technical details',
  STANDARD_TEXT: 'Only text', STANDARD_PRODUCT_DESCRIPTION: 'Product description', STANDARD_COMPANY_LOGO: 'Brand logo',
  PREMIUM_IMAGE_TEXT: 'Picture beside text', PREMIUM_TEXT: 'Only text', PREMIUM_FULL_BACKGROUND_TEXT: 'Full-width picture with text box', PREMIUM_FULL_BACKGROUND_IMAGE: 'Full-width picture',
  PREMIUM_FOUR_COLUMN_IMAGES: 'Three or four pictures', PREMIUM_DUAL_IMAGE_TEXT: 'Two pictures with text', PREMIUM_IMAGE_CAROUSEL: 'Pictures that slide', PREMIUM_NAVIGATION_CAROUSEL: 'Pictures with tabs',
  PREMIUM_REGIMEN_CAROUSEL: 'Steps with tabs', PREMIUM_THREE_COLUMN_COMPARISON: 'Compare three products', PREMIUM_COMPARISON_CAROUSEL: 'Compare table, large', PREMIUM_COMPARISON_SCROLLER: 'Compare table that slides',
  PREMIUM_HOTSPOT_IMAGE: 'Picture with markers', PREMIUM_HOTSPOT_IMAGE_TEXT: 'Text and picture with markers', PREMIUM_FAQ: 'Questions and answers', PREMIUM_TECH_SPECS: 'Technical details',
  PREMIUM_VIDEO_TEXT: 'Video beside text', PREMIUM_HERO_VIDEO: 'Full-width video', PREMIUM_VIDEO_IMAGE_CAROUSEL: 'Videos and pictures that slide',
  BRAND_STORY_IMAGE_WITH_LOGO: 'Background picture', BRAND_STORY_FOUR_ASIN: 'Four products', BRAND_STORY_MEDIA_ASSET: 'Picture card', BRAND_STORY_ABOUT: 'About the brand', BRAND_STORY_QUESTIONS: 'Three questions',
}
export const kindName = (type: string): string => (KIND_NAMES as Record<string, string>)[type] ?? type.toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

const shorten = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

/** What a person calls this module: its own title, else its first text, else the name of its kind. */
export function moduleName(type: string, payload: unknown): string {
  const texts = aplusParts(type, payload).filter(part => part.kind === 'text' && part.value.trim())
  const title = texts.find(part => /(^|\.)(headline|title|navText)(\.|$)/.test(part.path)) ?? texts[0]
  return title && title.kind === 'text' ? shorten(title.value.trim(), 40) : kindName(type)
}

/** "picture 2": which picture of the module stands at `path`; '' when it has only one. */
export function pictureWords(type: string, payload: unknown, path: string): string {
  const pictures = aplusParts(type, payload).filter(part => part.kind === 'image')
  const at = pictures.findIndex(part => part.path === path)
  return pictures.length > 1 && at >= 0 ? `picture ${at + 1}` : 'the picture'
}
