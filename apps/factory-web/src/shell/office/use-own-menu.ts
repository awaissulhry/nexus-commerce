import { useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { setLocale } from '../../areas/me/me-api'
import type { ApiClient } from '../../lib/api/client'
import { readCookie, writeCookie } from '../../lib/cookies'
import { LOCALE_COOKIE, LOCALES, type Locale } from '../../lib/i18n/locales'
import { CATALOGUE, createTranslator, type Translate } from '../../lib/i18n/messages'
import { recallStart, SCOPE_COOKIE, type Person } from '../../lib/session/scope-memory'
import { useUndo } from '../../lib/undo/use-undo'
import { useToast } from '@nexus/ui/components'
import type { AreaNav } from '@nexus/ui/patterns/shell/index'
import { saveStartPage } from '../scope/start/api'
import { startHereOf, startLabelOf, TODAY, type StartHere } from '../scope/start/start-page'
import { lastPageOf } from './phone-bar'
import { readsLists } from '../../lib/i18n/program-lists'

readsLists('shell')

/** What the person's own menu shows of their choices and what a press does. */
export interface OwnMenu {
  /** The language a press changes to. */
  readonly nextLocale: Locale
  readonly onLanguage: () => void
  /** The page they are on; null: a page nobody begins with. */
  readonly here: StartHere | null
  /** The page they begin with now (a message key). */
  readonly starts: string
  readonly onStart: () => void
}

/** The words of the shell in one language, outside a view (a message in the language just chosen). */
export const shellWords = (locale: Locale): Translate => createTranslator(locale, CATALOGUE[locale]['shell'] ?? {})

/**
 * The two choices of the person's menu that used to stand two pages deep: the language of the app, and "Start with this page". Each is
 * kept with the person at once and says so with an Undo; the pages come back from the server in it.
 */
export function useOwnMenu({ api, nav, path, person, startPage, locale }: { readonly api: ApiClient; readonly nav: AreaNav; readonly path: string; readonly person: Person; readonly startPage: string | null; readonly locale: Locale }): OwnMenu {
  const router = useRouter()
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  const failed = useCallback(() => toast(shellWords(locale)('topbar.notKept'), 'danger'), [toast, locale])
  const nextLocale = LOCALES[(LOCALES.indexOf(locale) + 1) % LOCALES.length]!

  const speak = useCallback(
    async (to: Locale) => {
      const answer = await setLocale(api, to)
      if (!answer.ok) throw new Error('locale')
      writeCookie(LOCALE_COOKIE, to)
      router.refresh()
    },
    [api, router],
  )
  const onLanguage = useCallback(() => {
    const words = shellWords(nextLocale)
    speak(nextLocale).then(
      () => doneWithUndo({ message: words('topbar.languageSaid'), undo: () => speak(locale), undone: shellWords(locale)('topbar.languageSaid') }),
      failed,
    )
  }, [speak, nextLocale, locale, doneWithUndo, failed])

  // The older choice of this computer counts while the person has none of their own.
  const start = startPage ?? (typeof document === 'undefined' ? null : recallStart(readCookie(SCOPE_COOKIE), person))
  const here = useMemo(() => startHereOf(nav, lastPageOf(nav, path)?.page ?? null, start), [nav, path, start])
  const begin = useCallback(
    async (page: string | null) => {
      await saveStartPage(api, person, page)
      router.refresh()
    },
    [api, person, router],
  )
  const onStart = useCallback(() => {
    if (!here) return
    const words = shellWords(locale)
    const page = here.is || here.page === TODAY ? null : here.page
    const said = (address: string | null) => words('start.said', { page: words(startLabelOf(nav, address).replace(/^shell:/, '')) })
    begin(page).then(
      () => doneWithUndo({ message: said(page), undo: () => begin(start), undone: said(start) }),
      failed,
    )
  }, [here, locale, nav, begin, start, doneWithUndo, failed])

  return { nextLocale, onLanguage, here, starts: startLabelOf(nav, start), onStart }
}
