'use client'

import { CloudUpload } from 'lucide-react'
import { WaitCard } from '../../frame/view/WaitCard'
import { useFloorLanguage } from '../../../lib/floor-words/provider'
import { useT } from '../../../lib/i18n/provider'
import type { PressesSnapshot, WaitingPress } from '../waiting-press'
import { own, WAREHOUSE_NS } from './parts'

/** On every page but its own: a press of the warehouse that the office has not answered yet, or said no to. One tap opens it. */
export function WaitingLines({ waiting, arrived, onOpen }: { readonly waiting: readonly WaitingPress[]; readonly arrived: PressesSnapshot['arrived']; readonly onOpen: (path: string) => void }) {
  const t = useT(WAREHOUSE_NS)
  const locale = useFloorLanguage() ?? 'en'
  return (
    <>
      {arrived ? (
        <p role="status" className="fw-floor-notice" data-tone="success">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CloudUpload />
          </span>
          {t('waiting.arrived', { what: t(`waiting.what.${arrived.what}`), name: own(arrived.name, locale) })}
        </p>
      ) : null}
      {waiting.map((press) => (
        <WaitCard
          key={press.key}
          no={press.refused !== undefined}
          title={t(press.refused === undefined ? 'waiting.title' : 'waiting.refused', { what: t(`waiting.what.${press.what}`), name: own(press.name, locale) })}
          text={press.refused ?? t(press.needsPage ? 'waiting.opens' : 'waiting.text')}
          open={t('waiting.open')}
          onOpen={() => onOpen(press.path)}
        />
      ))}
    </>
  )
}
