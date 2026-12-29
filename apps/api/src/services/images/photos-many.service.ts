import { createHash } from 'node:crypto'
import prisma from '../../db.js'
import { connectionLabel } from '../connection-label.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { photosIn, load, summary, type compareRows, type Loaded } from './media-place.service.js'
import type { PlaceRow } from './media-place-rows.js'
import { familyRoot, type Destination } from './media-plan.service.js'
import { listingStop } from './media-publish-channels.js'
import { cannotSend, LOOK_FIRST, MANY, plannedLines, retryPhotoPublish, startPhotoPublish, stopRuns, type LineStatus } from './media-publish.service.js'
import { placeWords } from './photo-use.service.js'

/**
 * "Send only the photos" of many ticked products (28 December 2026). One plan: for each family and place how many photos buyers see
 * now and after, and why a place cannot go. Then one press, which is one run of "Publish photos" for each family (the same door as
 * the Images page: `media-publish.service.ts`), all under one key, so the press can be watched, stopped and tried again as one.
 *
 * Stricter than the Images page, because nobody looks at each photo here: a place goes only when Nexus read it within a day, a send
 * that would leave a colour or a listing without photos does not go, and "Take them off" is not offered at all. What a person saw is
 * one token (`seen`): when the photos on sale or the plan changed since, that place is refused and the person looks again.
 */

/** Families in one question. The window asks again for the next ones: the read of a family is some milliseconds, not nothing. */
export const MANY_AT_ONCE = 20
const FAMILIES_AT_ONCE = 3
const LOOK_AGAIN_MS = 24 * 3_600_000
const KEPT_DAYS = 7

export interface PhotoCount { photos: number; /** The photo a buyer sees first. */ first: string | null }
export interface ManyPlace {
  key: string; /** The tick box this place belongs to: one channel, market and account. */ group: string
  channel: string; name: string; account: string | null; mark: number | null
  now: PhotoCount | null; after: PhotoCount; /** Photos that are new for buyers, or go. */ changed: number
  readAt: string | null; reading: boolean; /** What the person looked at. Goes back with the press. */ seen: string | null
  /** GO: can be sent. LOOK: Nexus must read the shop first. SAME: nothing to send. NO: cannot go, `why` says it. */
  state: 'GO' | 'LOOK' | 'SAME' | 'NO'; why: string | null
  /** It can go, but starts without its tick: a person decides. */ ask: string | null
  /** It goes; this is good to know. */ note: string | null
}
export interface ManyFamily { id: string; sku: string; name: string; photo: string | null; places: ManyPlace[]; /** Why no place of it can go. */ why: string | null }

const pool = async <T, R>(items: readonly T[], atOnce: number, work: (item: T) => Promise<R>): Promise<R[]> => {
  const out = new Array<R>(items.length); let next = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await work(items[i]) } }))
  return out
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const list = (names: string[]) => names.length < 2 ? names.join('') : names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/**
 * Photos as a person counts them: one of a colour with six sizes is one, not six. What stays on sale without being in the plan is
 * counted too (Amazon and Shopify keep it; eBay takes the whole list new). `emptied`: rows that have photos now and none after.
 */
export function photoCounts(channel: string, mine: readonly PlaceRow[], compared: ReturnType<typeof compareRows>, urlOf: (assetId: string) => string | null): { now: PhotoCount; after: PhotoCount; emptied: string[]; strange: number } {
  // A Shopify variant shows a photo of the gallery: counted there once. Without one of its own it keeps the photo it has.
  const counts = (row: string) => channel !== 'SHOPIFY' || !row.startsWith('sku:')
  const now = new Map<string, string | null>(), after = new Map<string, string | null>(), emptied: string[] = [], stay = channel !== 'EBAY'
  const put = (map: Map<string, string | null>, key: string, url: string | null) => { if (!map.has(key)) map.set(key, url) }
  for (const row of mine.filter(r => counts(r.row))) for (const s of row.slots) put(after, `${row.value ?? row.row}|${s.slot}`, urlOf(s.assetId))
  let strange = 0
  for (const row of compared.filter(r => counts(r.row) && !r.error)) {
    const shown = row.slots.filter(s => s.url !== null), own = mine.find(r => r.row === row.row)
    for (const s of shown) {
      put(now, `${row.value ?? row.row}|${s.slot}`, s.url)
      if (!s.extra) continue
      strange++
      if (stay) put(after, `${row.value ?? row.row}|${channel === 'AMAZON' ? s.slot : `stays ${s.slot}`}`, s.url)
    }
    if (shown.length && !own?.slots.length && !(stay && shown.some(s => s.extra))) emptied.push(row.label)
  }
  const first = (map: Map<string, string | null>) => ({ photos: map.size, first: [...map.values()][0] || null })
  return { now: first(now), after: first(after), emptied, strange }
}

/** What the person saw: the photos on sale and the ones that go. */
const tokenOf = (digest: string | null, lines: Array<{ lineKey: string; photos: Record<string, string> }>) => digest && createHash('sha256').update(JSON.stringify([digest, lines.map(l => [l.lineKey, Object.entries(l.photos).sort(([a], [b]) => a < b ? -1 : 1)])])).digest('hex')

async function placeOf(at: Loaded, d: Destination): Promise<{ place: ManyPlace; digest: string | null }> {
  const { place: said, rows, layout, live, compared } = await summary(at, d, null)
  const asset = (id: string) => at.ctx.assets.get(id)?.url ?? null, count = photoCounts(d.channel, rows, compared, asset)
  const read = live?.readAt ? live : null, readAt = read ? Date.parse(read.readAt!) : 0
  // Photos went there after the look, or a send found others than the look: what was read is not what buyers see now.
  const moved = at.lines.some(l => l.placeKey === d.key && ((l.sentAt?.getTime() ?? 0) > readAt || (l.message === LOOK_FIRST.shop && l.updatedAt.getTime() > readAt))), fresh = !!read && !moved && Date.now() - readAt < LOOK_AGAIN_MS
  const base: ManyPlace = { key: d.key, group: `${d.channel}|${d.marketplace}|${d.accountId}`, channel: d.channel, name: placeWords(d), account: d.accountLabel, mark: d.listingMark,
    now: read ? count.now : null, after: count.after, changed: photosIn(compared, 'DIFFERENT'), readAt: live?.readAt ?? null, reading: live?.state === 'READING', seen: null, state: 'NO', why: null, ask: null, note: null }
  const answer = (part: Partial<ManyPlace>) => ({ place: { ...base, ...part }, digest: live?.digest ?? null })
  const stop = cannotSend(d, layout)
  if (stop) return answer({ why: stop })
  const { lines, reason } = await plannedLines(at.ctx, d)
  if (reason) return answer({ why: reason })
  if (!rows.some(r => r.slots.length)) return answer({ why: 'Your plan has no photos for this place.' })
  if (said.photos.tone === 'sending') return answer({ why: 'Its photos are being sent already.' })

  // The locks of the listings (paused, ended, held), said before the press and not after it.
  const family = [at.ctx.root.id, ...at.ctx.root.children.map(c => c.id)], amazon = d.channel === 'AMAZON'
  const listings = await prisma.channelListing.findMany({ where: { ...(amazon ? { id: { in: lines.map(l => l.lineKey) } } : { productId: { in: d.channel === 'EBAY' ? [at.ctx.root.id] : [at.ctx.root.id, ...rows.flatMap(r => r.productId && r.slots.length ? [r.productId] : [])] }, channel: d.channel, channelConnectionId: d.accountId, aliasKey: d.alias?.id ?? '', ...(d.channel === 'EBAY' ? { marketplace: d.marketplace } : {}) }) } })
  // Amazon shows one photo set in every market: a pause in one market holds that SKU everywhere (`sendAmazonLine`).
  const paused = amazon ? await prisma.channelListing.findMany({ where: { productId: { in: family }, channel: 'AMAZON', channelConnectionId: d.accountId, aliasKey: '', syncPaused: true, externalListingId: { not: null } }, orderBy: { marketplace: 'asc' }, select: { productId: true, marketplace: true } }) : []
  const stops = listings.flatMap(l => { const other = paused.find(p => p.productId === l.productId), words = listingStop(l, base.name.split(' · ')[0]) ?? (other ? `Listing sync is paused on Amazon ${other.marketplace}, and Amazon shows one photo set in every market. Resume sync there first.` : null); return words ? [words] : [] })
  if (stops.length && (!amazon || stops.length >= lines.length)) return answer({ why: stops[0] })
  const note = stops.length ? `${stops.length} of ${plural(lines.length, 'SKU')} cannot go: ${stops[0]}` : null

  if (!read || !fresh) return answer({ state: 'LOOK', note, why: base.reading ? 'Nexus looks there now.' : live?.state === 'FAILED' ? `Nexus could not look there: ${live.error ?? 'no answer came.'}` : read && moved ? 'The photos there changed after Nexus looked.' : read ? 'Nexus looked there more than a day ago.' : 'Nexus did not look yet what buyers see there.' })
  if (d.channel === 'EBAY' && count.strange) return answer({ why: `eBay shows ${plural(count.strange, 'photo')} that Nexus does not know, and eBay takes the whole list new: ${count.strange === 1 ? 'it' : 'they'} would be gone. Bring ${count.strange === 1 ? 'it' : 'them'} in on the Images page of the product first.` })
  if (count.emptied.length) return answer({ why: `${list(count.emptied)} ${count.emptied.length === 1 ? 'has' : 'have'} photos on sale and none in your plan, so buyers would see none there. Look at it on the Images page of the product.` })
  const unknown = photosIn(compared, 'NOT_KNOWN'), seen = tokenOf(live!.digest, lines)
  if (!base.changed && !unknown) return answer({ state: 'SAME', why: 'Buyers see your photos already.' })
  const lost = count.now.photos - count.after.photos
  const ask = lost > 1 && count.after.photos * 2 <= count.now.photos ? `Buyers see ${count.now.photos} photos now and would see ${plural(count.after.photos, 'photo')}. Tick it if that is right.`
    : !base.changed ? `Nexus could not compare ${plural(unknown, 'photo')}. Tick it to send them: what is there already is not sent again.` : null
  const stays = count.strange ? `${plural(count.strange, 'photo')} that your plan does not have ${count.strange === 1 ? 'stays' : 'stay'} on sale.` : null
  return answer({ state: 'GO', seen, ask, note: [note, live!.error, base.changed && unknown ? `${plural(unknown, 'photo')} could not be compared.` : null, stays].filter(Boolean).join(' ') || null })
}

async function familyOf(rootId: string): Promise<{ family: ManyFamily; digests: Map<string, string | null> }> {
  const at = await load(rootId), plan = at.ctx.byKey.get('SHARED')?.plan.sets
  const first = plan?.common?.[0]?.assetId ?? Object.values(plan?.values ?? {}).find(v => v.length)?.[0]?.assetId
  const family: ManyFamily = { id: at.ctx.root.id, sku: at.ctx.root.sku, name: at.ctx.root.name ?? at.ctx.root.sku, photo: (first ? at.ctx.assets.get(first)?.url : at.ctx.library[0]?.url) ?? null, places: [], why: null }
  if (!plan) return { family: { ...family, why: 'This product does not use the photo plan yet. Open its Images page once, then try again.' }, digests: new Map() }
  if (!at.ctx.destinations.length) return { family: { ...family, why: 'This product is in no shop yet.' }, digests: new Map() }
  const answers = await pool(at.ctx.destinations, 2, d => placeOf(at, d))
  return { family: { ...family, places: answers.map(a => a.place) }, digests: new Map(answers.map(a => [a.place.key, a.digest])) }
}

/** The families of the ticked products, each once: ticked sizes bring their product, whose photos go together. */
async function rootsOf(ids: readonly string[]): Promise<{ roots: string[]; missing: string[] }> {
  if (ids.length > MANY_AT_ONCE) throw new WorkspaceScopeError(`Ask for ${MANY_AT_ONCE} products at a time.`, 422)
  const found = await prisma.product.findMany({ where: { id: { in: [...ids] }, deletedAt: null }, select: { id: true, parentId: true } })
  return { roots: [...new Set(ids.flatMap(id => { const p = found.find(x => x.id === id); return p ? [p.parentId ?? p.id] : [] }))], missing: ids.filter(id => !found.some(p => p.id === id)) }
}

/** The plan: what goes where, old → new, and what cannot go. Reads the database only; nothing is sent. */
export async function planPhotosMany(ids: readonly string[]): Promise<{ families: ManyFamily[]; missing: string[] }> {
  const { roots, missing } = await rootsOf(ids)
  return { missing, families: await pool(roots, FAMILIES_AT_ONCE, async id => (await familyOf(id)).family) }
}

export interface ManyPress { press: string; families: Array<{ id: string; places: Array<{ key: string; seen: string }> }> }
export interface ManyRefusal { id: string; sku: string; place: string; reason: string }
const keyOf = (press: string, rootId = '') => `${MANY}${press}:${rootId}`

/** The yes. Each family becomes one run; the worker sends. The same press again (also half of it) starts nothing twice. */
export async function startPhotosMany(input: ManyPress, actorId: string | null): Promise<{ started: string[]; refused: ManyRefusal[] }> {
  if (input.families.length > MANY_AT_ONCE) throw new WorkspaceScopeError(`Send ${MANY_AT_ONCE} products at a time.`, 422)
  const started: string[] = [], refused: ManyRefusal[] = []
  await pool(input.families, FAMILIES_AT_ONCE, async wanted => {
    let sku = 'A product'
    const no = (place: string, reason: string) => { refused.push({ id: wanted.id, sku, place, reason }) }
    try {
      const rootId = await familyRoot(wanted.id), requestKey = keyOf(input.press, rootId)
      if (await prisma.mediaPublishRun.count({ where: { requestKey, productId: rootId } })) { started.push(rootId); return }
      const { family, digests } = await familyOf(rootId), go: Array<{ key: string; seen: string | null }> = []
      sku = family.sku
      if (family.why) return no('', family.why)
      for (const { key, seen } of wanted.places) {
        const place = family.places.find(p => p.key === key)
        if (!place) no('A place', 'This place is not one of the product\'s places any more.')
        else if (place.state !== 'GO') no(place.name, place.why ?? 'It cannot go now.')
        else if (place.seen !== seen) no(place.name, 'The photos changed since you looked. Look again, then send.')
        else go.push({ key, seen: digests.get(key) ?? null })
      }
      if (!go.length) return
      const run = await startPhotoPublish(rootId, { requestKey, places: go }, actorId)
      for (const r of run.refused ?? []) no(r.place, r.reason)
      // Another press sends these listings at this moment: the answer is its run, not ours.
      if (await prisma.mediaPublishRun.count({ where: { id: run.id, requestKey } })) started.push(rootId)
      else no('', 'Its photos are being sent already.')
    } catch (error) { if (!(error instanceof WorkspaceScopeError)) throw error; no('', error.message) }
  })
  return { started, refused }
}

export interface ManySentLine { id: string; sku: string; status: LineStatus; message: string | null; /** The plan or the shop changed: a second try alone would send what nobody saw. */ look: boolean }
export interface ManySentPlace { key: string; name: string; account: string | null; channel: string; counts: Partial<Record<LineStatus, number>>; total: number; bad: ManySentLine[]; /** Bad lines that are not in `bad`. */ more: number }
export interface ManySend { press: string; startedAt: string; open: boolean; stopped: boolean; counts: Record<LineStatus, number>; total: number; places: { total: number; done: number }; families: Array<{ id: string; sku: string; name: string; photo: string | null; places: ManySentPlace[] }> }
const STATUSES = ['WAITING', 'SENDING', 'SENT', 'LIVE', 'SAME', 'FAILED', 'UNKNOWN', 'STOPPED'] as const
const BAD = new Set<string>(['FAILED', 'UNKNOWN']), BAD_SHOWN = 3
const lookFirst = (message: string | null) => !!message && Object.values(LOOK_FIRST).some(words => words === message)
const runsOf = async (press: string) => {
  const runs = await prisma.mediaPublishRun.findMany({ where: { requestKey: { startsWith: keyOf(press) } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, productId: true, status: true, createdAt: true } })
  if (!runs.length) throw new WorkspaceScopeError('This send is not here any more.', 404)
  return runs
}

/** How far the press is: for each family and place what became of it, with the shop's own words where it failed. */
export async function readPhotosMany(press: string): Promise<ManySend> {
  const runs = await runsOf(press), roots = runs.map(r => r.productId)
  const [lines, products, photos] = await Promise.all([
    prisma.mediaPublishLine.findMany({ where: { runId: { in: runs.map(r => r.id) } }, orderBy: [{ placeKey: 'asc' }, { sku: 'asc' }], select: { id: true, runId: true, placeKey: true, channel: true, accountId: true, aliasKey: true, sku: true, status: true, message: true } }),
    prisma.product.findMany({ where: { id: { in: roots } }, select: { id: true, sku: true, name: true } }),
    prisma.productImage.findMany({ where: { productId: { in: roots }, mediaType: 'IMAGE' }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], distinct: ['productId'], select: { productId: true, url: true } }),
  ])
  const ids = (pick: (l: typeof lines[number]) => string) => [...new Set(lines.map(pick).filter(Boolean))]
  const [accounts, aliases] = await Promise.all([prisma.channelConnection.findMany({ where: { id: { in: ids(l => l.accountId) } }, select: { id: true, channelType: true, accountLabel: true, ebayStoreName: true, displayName: true, ebaySignInName: true, externalAccountId: true } }), prisma.productListingAlias.findMany({ where: { id: { in: ids(l => l.aliasKey) } }, select: { id: true, label: true } })])
  const counts = Object.fromEntries(STATUSES.map(s => [s, lines.filter(l => l.status === s).length])) as Record<LineStatus, number>
  const waits = (l: { status: string }) => l.status === 'WAITING' || l.status === 'SENDING'
  const families = runs.map(run => {
    const product = products.find(p => p.id === run.productId), own = lines.filter(l => l.runId === run.id)
    return { id: run.productId, sku: product?.sku ?? '', name: product?.name ?? product?.sku ?? 'A product that is not here any more', photo: photos.find(p => p.productId === run.productId)?.url ?? null, places: [...new Set(own.map(l => l.placeKey))].map((key): ManySentPlace => {
      const here = own.filter(l => l.placeKey === key), { channel, accountId, aliasKey } = here[0], bad = here.filter(l => BAD.has(l.status) || (l.status === 'STOPPED' && lookFirst(l.message))), account = accounts.find(a => a.id === accountId)
      return { key, channel, name: placeWords({ channel, marketplace: key.split(':')[2] ?? 'GLOBAL', alias: aliases.find(a => a.id === aliasKey) ?? null }), account: account ? connectionLabel(account).label : null, total: here.length,
        counts: Object.fromEntries(STATUSES.flatMap(s => { const n = here.filter(l => l.status === s).length; return n ? [[s, n]] : [] })),
        // Those that need a new look first: the window's button depends on them.
        bad: [...bad].sort((a, b) => Number(lookFirst(b.message)) - Number(lookFirst(a.message))).slice(0, BAD_SHOWN).map(l => ({ id: l.id, sku: l.sku, status: l.status as LineStatus, message: l.message, look: lookFirst(l.message) })), more: Math.max(0, bad.length - BAD_SHOWN) }
    }) }
  })
  const places = families.flatMap(f => f.places)
  return { press, startedAt: runs[0].createdAt.toISOString(), open: lines.some(waits), stopped: runs.some(r => r.status === 'STOPPED'), counts, total: lines.length, families,
    places: { total: places.length, done: places.filter(p => !p.counts.WAITING && !p.counts.SENDING).length } }
}

/** The last presses, newest first: a window that was closed finds its send again. */
export async function listPhotosMany(take = 3): Promise<Array<{ press: string; startedAt: string; products: number; open: boolean; failed: number }>> {
  const runs = await prisma.mediaPublishRun.findMany({ where: { requestKey: { startsWith: MANY }, createdAt: { gt: new Date(Date.now() - KEPT_DAYS * 86_400_000) } }, orderBy: { createdAt: 'desc' }, take: 2000, select: { id: true, requestKey: true, createdAt: true, status: true } })
  const pressOf = (key: string) => key.split(':')[1], presses = [...new Set(runs.map(r => pressOf(r.requestKey)))].slice(0, take)
  const shown = runs.filter(r => presses.includes(pressOf(r.requestKey)))
  const bad = shown.length ? await prisma.mediaPublishLine.groupBy({ by: ['runId'], where: { runId: { in: shown.map(r => r.id) }, status: { in: [...BAD] } }, _count: { _all: true } }) : []
  return presses.map(press => { const own = shown.filter(r => pressOf(r.requestKey) === press)
    return { press, startedAt: own.at(-1)!.createdAt.toISOString(), products: own.length, open: own.some(r => r.status === 'WAITING' || r.status === 'WORKING'), failed: bad.filter(b => own.some(r => r.id === b.runId)).reduce((n, b) => n + b._count._all, 0) } })
}

/** "Stop the rest": what waits is not sent. What is on its way at this moment ends by itself. */
export async function stopPhotosMany(press: string): Promise<ManySend> {
  await stopRuns((await runsOf(press)).filter(r => r.status === 'WAITING' || r.status === 'WORKING').map(r => r.id))
  return readPhotosMany(press)
}

/** "Try again" (what failed) or "Send the rest" (what was stopped): the photos of the press, never others that nobody saw here. */
export async function retryPhotosMany(press: string, input: { what: 'FAILED' | 'STOPPED'; ids: string[] }): Promise<{ started: number; refused: ManyRefusal[] }> {
  if (input.ids.length > MANY_AT_ONCE) throw new WorkspaceScopeError(`Send ${MANY_AT_ONCE} products at a time.`, 422)
  const runs = (await runsOf(press)).filter(r => input.ids.includes(r.productId)), refused: ManyRefusal[] = []
  const lines = await prisma.mediaPublishLine.findMany({ where: { runId: { in: runs.map(r => r.id) }, status: { in: input.what === 'STOPPED' ? ['STOPPED'] : [...BAD] } }, select: { id: true, runId: true, message: true } })
  const products = await prisma.product.findMany({ where: { id: { in: runs.map(r => r.productId) } }, select: { id: true, sku: true } })
  let started = 0
  await pool(runs, FAMILIES_AT_ONCE, async run => {
    const own = lines.filter(l => l.runId === run.id), again = own.filter(l => !lookFirst(l.message)), sku = products.find(p => p.id === run.productId)?.sku ?? 'A product'
    if (!own.length) return
    if (!again.length) { refused.push({ id: run.productId, sku, place: '', reason: own[0].message! }); return }
    try { await retryPhotoPublish(run.productId, run.id, { lineIds: again.map(l => l.id), sameOnly: true }); started++ } catch (error) { if (!(error instanceof WorkspaceScopeError)) throw error; refused.push({ id: run.productId, sku, place: '', reason: error.message }) }
  })
  return { started, refused }
}
