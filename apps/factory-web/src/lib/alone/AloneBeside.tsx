'use client'

import { useEffect, useState } from 'react'
import type { AloneRight } from '@nexus/factory-domain/approvals/alone'
import { useOfficeApi } from '../session/context'
import { Alone } from './Alone'
import { readAloneMine, type AloneSays } from './api'

/**
 * The card "you are alone here" for a page whose record does not say it (./Alone does the rest). `of`: the company of what waits for another
 * person's yes and is the reader's own; null: nothing here is, and nothing is asked. `version`: read again when the page read its record again.
 */
export function AloneBeside({ right, of, everywhere = false, version = 0, onSwitched }: { readonly right: AloneRight; readonly of: string | null | undefined; /** It belongs to the whole group (a supplier, a customer, an operation): then the Owner says yes for each company. */ readonly everywhere?: boolean; readonly version?: number | string; readonly onSwitched: () => void }) {
  const api = useOfficeApi()
  const [found, setFound] = useState<{ readonly of: string; readonly says: AloneSays; readonly companyId: string } | null>(null)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    if (!of) return
    let live = true
    readAloneMine(api, of, everywhere).then(
      (mine) => {
        const offer = mine.offers.find((one) => one.right === right)
        if (live) setFound({ of, says: mine.rights.includes(right) ? 'MAY' : offer ? 'SWITCH' : null, companyId: offer?.companyId ?? of })
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [api, of, everywhere, right, version, again])
  if (!of || found?.of !== of || !found.says) return null
  return (
    <Alone
      key={found.companyId}
      says={found.says}
      companyId={found.companyId}
      onSwitched={() => {
        setAgain((count) => count + 1)
        onSwitched()
      }}
    />
  )
}
