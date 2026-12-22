'use client'

import { Tabs } from '@nexus/ui/components'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'

/**
 * The tabs of Certificates & papers: Missing first, then Certificates · Declarations · Labels · Lab tests · Safety register. Each is a link
 * to the address its page always had; a tab stands only where the person may read its page.
 */
export const PAPER_TABS = ['missing', 'certificates', 'declarations', 'labels', 'tests', 'register'] as const
export type PaperTab = (typeof PAPER_TABS)[number]

const HREF: Readonly<Record<PaperTab, string>> = {
  missing: '/compliance/status/missing',
  certificates: '/compliance/certificates',
  declarations: '/compliance/declarations',
  labels: '/compliance/labels',
  tests: '/compliance/tests',
  register: '/compliance/register',
}
const RIGHT: Readonly<Record<PaperTab, string>> = {
  missing: 'compliance.certificates.view',
  certificates: 'compliance.certificates.view',
  declarations: 'compliance.certificates.view',
  labels: 'compliance.certificates.view',
  tests: 'quality.lots.view',
  register: 'compliance.register.view',
}

export const paperTabsFor = (permissions: readonly string[]): PaperTab[] => {
  const held = new Set(permissions)
  return PAPER_TABS.filter((tab) => held.has(RIGHT[tab]))
}

export function PaperTabs({ on, prefix, tabs, count = null }: { readonly on: PaperTab | null; readonly prefix: string; readonly tabs: readonly PaperTab[]; /** How many papers are missing. */ readonly count?: number | null }) {
  const t = useT('compliance-missing')
  if (tabs.length < 2) return null
  return <Tabs ariaLabel={t('title')} overflow="scroll" active={on ?? ''} tabs={tabs.map((id) => ({ id, label: t(`tab.${id}`), count: id === 'missing' ? count : null, href: `${prefix}${HREF[id]}` }))} />
}

/** The tabs over a page that has its own content. */
export function PaperTabsOver({ on }: { readonly on: PaperTab | null }) {
  const session = useOfficeSession()
  return (
    <WithMessages namespaces={['compliance-missing']}>
      <PaperTabs on={on} prefix={companyPrefix(session.company?.code ?? '')} tabs={paperTabsFor(session.permissions)} />
    </WithMessages>
  )
}
