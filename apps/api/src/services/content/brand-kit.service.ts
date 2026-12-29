/**
 * Content › Brand kit (2026-12-24) — how a brand looks and speaks, on one page. It keeps nothing twice: the voice per language is
 * BrandVoice (every AI text of Nexus reads it), the words to use and to avoid are the glossary (TerminologyPreference: AI
 * texts, translations, Claude's checks and the A+ checks read it), name, logos, colours and fonts are BrandKit.
 * "Does our content follow it?" is counted from the texts and pictures themselves, never guessed.
 */
import type { Prisma } from '@prisma/client'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { glossaryHits } from '../ai/terminology.service.js'
import { aplusParts } from '../aplus/aplus-modules.js'
import { draftOf, LIVE_ROW, withParts } from '../aplus/aplus-store.service.js'
import { avoidRows, languageOf } from '../aplus/aplus-facts.js'
import { aplusMarkets } from '../aplus/aplus-read.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { contentAiProblem, testVoice } from './content-ai.js'
import { libraryLanguages, loadLibrary } from './library-read.js'

const refuse = (message: string, status = 409): never => { throw new WorkspaceScopeError(message, status) }
const json = (value: unknown) => value as Prisma.InputJsonValue
const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

export interface Logo { name: string; role?: string; words?: string; /** A library file (`da_…`, `pi_…`). */ assetId?: string; url?: string }
export interface Colour { name: string; hex: string; role?: string; words?: string }
export interface Font { name: string; family: string; weight?: string; role?: string; sample?: string }

/** The brands of the products and the kits that exist. */
export async function brands() {
  const [products, kits] = await Promise.all([prisma.product.groupBy({ by: ['brand'], where: { brand: { not: null }, deletedAt: null, parentId: null }, _count: { _all: true } }), prisma.brandKit.findMany({ select: { brand: true, displayName: true } })])
  const names = new Map(products.filter(p => p.brand?.trim()).map(p => [p.brand!, p._count._all]))
  return [...new Set([...names.keys(), ...kits.map(k => k.brand)])].map(brand => ({ brand, name: kits.find(k => k.brand === brand)?.displayName ?? brand, products: names.get(brand) ?? 0, hasKit: kits.some(k => k.brand === brand) })).sort((a, b) => Number(b.hasKit) - Number(a.hasKit) || b.products - a.products || a.brand.localeCompare(b.brand))
}

const wordView = (row: { id: string; brand: string | null; language: string; preferred: string; avoid: string[]; context: string | null; english: string | null; kind: string }) => row.kind === 'AVOID'
  ? { id: row.id, kind: 'AVOID' as const, language: row.language, everyBrand: !row.brand, word: row.avoid[0] ?? '', why: row.context ?? '', instead: row.preferred, english: row.english ?? '' }
  : { id: row.id, kind: 'USE' as const, language: row.language, everyBrand: !row.brand, say: row.preferred, not: row.avoid, why: row.context ?? '', english: row.english ?? '' }
export type WordView = ReturnType<typeof wordView>

export async function brandKit(brand: string) {
  const [kit, voices, words, languages, library] = await Promise.all([
    prisma.brandKit.findFirst({ where: { brand }, include: { watermarks: { orderBy: { createdAt: 'asc' } } } }),
    prisma.brandVoice.findMany({ where: { brand, marketplace: null, isActive: true }, orderBy: { updatedAt: 'desc' } }),
    prisma.terminologyPreference.findMany({ where: { OR: [{ brand }, { brand: null }] }, orderBy: [{ preferred: 'asc' }, { createdAt: 'asc' }] }), libraryLanguages(), loadLibrary(),
  ])
  const voice = (language: string | null) => voices.find(v => (v.language?.toLowerCase() ?? null) === language)
  const seen = new Set<string>(), all = words.map(wordView).filter(w => { const key = JSON.stringify([w.kind, w.language, w.kind === 'AVOID' ? w.word.toLowerCase() : w.say.toLowerCase()]); if (seen.has(key)) return false; seen.add(key); return true })
  return {
    brand, exists: !!kit, name: kit?.displayName ?? brand, line: kit?.tagline ?? '', notes: kit?.notes ?? '',
    logos: list<Logo>(kit?.logos).map(l => { const file = l.assetId ? library.byId.get(l.assetId) ?? library.byId.get(`da_${l.assetId}`) : undefined; return { ...l, url: file?.url ?? l.url ?? null, width: file?.width ?? null, height: file?.height ?? null, gone: !!l.assetId && !file } }),
    colours: list<Colour>(kit?.colors), fonts: list<Font>(kit?.fonts),
    watermarks: (kit?.watermarks ?? []).map(w => ({ id: w.id, name: w.name, type: w.type, config: w.config, enabled: w.enabled })),
    languages, voices: Object.fromEntries(languages.map(l => [l, { text: voice(l)?.body ?? '', english: voice(l)?.english ?? '' }])),
    /** The one voice for every language, from before. */
    everyVoice: voice(null)?.body ?? kit?.voiceNotes ?? '',
    words: all, savedAt: [kit?.updatedAt, ...voices.map(v => v.updatedAt)].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0]?.toISOString() ?? null,
    brain: await brain(brand), voiceTest: await contentAiProblem('listing-content'),
  }
}

export interface KitChange { name?: string; line?: string; notes?: string; everyVoice?: string; logos?: Logo[]; colours?: Colour[]; fonts?: Font[]; voices?: Record<string, { text: string; english?: string }> }
export async function saveKit(brand: string, change: KitChange, actorId: string | null) {
  if (!brand.trim()) refuse('Choose a brand.', 422)
  for (const c of change.colours ?? []) if (!/^#[0-9a-f]{6}$/i.test(c.hex)) refuse(`“${c.hex}” is not a colour. It looks like #2B3038.`, 422)
  if (change.logos) { const { byId } = await loadLibrary(); for (const l of change.logos) if (l.assetId && !byId.has(l.assetId) && !byId.has(`da_${l.assetId}`)) refuse(`The logo “${l.name}” is not in the library any more.`, 422) }
  const data = { ...(change.name !== undefined ? { displayName: change.name.trim() || brand } : {}), ...(change.line !== undefined ? { tagline: change.line.trim() || null } : {}), ...(change.notes !== undefined ? { notes: change.notes.trim() || null } : {}), ...(change.everyVoice !== undefined ? { voiceNotes: change.everyVoice.trim() || null } : {}),
    ...(change.logos ? { logos: json(change.logos.map(({ name, role, words, assetId, url }) => ({ name, role, words, assetId, ...(assetId ? {} : { url }) }))) } : {}), ...(change.colours ? { colors: json(change.colours) } : {}), ...(change.fonts ? { fonts: json(change.fonts) } : {}) }
  await prisma.brandKit.upsert({ where: { workspace_brand: workspaceKey({ brand }) }, update: data, create: { brand, displayName: brand, ...data } })
  const texts = [...Object.entries(change.voices ?? {}).map(([language, v]) => ({ language: language.toLowerCase() as string | null, ...v })), ...(change.everyVoice !== undefined ? [{ language: null, text: change.everyVoice, english: undefined }] : [])]
  for (const v of texts) {
    const rows = await prisma.brandVoice.findMany({ where: { brand, marketplace: null, isActive: true }, orderBy: { updatedAt: 'desc' } }), row = rows.find(r => (r.language?.toLowerCase() ?? null) === v.language), body = v.text.trim()
    if (!body) { if (row) await prisma.brandVoice.update({ where: { id: row.id }, data: { isActive: false } }); continue }
    const change = { body, ...(v.english !== undefined ? { english: v.english.trim() || null } : {}) }
    if (row) await prisma.brandVoice.update({ where: { id: row.id }, data: change }); else await prisma.brandVoice.create({ data: { brand, language: v.language, marketplace: null, createdBy: actorId, ...change } })
  }
  return { savedAt: new Date().toISOString() }
}

export interface WordInput { kind: 'USE' | 'AVOID'; language: string; /** USE: what we say. AVOID: the word. */ word: string; /** USE: what we do not say. */ not?: string[]; why?: string; /** AVOID: say this instead. */ instead?: string; english?: string }
/** The country a language's words are filed under: where the business sells first. */
async function marketFor(language: string): Promise<string> {
  const rows = await prisma.marketplace.findMany({ where: { channel: 'AMAZON', isActive: true }, select: { code: true, language: true, languages: true, isParticipating: true }, orderBy: { code: 'asc' } })
  const speaks = rows.filter(r => [r.language, ...(r.languages ?? [])].some(l => l?.slice(0, 2).toLowerCase() === language)), same = (code: string) => (code.toLowerCase() === language || (code === 'UK' && language === 'en') ? 0 : 1)
  return speaks.sort((a, b) => Number(b.isParticipating) - Number(a.isParticipating) || same(a.code) - same(b.code))[0]?.code ?? (language === 'en' ? 'UK' : language.toUpperCase())
}
export async function saveWord(brand: string, input: WordInput, id?: string): Promise<WordView> {
  const language = input.language.toLowerCase(), word = input.word.trim(), clean = (values: string[] = []) => [...new Set(values.map(v => v.trim()).filter(Boolean))]
  if (!word) refuse('Write the word first.', 422)
  const data = input.kind === 'AVOID' ? { kind: 'AVOID', language, preferred: input.instead?.trim() ?? '', avoid: [word], context: input.why?.trim() || null, english: input.english?.trim() || null }
    : { kind: 'USE', language, preferred: word, avoid: clean(input.not).filter(v => v.toLowerCase() !== word.toLowerCase()), context: input.why?.trim() || null, english: input.english?.trim() || null }
  const others = (await prisma.terminologyPreference.findMany({ where: { language, OR: [{ brand }, { brand: null }], ...(id ? { id: { not: id } } : {}) } })).map(wordView)
  if (others.some(o => o.kind === data.kind && (o.kind === 'AVOID' ? o.word : o.say).toLowerCase() === word.toLowerCase())) refuse(`“${word}” is in the list already.`)
  const clash = data.kind === 'USE' ? others.find(o => o.kind === 'AVOID' && o.word.toLowerCase() === word.toLowerCase()) : others.find(o => o.kind === 'USE' && o.say.toLowerCase() === word.toLowerCase())
  if (clash) refuse(`“${word}” stands under “${data.kind === 'USE' ? 'Words to avoid' : 'Words to use'}”. Take it out there first.`)
  const row = id ? await prisma.terminologyPreference.update({ where: { id }, data }).catch(() => refuse('This word is not here any more. Reload the page.', 404)) : await prisma.terminologyPreference.create({ data: { ...data, brand, marketplace: await marketFor(language) } })
  return wordView(row)
}
export async function deleteWord(id: string) {
  const row = await prisma.terminologyPreference.findFirst({ where: { id } }) ?? refuse('This word is not here any more. Reload the page.', 404)
  await prisma.terminologyPreference.delete({ where: { id } })
  return { undo: { brand: row.brand, marketplace: row.marketplace, language: row.language, preferred: row.preferred, avoid: row.avoid, context: row.context, kind: row.kind, english: row.english } }
}
export async function restoreWord(undo: { brand: string | null; marketplace: string; language: string; preferred: string; avoid: string[]; context: string | null; kind: string; english: string | null }) { return wordView(await prisma.terminologyPreference.create({ data: undo })) }

/** Takes a kit away; its voice and words stay (other pages use them). The answer holds the way back. */
export async function deleteKit(brand: string) {
  const kit = await prisma.brandKit.findFirst({ where: { brand }, include: { watermarks: true } }) ?? refuse('This brand has no kit.', 404)
  const { watermarks, workspaceId: _business, ...row } = kit
  await prisma.brandKit.delete({ where: { id: kit.id } })
  return { undo: JSON.parse(JSON.stringify({ kit: row, watermarks: watermarks.map(({ workspaceId: _w, ...w }) => w) })) as unknown }
}
export async function restoreKit(undo: { kit: Record<string, unknown>; watermarks: Array<Record<string, unknown>> }) {
  if (await prisma.brandKit.count({ where: { brand: String(undo.kit.brand) } })) refuse('This brand has a kit again.')
  await prisma.$transaction(async tx => { await tx.brandKit.create({ data: undo.kit as never }); if (undo.watermarks.length) await tx.brandWatermarkTemplate.createMany({ data: undo.watermarks as never }) })
  return { ok: true }
}

// ── What the AI has read of this brand ──────────────────────────────────────────────────────────────

/** The texts the AI looks up while it writes. Without the server's switch and key it reads the voice and the words only. */
async function brain(brand: string): Promise<{ on: boolean; why: string | null; texts: number; at: string | null; sample: string | null }> {
  const off = (why: string) => ({ on: false, why, texts: 0, at: null, sample: null })
  if (process.env.NEXUS_ENABLE_BRAND_BRAIN !== '1' || !process.env.OPENAI_API_KEY) return off('Learning from old texts is off on this server. The AI gets your voice and your words from this page.')
  try {
    const [kits, voices, docs] = await Promise.all([prisma.brandKit.findMany({ where: { brand }, select: { id: true } }), prisma.brandVoice.findMany({ where: { brand }, select: { id: true } }), prisma.aPlusContent.findMany({ where: { brand, ...LIVE_ROW }, select: { id: true } })]), ids = [...kits, ...voices, ...docs].map(r => r.id)
    if (!ids.length) return { on: true, why: null, texts: 0, at: null, sample: null }
    const rows = await prisma.$queryRaw<Array<{ n: bigint; at: Date | null; sample: string | null }>>`SELECT count(*) AS n, max("updatedAt") AS at, (array_agg(snippet ORDER BY "updatedAt" DESC))[1] AS sample FROM "ContentEmbedding" WHERE "entityId" = ANY(${ids})`
    return { on: true, why: null, texts: Number(rows[0]?.n ?? 0), at: rows[0]?.at ? new Date(rows[0].at).toISOString() : null, sample: rows[0]?.sample?.slice(0, 200) ?? null }
  } catch { return off('This server cannot keep what the AI reads. The AI gets your voice and your words from this page.') }
}
export async function readVoiceTest(brand: string, language: string) {
  const product = await prisma.product.findFirst({ where: { brand, deletedAt: null, parentId: null }, orderBy: { updatedAt: 'desc' }, select: { name: true } })
  return { ...await testVoice(brand, language, product?.name ?? brand), about: product?.name ?? null }
}

// ── "Does our content follow it?" ───────────────────────────────────────────────────────────────────

export interface FollowLine { id: string; tone: 'bad' | 'note' | 'ok'; count: number | null; title: string; words: string; link: { kind: 'aplus' | 'story'; id: string } | { kind: 'product'; id: string; language: string } | { kind: 'here'; part: string } | null; items: Array<{ name: string; words: string; link: FollowLine['link'] }> }
const names = (items: readonly string[], max = 3) => (items.length > max ? `${items.slice(0, max).join(', ')} and ${items.length - max} more` : items.join(', '))
const DRAFT_OLD_MS = 30 * 86_400_000

export async function followsKit(brand: string): Promise<FollowLine[]> {
  const [kit, docs, library, markets, products] = await Promise.all([
    prisma.brandKit.findFirst({ where: { brand } }), prisma.aPlusContent.findMany({ where: { brand, ...LIVE_ROW }, include: withParts }), loadLibrary(), aplusMarkets(),
    prisma.product.findMany({ where: { brand, deletedAt: null, parentId: null }, select: { id: true, name: true, description: true, bulletPoints: true, translations: { select: { language: true, name: true, description: true, bulletPoints: true } } } }),
  ])
  const lines: FollowLine[] = [], word = (d: { kind: string }) => (d.kind === 'BRAND_STORY' ? 'Brand Story' : 'A+'), link = (d: { id: string; kind: string }) => ({ kind: d.kind === 'BRAND_STORY' ? 'story' as const : 'aplus' as const, id: d.id })
  // Words to avoid, in A+ and Brand Story.
  const avoid = new Map<string, Awaited<ReturnType<typeof avoidRows>>>(), avoidIn = async (l: string) => { if (!avoid.has(l)) avoid.set(l, await avoidRows(brand, l)); return avoid.get(l)! }
  const texts: FollowLine['items'] = []
  for (const d of docs) { const hits = glossaryHits(draftOf(d).flatMap(m => aplusParts(m.type, m.payload).flatMap(p => (p.kind === 'text' ? [p.value] : p.kind === 'image' ? [String(p.value.altText ?? '')] : []))), await avoidIn(languageOf(d.locale))); if (hits.length) texts.push({ name: `${word(d)} ${d.name} ${d.marketplace}`, words: names([...new Set(hits.map(h => `“${h.avoid}”`))]), link: link(d) }) }
  if (texts.length) lines.push({ id: 'words', tone: 'bad', count: texts.length, title: 'Texts with a word to avoid', words: names(texts.map(t => t.name)), link: texts[0].link, items: texts })
  // Logos: a logo module that shows a picture outside the kit.
  const logos = new Set(list<Logo>(kit?.logos).flatMap(l => (l.assetId ? [library.byId.get(l.assetId)?.id ?? library.byId.get(`da_${l.assetId}`)?.id] : [])).filter(Boolean)), strange: FollowLine['items'] = []
  if (logos.size) for (const d of docs) for (const m of draftOf(d)) if (m.type === 'STANDARD_COMPANY_LOGO' || m.type === 'BRAND_STORY_ABOUT') for (const p of aplusParts(m.type, m.payload)) if (p.kind === 'image' && typeof p.value.assetId === 'string' && !logos.has(library.byId.get(p.value.assetId)?.id)) strange.push({ name: `${word(d)} ${d.name} ${d.marketplace}`, words: 'Shows a logo that is not in the kit', link: link(d) })
  if (strange.length) lines.push({ id: 'logo', tone: 'bad', count: strange.length, title: 'A logo that is not in the kit', words: names(strange.map(s => s.name)), link: strange[0].link, items: strange })
  // Product texts, in every language they are written in.
  const wrong: FollowLine['items'] = []; let read = 0
  const own = (await libraryLanguages())[0]
  for (const p of products) { const all = [...p.translations, ...(p.translations.some(t => t.language === own) ? [] : [{ language: own, name: p.name, description: p.description, bulletPoints: p.bulletPoints }])]; for (const t of all) { const parts = [t.name, t.description, ...(t.bulletPoints ?? [])].filter((x): x is string => !!x); if (!parts.length) continue; read++; const hits = glossaryHits(parts, await avoidIn(t.language.slice(0, 2).toLowerCase())); if (hits.length) wrong.push({ name: `${p.name} ${t.language.toUpperCase()}`, words: names([...new Set(hits.map(h => `“${h.avoid}”`))]), link: { kind: 'product', id: p.id, language: t.language } }) } }
  if (wrong.length) lines.push({ id: 'products', tone: 'bad', count: wrong.length, title: 'Product texts with a word to avoid', words: names(wrong.map(w => w.name), 2), link: wrong[0].link, items: wrong.slice(0, 200) })
  // The kit itself.
  const missing = [!kit || !list(kit.logos).length ? 'a logo' : '', !kit || !list(kit.colors).length ? 'a colour' : ''].filter(Boolean)
  if (missing.length) lines.push({ id: 'kit', tone: 'note', count: missing.length, title: 'The kit is not complete', words: `It still needs ${missing.join(' and ')}.`, link: { kind: 'here', part: missing[0] === 'a logo' ? 'logos' : 'colours' }, items: [] })
  // A Brand Story in every country where the brand has A+; drafts that wait for long.
  const has = (kind: string) => new Set(docs.filter(d => d.kind === kind).map(d => d.marketplace)), plus = has('APLUS'), stories = has('BRAND_STORY'), without = markets.filter(m => plus.has(m.code) && !stories.has(m.code))
  if (without.length) lines.push({ id: 'story', tone: 'note', count: without.length, title: 'No Brand Story', words: `${names(without.map(m => m.name), 5)}: A+ is there, a Brand Story is not.`, link: { kind: 'story', id: '' }, items: [] })
  const old = docs.filter(d => d.changedAt && d.changedAt.getTime() < Date.now() - DRAFT_OLD_MS)
  if (old.length) lines.push({ id: 'old', tone: 'note', count: old.length, title: 'Drafts older than 30 days', words: names(old.map(d => `${word(d)} ${d.name} ${d.marketplace}`)), link: link(old[0]), items: old.map(d => ({ name: `${word(d)} ${d.name} ${d.marketplace}`, words: 'Not sent yet', link: link(d) })) })
  if (!texts.length && docs.length) lines.push({ id: 'ok:aplus', tone: 'ok', count: null, title: 'A+ and Brand Story', words: `${docs.length} of ${docs.length} use the right words`, link: null, items: [] })
  if (!wrong.length && read) lines.push({ id: 'ok:products', tone: 'ok', count: null, title: 'Product texts', words: `${read} of ${read} use the right words`, link: null, items: [] })
  return lines
}
