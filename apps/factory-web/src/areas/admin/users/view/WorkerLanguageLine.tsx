'use client'

import Link from 'next/link'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { WorkerLanguage } from '../../shared/api'

/**
 * One line about the language of a worker just added or changed: it came on for the site, or it waits for the letter to the workers in that
 * language, with the button that opens the letter (`letterHref`; null: another person writes it). Nothing when there is nothing to say.
 */
export function WorkerLanguageLine({ language, letterHref }: { readonly language: WorkerLanguage | null | undefined; readonly letterHref: string | null }) {
  const t = useT('admin')
  if (!language || (language.state !== 'ON' && language.state !== 'WAITS')) return null
  const words = { language: t(`common.language.${language.locale}`), site: language.site }
  if (language.state === 'ON') return <Banner tone="success" title={t('users.worker.languageOn', words)} />
  return (
    <Banner
      tone="warning"
      title={t('users.worker.languageWaits', words)}
      action={
        letterHref ? (
          <Button size="sm" asChild>
            <Link href={letterHref}>{t('users.worker.languageLetter')}</Link>
          </Button>
        ) : undefined
      }
    >
      {letterHref ? undefined : t('users.worker.languageAsk')}
    </Banner>
  )
}
