/**
 * Content 2026-12-24 — starting a document: from a ready pattern, from a pattern a person kept, or from the same document in
 * another country, with the texts translated. A translation is a proposal: it goes to the page, a person reads it, and only what
 * they keep is saved, as a draft. Nothing here reaches Amazon.
 */
import prisma from '../../db.js'
import { translateTexts } from '../content/content-ai.js'
import { amazonFamilies, languageOf } from './aplus-facts.js'
import { aplusParts, emptyPayload, type AplusModuleType } from './aplus-modules.js'
import type { DraftModule } from './aplus-old-modules.js'
import { asinsOf, createDraft, draftOf, findDoc, groupOf, listPatterns, localeOf, refuse, saveDraft, saveEnglish, saveVersion, type DocKind, type DocRow } from './aplus-store.service.js'

const READY: Record<DocKind, Array<{ id: string; name: string; words: string; types: AplusModuleType[] }>> = {
  APLUS: [
    { id: 'jacket', name: 'Jacket', words: 'Big picture, three reasons, compare table, questions', types: ['STANDARD_HEADER_IMAGE_TEXT', 'STANDARD_THREE_IMAGE_TEXT', 'STANDARD_COMPARISON_TABLE', 'STANDARD_TEXT'] },
    { id: 'helmet', name: 'Helmet', words: 'Big picture, four details, compare table, questions', types: ['STANDARD_HEADER_IMAGE_TEXT', 'STANDARD_FOUR_IMAGE_TEXT', 'STANDARD_COMPARISON_TABLE', 'STANDARD_TEXT'] },
    { id: 'gloves', name: 'Gloves', words: 'Big picture, three reasons, pictures to click, questions', types: ['STANDARD_HEADER_IMAGE_TEXT', 'STANDARD_THREE_IMAGE_TEXT', 'STANDARD_MULTIPLE_IMAGE_TEXT', 'STANDARD_TEXT'] },
    { id: 'trousers', name: 'Trousers', words: 'Big picture, picture with points, three reasons, questions', types: ['STANDARD_HEADER_IMAGE_TEXT', 'STANDARD_SINGLE_IMAGE_HIGHLIGHTS', 'STANDARD_THREE_IMAGE_TEXT', 'STANDARD_TEXT'] },
    { id: 'simple', name: 'Simple', words: 'Big picture, picture beside text, text', types: ['STANDARD_HEADER_IMAGE_TEXT', 'STANDARD_SINGLE_SIDE_IMAGE', 'STANDARD_TEXT'] },
  ],
  BRAND_STORY: [
    { id: 'story', name: 'Brand Story', words: 'Background, about the brand, a picture, four products, questions', types: ['BRAND_STORY_IMAGE_WITH_LOGO', 'BRAND_STORY_ABOUT', 'BRAND_STORY_MEDIA_ASSET', 'BRAND_STORY_FOUR_ASIN', 'BRAND_STORY_QUESTIONS'] },
  ],
}
export async function patterns(kind: DocKind) {
  return { ready: READY[kind].map(({ id, name, words, types }) => ({ id, name, words, types })), kept: (await listPatterns(kind)).map(p => ({ id: p.id, name: p.name, types: p.modules.map(m => m.type) })) }
}

export interface MakeInput { kind: DocKind; name?: string; brand?: string | null; market: string; productId?: string; asins?: string[]; pattern?: string; copyOf?: string }
/** A new document: for a product or empty, from a pattern or from another document of this country. */
export async function makeDoc(input: MakeInput, actorId: string | null): Promise<DocRow> {
  const family = input.productId ? (await amazonFamilies([input.market], { ids: [input.productId] }))[0] : undefined
  if (input.productId && !family) refuse('This product has no ASIN in this country, so it cannot show A+ content here.', 422)
  let modules: DraftModule[] = []
  if (input.copyOf) {
    const source = await findDoc(input.copyOf), group = groupOf(source)
    const here = await prisma.aPlusContent.findFirst({ where: { marketplace: input.market, removedAt: null, isPattern: false, OR: [{ id: group }, { masterContentId: group }] }, select: { id: true } })
    modules = draftOf(here ? await findDoc(here.id) : source)
  } else if (input.pattern) {
    const ready = READY[input.kind].find(p => p.id === input.pattern)
    modules = ready ? ready.types.map(type => ({ type, payload: emptyPayload(type) })) : (await listPatterns(input.kind)).find(p => p.id === input.pattern)?.modules ?? refuse('This pattern is not here any more. Reload the page.', 404)
  }
  // A Brand Story stands on every product of its brand: that is where it starts (a person can take products off).
  const every = input.kind === 'BRAND_STORY' && !input.asins && !family && input.brand ? (await amazonFamilies([input.market])).filter(f => f.brand === input.brand).flatMap(f => f.asins[input.market] ?? []) : null
  return createDraft({ kind: input.kind, name: input.name?.trim() || family?.name || (input.kind === 'BRAND_STORY' ? `${input.brand ?? 'Brand'} story` : 'New A+ content'), brand: input.brand ?? family?.brand ?? null, market: input.market, modules, asins: input.asins ?? family?.asins[input.market] ?? every ?? [] }, actorId)
}

// ── To another country ──────────────────────────────────────────────────────────────────────────────

export interface CopyText { module: number; path: string; kind: 'text' | 'alt'; max: number; from: string; text: string; english: string }
/** Every text of a document that a buyer reads or hears, with its place. */
export const textsOf = (modules: readonly DraftModule[]): Array<Omit<CopyText, 'text' | 'english'>> => modules.flatMap((m, module) => aplusParts(m.type, m.payload).flatMap((part): Array<Omit<CopyText, 'text' | 'english'>> =>
  part.kind === 'text' && part.value.trim() ? [{ module, path: part.path, kind: 'text', max: part.max, from: part.value }]
    : part.kind === 'image' && String(part.value.altText ?? '').trim() ? [{ module, path: `${part.path}.altText`, kind: 'alt', max: 100, from: String(part.value.altText) }] : []))

/** Puts a text at its path (`block1.body.textList[0].value`); a path that is not there changes nothing. */
export function putText(modules: DraftModule[], module: number, path: string, text: string): void {
  const steps = [...path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)].map(m => (m[2] !== undefined ? Number(m[2]) : m[1])), last = steps.pop()
  let node: any = modules[module]?.payload
  for (const step of steps) node = node?.[step]
  if (node && typeof node === 'object' && last !== undefined && typeof node[last] === 'string') node[last] = text
}

/** The texts of a document in another country's language: a proposal for the page. Nothing is saved. */
export async function proposeTranslation(id: string, market: string): Promise<{ from: string; to: string; market: string; texts: CopyText[] }> {
  const row = await findDoc(id), from = languageOf(row.locale), to = languageOf(await localeOf(market)), texts = textsOf(draftOf(row))
  if (from === to) return { from, to, market, texts: texts.map(t => ({ ...t, text: t.from, english: '' })) }
  const done = await translateTexts(texts.map(t => ({ text: t.from, max: t.max })), { from, to, brand: row.brand, entity: { type: 'APlusContent', id }, english: to !== 'en' })
  return { from, to, market, texts: texts.map((t, i) => ({ ...t, ...done[i] })) }
}

export interface KeepCopy { market: string; /** The texts a person read and kept; none = the texts of the source as they are. */ texts?: Array<{ module: number; path: string; text: string; english?: string }>; /** The draft that is there already gets them (its old state is kept as a version). */ into?: { id: string; revision: number } }
/** "Keep as draft": the document in another country, with the same products there. */
export async function keepCopy(id: string, input: KeepCopy, actorId: string | null): Promise<DocRow> {
  const source = await findDoc(id), modules = structuredClone(draftOf(source))
  for (const t of input.texts ?? []) putText(modules, t.module, t.path, t.text.trim())
  const english = Object.fromEntries((input.texts ?? []).filter(t => t.english && t.text.trim()).map(t => [t.text.trim(), t.english!]))
  if (input.into) {
    const there = await findDoc(input.into.id)
    if (groupOf(there) !== groupOf(source)) refuse('These two documents do not belong together. Reload the page.')
    await saveVersion(there.id, 'pre_rollback', actorId)
    const saved = await saveDraft(there.id, { revision: input.into.revision, modules }, actorId)
    if (Object.keys(english).length) await saveEnglish(there.id, english)
    return saved
  }
  const families = await amazonFamilies([source.marketplace, input.market], { asins: asinsOf(source) }), ids = families.map(f => f.id)
  const there = ids.length ? await amazonFamilies([source.marketplace, input.market], { ids }) : []
  // The same sizes and colours: the ASINs that show it here, where they are on sale there too; else every ASIN of these products there.
  const mine = new Set(asinsOf(source)), all = there.flatMap(f => f.asins[input.market] ?? []), same = all.filter(a => mine.has(a))
  return createDraft({ kind: source.kind as DocKind, name: source.name, brand: source.brand, market: input.market, modules, asins: same.length ? same : all, masterContentId: groupOf(source), accountId: source.accountId, ...(Object.keys(english).length ? { english } : {}) }, actorId)
}
