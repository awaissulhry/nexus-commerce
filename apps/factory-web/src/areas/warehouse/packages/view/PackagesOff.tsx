'use client'

import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import type { OfficeWords } from '../words'

/** One line while no customer of the company can ask for a package: why nothing comes, and the switch for who may press it. */
export function PackagesOff({ words, busy, onSwitch, asked = false }: { readonly words: OfficeWords; readonly busy: boolean; /** Some are asked for already: they stay, only a new one can not be asked. */ readonly asked?: boolean; readonly onSwitch: (() => void) | null }) {
  const { t } = words
  const press = onSwitch ? (
    <Button size="sm" disabled={busy} onClick={onSwitch}>
      {t('group.switchOn')}
    </Button>
  ) : undefined
  return <Banner tone="info" title={`${t(asked ? 'group.offNew' : 'group.off')}${onSwitch ? '' : ` ${t('group.offWho')}`}`} action={press} />
}
