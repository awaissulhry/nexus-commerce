import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { readStyle } from './api'
import type { StyleRead } from './view/LinesEditor'

/**
 * The colourways and sizes of the styles a window names, each style read once. THE BRAND WALL (Session 2 PR 4): `forCustomer` is the
 * customer of the request — a colour made for another customer is not in the answer; another customer: everything is read anew, and an
 * answer still on its way for the one before is left out.
 */
export function useStyleDetails(api: ApiClient, enabled: boolean, forCustomer: string | null): { readonly details: Readonly<Record<string, StyleRead>>; readonly readDetail: (styleId: string) => void } {
  const [details, setDetails] = useState<Readonly<Record<string, StyleRead>>>({})
  const asked = useRef<{ readonly forCustomer: string | null; readonly styles: Set<string> }>({ forCustomer, styles: new Set() })
  useEffect(() => {
    if (asked.current.forCustomer !== forCustomer) setDetails({})
  }, [forCustomer])
  const readDetail = useCallback(
    (styleId: string) => {
      if (!enabled) return
      if (asked.current.forCustomer !== forCustomer) asked.current = { forCustomer, styles: new Set() }
      const mine = asked.current
      if (mine.styles.has(styleId)) return
      mine.styles.add(styleId)
      const put = (read: StyleRead) => asked.current === mine && setDetails((now) => ({ ...now, [styleId]: read }))
      put({ status: 'loading' })
      readStyle(api, styleId, undefined, forCustomer)
        .then((value) => put({ status: 'ready', value }))
        .catch(() => {
          mine.styles.delete(styleId)
          put({ status: 'error' })
        })
    },
    [api, enabled, forCustomer],
  )
  return { details, readDetail }
}
