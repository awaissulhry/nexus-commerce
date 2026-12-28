'use client'
/** The language of a buyer's page. The link says it first; the buyer may pick another one, and the address keeps it (a reload, a copied link). */
import { useCallback, useEffect, useState } from 'react'
import { BUYER, type BuyerWords } from './buyerWords'
import type { Lang } from './languages'

export function useBuyerLang(first: Lang): { lang: Lang; setLang: (lang: Lang) => void; w: BuyerWords } {
  const [lang, set] = useState(first)
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  const setLang = useCallback((next: Lang) => {
    set(next)
    const url = new URL(window.location.href); url.searchParams.set('lang', next)
    window.history.replaceState(window.history.state, '', url)
  }, [])
  return { lang, setLang, w: BUYER[lang] }
}
