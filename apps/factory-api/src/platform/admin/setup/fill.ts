import { ConflictError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { NUMBERING_MANAGE } from '@nexus/factory-domain/numbering/permissions'
import { normaliseScale, normaliseSize } from '@nexus/factory-domain/product/sizes/rules'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { PRODUCTION_DEPARTMENTS_MANAGE } from '@nexus/factory-domain/production/departments/permissions'
import { READY_DEPARTMENTS } from '@nexus/factory-domain/production/departments/ready'
import { PRODUCTION_SETTINGS_MANAGE } from '@nexus/factory-domain/production/settings/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { mayManageLists, officeOf } from '../../../modules/plant/access'
import { addStarterInCommand } from '../../../modules/plant/lists/lists'
import { mayWrite } from '../../../modules/product/materials/store'
import { writeScaleInCommand } from '../../../modules/product/styles/scales'
import { ensureWorkCentres, writeReady } from '../../../modules/production/departments/make'
import { basketsAtPrintOnInCommand } from '../../../modules/production/settings/floor-rules'
import { missingSeriesInCommand } from '../../numbering/start'
import type { FillBody, FillPart, FillResult } from './contract'
import { missingMachines, missingScales, officeContextOf } from './read'

/**
 * POST /admin/setup/fill — "Fill in the usual things" in ONE command: the number series an order needs, the usual size lists, the
 * ticked departments with their work centres, "Make the baskets when I print" at the sites named, the ready machine types. The body
 * is what the person saw in the list; each part is made by its own module's code, only where it is missing, with its own history rows
 * and events, so a second press makes nothing. Rights, per part and asked here:
 *
 *   numbers      numbering.manage for the company
 *   sizes        product.styles.manage over every company (the lists are the whole factory's)
 *   departments  production.departments.manage over every company; the work centres they need come with them
 *   baskets      production.settings.manage at the site
 *   machines     plant.machines.manage over every company
 *
 * A part asked for without its right is left out and named in `left`: the others are still made. With no right at all: 403.
 */
export async function fillIn(caller: CommandCaller, body: FillBody, idempotencyKey?: string): Promise<FillResult> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const left = new Set<FillPart>()
  const allowed = <T>(part: FillPart, asked: readonly T[], may: (entry: T) => boolean): T[] =>
    asked.filter((entry) => {
      if (may(entry)) return true
      left.add(part)
      return false
    })

  const wantedSites = [...new Set(body.baskets ?? [])]
  const sites = wantedSites.length === 0 ? [] : await caller.withClient((client) => client.site.findMany({ where: { id: { in: wantedSites }, status: 'ACTIVE' }, orderBy: { id: 'asc' }, select: { id: true, companyId: true } }))
  if (sites.length !== wantedSites.length) throw new NotFoundError('Site not found.')

  const numbers = allowed('numbers', body.numbers ?? [], (entry) => can(actor, NUMBERING_MANAGE, { companyId: entry.companyId }))
  const sizes = allowed('sizes', body.sizes ? [true] : [], () => mayWrite(actor, PRODUCT_STYLES_MANAGE, null)).length > 0
  const keepsDepartments = mayWrite(actor, PRODUCTION_DEPARTMENTS_MANAGE, null)
  const ticked = allowed('departments', body.departments ?? [], () => keepsDepartments)
  const centres = allowed('departments', body.workCentres ? [true] : [], () => keepsDepartments).length > 0
  const baskets = allowed('baskets', sites, (site) => can(actor, PRODUCTION_SETTINGS_MANAGE, { companyId: site.companyId, siteId: site.id }))
  const machines = allowed('machines', body.machines ? [true] : [], () => mayManageLists(officeOf(caller))).length > 0
  if (left.size > 0 && numbers.length === 0 && !sizes && ticked.length === 0 && !centres && baskets.length === 0 && !machines) {
    throw new ForbiddenError('Filling in needs the right to keep the number series, the products, the departments, the floor rules or the machines.')
  }

  const { result } = await command(caller, { name: 'setup.fill', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    const made = { numbers: 0, sizes: 0, departments: 0, workCentres: 0, baskets: 0, machines: 0 }

    for (const { companyId, starts } of [...numbers].sort((a, b) => (a.companyId < b.companyId ? -1 : 1))) {
      if (!(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw new NotFoundError('Company not found.')
      made.numbers += (await missingSeriesInCommand(tools, companyId, starts)).length
    }

    if (sizes) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.setup-sizes', current_setting('factory.tenant_id', true)), 0))`
      for (const scale of await missingScales(tx)) {
        const list = scale.sizes.map((code) => normaliseSize({ code }))
        await writeScaleInCommand(tools, { companyId: null, fields: normaliseScale(scale), dimensions: 1, sizes: list, fits: list.map(() => null) })
        made.sizes++
      }
    }

    if (ticked.length > 0) made.departments = (await writeReady(tools, ticked)).size
    if (ticked.length > 0 || centres) {
      const kinds = centres
        ? (await tx.department.findMany({ where: { status: 'ACTIVE' }, select: { workCentreKind: true } })).map((row) => row.workCentreKind)
        : READY_DEPARTMENTS.filter((entry) => ticked.includes(entry.number)).map((entry) => entry.kind)
      made.workCentres = await ensureWorkCentres(tools, kinds)
    }

    for (const site of baskets) if (await basketsAtPrintOnInCommand(tools, site)) made.baskets++

    if (machines && (await missingMachines(tx)).missing > 0) {
      const added = await addStarterInCommand(tools)
      made.machines = added.classes.length + added.symptoms.length
    }

    // The press itself, also when everything was there already (every command is audited).
    const company = await tx.company.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } })
    tools.audit({ recordType: 'Company', recordId: company?.id ?? tools.context.tenantId!, companyId: null, after: { filledIn: made } })
    return { made, left: [...left] }
  }).catch((error: unknown) => {
    // Another person made one of the same things in the same moment.
    if ((error as { code?: unknown } | null)?.code === 'P2002') throw new ConflictError('Somebody else is setting this up at the same time: load the page again.')
    throw error
  })
  return result
}
