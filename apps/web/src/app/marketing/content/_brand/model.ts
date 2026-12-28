/** Content › Brand kit — what the server gives, and the small sums of the page. Pure. */
import { contentHref } from '../_lib/contentRoutes'

export interface Logo { name: string; role?: string; words?: string; assetId?: string; url?: string | null; width?: number | null; height?: number | null; gone?: boolean }
export interface Colour { name: string; hex: string; role?: string; words?: string }
export interface Font { name: string; family: string; weight?: string; role?: string; sample?: string }
export interface Mark { id: string; name: string; type: string; config: Record<string, unknown>; enabled: boolean }
interface WordBase { id: string; language: string; everyBrand: boolean; why: string; english: string }
export interface UseWord extends WordBase { kind: 'USE'; say: string; not: string[] }
export interface AvoidWord extends WordBase { kind: 'AVOID'; word: string; instead: string }
export type Word = UseWord | AvoidWord
export interface Kit { brand: string; exists: boolean; name: string; line: string; notes: string; logos: Logo[]; colours: Colour[]; fonts: Font[]; watermarks: Mark[]; languages: string[]; voices: Record<string, { text: string; english: string }>; everyVoice: string; words: Word[]; savedAt: string | null; brain: { on: boolean; why: string | null; texts: number; at: string | null; sample: string | null }; voiceTest: string | null }
export interface Brand { brand: string; name: string; products: number; hasKit: boolean }
export type FollowLink = { kind: 'aplus' | 'story'; id: string } | { kind: 'product'; id: string; language: string } | { kind: 'here'; part: string } | null
export interface Follow { id: string; tone: 'bad' | 'note' | 'ok'; count: number | null; title: string; words: string; link: FollowLink; items: Array<{ name: string; words: string; link: FollowLink }> }
export interface KitChange { name?: string; line?: string; notes?: string; everyVoice?: string; logos?: Logo[]; colours?: Colour[]; fonts?: Font[]; voices?: Record<string, { text: string; english?: string }> }

/** Where a line of "Does our content follow it?" is repaired. */
export const followHref = (link: FollowLink): string | null => (!link || link.kind === 'here' ? null : link.kind === 'product' ? `/products/${encodeURIComponent(link.id)}/edit/studio?tab=sheet` : contentHref(link.kind, link.id ? { doc: link.id } : undefined))

/** Two changes that wait together are one: the later word wins, voice by voice. */
export const together = (a: KitChange, b: KitChange): KitChange => ({ ...a, ...b, ...(a.voices || b.voices ? { voices: { ...a.voices, ...b.voices } } : {}) })
export const withChange = (kit: Kit, change: KitChange): Kit => ({ ...kit, ...change, voices: { ...kit.voices, ...Object.fromEntries(Object.entries(change.voices ?? {}).map(([l, v]) => [l, { text: v.text, english: v.english ?? '' }])) } }) as Kit
/** `2b3038`, `#2B3038` and `#abc` are the same way to write a colour; what is none answers null. */
export function hexOf(text: string): string | null { const h = text.trim().replace(/^#/, ''); return /^[0-9a-f]{6}$/i.test(h) ? `#${h.toUpperCase()}` : /^[0-9a-f]{3}$/i.test(h) ? `#${[...h].map(c => c + c).join('').toUpperCase()}` : null }
export const listOf = (text: string) => [...new Set(text.split(',').map(x => x.trim()).filter(Boolean))]
export const MARKS: Array<{ id: string; label: string }> = [{ id: 'corner_logo', label: 'Logo in a corner' }, { id: 'badge', label: 'Logo in the middle' }, { id: 'overlay_band', label: 'Text band' }, { id: 'diagonal_text', label: 'Text across' }]
