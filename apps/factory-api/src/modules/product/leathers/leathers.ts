import type { Prisma } from '@nexus/factory-db'
import { inWords, DomainError, InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { LeatherRow, LeathersBody, LeathersView } from '@nexus/factory-domain/product/leathers/contracts'
import {
  isLeatherGroupCode,
  itemsOfValues,
  LEATHER_GROUP_DESCRIPTION,
  LEATHER_GROUP_PREFIX,
  LEATHER_HELD_WORDS,
  LEATHER_REFUSAL_WORDS,
  leatherGroupCode,
  leatherGroupNames,
  leatherOrder,
  leathersPlan,
  leathersRefusal,
  leathersTwice,
  replacePlan,
  type LeatherItemFacts,
  type LeatherRefused,
  type ReplaceEffectFacts,
} from '@nexus/factory-domain/product/leathers/rules'
import type { Words } from '@nexus/factory-domain/product/options/rules'
import { mainMaterialNamesOf, type MainMaterialLine } from '@nexus/factory-domain/product/sheet/paper'
import type { RevisionStatus } from '@nexus/factory-domain/product/styles/revisions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { lockMaterials } from '../bom/store'
import { assertMayEditDraft, mayDesign, mayManage, newestRevisionStatus } from '../drafts/may-edit'
import { requireEditRule } from '../lifecycle/edit-rule'
import { bumpValue, contextOf, lockGroupShared, namesOf, optionsGuarded, type Db } from '../options/store'
import { readStyle } from '../styles/store'
import { mayTake, othersMaterials, readsLibrary } from '../materials/pick'
import { leathersNotInList } from './in-list'

/**
 * owr-s4-5a (lane owr-, S4 step 1 = C9; brief owr-s4-server-B.md § 1 + § 6 "Shape", S4 lead answers 1 and 2; design mat.js "Main
 * material: the leathers this product can be made in. The customer picks one on the order line."):
 *
 *   GET /product/styles/:styleId/leathers   product.styles.view (record): the product's leathers (one per ACTIVE value of its
 *                                           leather group, the main one first), the leathers it may be made in (the chips), and
 *                                           whether the person may change them (else why, in words)
 *   PUT /product/styles/:styleId/leathers   the draft rule (drafts/may-edit.ts, as PATCH style) { version (the style's), itemIds }:
 *                                           ONE command, see `setLeathers`
 *
 * The product's leather group (factory-domain product/leathers/rules): its OWN group LEATHER-<code> (offered by no other product),
 * else the first group of its ACTIVE offers that takes a MATERIAL (a library group other products offer too: read only here,
 * SHARED_GROUP). AgreedPrice.materialValueId (BASE) and an order line's leather (its SalesOrderLineOption) name the values: a
 * leather taken out is ARCHIVED, never deleted, and put back it is the SAME value again. `leathersOf` is the one read of the
 * leathers for the costing side (costing/leather-costs) and for owr-s4-2's agreed prices.
 *
 * Lock order (options/store.ts): the style row FOR UPDATE (command()'s record guard), the materials FOR SHARE, the group FOR
 * SHARE (after the lifecycle's edit rule, SPEC), then the values (compare-and-set of each one's version, as the library's own
 * writes), their effects and the offer.
 *
 * Known limit: a change of the main line's material in the BOM (bom/lines.ts) does not move the leathers' effects; the read then
 * marks as main the leather of the new main material, and the next PUT sets every effect again from it.
 */

const STYLE_HEAD = { id: true, code: true, companyId: true, status: true, version: true } as const satisfies Prisma.StyleSelect
const OFFER_HEAD = { id: true, groupId: true, seq: true, minPicks: true, maxPicks: true, defaultValueId: true, status: true, version: true } as const satisfies Prisma.StyleOptionGroupSelect
const GROUP_HEAD = { id: true, code: true, companyId: true, status: true } as const satisfies Prisma.OptionGroupSelect
const VALUE_HEAD = { id: true, code: true, name: true, nameI18n: true, seq: true, status: true, version: true } as const satisfies Prisma.OptionValueSelect
const ITEM_HEAD = { id: true, code: true, name: true, nameI18n: true, kind: true, status: true, approval: true, companyId: true } as const satisfies Prisma.ItemSelect

/** A material named in the body, as the command reads it. */
type WantedItem = LeatherItemFacts & { readonly name: string; readonly nameI18n: Prisma.JsonValue | null }
type OfferHead = Prisma.StyleOptionGroupGetPayload<{ select: typeof OFFER_HEAD }>
type GroupHead = Prisma.OptionGroupGetPayload<{ select: typeof GROUP_HEAD }>
type ValueHead = Prisma.OptionValueGetPayload<{ select: typeof VALUE_HEAD }>

export interface LeatherGroupOf {
  readonly group: GroupHead
  /** The style's offer of it: the ACTIVE one, else the newest archived one. */
  readonly offer: OfferHead | null
  /** The product's own group (no other product offers it); false: a library group (read only here). */
  readonly own: boolean
}

/** The product's leather group (see the file's head), or null: none yet. */
export async function leatherGroupOf(db: Db, styleId: string): Promise<LeatherGroupOf | null> {
  const offers = await db.styleOptionGroup.findMany({ where: { styleId }, select: OFFER_HEAD, orderBy: [{ status: 'asc' }, { seq: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }] })
  if (offers.length === 0) return null
  const groups = new Map((await db.optionGroup.findMany({ where: { id: { in: [...new Set(offers.map((offer) => offer.groupId))] }, takes: 'MATERIAL' }, select: GROUP_HEAD })).map((group) => [group.id, group]))
  const material = offers.filter((offer) => groups.has(offer.groupId))
  if (material.length === 0) return null
  // The product's own group: the prefix, and no other product offers it (a library page may offer any group to any product).
  const owned = new Map<string, boolean>()
  const isOwn = async (group: GroupHead): Promise<boolean> => {
    if (!owned.has(group.id)) owned.set(group.id, isLeatherGroupCode(group.code) && (await db.styleOptionGroup.count({ where: { groupId: group.id, styleId: { not: styleId } } })) === 0)
    return owned.get(group.id)!
  }
  // Its own group offered now, else a library group offered now (shared: read only), else its own group withdrawn meanwhile.
  for (const offer of material.filter((entry) => entry.status === 'ACTIVE')) if (await isOwn(groups.get(offer.groupId)!)) return { group: groups.get(offer.groupId)!, offer, own: true }
  const active = material.find((offer) => offer.status === 'ACTIVE')
  if (active) return { group: groups.get(active.groupId)!, offer: active, own: false }
  for (const offer of material) if (await isOwn(groups.get(offer.groupId)!)) return { group: groups.get(offer.groupId)!, offer, own: true }
  return null
}

export interface LeatherValue {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly nameI18n: Readonly<Record<string, string>> | null
  readonly seq: number
  readonly status: 'ACTIVE' | 'ARCHIVED'
  readonly version: number
  /** The material it stands for (rules.ts itemsOfValues); null: none known. */
  readonly itemId: string | null
}

export interface LeatherState {
  readonly style: Prisma.StyleGetPayload<{ select: typeof STYLE_HEAD }>
  /** The revision read (the one asked for, else the newest); null: none yet. */
  readonly revision: { readonly id: string; readonly revision: number; readonly status: RevisionStatus } | null
  /** The material of that revision's main line; null: none. */
  readonly mainItemId: string | null
  readonly groupOf: LeatherGroupOf | null
  /** Every value of the group (archived ones too). */
  readonly values: readonly LeatherValue[]
  /** The group's BOM_REPLACE effects. */
  readonly effects: readonly (ReplaceEffectFacts & { readonly version: number })[]
}

/** Everything the read and the command decide on, with one client (one query after another). */
export async function leatherStateOf(db: Db, styleId: string, revisionId?: string): Promise<LeatherState> {
  const style = await db.style.findUnique({ where: { id: styleId }, select: STYLE_HEAD })
  if (!style) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  const revision =
    revisionId === undefined
      ? await db.styleRevision.findFirst({ where: { styleId }, select: { id: true, revision: true, status: true }, orderBy: { revision: 'desc' } })
      : await db.styleRevision.findFirst({ where: { id: revisionId, styleId }, select: { id: true, revision: true, status: true } })
  if (revisionId !== undefined && !revision) throw new NotFoundError('Version not found.', 'La versione non si trova.')
  const main = revision ? await db.bomLine.findFirst({ where: { revisionId: revision.id, isMain: true }, select: { itemId: true } }) : null
  const groupOf = await leatherGroupOf(db, styleId)
  const rows: ValueHead[] = groupOf ? await db.optionValue.findMany({ where: { groupId: groupOf.group.id }, select: VALUE_HEAD, orderBy: [{ seq: 'asc' }, { code: 'asc' }, { id: 'asc' }] }) : []
  const effects =
    rows.length === 0
      ? []
      : await db.optionEffect.findMany({ where: { valueId: { in: rows.map((row) => row.id) }, kind: 'BOM_REPLACE' }, select: { id: true, valueId: true, itemId: true, targetItemId: true, version: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const withoutEffect = rows.filter((row) => !effects.some((effect) => effect.valueId === row.id)).map((row) => row.code)
  const coded = withoutEffect.length === 0 ? [] : await db.item.findMany({ where: { code: { in: withoutEffect } }, select: { id: true, code: true } })
  const byCode = new Map<string, string>(coded.map((item) => [item.code, item.id] as const))
  const items = itemsOfValues(
    rows.map((row) => ({ id: row.id, code: row.code, status: row.status })),
    effects,
    groupOf?.offer?.defaultValueId ?? null,
    byCode,
  )
  return {
    style,
    revision: revision ? { id: revision.id, revision: revision.revision, status: revision.status as RevisionStatus } : null,
    mainItemId: main?.itemId ?? null,
    groupOf,
    values: rows.map((row) => ({ id: row.id, code: row.code, name: row.name, nameI18n: namesOf(row.nameI18n), seq: row.seq, status: row.status, version: row.version, itemId: items.get(row.id) ?? null })),
    effects,
  }
}

/** The leathers the customer can pick: the ACTIVE values of an ACTIVE offer, the main one first (else the offer's default). */
export async function leatherRowsOf(db: Db, state: LeatherState): Promise<LeatherRow[]> {
  const offer = state.groupOf?.offer ?? null
  if (!offer || offer.status !== 'ACTIVE' || state.groupOf?.group.status !== 'ACTIVE') return []
  const active = state.values.filter((value) => value.status === 'ACTIVE')
  const ids = [...new Set(active.flatMap((value) => (value.itemId ? [value.itemId] : [])))]
  const named = ids.length === 0 ? [] : await db.item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } })
  const codes = new Map<string, string>(named.map((item) => [item.id, item.code] as const))
  const isMain = (value: LeatherValue): boolean => (state.mainItemId !== null ? value.itemId === state.mainItemId : value.id === offer.defaultValueId)
  return leatherOrder(active.map((value) => ({ ...value, main: isMain(value), code: (value.itemId ? codes.get(value.itemId) : undefined) ?? value.code }))).map((value) => ({
    valueId: value.id,
    itemId: value.itemId,
    code: value.code,
    name: value.name,
    nameI18n: value.nameI18n ? { ...value.nameI18n } : null,
    main: value.main,
  }))
}

/** The product's leathers for a revision (the costing read and owr-s4-2's agreed prices use this one read). */
export async function leathersOf(db: Db, styleId: string, revisionId?: string): Promise<{ state: LeatherState; leathers: LeatherRow[] }> {
  const state = await leatherStateOf(db, styleId, revisionId)
  return { state, leathers: await leatherRowsOf(db, state) }
}

/** The material lines of a revision as the main-material rule reads them (the material's name and kind, the main mark), in the list's order. */
async function materialLinesOf(db: Db, revisionId: string): Promise<MainMaterialLine[]> {
  const lines = await db.bomLine.findMany({ where: { revisionId }, select: { itemId: true, isMain: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  if (lines.length === 0) return []
  const items = new Map((await db.item.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.itemId))] } }, select: { id: true, name: true, kind: true } })).map((item) => [item.id, item] as const))
  return lines.flatMap((line) => {
    const item = items.get(line.itemId)
    return item ? [{ name: item.name, kind: item.kind, isMain: line.isMain === true }] : []
  })
}

/**
 * owr-s4-15b (look round 3 SP-7 / W80 / C4, ONE read): the product's main material by name for a revision — the domain's ONE rule
 * (product/sheet/paper mainMaterialNamesOf: its leathers, the main one first; else the main line's material; else the leather lines of
 * the material list). The release gate's leather check (release/facts), the sheet and its PDF and the portal's Sizes (sheet materialsOf)
 * and this read's `mainMaterial` (the Overview, the page's sheet, Materials) all call it. Names only: never a cost or a code.
 */
export async function mainMaterialOf(db: Db, styleId: string, revisionId: string | null): Promise<string[]> {
  if (revisionId === null) return []
  const { leathers } = await leathersOf(db, styleId, revisionId)
  return mainMaterialNamesOf(leathers, await materialLinesOf(db, revisionId))
}

/** The leathers a product may be made in: ACTIVE, not blocked materials of kind LEATHER of its company or of every company. */
async function choicesOf(db: Db, companyId: string | null): Promise<LeathersView['choices']> {
  const rows = await db.item.findMany({
    where: { kind: 'LEATHER', status: 'ACTIVE', approval: { not: 'BLOCKED' }, ...(companyId === null ? { companyId: null } : { OR: [{ companyId: null }, { companyId }] }) },
    select: { id: true, code: true, name: true, nameI18n: true },
    orderBy: [{ code: 'asc' }, { id: 'asc' }],
    take: 200,
  })
  return rows.map((row) => {
    const names = namesOf(row.nameI18n)
    return { itemId: row.id, code: row.code, name: row.name, nameI18n: names ? { ...names } : null }
  })
}

/** …of them what this reader may put into this product: who does not read the library sees no leather of another brand (../materials/pick). */
async function choicesFor(db: Db, state: LeatherState, context: RequestContext): Promise<LeathersView['choices']> {
  const all = await choicesOf(db, state.style.companyId)
  if (readsLibrary(context, state.style.companyId)) return all
  const { brandPartyId } = await db.style.findUniqueOrThrow({ where: { id: state.style.id }, select: { brandPartyId: true } })
  const others = await othersMaterials(db, { brandPartyId }, all.map((choice) => ({ id: choice.itemId, code: choice.code, name: choice.name, kind: 'LEATHER' })))
  return all.filter((choice) => !others.has(choice.itemId))
}

/** Why the person may not change the leathers now (the PUT's refusals, said before the press); null: they may. */
function heldOf(state: LeatherState, context: RequestContext): Words | null {
  const companyId = state.style.companyId
  if (!mayManage(context, companyId) && !mayDesign(context, companyId)) return LEATHER_HELD_WORDS.NO_RIGHT
  if (state.style.status === 'ARCHIVED') return LEATHER_HELD_WORDS.ARCHIVED
  const groupOf = state.groupOf
  if (groupOf && !groupOf.own) return LEATHER_REFUSAL_WORDS.SHARED_GROUP
  if (groupOf && groupOf.group.status === 'ARCHIVED') return LEATHER_HELD_WORDS.GROUP_ARCHIVED
  if (state.revision !== null && state.revision.status !== 'DRAFT') return LEATHER_REFUSAL_WORDS.NOT_DRAFT
  if (state.revision === null || state.mainItemId === null) return LEATHER_REFUSAL_WORDS.NO_MAIN_LINE
  return null
}

async function viewOf(db: Db, state: LeatherState, context: RequestContext): Promise<LeathersView> {
  const held = heldOf(state, context)
  const leathers = await leatherRowsOf(db, state)
  return {
    styleId: state.style.id,
    version: state.style.version,
    groupId: state.groupOf?.group.id ?? null,
    groupCode: state.groupOf?.group.code ?? null,
    own: state.groupOf?.own ?? false,
    mainItemId: state.mainItemId,
    leathers,
    // owr-s4-15b: the newest revision's main material by the ONE rule (mainMaterialOf above), for every reader of the product.
    mainMaterial: mainMaterialNamesOf(leathers, state.revision ? await materialLinesOf(db, state.revision.id) : []),
    notInList: (await leathersNotInList(db, state)).map((row) => ({ ...row, nameI18n: row.nameI18n ? { ...row.nameI18n } : null, cut: [...row.cut] })),
    choices: await choicesFor(db, state, context),
    mayChange: held === null,
    held: held ? { ...held } : null,
  }
}

/** GET /product/styles/:styleId/leathers */
export async function readLeathers(caller: CommandCaller, styleId: string): Promise<LeathersView> {
  await readStyle(caller, styleId) // product.styles.view over the style's company and brand: brand B's product is not found
  return caller.withClient(async (db) => viewOf(db, await leatherStateOf(db, styleId), contextOf(caller)))
}

/** A refusal in words: 409 with the issue path `refusal/<CODE>` (the web shows its own words for the code), and the leather's place. */
function leatherRefused(refusal: LeatherRefused, itemIds: readonly string[]): DomainError {
  const at = refusal.itemId === null ? -1 : refusal.code === 'TWICE' ? itemIds.lastIndexOf(refusal.itemId) : itemIds.indexOf(refusal.itemId)
  return new DomainError('conflict', refusal.words.en, [{ path: `refusal/${refusal.code}`, ...inWords(refusal.words.en, refusal.words.it) }, ...(at >= 0 ? [{ path: `body/itemIds/${at}`, ...inWords(refusal.words.en, refusal.words.it) }] : [])], { en: refusal.words.en, it: refusal.words.it })
}

/**
 * PUT /product/styles/:styleId/leathers — ONE command on the style (its version checked and bumped):
 *   1. the refusals (rules.ts leathersRefusal): TWICE, SHARED_GROUP, NOT_DRAFT, NO_MAIN_LINE, NOT_LEATHER, MAIN_TAKEN_OUT;
 *   2. the product's own group, made when it has none (LEATHER-<code>, "<code> leathers", SINGLE, takes MATERIAL, 1 to 1);
 *   3. a value per leather: kept, restored (the same value) or made (code = the material's code); every other ACTIVE value
 *      ARCHIVED, never deleted;
 *   4. the offer: ACTIVE, at least 1 and at most 1 pick, the main leather as its default;
 *   5. the BOM_REPLACE effects: the main line's material → each other leather; none on the main leather.
 * Audit rows per group, value, effect and offer; option_group.changed (CREATED, VALUES, EFFECTS) and style.updated (field
 * `optionGroups`) when the offer changed. The answer is the read as the command left it.
 */
export async function setLeathers(caller: CommandCaller, styleId: string, body: LeathersBody, idempotencyKey?: string): Promise<LeathersView> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  // product.styles.manage, or the designer while the product's newest revision is a draft (owb-pd1 1.4; 409 DRAFT_ONLY else).
  assertMayEditDraft(context, seen.companyId, await caller.withClient((client) => newestRevisionStatus(client, styleId)))
  const twice = leathersTwice(body.itemIds)
  if (twice) throw leatherRefused(twice, body.itemIds)

  const { result } = await optionsGuarded(() =>
    command(caller, { name: 'product.leathers.set', idempotencyKey, input: { styleId, ...body }, record: { type: 'Style', id: styleId, expectedVersion: body.version } }, async (tools) => {
      const { tx } = tools
      const state = await leatherStateOf(tx, styleId)
      if (state.style.status === 'ARCHIVED') throw new InvalidStateError(LEATHER_HELD_WORDS.ARCHIVED.en, LEATHER_HELD_WORDS.ARCHIVED.it)
      await lockMaterials(tx, body.itemIds)
      const items = new Map<string, WantedItem>((await tx.item.findMany({ where: { id: { in: [...body.itemIds] } }, select: ITEM_HEAD })).map((item) => [item.id, item]))
      // Another brand's own leather is as unknown as a wrong id, for who does not read the library. One the product is made in already stays.
      const on = new Set([state.mainItemId, ...state.values.filter((value) => value.status === 'ACTIVE').map((value) => value.itemId)])
      for (const itemId of [...items.keys()]) if (!on.has(itemId) && !(await mayTake(tools, state.style, itemId))) items.delete(itemId)
      const shared = state.groupOf !== null && !state.groupOf.own
      const refusal = leathersRefusal({ itemIds: body.itemIds, revisionStatus: state.revision?.status ?? null, mainItemId: state.mainItemId, items, companyId: state.style.companyId, shared })
      if (refusal) throw leatherRefused(refusal, body.itemIds)
      const mainItemId = state.mainItemId!
      if (state.groupOf && state.groupOf.group.status === 'ARCHIVED') throw new InvalidStateError(`Option group ${state.groupOf.group.code} is archived: restore it in the option library before changing the leathers.`, `Il gruppo di opzioni ${state.groupOf.group.code} è archiviato: prima ripristinalo nella libreria delle opzioni, poi cambia le pelli.`)
      // B-W2b-221: the edit rule of the style's lifecycle state (the options are a part of its spec), after the leathers' own words.
      await requireEditRule(tx, styleId, 'SPEC')

      const changes = await writeLeathers(tools, state, body.itemIds.map((itemId) => items.get(itemId)!), mainItemId)
      if (changes === 0) tools.audit({ recordType: 'Style', recordId: styleId, companyId: state.style.companyId, before: {}, after: {} })
      return viewOf(tx, await leatherStateOf(tx, styleId), tools.context)
    }),
  )
  return result
}

/**
 * owr-s4-5 (the owr-s4-5a open item 2, "a BOM main-material change updates the leather effects"): inside a BOM write that moved
 * the main material of the product's NEWEST revision (bom/lines.ts: a line marked main, or the main line's material changed), the
 * product's own leather group follows in the same command — the new main material is the main leather (added when it is not one
 * yet; the old main leather stays a choice), the offer's default is it, every other leather's BOM_REPLACE effect targets it and
 * the old main leather gets its own effect (writeLeathers, as the PUT does). Nothing when the product has no own ACTIVE leather
 * group offered, the revision written is not the newest, or the PUT would refuse the set (a material no ACTIVE leather of the
 * product's company: the next PUT says why). Answers how many rows changed.
 */
export async function followMainLine(tools: CommandTools, styleId: string, revisionId: string): Promise<number> {
  const { tx } = tools
  const state = await leatherStateOf(tx, styleId)
  const groupOf = state.groupOf
  if (!groupOf || !groupOf.own || groupOf.group.status !== 'ACTIVE' || groupOf.offer?.status !== 'ACTIVE') return 0
  if (state.revision === null || state.revision.id !== revisionId || state.mainItemId === null) return 0
  const others = state.values.flatMap((value) => (value.status === 'ACTIVE' && value.itemId !== null ? [value.itemId] : []))
  const itemIds = [...new Set([state.mainItemId, ...others])]
  await lockMaterials(tx, itemIds)
  const items = new Map<string, WantedItem>((await tx.item.findMany({ where: { id: { in: itemIds } }, select: ITEM_HEAD })).map((item) => [item.id, item]))
  if (leathersRefusal({ itemIds, revisionStatus: state.revision.status, mainItemId: state.mainItemId, items, companyId: state.style.companyId, shared: false })) return 0
  return writeLeathers(tools, state, itemIds.map((itemId) => items.get(itemId)!), state.mainItemId)
}

/** Steps 2–5 of the command (see `setLeathers`); answers how many rows changed. */
async function writeLeathers(tools: CommandTools, state: LeatherState, wanted: readonly WantedItem[], mainItemId: string): Promise<number> {
  const { tx, now } = tools
  const style = state.style
  const createdById = tools.context.audience === 'office' ? tools.context.actorId : null
  let changes = 0

  // 2. The product's own group.
  let groupId: string
  let groupCode: string
  if (state.groupOf) {
    groupId = state.groupOf.group.id
    groupCode = state.groupOf.group.code
  } else {
    groupId = newId()
    const taken = new Set((await tx.optionGroup.findMany({ where: { code: { startsWith: `${LEATHER_GROUP_PREFIX}${style.code}` } }, select: { code: true } })).map((row) => row.code))
    groupCode = leatherGroupCode(style.code, taken)
    const names = leatherGroupNames(style.code)
    const fields = { companyId: style.companyId, code: groupCode, name: names.name, nameI18n: { ...names.nameI18n }, description: LEATHER_GROUP_DESCRIPTION, kind: 'SINGLE' as const, minPicks: 1, maxPicks: 1, takes: 'MATERIAL' as const }
    await tx.optionGroup.create({ data: { id: groupId, ...fields, createdAt: now, updatedAt: now, createdById }, select: { id: true } })
    tools.audit({ recordType: 'OptionGroup', recordId: groupId, companyId: style.companyId, after: { ...fields, forStyleId: style.id } })
    tools.emit({ type: 'option_group.changed', subject: groupId, companyId: style.companyId, payload: { optionGroupId: groupId, code: groupCode, change: 'CREATED', valueIds: [] } })
    changes++
  }
  const group = await lockGroupShared(tx, groupId)

  // 3. A value per leather: kept, restored or made; the others archived (never deleted).
  const plan = leathersPlan({ values: state.values, wanted: wanted.map((item) => ({ id: item.id, code: item.code })), mainItemId })
  const versions = new Map(state.values.map((value) => [value.id, value.version]))
  const bumped = new Set<string>()
  /** The value's version compared and set once in this command (its status and effects are its parts). */
  const bump = async (valueId: string): Promise<void> => {
    if (bumped.has(valueId) || !versions.has(valueId)) return
    await bumpValue(tx, groupId, valueId, versions.get(valueId)!, now)
    bumped.add(valueId)
  }
  const valueChanged: string[] = []
  let seq = state.values.reduce((top, value) => Math.max(top, value.seq), 0)
  const leathers: { valueId: string; itemId: string; main: boolean }[] = []
  for (const entry of plan.leathers) {
    const item = wanted.find((candidate) => candidate.id === entry.itemId)!
    if (entry.action === 'CREATE') {
      const valueId = newId()
      seq += 10
      const nameI18n = namesOf(item.nameI18n)
      const fields = { code: entry.code!, name: item.name.slice(0, 200), seq }
      await tx.optionValue.create({ data: { id: valueId, groupId, ...fields, ...(nameI18n ? { nameI18n: { ...nameI18n } } : {}), createdAt: now, updatedAt: now, createdById }, select: { id: true } })
      tools.audit({ recordType: 'OptionValue', recordId: valueId, companyId: group.companyId, after: { groupId, ...fields, itemId: item.id, leather: true } })
      valueChanged.push(valueId)
      leathers.push({ valueId, itemId: item.id, main: entry.main })
      changes++
      continue
    }
    const valueId = entry.valueId!
    if (entry.action === 'RESTORE') {
      await bump(valueId)
      await tx.optionValue.update({ where: { id: valueId }, data: { status: 'ACTIVE' }, select: { id: true } })
      tools.audit({ recordType: 'OptionValue', recordId: valueId, companyId: group.companyId, before: { status: 'ARCHIVED' }, after: { status: 'ACTIVE', itemId: item.id } })
      valueChanged.push(valueId)
      changes++
    }
    leathers.push({ valueId, itemId: item.id, main: entry.main })
  }
  const mainValueId = leathers.find((leather) => leather.main)!.valueId

  // 4. The offer: ACTIVE, 1 to 1, the main leather as its default (after the values: a default is an ACTIVE value).
  const offer = state.groupOf?.offer?.status === 'ACTIVE' ? state.groupOf.offer : null
  const next = { minPicks: 1, maxPicks: 1, defaultValueId: mainValueId }
  let offerChanged = false
  if (!offer) {
    const offerId = newId()
    const last = await tx.styleOptionGroup.findFirst({ where: { styleId: style.id, status: 'ACTIVE' }, select: { seq: true }, orderBy: { seq: 'desc' } })
    const fields = { seq: (last?.seq ?? 0) + 10, ...next }
    await tx.styleOptionGroup.create({ data: { id: offerId, styleId: style.id, groupId, ...fields, createdAt: now, updatedAt: now, createdById }, select: { id: true } })
    tools.audit({ recordType: 'StyleOptionGroup', recordId: offerId, companyId: style.companyId, after: { styleId: style.id, groupId, ...fields } })
    offerChanged = true
  } else {
    const before = { minPicks: offer.minPicks, maxPicks: offer.maxPicks, defaultValueId: offer.defaultValueId }
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((field) => next[field] !== before[field])
    if (changed.length > 0) {
      const { count } = await tx.styleOptionGroup.updateMany({ where: { id: offer.id, version: offer.version }, data: { ...next, version: offer.version + 1, updatedAt: now } })
      if (count !== 1) throw new InvalidStateError("The product's offer of its leathers changed meanwhile: load the leathers again.", 'Nel frattempo le pelli offerte per questo prodotto sono cambiate: rileggile.')
      tools.audit({
        recordType: 'StyleOptionGroup',
        recordId: offer.id,
        companyId: style.companyId,
        before: Object.fromEntries(changed.map((field) => [field, before[field]])),
        after: Object.fromEntries(changed.map((field) => [field, next[field]])),
      })
      offerChanged = true
    }
  }
  if (offerChanged) {
    tools.emit({ type: 'style.updated', subject: style.id, companyId: style.companyId, payload: { styleId: style.id, code: style.code, fields: ['optionGroups'] } })
    changes++
  }

  // 5. The BOM_REPLACE effects: the main line's material → each other leather; none on the main leather.
  const effects = replacePlan({ leathers, effects: state.effects, mainItemId })
  const effectChanged = new Set<string>()
  for (const entry of effects.create) {
    await bump(entry.valueId)
    const effectId = newId()
    await tx.optionEffect.create({ data: { id: effectId, valueId: entry.valueId, kind: 'BOM_REPLACE', itemId: entry.itemId, targetItemId: mainItemId, createdAt: now, updatedAt: now, createdById }, select: { id: true } })
    tools.audit({ recordType: 'OptionEffect', recordId: effectId, companyId: group.companyId, after: { valueId: entry.valueId, kind: 'BOM_REPLACE', itemId: entry.itemId, targetItemId: mainItemId } })
    effectChanged.add(entry.valueId)
  }
  for (const entry of effects.retarget) {
    await bump(entry.valueId)
    const was = state.effects.find((effect) => effect.id === entry.effectId)!
    await tx.optionEffect.update({ where: { id: entry.effectId }, data: { itemId: entry.itemId, targetItemId: mainItemId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'OptionEffect', recordId: entry.effectId, companyId: group.companyId, before: { itemId: was.itemId, targetItemId: was.targetItemId }, after: { itemId: entry.itemId, targetItemId: mainItemId } })
    effectChanged.add(entry.valueId)
  }
  for (const entry of effects.remove) {
    await bump(entry.valueId)
    const was = state.effects.find((effect) => effect.id === entry.effectId)!
    await tx.optionEffect.delete({ where: { id: entry.effectId }, select: { id: true } })
    tools.audit({ recordType: 'OptionEffect', recordId: entry.effectId, companyId: group.companyId, before: { valueId: entry.valueId, kind: 'BOM_REPLACE', itemId: was.itemId, targetItemId: was.targetItemId }, after: null })
    effectChanged.add(entry.valueId)
  }

  // 3 (end). The values no longer wanted: ARCHIVED (orders and agreed prices keep naming them).
  for (const valueId of plan.archive) {
    await bump(valueId)
    await tx.optionValue.update({ where: { id: valueId }, data: { status: 'ARCHIVED' }, select: { id: true } })
    tools.audit({ recordType: 'OptionValue', recordId: valueId, companyId: group.companyId, before: { status: 'ACTIVE' }, after: { status: 'ARCHIVED' } })
    valueChanged.push(valueId)
    changes++
  }

  if (valueChanged.length > 0) tools.emit({ type: 'option_group.changed', subject: groupId, companyId: group.companyId, payload: { optionGroupId: groupId, code: groupCode, change: 'VALUES', valueIds: [...new Set(valueChanged)] } })
  if (effectChanged.size > 0) {
    tools.emit({ type: 'option_group.changed', subject: groupId, companyId: group.companyId, payload: { optionGroupId: groupId, code: groupCode, change: 'EFFECTS', valueIds: [...effectChanged] } })
    changes += effectChanged.size
  }
  return changes
}
