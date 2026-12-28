'use client'
import { useTranslations } from '@/lib/i18n/use-translations'
import { browserWorkspaceId } from '@/lib/workspaces/paths'
import { NoRight } from './NoRight'
import { teamLang } from './languages'

/** The closed page inside the app: the menu stays, the message stands in the middle. In the app's own language. */
export default function NoRightInside({ page }: { page: string }) {
  const { locale } = useTranslations()
  return <NoRight key={`${locale}${page}`} inside lang={teamLang(locale)} business={browserWorkspaceId()} page={page} />
}
