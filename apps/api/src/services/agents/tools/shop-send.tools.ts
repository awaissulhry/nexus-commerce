/**
 * Round 37 — shopify-changes (read) and send-shopify-changes: what waits in Nexus for a product that is in the Shopify store already, and sending it.
 *
 * The ways a product of the store gets a change from Nexus, and who takes which:
 *   the draft of the product sheet (metafields, vendor, tags, category, SEO, sales channels, translations, prices typed there), the listing's own
 *     title and description, the photos of the sheet, and of the photo plan where each colour is a product: "Review and synchronize" = this tool;
 *   the photo plan of a product that is ONE product in the store: "Send only the photos" = this tool hands it to the same worker;
 *   price, stock, status: their own tools, at once; a product of an existing colour gets its new sizes by the colour sync;
 *   the whole product again (new sizes, option names, content fields of a product that Nexus made): a person, on its Images page. That review shows
 *     no from → to for the price and the stock of every size that it writes in one go, so a request could not show either;
 *   a first publish: publish-listing.
 *
 * What a buyer sees waits for a person, always (person-locks.ts). look-again changes nothing in the store and follows the switch, but for a product
 * family with its automation on: fresh values switch that off, so a person decides (`personDecides`).
 */
import { createHash } from 'node:crypto'
import { FEATURES as F } from '@nexus/shared/permissions'
import { z } from 'zod'
import prisma from '../../../db.js'
import type { ShopChange } from '../../shopify/change-words.js'
import type { SendEnd, SendReview, SendTarget, SentField } from '../../shopify/shop-send.service.js'
import { personLockOf } from '../person-locks.js'
import type { AgentTool, ToolChange, ToolContext, ToolRequest, ToolResult, ToolUndo } from '../tool-types.js'
import { recordedUndo } from './undo-record.js'

const NAME = 'send-shopify-changes'
const NOTHING = 'Nothing was queued.'
const NOTHING_SENT = 'Nothing was sent.'
export const PRODUCTS_MAX = 20
const LINES_MAX = 20
/** Lines that a person must read (`MUST`): how many one request holds. One product has no smaller request, so it gets more. */
const MUST_MAX = 60
const MUST_MAX_ONE = 200
/** The Approvals page cuts a value at 2,000 signs without a word (approval-queue.service.ts): what is shorter than this stands there whole. */
const VALUE_MAX = 1_800
/** How long a request may look before it is asked, and how long one run may work. What is not done then is said, not hidden. */
const LOOK_MS = 45_000
const RUN_MS = 4 * 60_000

const say = (words: string, end = NOTHING): ToolResult => ({ ok: false, error: `${words.trim().replace(/[.\s]+$/, '')}. ${end}` })
/** A piece of a text; half a sign (an emoji is two) would be refused by the database. */
const piece = (text: string, from: number, to: number) => text.slice(from, to).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '').trim()
/** A text that is too long for the place says so, with its length; `at`: where it begins to be another text, which must be seen. */
function cut(text: string | null, max: number, at = 0): string | null {
  if (text === null || text.length <= max) return text
  const tail = ` (shortened here, ${text.length} signs in all)`
  if (at < max * 0.7) return `${piece(text, 0, max)} …${tail}`
  const head = piece(text, 0, Math.min(80, Math.floor(max / 4))), from = Math.max(0, Math.min(at - 60, text.length - max + head.length)), to = from + max - head.length
  return `${head} … ${piece(text, from, to)}${to < text.length ? ' …' : ''}${tail}`
}
/** From and to of one line, each cut so that the first place where they differ is in it. */
function cutPair(line: Pick<ShopChange, 'from' | 'to'>, from: number, to: number): { from: string | null; to: string | null } {
  const { from: a, to: b } = line, end = Math.min(a?.length ?? 0, b?.length ?? 0)
  let at = 0
  while (at < end && a![at] === b![at]) at++
  return { from: cut(a, from, at), to: cut(b, to, at) }
}
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
const listed = (names: readonly string[], max = 8) => (names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', '))
const languageName = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code } catch { return code } }
const label = (line: ShopChange) => `${line.of ? `${line.of}: ` : ''}${line.what}${line.language && (line.kind === 'text' || line.kind === 'link') ? ` (${languageName(line.language)})` : ''}`
const shown = (lines: readonly ShopChange[], from = 2000, to = 4000) => lines.map((line) => ({ ...(line.of ? { of: line.of } : {}), what: line.what, ...(line.language ? { language: line.language } : {}), ...cutPair(line, from, to), ...(line.also ? { also: line.also } : {}) }))
/** What a yes may cost: these lines stand first on the card, whole, and are never left out. A link or picture too: it can lead a buyer to another shop. */
const MUST: ReadonlySet<ShopChange['kind']> = new Set(['price', 'cost', 'stock', 'status', 'channels', 'photos', 'link'])
const changesIn = (lines: readonly ShopChange[]) => lines.filter((line) => !line.part).length
/** Three or more sizes with the same change make one line that names them all ("Price in 23 places: 100.00 → 99.00 for …"). */
function together(lines: readonly ShopChange[]): ShopChange[] {
  const groups = new Map<string, ShopChange[]>()
  for (const line of lines) { const key = line.of === null || line.part ? `${groups.size}` : JSON.stringify([line.what, line.from, line.to, line.also]); groups.set(key, [...(groups.get(key) ?? []), line]) }
  return [...groups.values()].flatMap((same) => {
    if (same.length < 3) return same
    const parts: string[][] = [[]]
    for (const { of } of same) { if (parts.at(-1)!.join(', ').length + of!.length > VALUE_MAX - 200) parts.push([]); parts.at(-1)!.push(of!) }
    return parts.map((names) => ({ ...same[0], of: null, what: `${same[0].what} in ${many(names.length, 'place')}`, to: `${same[0].to ?? 'nothing'} for ${names.join(', ')}` }))
  })
}
const RIGHT: Readonly<Record<string, string>> = { [F.productsImagesEdit]: 'change photos', [F.inventoryAdjust]: 'change stock' }

const storeArgs = {
  accountId: z.string().trim().min(1).max(64).optional().describe('the Shopify store account, only when the business has more than one (channel-connections)'),
  aliasKey: z.string().trim().min(1).max(64).optional().describe('a second listing of the product in the store (its alias key)'),
}

async function targetsOf(accountId: string, refs: readonly string[]): Promise<{ targets: SendTarget[]; out: Array<{ sku: string; why: string }> }> {
  const { shopProductsOf } = await import('../../shopify/shop-door.js')
  const { found, unknown, notThere } = await shopProductsOf(accountId, refs)
  const names = new Map((await prisma.product.findMany({ where: { id: { in: found.map((f) => f.productId) } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]))
  return { targets: found.map((f) => ({ ...f, name: names.get(f.productId) ?? f.sku })), out: [...unknown.map((sku) => ({ sku, why: 'Nexus has no such product' })), ...notThere.map((sku) => ({ sku, why: 'it is not in this store yet: publish-listing makes it there' }))] }
}

// ── shopify-changes ─────────────────────────────────────────────────

const changesInput = z.object({
  product: z.string().trim().min(1).max(191).optional().describe('one product (Nexus id or SKU; a size names its family): exactly what would go. Leave it out for the list of all products that wait'),
  ...storeArgs,
  cursor: z.string().trim().min(1).max(300).optional().describe('nextCursor of the answer before, for the next products of the list'),
})

const shopifyChanges: AgentTool = {
  name: 'shopify-changes',
  title: 'Changes that wait for the Shopify store',
  input: changesInput,
  requires: [F.productsView, F.listingsView],
  category: 'listings',
  riskTier: 'low',
  readOnly: true,
  openWorld: true,
  description:
    'What waits in Nexus for products that are in the Shopify store already: texts and fields saved with set-shopify-content, a title or description saved with set-listing-content, and photos. '
    + 'Without product: every product that waits, with how many fields, texts and photos, since when, and whether a send stopped half way; at most 50, then nextCursor. '
    + 'With product: exactly what would change in the store, line by line (from, to), sales channels by name, photos, what a shared photo text changes elsewhere, warnings, what stops it, and what goes another way. '
    + 'It sends nothing. To send, use send-shopify-changes. A price, stock and the status of a product do not wait here: they go at once with their own tools. A shared text (set-content) reaches only products that Nexus made; for the others give the listing its own text (set-listing-content).',
  async handler(args): Promise<ToolResult> {
    const a = args as z.infer<typeof changesInput>
    const { shopHeld, theShop } = await import('../../shopify/shop-door.js')
    const shop = await theShop(a.accountId)
    if ('error' in shop) return { ok: false, error: shop.error }
    const held = shopHeld()
    if (!a.product) {
      const { waitingChanges } = await import('../../shopify/waiting-changes.service.js')
      const page = await waitingChanges(shop.accountId, { cursor: a.cursor ?? null })
      return { ok: true, data: { store: shop.name, accountId: shop.accountId, ...(held ? { sending: held } : {}),
        products: page.families.map((f) => ({ productId: f.productId, sku: f.sku, name: f.name, ...(f.aliasKey ? { aliasKey: f.aliasKey } : {}), fields: f.fields, titleAndDescription: f.texts, photos: f.photos, ...(f.since ? { since: f.since } : {}), ...(f.half ? { halfSent: halfWords(f.half) } : {}), ...(f.photosStop ? { photosWait: f.photosStop } : {}) })),
        ...(page.textsNotRead ? { note: page.textsNotRead } : {}), ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        meaning: `${page.families.length ? '' : `Nothing waits${page.nextCursor ? ' among the products looked at so far' : ''}. `}The photo plan of a product that is one product in the store is compared when you ask for that product.` } }
    }
    const { targets, out } = await targetsOf(shop.accountId, [a.product])
    if (!targets.length) return { ok: false, error: `${out[0]?.sku ?? a.product}: ${out[0]?.why ?? 'not found'}.` }
    const [{ reviewForSend, LOOK_AGAIN }, { otherWays }, { withOneSchemaRead }] = await Promise.all([import('../../shopify/shop-send.service.js'), import('../../shopify/waiting-changes.service.js'), import('../../shopify/linked-products-gateway.js')])
    const target = targets[0], review = await withOneSchemaRead(shop.accountId, () => reviewForSend(target, shop.accountId, a.aliasKey ?? null)), ways = await otherWays(shop.accountId, target.productId, a.aliasKey ?? null)
    const next = review.state === 'READY' ? 'send-shopify-changes sends exactly this, after a person said yes.' : review.state === 'HALF' ? 'send-shopify-changes with action resume goes on: it reads the store first and sends only what is missing. A person says yes.' : review.state === 'BUSY' ? 'Somebody sends it at this moment. Ask again in a minute.' : review.lookAgain ? `Not as it stands: ${LOOK_AGAIN}.` : null
    return { ok: true, data: {
      store: shop.name, accountId: shop.accountId, product: { productId: target.productId, sku: target.sku, name: target.name, productsInTheStore: target.gids.length }, state: STATE[review.state], ...(held ? { sending: held } : {}),
      ...(review.half ? { halfSent: halfWords(review.half) } : {}), ...(review.stop ? { stopped: `${review.stop}.${/paus/i.test(review.stop) ? ' set-listing-stock with resume-sync lets a listing go again.' : ''}` } : {}),
      changes: shown(review.lines), ...(review.photos ? { photoPlan: { inTheStore: review.photos.now?.photos ?? null, after: review.photos.after.photos, ...(review.photos.why ? { why: review.photos.why } : {}) } } : {}),
      ...(review.warnings.length ? { warnings: review.warnings } : {}), ...(review.revision ? { revision: review.revision } : {}),
      ...(waysWords(ways).length ? { anotherWay: waysWords(ways) } : {}), ...(next ? { next } : {}),
    } }
  },
}
const STATE: Readonly<Record<SendReview['state'], string>> = { READY: 'waits to be sent', HALF: 'a send stopped half way', BUSY: 'is being sent at this moment', NOTHING: 'nothing waits', STOPPED: 'waits, and cannot go now' }
const halfWords = (half: { completed: number; total: number; error: string | null }) => `${half.completed} of ${half.total} changes are in the store${half.error ? `. It stopped: ${half.error}` : ''}`
function waysWords(ways: { madeByNexus: boolean; whole: string | null; notInStore: string[]; colours: boolean }): string[] {
  return [
    ...(ways.notInStore.length ? [`Sizes that the store does not have yet: ${listed(ways.notInStore)}. ${ways.colours ? 'Nexus adds them to their colour by itself while the colour sync is on; a new colour is made by a person (product, Colour products).' : 'A person adds them: this tool changes only what the store has.'}`] : []),
    ...(ways.madeByNexus ? ['Nexus made this product. A shared text that it follows goes by itself. Its option names and content fields go when a person sends the whole product again (product, Images, Review Shopify sync): that writes the price and the stock of every size too, so Claude does not do it.'] : []),
    ...(ways.whole ? [`The last send of the whole product is not confirmed: ${ways.whole}. A person looks at it on the Images page of the product.`] : []),
  ]
}

// ── send-shopify-changes ────────────────────────────────────────────

const ACTIONS = ['send', 'resume', 'look-again', 'put-back'] as const
const sendInput = z.object({
  action: z.enum(ACTIONS).optional().describe('send (default): what waits. resume: go on with a send that stopped half way. look-again: read the newest values of the store into Nexus when the store changed since; nothing is sent, and the automation of the product family goes off. put-back: only undo-change asks this'),
  products: z.array(z.string().trim().min(1).max(191)).min(1).max(PRODUCTS_MAX).optional().describe(`the products (Nexus id or SKU; a size names its family), at most ${PRODUCTS_MAX}. Look at each with shopify-changes first`),
  ...storeArgs,
  inEnglish: z.string().trim().min(1).max(5000).optional().describe('what the new texts say in English, for the person who says yes. Needed when a text that goes is not English'),
  changeId: z.string().trim().min(1).max(64).optional().describe('only for put-back: undo-change fills it in'),
})
type SendArgs = z.infer<typeof sendInput>
type Action = (typeof ACTIONS)[number]

interface Line { productId: string; sku: string; name: string; goes: boolean; why?: string; revision?: string; size?: number; lines?: ReturnType<typeof shown> }
interface Prepared { shop: { accountId: string; name: string }; aliasKey: string | null; reviews: SendReview[]; back: Map<string, SentField[]>; preview: Record<string, unknown> }
type Outcome = Prepared | { refusal: string }

const goesWith = (action: Action, review: SendReview): string | null => {
  if (review.state === 'BUSY') return 'somebody sends it at this moment'
  if (review.stop) return `${review.stop}${review.lookAgain ? `: ${LOOK}` : ''}`
  if (action === 'resume') return review.state === 'HALF' ? null : 'no send of it stands half: use action send'
  if (review.state === 'HALF') return `a send of it stopped half way (${review.half!.completed} of ${review.half!.total}): use action resume first`
  return review.state === 'READY' ? null : `nothing of it waits${review.photos?.why ? ` (photos: ${review.photos.why.replace(/[.\s]+$/, '')})` : ''}`
}
const LOOK = 'use action look-again, then ask for the send again'

async function prepare(args: SendArgs, ctx: ToolContext): Promise<Outcome> {
  const action: Action = args.action ?? 'send'
  if (action === 'put-back') return prepareBack(args, ctx)
  if (!args.products?.length) return { refusal: 'Name the products' }
  if (args.aliasKey && args.products.length > 1) return { refusal: 'aliasKey names one listing: ask for one product' }
  const { shopHeld, shopLacks, theShop } = await import('../../shopify/shop-door.js')
  const shop = await theShop(args.accountId)
  if ('error' in shop) return { refusal: shop.error }
  if (action !== 'look-again') { const no = shopHeld() ?? await shopLacks(shop.accountId, 'write_products'); if (no) return { refusal: no } }
  if (action === 'look-again' && !ctx.can(F.productsEdit)) return { refusal: 'This needs the right to edit products' }
  const { targets, out } = await targetsOf(shop.accountId, args.products)
  const { reviewForSend } = await import('../../shopify/shop-send.service.js')
  const lines: Line[] = out.map(({ sku, why }) => ({ productId: '', sku, name: sku, goes: false, why })), reviews: SendReview[] = [], automation: string[] = []
  // A request is looked at as long as somebody waits for the answer; the check before the run and the run itself look at all of it.
  const until = ctx.approvalId ? Infinity : Date.now() + LOOK_MS
  for (const target of targets) {
    const row: Line = { productId: target.productId, sku: target.sku, name: target.name, goes: false }
    lines.push(row)
    if (Date.now() > until) { row.why = 'it was not looked at in time: ask for it in another request'; continue }
    const review = await reviewForSend(target, shop.accountId, args.aliasKey ?? null, { photos: action === 'send' })
    if (action === 'look-again') {
      if (review.state === 'BUSY') { row.why = 'somebody sends it at this moment'; continue }
      row.goes = true; reviews.push(review)
      if (await automationOn(target, shop.accountId, args.aliasKey ?? null)) automation.push(target.sku)
      continue
    }
    const right = review.rights.find((need) => !ctx.can(need)), why = goesWith(action, review) ?? (right ? `the person who asks may not ${RIGHT[right]}` : null)
    if (why) { row.why = why; continue }
    row.goes = true; row.revision = review.revision!; row.size = changesIn(review.lines); row.lines = shown(review.lines, 300, targets.length > 1 ? 300 : 4000)
    reviews.push(review)
  }
  if (!reviews.length) return { refusal: lines.map((l) => `${l.sku}: ${l.why}`).join('; ') || 'No product of this request is in the store' }
  if (action === 'look-again') {
    const warnings = [
      ...reviews.flatMap((r) => (r.half ? [`${r.target.sku}: the send that stopped half way (${r.half.completed} of ${r.half.total}) is closed. What is not in the store yet waits again as a change.`] : [])),
      ...automation.map((sku) => `${sku}: this ${AUTOMATION_OFF}`),
    ]
    return { shop, aliasKey: args.aliasKey ?? null, reviews, back: new Map(), preview: {
      action, store: shop.name, accountId: shop.accountId, asked: lines.map((l) => l.productId || l.sku), summary: `Reads the newest values of the store ${shop.name} for ${reviews.length === 1 ? reviews[0].target.sku : many(reviews.length, 'product')} into Nexus. What waits stays; nothing is sent.${automation.length ? ` It switches off the automation of ${listed(automation)}.` : ''}`,
      products: lines, automation, ...(warnings.length ? { warnings } : {}),
      // A person decides it then (person-locks.ts `lockedByPreview`): what goes to the store by itself today would stop, and nobody would know.
      ...(automation.length ? { personDecides: `it switches off the automation of ${listed(automation)}` } : {}),
      note: 'Afterwards look again with shopify-changes: a change that the store has already drops out.' } }
  }
  const foreign = action === 'send' ? reviews.flatMap((r) => r.lines).filter((l) => l.kind === 'text' && l.to && !l.sameWords && l.language && !/^en\b/i.test(l.language)) : []
  // Asked for when it is asked, not when a yes is carried out: a text that came later makes it another send, and that is what is said then.
  if (foreign.length && !args.inEnglish && !ctx.approvalId) return { refusal: `inEnglish is needed: say in English what the new ${languageName(foreign[0].language!)} texts say (${listed([...new Set(foreign.map(label))])}), for the person who says yes` }
  const read = await previewOf(action, shop, reviews, lines, args.inEnglish ?? null, !!ctx.approvalId)
  return 'refusal' in read ? read : { shop, aliasKey: args.aliasKey ?? null, reviews, back: new Map(), preview: read.preview }
}

/** Does the family send its links and shared fields to the store by itself, or check them (`linked-automation.service.ts`)? Fresh values and a changed draft both switch that off. */
async function automationOn(target: SendTarget, accountId: string, aliasKey: string | null): Promise<boolean> {
  const { getLinkedWorkspace } = await import('../../shopify/linked-products.service.js')
  return ((await getLinkedWorkspace(target.productId, { accountId, market: 'GLOBAL', ...(aliasKey ? { aliasKey } : {}) })).automation?.mode ?? 'PAUSED') !== 'PAUSED'
}
const AUTOMATION_OFF = 'switches off the automation of the product family (it sends its links and shared fields to the store by itself). It stays off until a person starts it again on the product.'

/** The lines of the card, in their order: first what must be read, whole; then the texts and facts, of which a long one is cut and says so. */
function cardOf(reviews: readonly SendReview[], out: readonly Line[], one: SendReview | null): { rows: Array<ShopChange & { max: [number, number] }>; more: ShopChange[] } | { refusal: string } {
  const own = (r: SendReview, what: string) => (one ? what : `${r.target.sku} · ${what}`)
  const must = reviews.flatMap((r) => together(r.lines.filter((l) => MUST.has(l.kind))).map((l) => ({ ...l, of: l.of === null ? null : own(r, l.of), what: l.of === null ? own(r, l.what) : l.what })))
  const about = 'about prices, status, stock, sales channels, links or photos', page = 'A person sends it on the product sheet (Review and synchronize)'
  if (must.length > (one ? MUST_MAX_ONE : MUST_MAX)) return { refusal: `${must.length} lines ${about} must all be read, and one request holds ${one ? MUST_MAX_ONE : MUST_MAX}. ${one ? page : 'Ask for fewer products'}` }
  const long = must.find((l) => l.kind !== 'link' && Math.max(l.from?.length ?? 0, l.to?.length ?? 0) > VALUE_MAX + 100)
  if (long) return { refusal: `${label(long)} is too long to be read in a request. ${page}` }
  const first = must.map((l) => ({ ...l, max: [l.kind === 'link' ? VALUE_MAX : Infinity, l.kind === 'link' ? VALUE_MAX : Infinity] as [number, number] }))
  if (one) { const texts = one.lines.filter((l) => !MUST.has(l.kind)); return { rows: [...first, ...texts.slice(0, LINES_MAX).map((l) => ({ ...l, max: [VALUE_MAX, VALUE_MAX] as [number, number] }))], more: texts.slice(LINES_MAX) } }
  const row = (what: string, to: string | null) => ({ of: null, what, language: null, kind: 'fact' as const, from: null, to, max: [VALUE_MAX, VALUE_MAX + 150] as [number, number] })
  return { more: [], rows: [...first, ...reviews.flatMap((r) => {
    const texts = r.lines.filter((l) => !MUST.has(l.kind)), said: string[] = [], left: string[] = []
    for (const l of texts) {
      const { from, to } = cutPair(l, 60, 120), words = `${label(l)}: ${from ?? '(empty)'} → ${to ?? '(empty)'}`
      if (left.length || said.join('; ').length + words.length > VALUE_MAX - 500) left.push(label(l)); else said.push(words)
    }
    return texts.length ? [row(`${r.target.sku} · ${cut(r.target.name, 60)}`, [said.join('; '), ...(left.length ? [`Not shown here: ${listed(left.map((name) => name.slice(0, 50)))}. Ask for fewer products to see it`] : [])].filter(Boolean).join('. '))] : []
  }), ...out.map((l) => row(`${l.sku} (stays out)`, l.why ?? null))] }
}

/** What the person who decides reads: one sentence, then each line from → to. `asked`: a yes that is carried out now; it was read already. */
async function previewOf(action: Action, shop: { accountId: string; name: string }, reviews: SendReview[], lines: Line[], inEnglish: string | null, asked = false): Promise<{ preview: Record<string, unknown> } | { refusal: string }> {
  const one = lines.length === 1 ? reviews[0] : null, all = reviews.flatMap((r) => r.lines), out = lines.filter((l) => !l.goes), size = changesIn(all), card = cardOf(reviews, out, one)
  if ('refusal' in card && !asked) return card
  const drafts = await notOnSale(shop.accountId, reviews.flatMap((r) => r.target.gids))
  const seen = drafts === null ? 'Buyers see them as soon as they are in the store.' : drafts === 0 ? 'Buyers see them at once.' : drafts === reviews.flatMap((r) => r.target.gids).length ? 'The product is not active in the store: buyers do not see them yet.' : 'Buyers see them at once on the products that are active in the store.'
  const names = [...new Set(all.filter((l) => !l.part).map((l) => l.what))]
  const what = action === 'resume' ? 'Goes on with a send that stopped half way' : action === 'put-back' ? 'Puts the old values back' : null
  const summary = one ? `${what ? `${what}: ` : 'Sends '}${what ? one.target.sku : `${many(size, 'change')} of ${one.target.sku}`} to the Shopify store ${shop.name}${one.half ? ` (${one.half.completed} of ${one.half.total} are there)` : ''}: ${listed(names)}. ${seen}`
    : `${what ? `${what}: ` : 'Sends '}${many(size, 'change')} of ${many(reviews.length, 'product')} to the Shopify store ${shop.name}: ${listed(names)}.${out.length ? ` ${many(out.length, 'product stays', 'products stay')} out.` : ''} ${seen}`
  const { rows, more } = 'refusal' in card ? { rows: [], more: all } : card, changes: Record<string, { from: string | null; to: string | null }> = {}
  for (const line of rows) { let name = label(line); for (let n = 2; name in changes; n++) name = `${label(line)} (${n})`; changes[name] = cutPair(line, ...line.max) }
  const warnings = [...new Set([...reviews.flatMap((r) => r.warnings.map((w) => (reviews.length > 1 ? `${r.target.sku}: ${w}` : w))), ...reviews.flatMap((r) => r.lines.flatMap((l) => (l.also ? [`${reviews.length > 1 ? `${r.target.sku}: ` : ''}${label(l)}. ${l.also}`] : [])))])]
  return { preview: {
    action, store: shop.name, accountId: shop.accountId, asked: lines.map((l) => l.productId || l.sku), ...(one ? { sku: one.target.sku, product: one.target.name, revision: one.revision } : {}),
    // The database keeps the names of an object in an order of its own: `order` is the one to read.
    summary, changes, order: Object.keys(changes), ...(more.length ? { moreChanges: more.map(label) } : {}), ...(inEnglish ? { inEnglish } : {}), totals: { products: reviews.length, changes: size, ...(out.length ? { staysOut: out.length } : {}) },
    ...(warnings.length ? { warnings: warnings.length > 40 ? [...warnings.slice(0, 40), `${warnings.length - 40} more things to know are not shown here: ask for fewer products to see them.`] : warnings } : {}), products: lines,
    note: 'Nexus looks at the draft and at the store once more right before it sends. What changed since then does not go.',
  } }
}
/** How many of these products are not active in the store; null = the store did not say. */
async function notOnSale(accountId: string, gids: string[]): Promise<number | null> {
  try {
    const { shopifyAdmin } = await import('../../shopify/admin-client.js'), { graphql } = await shopifyAdmin(accountId)
    const { nodes } = await graphql('query NexusProductStates($ids:[ID!]!) { nodes(ids:$ids) { ... on Product { id status } } }', { ids: [...new Set(gids)].slice(0, 250) })
    return (nodes as Array<{ status?: string } | null>).filter((n) => n?.status !== 'ACTIVE').length
  } catch { return null }
}

// ── The way back ────────────────────────────────────────────────────

interface Recorded { accountId?: string; aliasKey?: string | null; products?: Array<{ productId: string; sku: string; fields: Array<Omit<SentField, 'before' | 'after'> & { value: string | null }>; photos: number }> }
/** The fields of a recorded send, each with its old and its new value. */
function pairs(change: ToolChange): Map<string, { sku: string; fields: SentField[]; photos: number }> {
  const before = (change.before ?? {}) as Recorded, after = (change.after ?? {}) as Recorded
  return new Map((after.products ?? []).map((p) => { const old = before.products?.find((o) => o.productId === p.productId)
    return [p.productId, { sku: p.sku, photos: p.photos, fields: p.fields.map(({ value, ...at }, i) => ({ ...at, before: old?.fields[i]?.value ?? null, after: value })) }] }))
}
const noWay = (field: SentField): string | null => (field.locale && field.fieldId.startsWith('metafield:') ? 'a translation of a store field' : field.before === null && (field.locale || ['title', 'descriptionHtml'].includes(field.fieldId)) ? 'a text that was not there before' : null)

async function prepareBack(args: SendArgs, ctx: ToolContext): Promise<Outcome> {
  const record = await recordedUndo(NAME, args.changeId, ctx.approvalId)
  if ('error' in record) return { refusal: record.error }
  if (!ctx.can(F.productsEdit)) return { refusal: 'This needs the right to edit products' }
  const { accountId, aliasKey = null } = record.change.after as Recorded
  const { shopHeld, theShop } = await import('../../shopify/shop-door.js')
  const shop = await theShop(accountId)
  if ('error' in shop) return { refusal: shop.error }
  const held = shopHeld()
  if (held) return { refusal: held }
  const { backInSale, reviewForSend, readSentNow, stillSent, backParts, skuReader } = await import('../../shopify/shop-send.service.js'), { shopifyAdmin } = await import('../../shopify/admin-client.js')
  const { changeLines } = await import('../../shopify/change-words.js'), { readLinkedStoreSchema } = await import('../../shopify/linked-products-gateway.js')
  const lines: Line[] = [], reviews: SendReview[] = [], back = new Map<string, SentField[]>(), left: string[] = []
  const { graphql } = await shopifyAdmin(shop.accountId), schema = await readLinkedStoreSchema(graphql)
  for (const [productId, sent] of pairs(record.change)) {
    const row: Line = { productId, sku: sent.sku, name: sent.sku, goes: false }
    lines.push(row)
    const fields = sent.fields.filter((f) => !noWay(f))
    left.push(...sent.fields.flatMap((f) => { const why = noWay(f); return why ? [`${sent.sku}: ${why} stays`] : [] }), ...(sent.photos ? [`${sent.sku}: the photos stay as they are now. Arrange them again on the Images page`] : []))
    if (!fields.length) { row.why = 'nothing of it can be put back from here'; continue }
    const target = (await targetsOf(shop.accountId, [productId])).targets[0]
    if (!target) { row.why = 'it is not in the store any more'; continue }
    row.name = target.name
    const now = await readSentNow(shop.accountId, fields), moved = fields.filter((f, i) => !stillSent(f, now[i]))
    if (moved.length) { row.why = 'somebody changed it in the store since'; continue }
    const review = await reviewForSend(target, shop.accountId, aliasKey, { photos: false }), onlyFields = fields.every((f) => f.fieldId.startsWith('metafield:'))
    if (review.half) { row.why = 'a send of it stands half: finish it first'; continue }
    if (review.size) { row.why = 'other changes wait for it now. Send them or take them out of the draft first, so that only the old values go'; continue }
    const stop = onlyFields ? review.stopFields : review.stop
    if (stop) { row.why = stop; continue }
    const parts = backParts(fields, schema), sale = await backInSale(shop.accountId, aliasKey, productId, parts)
    if (sale) { row.why = sale.replace(/[.\s]+$/, ''); continue }
    if (fields.some((f) => f.locale || !['title', 'descriptionHtml'].includes(f.fieldId)) && await automationOn(target, shop.accountId, aliasKey)) left.push(`${sent.sku}: this ${AUTOMATION_OFF}`)
    const words = await changeLines({ gql: graphql, accountId: shop.accountId, plan: parts, schema, skuOf: await skuReader(shop.accountId, aliasKey, productId), several: target.gids.length > 1 })
    row.goes = true; row.revision = createHash('sha256').update(JSON.stringify([args.changeId, fields])).digest('hex').slice(0, 24); row.size = changesIn(words); row.lines = shown(words, 300, 1000)
    back.set(productId, fields)
    reviews.push({ ...review, state: 'READY', lines: words, size: changesIn(words), revision: row.revision, warnings: [], stop: null })
  }
  if (!reviews.length) return { refusal: `The old values cannot go back: ${lines.map((l) => `${l.sku}: ${l.why}`).join('; ')}` }
  const read = await previewOf('put-back', shop, reviews, lines, null, !!ctx.approvalId)
  if ('refusal' in read) return read
  const { preview } = read
  return { shop, aliasKey, reviews, back, preview: { ...preview, changeId: args.changeId, ...(left.length ? { warnings: [...((preview.warnings as string[] | undefined) ?? []), ...left] } : {}) } }
}

const recordOf = (shop: { accountId: string }, aliasKey: string | null, ends: ReadonlyArray<{ target: SendTarget; end: SendEnd }>): ToolChange => {
  const side = (pick: 'before' | 'after') => ({ accountId: shop.accountId, aliasKey, products: ends.map(({ target, end }) => ({ productId: target.productId, sku: target.sku, photos: end.sentPhotos + (end.photoPress ? 1 : 0), fields: end.sent.map(({ before, after, ...at }) => ({ ...at, value: pick === 'before' ? before : after })) })) })
  return { before: side('before'), after: side('after') }
}

export const SEND_SHOPIFY_CHANGES_UNDO: ToolUndo = {
  async current(change) {
    const after = (change.after ?? {}) as Recorded, sent = pairs(change)
    if (!after.accountId || !after.products) return { missing: true }
    const { readSentNow, stillSent } = await import('../../shopify/shop-send.service.js')
    const products = []
    for (const p of after.products) {
      const fields = sent.get(p.productId)!.fields, now = fields.length ? await readSentNow(after.accountId, fields) : []
      products.push({ ...p, fields: p.fields.map((f, i) => (stillSent(fields[i], now[i]) ? f : { ...f, value: now[i] ?? null })) })
    }
    return { ...after, products }
  },
  request(change): ToolRequest | { refusal: string } {
    const all = [...pairs(change).values()]
    if (!all.some((p) => p.fields.some((f) => !noWay(f)))) return { refusal: all.some((p) => p.photos) ? 'Photos are not put back from here: arrange them again on the Images page of the product and send them.' : 'Nothing of this send can be put back from here: save the old values as a new change and send it.' }
    return { tool: NAME, args: { action: 'put-back', ...(change.id ? { changeId: change.id } : {}) } }
  },
}

// ── The run ─────────────────────────────────────────────────────────

function endWords({ target, end }: { target: SendTarget; end: SendEnd }): string {
  const photos = end.photoPress ? ' Its photos are on their way: Nexus sends them by itself, and shopify-changes shows when they are there.' : end.photosWhy ? ` Its photos did not go: ${end.photosWhy.replace(/[.\s]+$/, '')}.` : ''
  if (end.outcome === 'SENT') return `${target.sku}: ${end.total ? `${end.total === 1 ? 'the change is in the store and was' : `all ${end.total} changes are in the store and were`} read back.` : ''}${photos}`.trim()
  if (end.outcome === 'HALF') return `${target.sku}: ${end.done} of ${end.total} changes are in the store and were read back. It stopped: ${end.why}. ${end.refused ? 'If a value must change: action look-again first (nothing is sent, and the draft can be changed again), then save the new value and send. If it was something else: action resume goes on.' : 'Ask again with action resume.'}`
  return `${target.sku}: ${end.why}.`
}

async function run(plan: Prepared, action: Action, ctx: ToolContext, requestId: string): Promise<ToolResult> {
  const { draftOldValues, reviewForSend, sendReview } = await import('../../shopify/shop-send.service.js')
  const approved = new Map((((ctx.approvedPreview as { products?: Line[] } | null | undefined)?.products) ?? []).filter((l) => l.goes).map((l) => [l.productId, l.revision]))
  const until = Date.now() + RUN_MS, ends: Array<{ target: SendTarget; end: SendEnd }> = [], skipped: string[] = []
  const no = (why: string): SendEnd => ({ outcome: 'NOT_SENT', done: 0, total: 0, why, refused: false, sent: [], sentPhotos: 0, photoPress: null, photosWhy: null })
  for (const review of plan.reviews) {
    const { target } = review
    if (!approved.has(target.productId)) { skipped.push(target.sku); continue }
    if (approved.get(target.productId) !== review.revision) { ends.push({ target, end: no('it changed since you approved it (in Nexus or in the store). Ask again to see it as it is now') }); continue }
    if (Date.now() >= until) { ends.push({ target, end: no('the time of one request was up before its turn. Ask for it again') }); continue }
    const how = { accountId: plan.shop.accountId, aliasKey: plan.aliasKey, actor: ctx.userId ?? null, request: requestId, until }
    let go = review
    const old = plan.back.get(target.productId)
    if (action === 'put-back' && old) {
      try { await draftOldValues(target, plan.shop.accountId, plan.aliasKey, old, how.actor) } catch (error) { ends.push({ target, end: no(`the old values could not be saved: ${(error instanceof Error ? error.message : String(error)).replace(/[.\s]+$/, '')}`) }); continue }
      go = await reviewForSend(target, plan.shop.accountId, plan.aliasKey, { photos: false })
      const mine = new Set(old.map((f) => `${f.ownerId}|${f.fieldId}|${f.locale ?? ''}`)), theirs = goesBesides(go, mine)
      if (go.state !== 'READY' || theirs) { ends.push({ target, end: no(theirs ? 'somebody saved another change at this moment. The old values wait in Nexus as a draft: look with shopify-changes' : go.stop ?? 'the store has the old values already') }); continue }
    }
    ends.push({ target, end: await sendReview(go, how) })
  }
  // A product that was out in the preview never goes with this request; one that went out since is said.
  for (const line of (plan.preview.products as Line[]).filter((l) => !l.goes && approved.has(l.productId))) ends.push({ target: { productId: line.productId, sku: line.sku, name: line.name, gids: [] }, end: no(line.why ?? 'it cannot go now') })
  const count = (...how: Array<SendEnd['outcome']>) => ends.filter(({ end }) => how.includes(end.outcome)).length
  const words = [...ends].sort((a, b) => Number(a.end.outcome === 'SENT') - Number(b.end.outcome === 'SENT')).map(endWords).join(' ')
  const data = { store: plan.shop.name, products: ends.map(({ target, end }) => ({ productId: target.productId, sku: target.sku, state: end.outcome === 'SENT' ? 'in the store' : end.outcome === 'HALF' ? 'half sent' : end.outcome === 'BUSY' ? 'sent from another place' : 'not sent', changes: end.total, arrived: end.done, ...(end.photoPress ? { photos: 'on their way' } : {}), ...(end.why ? { why: end.why } : {}) })), ...(skipped.length ? { notAsked: skipped } : {}), result: words }
  const touched = ends.filter(({ end }) => ['SENT', 'HALF'].includes(end.outcome) || end.photoPress), change = touched.length ? recordOf(plan.shop, plan.aliasKey, touched) : undefined
  if (ends.length && count('SENT') === ends.length && !ends.some(({ end }) => end.photosWhy)) return { ok: true, data, change }
  return { ok: false, error: words || NOTHING_SENT, ...(change ? { data, change } : {}) }
}
/** Does this review hold anything beside these fields? */
function goesBesides(review: SendReview, mine: ReadonlySet<string>): boolean {
  const { changes, nativeEdits = [], mediaEdits = [], sheetGalleries = [] } = review.run.parts
  return mediaEdits.length > 0 || sheetGalleries.length > 0 || nativeEdits.some((e) => !mine.has(`${e.ownerId}|${e.translation?.fieldId ?? e.field}|${e.translation?.locale ?? ''}`))
    || changes.some((e) => !mine.has(`${e.ownerId}|metafield:${e.ownerId.includes('/ProductVariant/') ? 'PRODUCTVARIANT' : 'PRODUCT'}:${e.namespace}.${e.key}|`))
}

const inOneRead = async <T>(args: SendArgs, work: () => Promise<T>): Promise<T> => {
  const [{ theShop }, { withOneSchemaRead }] = await Promise.all([import('../../shopify/shop-door.js'), import('../../shopify/linked-products-gateway.js')])
  const shop = await theShop(args.accountId)
  return 'error' in shop ? work() : withOneSchemaRead(shop.accountId, work)
}

const sendShopifyChanges: AgentTool = {
  name: NAME,
  title: 'Send changes to the Shopify store',
  input: sendInput,
  requires: [F.productsPublish],
  category: 'listings',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPersonFor: personLockOf(NAME),
  openWorld: true,
  // Fields and texts go back as a new send; photos and stock do not, and buyers saw it in between.
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  consequencesFor: (args) => (args.action === 'look-again' ? { openWorld: false } : null),
  undo: SEND_SHOPIFY_CHANGES_UNDO,
  description:
    `Send what waits in Nexus to products that are in the Shopify store already, as "Review and synchronize" on the product sheet does: texts and fields, title and description, sales channels, photos. One product or up to ${PRODUCTS_MAX}, all that waits for each of them. `
    + 'Save the changes first (set-shopify-content, set-listing-content), look with shopify-changes, then ask for this: one change plan cannot save and send the same change. The preview shows every line from → to; give inEnglish when a text is not English. '
    + 'A person says yes in Nexus, always, also when Claude\'s changes need no approval: buyers see it. If the draft or the store changed since the yes, that product does not go. '
    + 'Each change is read back from the store; the answer says for each product: in the store, half sent, or not sent and why. After "half sent" ask with action resume: it reads the store first and never sends twice. '
    + 'When the store changed under a draft, action look-again reads its newest values (nothing is sent; it switches the automation of the product family off, and a person decides when one is on). Refused: a paused or closed listing, a price outside the limits of the product, an AI text that nobody reviewed. '
    + 'undo-change puts fields and texts back with a new send (a person again); photos are not put back. A new product goes with publish-listing.',
  async handler(args, ctx): Promise<ToolResult> {
    const a = args as SendArgs, plan = await inOneRead(a, () => prepare(a, ctx))
    return 'refusal' in plan ? say(plan.refusal) : { ok: true, preview: plan.preview }
  },
  async execute(args, ctx): Promise<ToolResult> {
    const a = args as SendArgs, action: Action = a.action ?? 'send'
    if (action !== 'look-again' && !ctx.approvedPreview) return say('This runs only after a person said yes to its preview', NOTHING_SENT)
    return inOneRead(a, async () => {
      // `approvalId` set: everything of the request is looked at, however long it takes.
      const plan = await prepare(a, { ...ctx, approvalId: ctx.approvalId ?? 'run' })
      if ('refusal' in plan) return say(plan.refusal, NOTHING_SENT)
      if (action !== 'look-again') return run(plan, action, ctx, ctx.approvalId ?? createHash('sha256').update(JSON.stringify(ctx.approvedPreview)).digest('hex').slice(0, 24))
      const [{ rebaseLinkedWorkspace, getLinkedWorkspace }, { reviewForSend }] = await Promise.all([import('../../shopify/linked-products.service.js'), import('../../shopify/shop-send.service.js')])
      const done: string[] = [], failed: string[] = []
      for (const { target } of plan.reviews) {
        const scope = { accountId: plan.shop.accountId, market: 'GLOBAL', ...(plan.aliasKey ? { aliasKey: plan.aliasKey } : {}) }
        try {
          const before = await getLinkedWorkspace(target.productId, scope), automatic = (before.automation?.mode ?? 'PAUSED') !== 'PAUSED'
          await rebaseLinkedWorkspace(target.productId, scope, before.revision)
          const now = await reviewForSend(target, plan.shop.accountId, plan.aliasKey)
          done.push(`${target.sku}: ${now.state === 'READY' ? `${many(changesIn(now.lines), 'change')} still ${changesIn(now.lines) === 1 ? 'waits' : 'wait'}` : now.stop ?? STATE[now.state]}${automatic ? '. Its automation is off now: a person starts it again on the product' : ''}`)
        } catch (error) { failed.push(`${target.sku}: ${(error instanceof Error ? error.message : String(error)).replace(/[.\s]+$/, '')}`) }
      }
      return failed.length ? { ok: false, error: `Not read again: ${failed.join('; ')}.${done.length ? ` Read: ${done.join('; ')}.` : ''} ${NOTHING_SENT}` } : { ok: true, data: { store: plan.shop.name, products: done, result: `The newest values of the store are in Nexus. ${NOTHING_SENT}` } }
    })
  },
}

export const SHOP_SEND_TOOLS: AgentTool[] = [shopifyChanges, sendShopifyChanges]
