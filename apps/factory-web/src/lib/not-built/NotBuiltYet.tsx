'use client'

import { Construction } from 'lucide-react'
import { EmptyState } from '@nexus/ui/components'
import { useT } from '../i18n/provider'

/**
 * owb- (order workflow, base settle 7): what a DECLARED page shows until its session builds it — a route stub that holds its
 * address, its nav row and (office) its place in the approved tree. No row leads here: an office row shows only once its address
 * leaves shell/nav/office-nav.ts DECLARED_PAGES for OFFICE_PAGES, a portal row only once portal/shell/nav/portal-nav.ts marks it
 * `built`. A typed address lands on this calm state, never a 404.
 * owr-b-2: moved here from shell/office so the portal's stubs draw the same part (views share through src/lib; the shell's words
 * `unavailable.notBuilt` say neither "tu" nor "voi").
 */
export function NotBuiltYet() {
  const t = useT('shell')
  return <EmptyState icon={<Construction size={28} aria-hidden />} title={t('unavailable.notBuilt.title')} description={t('unavailable.notBuilt.body')} />
}
