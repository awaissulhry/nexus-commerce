'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { useT } from '../../../../../lib/i18n/provider'
import type { Receipt } from '../../api'

/**
 * Goods this person took in wait for a release, and nobody else may give it: said at once, where they took them in. `alone`: what they may do about
 * it (lib/alone); what protects its rider is always a second person's.
 */
export function OwnLots({ own, prefix, alone }: { readonly own: NonNullable<Receipt['ownLots']>; readonly prefix: string; readonly alone?: ReactNode }) {
  const t = useT('buying')
  const protecting = own.lots.filter((lot) => lot.protects)
  const free = own.lots.length - protecting.length
  return (
    <>
      <Banner tone="warning" title={t('rc.ownLots.title', { count: own.lots.length })}>
        {free > 0 && <p>{t(own.alone === 'MAY' ? 'rc.ownLots.may' : own.alone === 'SWITCH' ? 'rc.ownLots.switch' : 'rc.ownLots.second', { count: free })}</p>}
        {protecting.length > 0 && <p>{t('rc.ownLots.protects', { count: protecting.length, codes: protecting.map((lot) => lot.code).join(', ') })}</p>}
        <p>
          {own.lots.map((lot, at) => (
            <span key={lot.id}>
              {at > 0 && ' · '}
              <Link href={`${prefix}/compliance/tests/${encodeURIComponent(lot.id)}?tab=release`}>{lot.code}</Link>
            </span>
          ))}
        </p>
      </Banner>
      {alone}
    </>
  )
}
