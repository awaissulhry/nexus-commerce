'use client'

import { Send } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { NS, type RulesMissing } from '../model'

/**
 * "The portal rules are not published": the first line of every window and page that invites somebody, before anything is typed, with the
 * button that solves it — the window that writes the rules (for who may publish them), or a task for who may. Fetches nothing.
 */
export function RulesBanner({ rules, onAsk }: { readonly rules: RulesMissing; readonly onAsk?: (() => void) | undefined }) {
  const t = useT(NS)
  const { mayPublish, ask, asked } = rules
  return (
    <Banner
      tone="warning"
      title={rules.at ? t('rules.titleAt', { company: rules.at }) : t('rules.title')}
      action={
        mayPublish ? (
          <Button size="sm" variant="primary" asChild>
            <a href={rules.href} target="_blank" rel="noopener">
              {t('rules.publish')}
            </a>
          </Button>
        ) : ask && asked !== 'yes' ? (
          <Button size="sm" onClick={() => onAsk?.()} heldReason={asked === 'going' ? t('rules.asking') : null}>
            <Send size={13} aria-hidden /> {t('rules.ask', { name: ask.name })}
          </Button>
        ) : undefined
      }
    >
      {t('rules.body')} {mayPublish ? t('rules.comeBack') : ask ? (asked === 'yes' ? t('rules.asked', { name: ask.name }) : null) : t('rules.nobody')}
    </Banner>
  )
}
