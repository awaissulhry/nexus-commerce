'use client'

import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../lib/i18n/provider'

/** A part of the page that could not be read, said where its list would stand, with "Try again". */
export function Unread({ title, onRetry }: { readonly title: string; readonly onRetry?: (() => void) | undefined }) {
  const t = useT('shell')
  return (
    <Banner
      tone="warning"
      title={title}
      action={
        <Button size="sm" onClick={() => onRetry?.()}>
          {t('problem.retry')}
        </Button>
      }
    />
  )
}
