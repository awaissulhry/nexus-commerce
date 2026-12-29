'use client'

import { ShieldCheck } from 'lucide-react'
import { useT } from '../../../../lib/i18n/provider'
import { WaitCard } from '../../../frame/view/WaitCard'
import type { UnsentLine } from '../unsent'

export interface UnsentShown {
  readonly line: UnsentLine | null
  /** The number of one that arrived a moment ago. */
  readonly arrived: string | null
  /** False: a new report is being written on this page, and the line opens nothing. */
  readonly opens: boolean
}

/** On every page: a report of an accident that the office has not got whole, or said no to. One tap opens it. View only. */
export function UnsentLines({ shown, onOpen }: { readonly shown: UnsentShown; readonly onOpen: (id: string) => void }) {
  const t = useT('floor-incident')
  const { line, arrived, opens } = shown
  const no = line?.what === 'refused' || line?.what === 'photoRefused'
  return (
    <>
      {arrived ? (
        <p role="status" className="fw-floor-notice" data-tone="success">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <ShieldCheck />
          </span>
          {t('unsent.arrived', { number: arrived })}
        </p>
      ) : null}
      {line ? <WaitCard no={no} title={t(`unsent.${line.what}`, { count: line.count })} text={t(`unsent.text.${line.what}`)} open={t('unsent.open')} onOpen={opens ? () => onOpen(line.id) : undefined} /> : null}
    </>
  )
}
