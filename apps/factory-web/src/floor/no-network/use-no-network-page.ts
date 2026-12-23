import { useEffect } from 'react'
import type { FloorLocale } from '../../lib/i18n/locales'
import { baseLocaleOf } from '../../lib/i18n/locales'
import { createTranslator, type LocaleMessages } from '../../lib/i18n/messages'
import { keepNoNetworkPage } from './keep'
import { noNetworkPage, noNetworkWords } from './page'

/**
 * A device that is set up keeps the page for a load without a network (./keep.ts), in the language of its screen, with the number of its site, and with
 * the word that reports are safe while some wait here. Asked again when the network is back.
 */
export function useNoNetworkPage({ ready, online, waits, locale, number, messages }: { readonly ready: boolean; readonly online: boolean; readonly waits: boolean; readonly locale: FloorLocale; readonly number: string; readonly messages: LocaleMessages }): void {
  const words = ready ? noNetworkWords((namespace) => createTranslator(baseLocaleOf(locale), messages[namespace] ?? {}), number, waits) : null
  const html = words && noNetworkPage({ locale, number, words })
  useEffect(() => {
    if (html !== null) void keepNoNetworkPage(html)
  }, [html, online])
}
