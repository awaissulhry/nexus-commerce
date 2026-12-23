import { useEffect } from 'react'
import type { FloorLocale } from '../../lib/i18n/locales'
import { baseLocaleOf } from '../../lib/i18n/locales'
import { createTranslator, type LocaleMessages } from '../../lib/i18n/messages'
import { keepNoNetworkPage } from './keep'
import { noNetworkPage, noNetworkWords } from './page'

/** A device that is set up keeps the page for a load without a network (./keep.ts), in the language of its screen and with the number of its site. */
export function useNoNetworkPage({ ready, locale, number, messages }: { readonly ready: boolean; readonly locale: FloorLocale; readonly number: string; readonly messages: LocaleMessages }): void {
  const html = ready ? noNetworkPage({ locale, number, words: noNetworkWords((namespace) => createTranslator(baseLocaleOf(locale), messages[namespace] ?? {}), number) }) : null
  useEffect(() => {
    if (html !== null) void keepNoNetworkPage(html)
  }, [html])
}
