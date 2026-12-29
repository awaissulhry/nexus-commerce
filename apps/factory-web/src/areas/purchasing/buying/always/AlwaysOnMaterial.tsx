'use client'

import { useCallback, useEffect, useState } from 'react'
import { useLocale } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { listSites } from '../../../_shared/buying/api'
import { quantity } from '../../../_shared/buying/model'
import { readAlways, type AlwaysNumbers } from '../api'
import { AlwaysCard } from '../view/AlwaysCard'
import { useBuyingWords } from '../words'
import { useAlways } from './use-always'
import { counted } from '@nexus/factory-domain/product/units/words'

/** "You want 20 always" on the material itself: its number at each plant this person plans, with the button that sets it. */
export function AlwaysOnMaterial({ itemId }: { readonly itemId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useBuyingWords()
  const locale = useLocale()
  const [sites, setSites] = useState<readonly AlwaysNumbers[]>([])
  const load = useCallback(async () => {
    try {
      const places = await listSites(api, session.company?.id ?? null)
      const read = await Promise.all(places.map((site) => readAlways(api, { siteId: site.id, itemId }).catch(() => null)))
      setSites(read.flatMap((numbers) => (numbers ? [numbers] : [])))
    } catch {
      setSites([])
    }
  }, [api, itemId, session.company?.id])
  useEffect(() => void load(), [load])
  const always = useAlways({ api, onChanged: () => void load() })
  if (sites.length === 0) return null
  return (
    <>
      <AlwaysCard
        rows={sites.map((numbers) => {
          const said = numbers.numbers.flatMap((entry) => (entry.always ? [`${counted(quantity(entry.always, locale, 4), t(`uom.${numbers.item.baseUom}`))}${entry.colour ? ` (${entry.colour.name})` : ''}`] : []))
          return { siteId: numbers.site.id, site: numbers.site.name, said: said.join(', '), may: numbers.may }
        })}
        onSet={(siteId) => always.open({ siteId, itemId, itemColourId: null })}
      />
      {always.element}
    </>
  )
}
