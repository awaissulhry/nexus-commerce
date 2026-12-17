'use client'

import type { ReactElement } from 'react'
import { Factory, Shield } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Tag } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { CHAT_BRIDGE_NS, type InsideChip } from '../model'
import '../bridge.css'

/**
 * Session 5 of the Owner round 2026-12-17 (N23; pictures office-bridge, portal-bridge) — under the head of a chat with the floor: "In it:"
 * with a chip for each person (the floor's violet) and the banner that the floor reads it. On a phone the banner alone (the picture): the
 * people stand in the chat's info.
 */
export function BridgeBand({ door, chips, phone }: { readonly door: 'office' | 'portal'; readonly chips: readonly InsideChip[]; readonly phone: boolean }): ReactElement {
  return (
    <WithMessages namespaces={[CHAT_BRIDGE_NS]}>
      <Band door={door} chips={chips} phone={phone} />
    </WithMessages>
  )
}

function Band({ door, chips, phone }: { readonly door: 'office' | 'portal'; readonly chips: readonly InsideChip[]; readonly phone: boolean }): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  const portal = door === 'portal'
  return (
    <>
      {!phone && chips.length > 0 ? (
        <div className="fw-cpb-in" role="group" aria-label={t('inside.label')}>
          <span className="fw-cpb-in-cap">{t('inside.cap')}</span>
          {chips.map((chip) => (
            <Tag key={chip.key} className={`fw-cpb-chip${chip.floor ? ' is-floor' : ''}`}>
              {chip.words}
            </Tag>
          ))}
        </div>
      ) : null}
      <Banner tone="info" className="fw-cpb-note" icon={portal ? <Factory size={16} aria-hidden /> : <Shield size={16} aria-hidden />}>
        {t(portal ? 'banner.portal' : 'banner.office')}
      </Banner>
    </>
  )
}
