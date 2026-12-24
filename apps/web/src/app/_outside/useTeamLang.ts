'use client'
/** The language of a page of the team. Picking one here picks it for the whole app on this device, as the app's own switch does. */
import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from '@/lib/i18n/use-translations'
import type { TeamLang } from './languages'
import { TEAM, type TeamWords } from './teamWords'

export function useTeamLang(first: TeamLang): { lang: TeamLang; setLang: (lang: TeamLang) => void; w: TeamWords } {
  const { setLocale } = useTranslations()
  const [lang, set] = useState(first)
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  const setLang = useCallback((next: TeamLang) => { set(next); setLocale(next) }, [setLocale])
  return { lang, setLang, w: TEAM[lang] }
}
