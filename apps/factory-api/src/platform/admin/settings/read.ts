import type { Prisma } from '@nexus/factory-db'
import { DOCUMENTS_VIEW, INTEGRATIONS_VIEW, PRINT_VIEW, SITES_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, holds, reachesEveryParty, scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { identityReady } from '@nexus/factory-domain/email/rules'
import { COMPANY_BANK_MANAGE, COMPANY_BANK_VIEW } from '@nexus/factory-domain/sales/deposits/permissions'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock, type Clock } from '../../../core/time'
import { mayManage } from '../../documents/looks/rights'
import { officeContextOf } from '../setup/read'
import type { SettingsFacts } from './contract'
import { outsideFilesFacts } from './outside-files'
import { settingsOf, statusOf } from '../../email-out/mailbox/account'

const WEEK_MS = 7 * 24 * 60 * 60_000

/**
 * GET /admin/settings. Each part with the right its own page asks:
 *   bank             companies.bank.view, per company        (only: is there one)
 *   mail             integrations.view, per company
 *   office           users.view over every customer          (as GET /auth/users)
 *   roles            roles.view
 *   papers           documents.view, per company
 *   floorLanguages   sites.view, per site
 *   prints           print.view, per site
 *   outsideFiles     security.view; only the Owner changes it (./outside-files)
 */
export async function readSettingsFacts(caller: CommandCaller, clock: Clock = serverClock): Promise<SettingsFacts> {
  const actor = actorOf(officeContextOf(caller))
  const now = clock.now()
  const weekAgo = new Date(now.getTime() - WEEK_MS)

  return caller.withClient(async (client) => {
    const companiesFor = (permission: Permission) =>
      client.company.findMany({
        where: { AND: [scopeWhere(actor, permission, { company: 'id' }) as Prisma.CompanyWhereInput, { status: 'ACTIVE' }] },
        orderBy: { code: 'asc' },
        select: { id: true, legalName: true, tradeName: true, iban: true },
      })
    const nameOf = (company: { readonly tradeName: string | null; readonly legalName: string }) => company.tradeName ?? company.legalName

    const bank = holds(actor, COMPANY_BANK_VIEW)
      ? (await companiesFor(COMPANY_BANK_VIEW)).map((company) => ({ companyId: company.id, name: nameOf(company), set: company.iban !== null, may: can(actor, COMPANY_BANK_MANAGE, { companyId: company.id }) }))
      : null

    let mail: SettingsFacts['mail'] = null
    if (holds(actor, INTEGRATIONS_VIEW)) {
      const companies = await companiesFor(INTEGRATIONS_VIEW)
      const states = await mailStatesOf(client, companies.map((company) => company.id))
      mail = companies.map((company) => ({ companyId: company.id, name: nameOf(company), state: states.get(company.id)! }))
    }

    let office: SettingsFacts['office'] = null
    if (holds(actor, 'users.view') && reachesEveryParty(actor, 'users.view')) {
      const people = await client.user.groupBy({ by: ['status'], where: { audience: 'OFFICE', status: { in: ['ACTIVE', 'INVITED'] } }, _count: { _all: true } })
      const of = (status: string) => people.find((row) => row.status === status)?._count._all ?? 0
      office = { people: of('ACTIVE'), waiting: of('INVITED'), thisWeek: await client.user.count({ where: { audience: 'OFFICE', status: 'ACTIVE', /** Who joined by their invitation came in too, without the sign-in page. */ OR: [{ lastSignInAt: { gte: weekAgo } }, { sessions: { some: { createdAt: { gte: weekAgo } } } }] } }) }
    }

    let roles: SettingsFacts['roles'] = null
    if (holds(actor, 'roles.view')) {
      const rows = await client.role.groupBy({ by: ['system'], where: { audience: { in: ['OFFICE', 'FLOOR'] }, archivedAt: null }, _count: { _all: true } })
      const of = (system: boolean) => rows.find((row) => row.system === system)?._count._all ?? 0
      roles = { all: of(true) + of(false), own: of(false) }
    }

    let papers: SettingsFacts['papers'] = null
    if (holds(actor, DOCUMENTS_VIEW)) {
      const companies = await companiesFor(DOCUMENTS_VIEW)
      const ids = companies.map((company) => company.id)
      const logos = await client.companyBranding.findMany({ where: { companyId: { in: ids }, logoFileId: { not: null } }, select: { companyId: true } })
      const looks = await client.documentLook.findMany({ where: { companyId: { in: ids }, scope: 'EVERYBODY', usedAt: { not: null }, stoppedAt: null }, distinct: ['companyId'], select: { companyId: true } })
      papers = companies.map((company) => ({
        companyId: company.id,
        name: nameOf(company),
        logo: logos.some((row) => row.companyId === company.id),
        look: looks.some((row) => row.companyId === company.id),
        may: mayManage(actor, company.id),
      }))
    }

    let floorLanguages: SettingsFacts['floorLanguages'] = null
    if (holds(actor, SITES_VIEW)) {
      const sites = await client.site.findMany({ where: { AND: [scopeWhere(actor, SITES_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput, { status: 'ACTIVE', kind: { not: 'OFFICE' } }] }, select: { floorLocales: true } })
      floorLanguages = [...new Set(sites.flatMap((site) => site.floorLocales))].sort()
    }

    let prints: SettingsFacts['prints'] = null
    if (holds(actor, PRINT_VIEW)) {
      const sites = await client.site.findMany({ where: scopeWhere(actor, PRINT_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput, select: { id: true } })
      // One look per site: the jobs' index begins with the site.
      let last: Date | null = null
      let failed = 0
      for (const { id: siteId } of sites) {
        const newest = await client.printJob.findFirst({ where: { siteId, status: 'PRINTED' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { printedAt: true } })
        if (newest?.printedAt && (last === null || newest.printedAt > last)) last = newest.printedAt
        failed += await client.printJob.count({ where: { siteId, status: 'FAILED', createdAt: { gte: weekAgo } } })
      }
      prints = { lastAt: last ? toUtcIso(last) : null, failed }
    }

    return { bank, mail, office, roles, papers, floorLanguages, prints, outsideFiles: await outsideFilesFacts(client, officeContextOf(caller) as OfficeContext, now) }
  })
}

type MailState = NonNullable<SettingsFacts['mail']>[number]['state']

/** What happens to a mail of each of these companies (./contract says the states, in the words of the page Connections). */
export async function mailStatesOf(client: Pick<CommandTx, 'emailIdentity'>, companyIds: readonly string[]): Promise<Map<string, MailState>> {
  // The address the company's mails leave from (as email-out companyMailReady finds it), and what its service reaches.
  const senders = await client.emailIdentity.findMany({
    where: { companyId: { in: [...companyIds] }, kind: 'CONVERSATION', isDefault: true, status: 'ACTIVE' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { companyId: true, status: true, verificationStatus: true, dkimStatus: true, account: { select: { provider: true, mode: true, status: true, settings: true } } },
  })
  // A sender of the factory's own mailbox is "not ready" while the mailbox is paused or stopped: that is what it is, not "not connected".
  const held = (account: (typeof senders)[number]['account']): MailState | null => {
    const settings = account.provider === 'MAILBOX' ? settingsOf(account.settings) : null
    const status = settings ? statusOf({ status: account.status, settings }, new Date()) : null
    return status === 'PAUSED' ? 'PAUSED' : status === 'STOPPED' || status === 'NO_ANSWER' ? 'STOPPED' : null
  }
  return new Map(
    companyIds.map((companyId): [string, MailState] => {
      const sender = senders.find((row) => row.companyId === companyId)
      return [companyId, (sender && held(sender.account)) || (!sender || !identityReady(sender) ? 'NONE' : sender.account.status !== 'ACTIVE' ? 'PAUSED' : sender.account.mode === 'LIVE' ? 'WORKS' : 'TEST')]
    }),
  )
}
