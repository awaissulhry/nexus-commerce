import { useCallback } from 'react'
import { knownTimeZone, pageTimeZone } from '../i18n/clock'
import { formatDateTime } from '../i18n/format'
import { useLocale } from '../i18n/provider'
import { useOfficeSessionOrNone } from './context'

/**
 * When a page was printed, as its own line says it. The server draws that line too, and the browser keeps the server's words
 * (`suppressHydrationWarning`: the minute may differ), so its clock comes from the session, which each request has of its own:
 * the page's (lib/i18n/clock) is set only in the browser.
 */
export function usePrintedWhen(): (at: string | Date) => string {
  const locale = useLocale()
  const zone = useOfficeSessionOrNone()?.company?.timeZone
  return useCallback((at) => formatDateTime(at, { locale, timeZone: knownTimeZone(zone) ? zone : pageTimeZone() }), [locale, zone])
}
