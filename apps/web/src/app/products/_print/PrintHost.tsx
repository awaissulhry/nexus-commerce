'use client'

/** Stands in the band of Products and Listings: opens "Print sheets" when a button asks for it, or an old address does. */
import { useCallback, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams } from 'next/navigation'
import { WithToasts } from '../_tabs/TabsPage'
import { askFromAddress, closePrintSheets, openPrintSheets, usePrintAsk } from './printSheets'

const PrintSheets = dynamic(() => import('./PrintSheets').then((m) => m.PrintSheets), { ssr: false })

export function PrintHost() {
  const ask = usePrintAsk(), params = useSearchParams()
  useEffect(() => { const old = askFromAddress(params); if (old) openPrintSheets(old.ids, old.start) }, [params])
  const close = useCallback(() => {
    closePrintSheets()
    const url = new URL(window.location.href)
    if (!url.searchParams.has('print')) return
    url.searchParams.delete('print'); url.searchParams.delete('ids')
    window.history.replaceState({}, '', `${url.pathname}${url.search}`)
  }, [])
  return ask && <WithToasts><PrintSheets key={ask.ids.join()} ask={ask} onClose={close} /></WithToasts>
}
