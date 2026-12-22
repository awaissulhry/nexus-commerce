'use client'

import { Tabs } from '@nexus/ui/components'
import { useT } from '../../../../lib/i18n/provider'
import { NS } from '../model'

/** The tabs of People: Everybody · By customer. Each is a link to the address its page always had. */
export function PeopleTabs({ on, prefix, byCustomer, count = null }: { readonly on: 'everybody' | 'byCustomer' | null; readonly prefix: string; readonly byCustomer: boolean; readonly count?: number | null }) {
  const t = useT(NS)
  return (
    <Tabs
      ariaLabel={t('title')}
      overflow="scroll"
      active={on ?? ''}
      tabs={[
        { id: 'everybody', label: t('tab.everybody'), count, href: `${prefix}/people/employees` },
        ...(byCustomer ? [{ id: 'byCustomer', label: t('tab.byCustomer'), href: `${prefix}/people/by-customer` }] : []),
      ]}
    />
  )
}
