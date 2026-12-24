/** Families: the wire of `/api/catalog/families`, and the changes a person collects before "Do it". Pure. */
export interface FamilySize { id: string; sku: string; size: string; ownPage: string | null; places: string[]; here: number; amazon: number; held?: string }
export interface FamilyColour { key: string; name: string | null; photo: string | null; sizes: FamilySize[] }
export interface LooseGroup { id: string; name: string; sku: string; colour: string | null; photo: string | null; brand: string | null; sizes: FamilySize[]; guessed: boolean; fits: { id: string; sku: string } | null; single: boolean }
export interface FamilyView { id: string; name: string; sku: string; photo: string | null; brand: string | null; type: string | null; status: string; sizeCount: number; colours: FamilyColour[] }
export interface Found { key: string; looseIds: string[]; familyId: string | null; sure: number; why: string[]; look: string[]; make: { sku: string; name: string } | null; name: string; colour: string | null; photo: string | null; sizes: FamilySize[]; stay: FamilySize[] }
export interface FamiliesPage { loose: LooseGroup[]; families: FamilyView[]; found: Found[]; colours: string[]; looked: number; at: string }
export interface DoneChange { id: string; kind: 'IN' | 'OUT'; sku: string; name: string; from: string | null; to: string | null; back: boolean }
export interface DoneSession { id: string; at: string; who: string | null; mine: boolean; words: string; undoUntil: string; open: boolean; back: boolean; changes: DoneChange[]; families: Array<{ id: string; sku: string }> }

/** One product a person wants to move. Nothing happens before "Do it". */
export interface Change {
  productId: string; kind: 'IN' | 'OUT'
  /** Where it stands now; null = without a family. */
  from: string | null
  /** The family, or `new:<key>`; empty for OUT. */
  to: string
  name: string; colour: string; size: string; sku: string; photo: string | null; ownPage: string | null; places: readonly string[]
}
export interface Make { sku: string; name: string }

/** "one size" is a word for people; nothing is stored for it. */
export const NO_SIZE = 'one size'
export const changeIn = (l: LooseGroup, z: FamilySize, to: string): Change => ({ productId: z.id, kind: 'IN', from: null, to, name: l.name, colour: l.colour ?? '', size: z.size === NO_SIZE ? '' : z.size, sku: z.sku, photo: l.photo, ownPage: z.ownPage, places: z.places })
export const changeOut = (f: FamilyView, c: FamilyColour, z: FamilySize): Change => ({ productId: z.id, kind: 'OUT', from: f.id, to: '', name: f.name, colour: c.name ?? '', size: z.size, sku: z.sku, photo: c.photo, ownPage: null, places: z.places })
export const goalOf = (c: Change) => (c.kind === 'OUT' ? c.from! : c.to)

/** A colour's line in a family, also when the family says "Black" and the new size says "Nero". */
export const colourKeyOf = (page: Pick<FamiliesPage, 'families'>, familyId: string, colour: string | null): string => {
  const low = (colour ?? '').toLowerCase()
  return page.families.find((f) => f.id === familyId)?.colours.find((c) => (c.name ?? '').toLowerCase() === low)?.key ?? low
}
/** The one family that everything ticked fits: it jumps to the top. undefined = nothing is ticked, or they fit different ones; null = no family fits. */
export function bestFor(loose: readonly LooseGroup[], ticked: ReadonlySet<string>): string | null | undefined {
  const goals = new Set(loose.filter((l) => l.sizes.some((z) => ticked.has(z.id))).map((l) => l.fits?.id ?? null))
  return goals.size === 1 ? [...goals][0] : undefined
}
export const groupsOf = (changes: readonly Change[]) => [...new Set(changes.map(goalOf))]
/** What goes to the server. */
export const movesOf = (changes: readonly Change[], makes: Readonly<Record<string, Make>>) => ({
  moves: changes.map((c) => ({ productId: c.productId, kind: c.kind, ...(c.kind === 'IN' ? { to: c.to, colour: c.colour, size: c.size } : {}), seenParentId: c.from })),
  makes: groupsOf(changes).filter((g) => g.startsWith('new:')).map((g) => ({ key: g.slice(4), ...makes[g.slice(4)] })),
})
export const sureWord = (n: number) => (n >= 90 ? 'Very sure' : n >= 80 ? 'Sure' : 'Look first')
export const waitsWords = (inn: number, out: number) => [inn ? `${inn} ${inn === 1 ? 'comes' : 'come'} in` : '', out ? `${out} ${out === 1 ? 'goes' : 'go'} out` : ''].filter(Boolean).join(', ')
/** "47 h left", "12 min left". */
export function leftWords(until: string, now: number): string {
  const minutes = Math.floor((Date.parse(until) - now) / 60_000)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h left` : `${Math.max(1, minutes)} min left`
}
/** The business's own clock, as the "Updated 09:11" of the band. */
const ZONE = 'Europe/Rome'
const part = (at: Date, options: Intl.DateTimeFormatOptions) => at.toLocaleString('en-GB', { timeZone: ZONE, ...options })
export const clock = (at: number | string) => part(new Date(at), { hour: '2-digit', minute: '2-digit' })
/** "Today 08:40", "Yesterday 16:12", "Mon 4 Jan 11:20". */
export function whenWords(at: string, now: number, withTime = true): string {
  const d = new Date(at), day = (t: Date) => part(t, { year: 'numeric', month: '2-digit', day: '2-digit' }), time = withTime ? ` ${clock(at)}` : ''
  if (day(d) === day(new Date(now))) return `Today ${clock(at)}`
  if (day(d) === day(new Date(now - 86_400_000))) return `Yesterday${time}`
  const same = part(d, { year: 'numeric' }) === part(new Date(now), { year: 'numeric' })
  return `${part(d, { weekday: 'short', day: 'numeric', month: 'short', ...(same ? {} : { year: 'numeric' }) }).replace(',', '')}${time}`
}
