import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { inItaly } from '@nexus/factory-domain/documents/legal'
import type { PostalAddress } from '@nexus/factory-domain/documents/model'
import { reachWhere } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../core/command'
import { actorOf } from '../../core/context'
import { serverClock } from '../../core/time'
import { companyTestModes } from '../../modules/invoicing/test-mode/settings'
import { siteTestModes } from '../../modules/shipping/test-mode/test-mode'
import { mailNow } from '../email-out/mailbox/now'
import { processLocalStack } from '../local/stack'

/**
 * The office shell's notices (B-W2b-F49; design shell.frame sec:system-banners; LOG-035; Owner rule W2b-6 "a test mode shows a
 * banner on every page while it is on", for everyone, so nobody buys a real label or sends a real e-invoice by mistake).
 *
 *   read   any signed-in office person, no permission: which of the ACTIVE sites and companies the person works in (any of
 *          their grants reaches it: reachWhere) have the carrier (B-W2b-390, per site) or e-invoicing (B-W2b-401, per
 *          company) in test mode — narrowed to one company when the shell names it. Names and on/off only: the reads are
 *          the settings pages' own (shipping siteTestModes, invoicing companyTestModes), so the shell and the pages agree;
 *          the settings themselves stay behind shipping.view and invoices.view.
 *   local  B-W2b-F58 (the Owner's local test server only, platform/local/stack.ts): `bannerHidden` when
 *          FACTORY_HIDE_TEST_MODE_BANNER=1 (the shell draws no top bar; the test modes are still named), `localMailbox` when
 *          the local mailbox exists (the shell offers its page). Both false on every other environment.
 *   mail   can mail go from this company now, from which address, and may this person connect a mailbox: every window that sends says it
 *          before the press (platform/email-out/mailbox/now.ts).
 */
export async function shellNotices(caller: CommandCaller, query: { companyId?: string | undefined }) {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  const actor = actorOf(context)
  const company = query.companyId ? { companyId: query.companyId } : {}
  const sites = { AND: [reachWhere(actor, { company: 'companyId', site: 'id' }), company] } as Prisma.SiteWhereInput
  const companies = { AND: [reachWhere(actor, { company: 'id' }), { status: 'ACTIVE' }, query.companyId ? { id: query.companyId } : {}] } as Prisma.CompanyWhereInput
  return caller.withClient(async (client) => {
    const carrier = await siteTestModes(client, sites)
    // Only a company in Italy sends its invoices to the tax office's system: nobody else reads of its test. One whose accountant gives them in
    // makes real invoices: nothing of it is a test.
    const places = await client.company.findMany({ where: companies, select: { id: true, address: true, country: true } })
    const italian = new Set(places.filter((company) => inItaly({ address: company.address as unknown as PostalAddress | null, country: company.country })).map((company) => company.id))
    const eInvoicing = (await companyTestModes(client, companies)).filter((row) => italian.has(row.company.id))
    const local = processLocalStack()
    return {
      testModes: {
        // By name, as the banner lists them (the page's order is by company id).
        carrierSites: carrier
          .filter((row) => row.testMode)
          .map(({ site }) => ({ siteId: site.id, name: site.name }))
          .sort((a, b) => a.name.localeCompare(b.name) || a.siteId.localeCompare(b.siteId)),
        eInvoicingCompanies: eInvoicing.filter((row) => row.testMode && !row.settings.accountantSends).map(({ company }) => ({ companyId: company.id, name: company.legalName })),
        bannerHidden: local.hideTestModeBanner,
      },
      localMailbox: local.mailbox !== null,
      mail: await mailNow(client, actor, query.companyId ?? null, serverClock.now()),
    }
  })
}
