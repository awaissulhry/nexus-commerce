/**
 * Send what waits in Nexus to a product that is in the Shopify store already, for a caller without a page (Claude's `send-shopify-changes`).
 *
 * It is NOT a second way. The plan, the start, each step and the read-back are the ones of "Review and synchronize" on the product sheet
 * (`linked-products.service.ts`), the photos of the photo plan go through "Send only the photos" (`images/photos-many.service.ts`). Here is only
 * what the page does in the browser: look, compare with what was approved, start, go on step by step until Shopify's read-back says VERIFIED,
 * and say what is true when it stops half way.
 *
 * Once: the start is one versioned write of the listing row, each step holds a lease, and every step reads the store before it writes. A page or a
 * second run at the same moment meets the first one's send and starts nothing. After an answer that never came nothing is sent again from here:
 * the send stands half, and a person says yes to `resume`, which reads the store first and sends only what is missing.
 */
import { createHash } from 'node:crypto'
import { informationMetafieldId, informationRegistry, nativeTranslationKeys, type InformationRow, type NativeEdit } from '@nexus/shared/shopify-information'
import { applyInformationCells } from '@nexus/shared/shopify-information-editing'
import { FEATURES as F } from '@nexus/shared/permissions'
import type { ShopifyStoreSchema } from '@nexus/shared/shopify-linked-products'
import prisma from '../../db.js'
import type { ManyPlace } from '../images/photos-many.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { priceRefusalFor } from '../price-bounds.service.js'
import { shopifyAdmin } from './admin-client.js'
import { changeLines, planSize, type PlanParts, type ShopChange } from './change-words.js'
import { contentDestination, object, PUBLISH_KEY, type ContentScope } from './content-workspace.service.js'
import { nativeEditArrived, readInformation, readInformationNativeOwners } from './information-gateway.js'
import { readTranslationResources } from './information-translations.js'
import { readLinkedFields, readLinkedStoreSchema } from './linked-products-gateway.js'
import { advanceLinkedSync, beginLinkedSync, getLinkedWorkspace, reviewLinkedSend, saveLinkedWorkspace } from './linked-products.service.js'
import { familyListings, priceInSale, variantListings, type FamilyRow } from './price-in-sale.js'
import { listingShopifyProductId, shopifyProductOwners } from './product-owner-row.js'
import { sameHtml, sameWords } from './same-html.js'
import type { ShopProduct } from './shop-door.js'
import { nobodyKnows } from './unclear-answer.js'

export interface SendTarget extends ShopProduct { name: string }
export const LOOK_AGAIN = 'action look-again reads the newest values of the store into Nexus (nothing is sent); then ask for the send again'
const short = (value: unknown) => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 24)
const wordsOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).trim().replace(/[.\s]+$/, '')
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export type SendState = 'READY' | 'HALF' | 'BUSY' | 'NOTHING' | 'STOPPED'
export interface SendReview {
  target: SendTarget
  state: SendState
  /** What would change in the store, in words. For a send that stands half: all that it holds. */
  lines: ShopChange[]
  size: number
  warnings: string[]
  /** Why nothing of it can go now. */
  stop: string | null
  /** The same for a send of metafields only: a paused listing still sends those. */
  stopFields: string | null
  /** The store moved since the draft was made: only a fresh look helps. */
  lookAgain: boolean
  half: { completed: number; total: number; error: string | null; status: 'RUNNING' | 'UNVERIFIED' } | null
  /** The photo plan of a product that is one product in the store. */
  photos: ManyPlace | null
  /** A send that a person said yes to is still this one: the draft and the store have not moved. */
  revision: string | null
  /** Rights beside `products.publish`, as the page's door asks them. */
  rights: Array<typeof F.productsImagesEdit | typeof F.inventoryAdjust>
  run: { workspace: string; plan: string | null; operation: string | null; parts: PlanParts }
}
const scopeOf = (accountId: string, aliasKey: string | null): ContentScope => ({ accountId, market: 'GLOBAL', ...(aliasKey ? { aliasKey } : {}) })

const familyOf = (accountId: string, aliasKey: string | null, familyId: string) => familyListings(prisma, { accountId, aliasKey, familyId })
/** The store products of THIS listing of the family: a second listing (alias) is another product, not another colour. */
const gidsOf = (rows: readonly FamilyRow[], target: SendTarget): string[] => { const own = [...new Set(rows.flatMap((r) => listingShopifyProductId(r) ?? []))]; return own.length ? own : target.gids }

/** Sentences of the page that say how it works inside; a person who decides needs what changes. */
const INNER = /atomic compare-and-set|multiple operations/

export async function reviewForSend(target: SendTarget, accountId: string, aliasKey: string | null, options: { photos?: boolean } = {}): Promise<SendReview> {
  const empty: SendReview = { target, state: 'STOPPED', lines: [], size: 0, warnings: [], stop: null, stopFields: null, lookAgain: false, half: null, photos: null, revision: null, rights: [], run: { workspace: '', plan: null, operation: null, parts: { changes: [] } } }
  const scope = scopeOf(accountId, aliasKey)
  let seen: Awaited<ReturnType<typeof reviewLinkedSend>>
  try { seen = await reviewLinkedSend(target.productId, scope) } catch (error) {
    const moved = error instanceof WorkspaceScopeError && error.statusCode === 409
    return { ...empty, stop: error instanceof WorkspaceScopeError ? wordsOf(error) : `Nexus could not read the store: ${wordsOf(error)}`, lookAgain: moved }
  }
  const { graphql } = await shopifyAdmin(accountId), schema = await readLinkedStoreSchema(graphql)
  const parts: PlanParts = seen.plan ?? seen.half.plan, rows = await familyOf(accountId, aliasKey, target.productId), owners = variantListings(rows, target.productId), several = gidsOf(rows, target).length > 1
  const lines = await changeLines({ gql: graphql, accountId, plan: parts, schema, skuOf: (gid) => owners.get(gid)?.product.sku ?? null, several })
  const rights: SendReview['rights'] = []
  if (parts.mediaEdits?.length || parts.sheetGalleries?.length) rights.push(F.productsImagesEdit)
  if (parts.nativeEdits?.some((e) => e.field === 'inventory')) rights.push(F.inventoryAdjust)
  const base = { ...empty, lines, size: planSize(parts), rights, stop: seen.stop?.replace(/[.\s]+$/, '') ?? null, stopFields: seen.stopFields?.replace(/[.\s]+$/, '') ?? null }
  if (seen.half) return { ...base, state: seen.half.busy ? 'BUSY' : base.stop ? 'STOPPED' : 'HALF', half: { completed: seen.half.completed, total: seen.half.total, error: seen.half.error, status: seen.half.status },
    revision: short(['resume', seen.half.id]), run: { workspace: seen.workspace.revision, plan: null, operation: seen.half.id, parts } }
  const plan = seen.plan!
  // A price leaves Nexus only inside the product's own floor and ceiling, as from every other sender.
  for (const edit of plan.nativeEdits ?? []) if (edit.field === 'price' && !base.stop) {
    const product = owners.get(edit.ownerId)?.product, refusal = product ? await priceRefusalFor({ price: Number(edit.nextValue), productId: product.id, channel: 'Shopify', sku: product.sku, market: { channel: 'SHOPIFY', marketplace: 'GLOBAL' } }) : null
    if (refusal) base.stop = refusal.replace(/[.\s]+$/, '')
  }
  // A family that shows each colour as its own product has its photos in the plan above already.
  const photos = options.photos === false || aliasKey || several || plan.sheetGalleries?.length ? null : await planPhotos(target.productId, accountId)
  const publishing = object(object(rows.find((r) => r.productId === target.productId)?.platformAttributes)[PUBLISH_KEY])
  if (publishing.status === 'PUBLISHING' && Date.now() - Date.parse(publishing.lastCheckpointAt ?? publishing.startedAt) < 20 * 60_000) base.stop ??= 'the whole product is being sent from its Media page at this moment. Wait until that is done'
  const goes = base.size > 0 || photos?.state === 'GO'
  if (photos?.state === 'GO') { rights.push(F.productsImagesEdit); base.lines.push({ of: null, what: 'Photos', language: null, kind: 'photos', from: photos.now ? `${photos.now.photos}` : null, to: `${photos.after.photos}, as the photo plan has them (${photos.changed} ${photos.changed === 1 ? 'change' : 'changes'})`, ...(photos.note ? { also: photos.note } : {}) }) }
  return { ...base, state: base.stop && goes ? 'STOPPED' : goes ? 'READY' : 'NOTHING', photos, warnings: [...plan.warnings.filter((w) => !INNER.test(w) && w !== seen.stop), ...(photos?.ask ? [photos.ask] : [])],
    revision: goes ? short([base.size ? plan.revision : null, photos?.state === 'GO' ? photos.seen : null]) : null, run: { workspace: seen.workspace.revision, plan: plan.revision, operation: null, parts } }
}

/** The photo plan of the product for this store; a place that Nexus has not looked at lately is looked at now, behind the answer. */
async function planPhotos(productId: string, accountId: string): Promise<ManyPlace | null> {
  const { isOnMediaPlan } = await import('../images/media-plan-switch.js')
  if (!(await isOnMediaPlan(productId))) return null
  const { planPhotosMany } = await import('../images/photos-many.service.js')
  const place = (await planPhotosMany([productId])).families[0]?.places.find((p) => p.group === `SHOPIFY|GLOBAL|${accountId}` && !p.mark) ?? null
  if (place?.state === 'LOOK' && !place.reading) {
    const { askLiveRead } = await import('../images/media-live.service.js')
    await askLiveRead(productId, { key: place.key }).catch(() => undefined)
  }
  return place
}

// ── What was sent, for the record and its way back ──────────────────

/** One field that arrived in the store: what stood there and what stands there now. `locale`: a translation. */
export interface SentField { ownerId: string; productGid: string; fieldId: string; locale: string | null; before: string | null; after: string | null }
/** The fields of the first `done` steps of a send, in the order in which it goes (`advanceLinkedSync`: fields, product fields, photos). */
export function sentFields(plan: PlanParts, done: number): { fields: SentField[]; photos: number } {
  const native = plan.nativeEdits ?? [], first = plan.changes.slice(0, done), second = native.slice(0, Math.max(0, done - plan.changes.length))
  return { photos: Math.max(0, done - plan.changes.length - native.length), fields: [
    ...first.map((e) => ({ ownerId: e.ownerId, productGid: e.ownerId.includes('/Product/') ? e.ownerId : '', fieldId: informationMetafieldId(e.ownerId.includes('/ProductVariant/') ? 'PRODUCTVARIANT' : 'PRODUCT', e.namespace, e.key), locale: null, before: e.value, after: e.nextValue })),
    // Stock moves with every order, and a cost is not kept in a record that others may read: neither has a way back from here.
    ...second.filter((e) => e.field !== 'inventory' && e.field !== 'cost').map((e) => ({ ownerId: e.ownerId, productGid: e.productId, fieldId: e.translation?.fieldId ?? e.field, locale: e.translation?.locale ?? null, before: e.value, after: e.nextValue })),
  ] }
}

export type SendOutcome = 'SENT' | 'HALF' | 'NOT_SENT' | 'BUSY'
export interface SendEnd { outcome: SendOutcome; done: number; total: number; why: string | null; /** HALF, and a clear no: going on would meet the same no. */ refused: boolean; sent: SentField[]; sentPhotos: number; /** The press of "Send only the photos": its worker goes on by itself. */ photoPress: string | null; photosWhy: string | null }
const RACE = /^Another editor changed this family/
/** The versioned row moved under us (a stock number of the same listing, for example): nothing was refused by anybody, look and go on. */
const raced = (error: unknown) => error instanceof WorkspaceScopeError && RACE.test(error.message)

export interface SendHow { accountId: string; aliasKey: string | null; actor: string | null; /** Names the photo press: the same request started again starts nothing twice. */ request: string; until: number; pauseMs?: number }
/** Sends what `review` holds. `review` is fresh (its revision was compared with the approved one a moment ago). Never throws for a refusal. */
export async function sendReview(review: SendReview, how: SendHow): Promise<SendEnd> {
  const { target } = review, scope = scopeOf(how.accountId, how.aliasKey)
  const end: SendEnd = { outcome: 'SENT', done: 0, total: review.half ? review.half.total : review.size, why: null, refused: false, sent: [], sentPhotos: 0, photoPress: null, photosWhy: null }
  if (review.half || review.size) {
    let current = review, operation = review.run.operation
    for (let tries = 0; !operation; tries++) {
      try { operation = (await beginLinkedSync(target.productId, scope, { expectedRevision: current.run.workspace, planRevision: current.run.plan }, 'MANUAL', how.actor)).operation?.id ?? null; if (!operation) return { ...end, outcome: 'NOT_SENT', why: 'nothing waits any more' } } catch (error) {
        if (!(error instanceof WorkspaceScopeError)) return { ...end, outcome: 'NOT_SENT', why: wordsOf(error) }
        // Nothing left Nexus yet. The row of the listing moves with every stock number: look again, and go only when it is still the same send.
        const now = await reviewForSend(target, how.accountId, how.aliasKey, { photos: false })
        if (now.half) return { ...end, outcome: 'BUSY', done: now.half.completed, total: now.half.total, why: `the same product is being sent from another place at this moment (${now.half.completed} of ${now.half.total}). This request sent nothing` }
        if (now.state === 'NOTHING') return { ...end, outcome: 'NOT_SENT', why: 'somebody sent these changes a moment ago: the store has them. This request sent nothing' }
        if (now.stop) return { ...end, outcome: 'NOT_SENT', why: now.stop }
        if (now.run.plan !== current.run.plan) return { ...end, outcome: 'NOT_SENT', why: 'the draft or the store changed at this moment' }
        if (tries >= 5) return { ...end, outcome: 'NOT_SENT', why: 'the numbers of this listing changed again and again at this moment. Ask again in a minute' }
        current = now
      }
    }
    await advance(target.productId, scope, operation, how, end)
    const sent = sentFields(current.run.parts, end.done)
    end.sent = await asTheStoreKeepsIt(how.accountId, sent.fields); end.sentPhotos = sent.photos
    if (end.outcome !== 'SENT') return end
  }
  if (review.photos?.state === 'GO' && review.photos.seen) {
    const { startPhotosMany } = await import('../images/photos-many.service.js')
    const { started, refused } = await startPhotosMany({ press: how.request, families: [{ id: target.productId, places: [{ key: review.photos.key, seen: review.photos.seen }] }] }, how.actor)
    if (started.length) end.photoPress = how.request
    else end.photosWhy = refused.map((r) => r.reason).join(' ') || 'the photos could not be handed over'
    if (!started.length && !review.size) { end.outcome = 'NOT_SENT'; end.why = end.photosWhy.replace(/[.\s]+$/, '') }
  }
  return end
}

/** Step after step until Shopify's read-back says VERIFIED, the time is up, or something refuses. Writes into `end` what is true then. */
async function advance(productId: string, scope: ContentScope, operationId: string, how: SendHow, end: SendEnd): Promise<void> {
  const pause = how.pauseMs ?? 1000
  let idle = 0, races = 0, waits = 0
  const stopped = async (why: string, refused = false) => {
    const now = await getLinkedWorkspace(productId, scope).catch(() => null), operation = now?.operation?.id === operationId ? now.operation : null
    if (operation) { end.done = operation.completed; end.total = operation.total }
    if (operation?.status !== 'VERIFIED') { end.outcome = 'HALF'; end.why = why; end.refused = refused }
  }
  for (;;) {
    if (Date.now() >= how.until) return stopped('the time of one request was up')
    try {
      const { operation } = await advanceLinkedSync(productId, scope, operationId, false, how.actor)
      if (!operation || operation.id !== operationId) return stopped('somebody started this product over')
      idle = operation.completed === end.done ? idle + 1 : 0
      end.done = operation.completed; end.total = operation.total; races = 0; waits = 0
      if (operation.status === 'VERIFIED') return
      // Shopify sorts photos in a job of its own: nothing moves until it is done.
      if (idle) await sleep(pause)
      if (idle > 60) return stopped('Shopify still sorts the photos')
    } catch (error) {
      if (raced(error) && races++ < 5) { await sleep(Math.min(200 * races, pause)); continue }
      // Another run or the page holds this very step: it goes on there, and this one only looks.
      if (error instanceof WorkspaceScopeError && /already running/.test(error.message)) { if (++waits > 60) return stopped('somebody else works on it at this moment'); await sleep(pause); continue }
      return stopped(`${wordsOf(error)}${nobodyKnows(error) ? '. Nobody knows whether the change after them arrived: resume reads the store first and sends only what is missing' : ''}`, !nobodyKnows(error))
    }
  }
}

// ── The way back ────────────────────────────────────────────────────

const native = new Set(['title', 'descriptionHtml'])
/** `metafield:PRODUCT:custom.flag` → its owner, namespace and key. */
const addressOf = (f: SentField) => { const [namespace, ...key] = f.fieldId.split(':').slice(2).join(':').split('.'); return { ownerId: f.ownerId, namespace, key: key.join('.') } }
/** What the store holds in these fields now. A field whose owner is gone is `undefined`. */
export async function readSentNow(accountId: string, fields: readonly SentField[]): Promise<Array<string | null | undefined>> {
  const { graphql } = await shopifyAdmin(accountId), out: Array<string | null | undefined> = fields.map(() => undefined)
  const meta = fields.map((f, i) => ({ f, i })).filter(({ f }) => f.fieldId.startsWith('metafield:') && !f.locale), plain = fields.map((f, i) => ({ f, i })).filter(({ f }) => !f.fieldId.startsWith('metafield:') && !f.locale), local = fields.map((f, i) => ({ f, i })).filter(({ f }) => f.locale)
  if (meta.length) (await readLinkedFields(graphql, meta.map(({ f }) => addressOf(f)))).forEach((live, n) => { out[meta[n].i] = live.value })
  if (plain.length) {
    const rows = await readInformationNativeOwners(graphql, plain.map(({ f }) => f.ownerId), plain.map(({ f }) => f.fieldId))
    for (const { f, i } of plain) out[i] = rows.find((r) => r.id === f.ownerId)?.values[f.fieldId]
  }
  for (const locale of new Set(local.map(({ f }) => f.locale!))) {
    const mine = local.filter(({ f }) => f.locale === locale), own = mine.filter(({ f }) => !f.fieldId.startsWith('metafield:')), resources = await readTranslationResources(graphql, own.map(({ f }) => f.ownerId), locale)
    for (const { f, i } of own) out[i] = resources.get(f.ownerId)?.translations.find((t: { key: string; market: unknown }) => t.key === nativeTranslationKeys[f.fieldId] && t.market === null)?.value ?? null
  }
  return out
}
/**
 * Does the store still hold what was sent, for the way back? A description in Shopify's own spelling is the same description; one with the same words
 * and another layout, link or picture is somebody's later work, and the old text must not wipe it.
 */
export const stillSent = (field: SentField, live: string | null | undefined): boolean => live !== undefined && (field.fieldId === 'descriptionHtml' ? sameHtml(live, field.after) : nativeEditArrived({ ownerId: field.ownerId, productId: field.ownerId, ownerLabel: '', field: field.fieldId as NativeEdit['field'], value: field.before, nextValue: field.after }, live))
/**
 * Shopify may take markup out of a description that it accepts. What it keeps is what was sent, for the record: compared with our own spelling, a
 * description that nobody touched would look changed. Read right after the send; another text than ours is never taken for ours.
 */
async function asTheStoreKeepsIt(accountId: string, sent: SentField[]): Promise<SentField[]> {
  const texts = sent.filter((f) => f.fieldId === 'descriptionHtml')
  if (!texts.length) return sent
  const live = await readSentNow(accountId, texts).catch(() => [])
  return sent.map((f) => { const now = live[texts.indexOf(f)]; return f.fieldId === 'descriptionHtml' && now && sameWords(now, f.after) ? { ...f, after: now } : f })
}
/** Why a price of these fields cannot go back now: a sale of Nexus runs on it. */
export const backInSale = (accountId: string, aliasKey: string | null, familyId: string, plan: PlanParts) => priceInSale(prisma, { accountId, aliasKey, familyId }, plan.nativeEdits)

/** The way back of a send as a plan, only to say it in words: what the store has now → what stood there before. */
export function backParts(fields: readonly SentField[], schema: ShopifyStoreSchema): PlanParts {
  const registry = informationRegistry(schema)
  return {
    changes: fields.filter((f) => f.fieldId.startsWith('metafield:')).map((f) => ({ ...addressOf(f), type: registry.find((r) => r.id === f.fieldId)?.type ?? '', value: f.after, nextValue: f.before, compareDigest: null, ownerLabel: 'A size' })),
    nativeEdits: fields.filter((f) => !f.fieldId.startsWith('metafield:')).map((f) => ({ ownerId: f.ownerId, productId: f.productGid || f.ownerId, ownerLabel: 'A size', field: (f.locale ? 'translation' : f.fieldId) as NativeEdit['field'], value: f.after, nextValue: f.before,
      ...(f.locale ? { translation: { resourceId: f.ownerId, fieldId: f.fieldId, key: nativeTranslationKeys[f.fieldId], locale: f.locale, digest: '-' } } : {}) })),
  }
}
/** The Nexus SKU of each store variant of a family. */
export async function skuReader(accountId: string, aliasKey: string | null, familyId: string): Promise<(gid: string) => string | null> {
  const owners = variantListings(await familyOf(accountId, aliasKey, familyId), familyId)
  return (gid) => owners.get(gid)?.product.sku ?? null
}

/**
 * Puts the old values of a send back as what waits in Nexus: a title or description becomes the listing's own text again as it was, every other
 * field a cell of the draft (the information editor's own command and save). Nothing is sent here; the caller sends it as any other change.
 */
export async function draftOldValues(target: SendTarget, accountId: string, aliasKey: string | null, fields: readonly SentField[], actor: string | null): Promise<void> {
  const scope = scopeOf(accountId, aliasKey), destination = await contentDestination(target.productId, scope), { graphql } = await shopifyAdmin(accountId), schema = await readLinkedStoreSchema(graphql)
  const texts = fields.filter((f) => native.has(f.fieldId)), cells = fields.filter((f) => !native.has(f.fieldId))
  if (texts.length) {
    const rows = await familyOf(accountId, aliasKey, target.productId), { writeContent } = await import('../pim/content-write.js')
    const owner = shopifyProductOwners([...rows].sort((a, b) => a.product.sku.localeCompare(b.product.sku) || a.id.localeCompare(b.id)), (l) => listingShopifyProductId(l), (l) => !!l.product.parentId)
    for (const f of texts) {
      const row = owner.get(f.ownerId)
      if (!row || f.before === null) continue
      const language = f.locale ?? schema.locales.find((l) => l.primary)!.locale
      await writeContent({ productId: row.productId, label: f.fieldId === 'title' ? 'Title' : 'Description', values: { [f.fieldId === 'title' ? 'title' : 'description']: f.before }, userId: actor, state: 'reviewed', queueOutbound: false, reason: 'mcp:send-shopify-changes',
        address: { tier: 'pin', language, coordinate: { channel: 'SHOPIFY', market: destination.marketplace, accountId, ...(aliasKey ? { aliasId: aliasKey } : {}) } } } as Parameters<typeof writeContent>[0])
    }
  }
  if (!cells.length) return
  const registry = informationRegistry(schema), workspace = await getLinkedWorkspace(target.productId, scope)
  let draft = workspace.draft
  for (const locale of new Set(cells.map((c) => c.locale))) {
    const rows: InformationRow[] = (await readInformation(graphql, gidsOf(await familyOf(accountId, aliasKey, target.productId), target), schema, locale ?? undefined)).rows
    draft = applyInformationCells(draft, cells.filter((c) => c.locale === locale).map((c) => {
      const row = rows.find((r) => r.id === c.ownerId), field = registry.find((f) => f.id === c.fieldId)
      if (!row || !field) throw new WorkspaceScopeError('A field of this change is not in the store any more.')
      return { row, field, value: c.before }
    }), rows, false)
  }
  await saveLinkedWorkspace(target.productId, scope, { draft, expectedRevision: workspace.revision }, actor)
}
