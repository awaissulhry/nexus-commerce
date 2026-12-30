import type { FactoryClient } from '@nexus/factory-db'
import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { LABELS_MANAGE } from '@nexus/factory-domain/compliance/labels/permissions'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { DECLARATIONS_MANAGE, STYLE_COMPLIANCE_READERS } from '@nexus/factory-domain/product/compliance/permissions'
import { PRODUCT_BOM_RELEASE } from '@nexus/factory-domain/product/bom/permissions'
import { emptyParts, openThings, papersOpen, type OpenCode, type OpenSolver } from '@nexus/factory-domain/product/new-product/open'
import { releaseGate } from '@nexus/factory-domain/product/release/gate'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { PRICE_LISTS_MANAGE } from '@nexus/factory-domain/sales/pricelists/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { ownDay } from '../../../core/today'
import { holderNamed } from '../../../platform/tasks/ask-holder'
import { ownLabelOf } from '../../compliance/labels/own-label'
import { REVISION_COLUMNS, STYLE_COLUMNS } from '../bom/store'
import { styleCompliance } from '../compliance/read'
import { mayDesign } from '../drafts/may-edit'
import { mayWrite } from '../materials/store'
import { loadGate } from '../release/facts'
import { contextOf, maySeeSource, readStyle } from '../styles/store'
import type { ProductAsk } from './ask'
import { waitsToBeFilled } from './waiting'

/**
 * GET /product/new-product/:styleId/open — what is still open on a product: what is missing, what it stops (nothing, the print asks first, it
 * stays a draft, the first print by law) and who solves it: the person who reads it, or somebody by name whom one press can ask.
 *
 * product.styles.view over the product's company and customer, as its page. Facts only: whether somebody typed a price, never an amount.
 */

/** The right each solver holds, and the role asked before the others. */
const SOLVERS: Readonly<Record<OpenSolver, { readonly permission: Permission; readonly roleFirst: string | null; readonly ask: ProductAsk['what'] | null }>> = {
  DRAFT: { permission: PRODUCT_STYLES_MANAGE, roleFirst: 'production_manager', ask: null },
  RELEASE: { permission: PRODUCT_BOM_RELEASE, roleFirst: 'production_manager', ask: 'RELEASE' },
  CERTIFICATE: { permission: CERTIFICATES_MANAGE, roleFirst: 'quality_inspector', ask: 'CERTIFICATE' },
  LABEL: { permission: LABELS_MANAGE, roleFirst: 'quality_inspector', ask: null },
  PAPER: { permission: DECLARATIONS_MANAGE, roleFirst: 'quality_inspector', ask: null },
  PRICE: { permission: PRICE_LISTS_MANAGE, roleFirst: 'finance', ask: null },
}

/**
 * The papers of the version in use that a finished garment will wait for: the same answer as the product's documents give, for who may read
 * those. Said while the product is set up, for else the first one hears it when the garment is sewn.
 */
async function papersMissing(caller: CommandCaller, style: { readonly id: string; readonly companyId: string | null; readonly brandPartyId: string | null }): Promise<readonly OpenCode[]> {
  const actor = actorOf(contextOf(caller))
  const scope = { ...(style.companyId ? { companyId: style.companyId } : {}), ...(style.brandPartyId ? { partyId: style.brandPartyId } : {}) }
  if (!STYLE_COMPLIANCE_READERS.some((permission) => can(actor, permission, scope))) return []
  const view = await styleCompliance(caller, style.id, {})
  return view.revision?.isReleased ? papersOpen(view.blockers.map((blocker) => blocker.code)) : []
}

export async function stillOpen(caller: CommandCaller, styleId: string) {
  const context = contextOf(caller)
  const actor = actorOf(context)
  const seen = await readStyle(caller, styleId)
  const papers = await papersMissing(caller, seen)
  const facts = await caller.withClient(async (db: FactoryClient) => {
    const style = await db.style.findUniqueOrThrow({ where: { id: styleId }, select: STYLE_COLUMNS })
    const revisions = await db.styleRevision.findMany({ where: { styleId, status: { in: ['DRAFT', 'RELEASED'] } }, select: REVISION_COLUMNS, orderBy: { revision: 'desc' } })
    const released = revisions.find((row) => row.status === 'RELEASED') ?? null
    // What the next print takes: the version in use, else the draft.
    const revision = released ?? revisions[0] ?? null
    const today = await ownDay(db, style.companyId, serverClock.now())
    const loaded = revision ? await loadGate(db, style, revision, { today, actor: null }) : null
    const gate = loaded ? releaseGate(loaded.facts) : null
    // What a version in use has empty: read as if it went into use now (the check of a released one looks at nothing of it any more).
    const now = released ? releaseGate((await loadGate(db, style, { ...released, status: 'DRAFT' }, { today, actor: null })).facts) : gate
    const certificate = loaded?.facts.certificate ?? null
    const more = await db.style.findUniqueOrThrow({ where: { id: styleId }, select: { protectionSaid: true, copiedFrom: { select: { id: true, code: true, name: true, companyId: true, brandPartyId: true } } } })
    // The product it was made like may be another customer's: its name is for who sees that one.
    const source = more.copiedFrom && maySeeSource(actor, more.copiedFrom) ? { id: more.copiedFrom.id, code: more.copiedFrom.code, name: more.copiedFrom.name } : null
    const [materials, steps, colours, pictures, priced] = [
      revision ? await db.bomLine.count({ where: { revisionId: revision.id } }) : 0,
      revision ? await db.routingOperation.count({ where: { revisionId: revision.id } }) : 0,
      await db.colourway.count({ where: { styleId, status: 'ACTIVE' } }),
      await db.styleImage.count({ where: { styleId } }),
      (await db.agreedPrice.count({ where: { styleId }, take: 1 })) + (await db.priceListEntry.count({ where: { styleId }, take: 1 })) > 0,
    ]
    // A version in use that went out without a label takes the one made for the product after it, as its garments do.
    const label = revision ? (await db.styleRevision.findUniqueOrThrow({ where: { id: revision.id }, select: { labelTemplateId: true } })).labelTemplateId !== null || (await ownLabelOf(db, styleId, revision.id)) !== null : false
    return {
      things: openThings({
        released: released !== null,
        protectionSaid: more.protectionSaid,
        blockers: released ? [] : (gate?.blockers ?? []).map((blocker) => ({ code: blocker.code, message: blocker.message })),
        empty: emptyParts((now?.blockers ?? []).map((blocker) => blocker.code)),
        certificateMissing: certificate !== null && certificate.required && (certificate.cells.length === 0 || certificate.cells.some((cell) => cell.status !== 'COVERED' && cell.status !== 'NOT_REQUIRED')),
        label,
        papers,
        pictures,
        priced,
        materials,
        steps,
      }),
      waits: await waitsToBeFilled(db, styleId),
      like: source,
      has: { sizes: style.sizes.length, steps, materials, colours, label },
    }
  })
  const names = new Map<OpenSolver, string | null>()
  const things = []
  for (const thing of facts.things) {
    const solver = SOLVERS[thing.solver]
    const mine = mayWrite(actor, solver.permission, seen.companyId) || (thing.solver === 'DRAFT' && mayDesign(context, seen.companyId) && facts.things.some((one) => one.code === 'RELEASE'))
    if (!mine && !names.has(thing.solver)) names.set(thing.solver, await holderNamed(caller, { permission: solver.permission, roleFirst: solver.roleFirst, companyId: seen.companyId, partyId: seen.brandPartyId }))
    things.push({ code: thing.code, stops: thing.stops, words: thing.words, mine, who: mine ? null : (names.get(thing.solver) ?? null), ask: mine ? null : solver.ask })
  }
  return { ...facts, things }
}
