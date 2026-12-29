/**
 * Content 2026-12-24 — what must be repaired before a document can go to Amazon, and what is fine: the panel "Checks" of the
 * editor and "Repair first" of the send window. It rests on Amazon's own rules (aplus-modules.ts), the brand kit's words to
 * avoid, and the few claims Amazon refuses in every A+ (a price, a link, "best seller"). Amazon's own check runs at the send
 * and stays the last word. Pure.
 */
import { glossaryHits, type GlossaryRow } from '../ai/terminology.service.js'
import { aplusParts, checkAplusDocument, emptyPayload, payloadKeyOf, withoutEmpty, type AplusModuleType, type CheckedAplusDocument } from './aplus-modules.js'
import { kindName, moduleName, pictureWords } from './aplus-words.js'
import type { DraftModule } from './aplus-old-modules.js'

export interface PictureFacts { url: string | null; width: number | null; height: number | null; alt?: Record<string, string> }
export interface AplusCheck {
  id: string
  /** `bad` stops the send. `note` does not. `ok` is good news. */
  tone: 'bad' | 'note' | 'ok'
  title: string
  words: string
  /** 0-based; null = the whole document. */
  module: number | null
  path: string | null
  fix?: { kind: 'alt' } | { kind: 'word'; from: string; to: string } | { kind: 'products' }
}
export interface AvoidRow extends GlossaryRow { kind?: string; english?: string | null }
export interface CheckInput {
  name: string; kind: string; locale: string
  modules: readonly DraftModule[]
  asins: readonly string[]
  pictures: ReadonlyMap<string, PictureFacts>
  avoid: readonly AvoidRow[]
}

const PLACE: Array<[RegExp, string]> = [
  [/altText/, 'alt text'], [/(image|logo|picture)$/i, 'picture'], [/headline|title|navText/i, 'title'], [/caption/i, 'line under the picture'], [/bullet|descriptionListBlock|sidebarListBlock|specificationListBlock/i, 'points'],
  [/metricRowLabels/, 'lines of the table'], [/metrics|comparisonFields|metricValue/i, 'cell of the table'], [/productColumns|comparisonProducts/, 'products of the table'], [/techSpecs|specificationList/i, 'details'], [/question/i, 'question'], [/answer/i, 'answer'], [/asin/i, 'product'], [/video/i, 'video'],
]
/** A field's path as a person says it: "title", "text", "alt text". */
export const placeWords = (path: string | null): string => {
  if (!path) return ''
  const last = path.replace(/\[\d+\]/g, '').replace(/\.(value|textList)/g, '')
  return PLACE.find(([test]) => test.test(last.split('.').slice(-1)[0]))?.[1] ?? PLACE.find(([test]) => test.test(last))?.[1] ?? 'text'
}

const PRICE = /(?:[€£$]\s?\d)|(?:\d(?:[.,]\d{1,2})?\s?(?:€|£|\$|EUR|GBP|USD|euro)(?![\p{L}]))/iu
const LINK = /(?:https?:\/\/|www\.)\S+|(?<![\p{L}\d@])[\p{L}\d-]{2,}\.(?:com|it|de|fr|es|eu|net|org|shop|co\.uk)(?![\p{L}\d])/iu
const CLAIM = /(?<![\p{L}\d])(?:best[\s-]?sell(?:er|ing)|bestseller|meistverkauft\w*|pi[uù] vendut[oaie]|plus vendue?s?|m[aá]s vendid[oa]s?|free shipping|spedizione gratuita|kostenlose[rn]? versand|livraison gratuite|env[ií]o gratis|n[°º.]\s?1|#1|money[\s-]back|soddisfatti o rimborsati)(?![\p{L}\d])/iu

/** The document as Amazon takes it: every module cleaned, under its payload key. */
export const amazonModules = (modules: readonly DraftModule[]) =>
  modules.map(m => ({ contentModuleType: m.type, [payloadKeyOf(m.type as AplusModuleType)]: withoutEmpty(m.type, m.payload) }))
export const checkDraft = (input: Pick<CheckInput, 'name' | 'kind' | 'locale' | 'modules'>): { ok: true; doc: CheckedAplusDocument } | { ok: false; problems: string[] } =>
  checkAplusDocument({ name: input.name, contentType: input.kind === 'BRAND_STORY' ? 'BrandStory' : 'EBC', locale: input.locale, modules: amazonModules(input.modules) })

const PROBLEM = /^Module (\d+)(?: \([A-Z_]+\))?(?: ([^:\s]+))?: ([\s\S]*)$/
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function aplusChecks(input: CheckInput): AplusCheck[] {
  const { modules } = input, checks: AplusCheck[] = []
  const nameOf = (i: number) => modules[i] ? moduleName(modules[i].type, modules[i].payload) : `Module ${i + 1}`
  const add = (check: AplusCheck) => checks.push(check)

  // ── Pictures: the words for people who do not see them, and their size ──
  const pictures = modules.flatMap((m, module) => aplusParts(m.type, m.payload).flatMap(part => part.kind === 'image' ? [{ ...part, module, type: m.type, payload: m.payload }] : []))
  const chosen = pictures.filter(p => ['assetId', 'url', 'uploadDestinationId'].some(key => typeof p.value[key] === 'string' && p.value[key]))
  const silent = chosen.filter(x => !String(x.value.altText ?? '').trim())
  for (const p of silent) add({ id: `alt:${p.module}:${p.path}`, tone: 'bad', title: silent.length === 1 ? '1 picture has no alt text' : `${upper(pictureWords(p.type, p.payload, p.path))} has no alt text`, module: p.module, path: p.path, fix: { kind: 'alt' },
    words: `${nameOf(p.module)}, ${pictureWords(p.type, p.payload, p.path)}. Amazon refuses it without the text.` })
  let measured = 0, small = 0
  for (const p of chosen) {
    const facts = typeof p.value.assetId === 'string' ? input.pictures.get(p.value.assetId) : undefined
    if (p.value.uploadDestinationId) { measured++; continue }
    if (typeof p.value.assetId === 'string' && !facts) { small++; add({ id: `gone:${p.module}:${p.path}`, tone: 'bad', title: 'A picture is not in the library any more', words: `${nameOf(p.module)}, ${pictureWords(p.type, p.payload, p.path)}. Choose another one.`, module: p.module, path: p.path }); continue }
    if (!facts?.width || !facts.height) continue
    measured++
    if (facts.width >= p.slot.minWidth && facts.height >= p.slot.minHeight) continue
    small++
    add({ id: `size:${p.module}:${p.path}`, tone: 'bad', title: 'A picture is too small', words: `${nameOf(p.module)}, ${pictureWords(p.type, p.payload, p.path)}: ${facts.width} × ${facts.height} px. Amazon needs ${p.slot.minWidth} × ${p.slot.minHeight}.`, module: p.module, path: p.path })
  }

  // ── Words ──
  const texts = modules.flatMap((m, module) => aplusParts(m.type, m.payload).flatMap(part => part.kind === 'text' ? [{ ...part, module }] : part.kind === 'image' ? [{ kind: 'text' as const, path: `${part.path}.altText`, value: String(part.value.altText ?? ''), max: 100, module }] : []))
  let claims = 0
  for (const t of texts) {
    for (const hit of glossaryHits(t.value, input.avoid)) {
      const row = input.avoid.find(r => r.avoid.includes(hit.avoid)), english = row?.kind === 'AVOID' ? row.english : null
      add({ id: `word:${t.module}:${t.path}:${hit.avoid}`, tone: 'bad', title: `“${hit.avoid}”${english ? ` (${english})` : ''}`, module: t.module, path: t.path,
        words: `${row?.kind === 'AVOID' ? `${(hit.context ?? 'It is a word to avoid').replace(/[.\s]+$/, '')}.` : `Your brand kit says “${hit.use}”.`} It stands in “${nameOf(t.module)}”.`, ...(hit.use ? { fix: { kind: 'word' as const, from: hit.avoid, to: hit.use } } : {}) })
    }
    const found = PRICE.exec(t.value) ?? LINK.exec(t.value) ?? CLAIM.exec(t.value)
    if (found) { claims++; add({ id: `claim:${t.module}:${t.path}`, tone: 'bad', title: `“${found[0].trim()}” is not allowed`, words: `Amazon refuses prices, links and words like “best seller”. It stands in “${nameOf(t.module)}”.`, module: t.module, path: t.path }) }
  }

  // ── A module nobody filled in: Amazon would take most of them and show a gap ──
  const empty = new Set(modules.flatMap((m, i) => aplusParts(m.type, m.payload).some(part => part.kind === 'image' ? chosen.some(c => c.module === i && c.path === part.path) : part.value.trim()) || !aplusParts(m.type, emptyPayload(m.type as AplusModuleType)).length ? [] : [i]))
  for (const module of empty) add({ id: `blank:${module}`, tone: 'bad', title: 'A module is empty', words: `Fill “${kindName(modules[module].type)}” (module ${module + 1}), or take it out.`, module, path: null })

  // ── Amazon's rules for the document ──
  const answer = checkDraft(input)
  let long = 0
  for (const problem of answer.ok ? [] : (answer as { problems: string[] }).problems) {
    const at = PROBLEM.exec(problem)
    if (!at) {
      if (/needs at least one module/.test(problem)) add({ id: 'empty', tone: 'bad', title: 'There is no module yet', words: 'Add one on the left, or start from a pattern.', module: null, path: null })
      else if (/all Standard or all Premium/.test(problem)) add({ id: 'mixed', tone: 'bad', title: 'Standard and Premium modules are mixed', words: 'Amazon takes one kind in a document. Take the others out.', module: null, path: null })
      else if (/BRAND_STORY_IMAGE_WITH_LOGO/.test(problem)) add({ id: 'background', tone: 'bad', title: 'A Brand Story needs one background picture', words: 'Add the module “Background picture”, once.', module: null, path: null })
      else add({ id: `doc:${problem.slice(0, 60)}`, tone: 'bad', title: 'Amazon does not take it like this', words: problem, module: null, path: null })
      continue
    }
    if (empty.has(Number(at[1]) - 1)) continue
    const module = Number(at[1]) - 1, path = at[2] ?? null, words = at[3].replace(/\.$/, '')
    if (path && /altText$/.test(path) && /empty/.test(words)) continue // said above, picture by picture
    const count = /at most (\d+) characters \(it has (\d+)\)/.exec(words), place = placeWords(path)
    if (count) long++
    add({ id: `rule:${module}:${path ?? ''}:${words.slice(0, 40)}`, tone: 'bad', module, path,
      title: count ? `${plural(Number(count[2]) - Number(count[1]), 'letter')} too many` : /is required|needs one source|is empty/.test(words) ? `${upper(place || 'something')} is missing` : `${upper(place || 'this module')} is not right yet`,
      words: count ? `The ${place} in “${nameOf(module)}” has ${count[2]} letters. Amazon takes ${count[1]}.` : /is required|needs one source|is empty/.test(words) ? `“${nameOf(module)}” (${kindName(modules[module]?.type ?? '')}) needs it.` : `“${nameOf(module)}”: ${words}.` })
  }
  if (!input.asins.length) add({ id: 'products', tone: 'bad', title: 'It is on no product yet', words: 'Choose the products that show it.', module: null, path: null, fix: { kind: 'products' } })

  // ── What is fine ──
  if (chosen.length && !small) {
    const open = chosen.length - measured
    add({ id: 'ok:size', tone: open ? 'note' : 'ok', title: open ? 'Size of some pictures is not known' : 'Pictures are big enough', words: open ? `${measured} of ${chosen.length} are measured. Amazon measures the others.` : `${measured} of ${chosen.length}`, module: null, path: null })
  }
  if (texts.some(t => t.value.trim()) && !long) add({ id: 'ok:long', tone: 'ok', title: 'Texts fit', words: 'No text is too long for its module.', module: null, path: null })
  if (texts.some(t => t.value.trim()) && !claims) add({ id: 'ok:claims', tone: 'ok', title: 'No price, link or “best seller”', words: 'Amazon refuses these.', module: null, path: null })
  return [...checks.filter(c => c.tone === 'bad'), ...checks.filter(c => c.tone === 'note'), ...checks.filter(c => c.tone === 'ok')]
}
export const openChecks = (checks: readonly AplusCheck[]) => checks.filter(c => c.tone === 'bad').length
