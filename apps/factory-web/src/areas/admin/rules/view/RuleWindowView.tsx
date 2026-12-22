'use client'

import type { ReactNode, Ref } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { answersOf, NS, type RuleRow } from '../model'
import '../rules.css'

/** The window of one rule: its question on top, the usual answer, and the card it is changed on. */
export function RuleWindowView({ row, warned, onClose, bodyRef, children }: { row: RuleRow; warned: boolean; onClose: () => void; bodyRef?: Ref<HTMLDivElement>; children?: ReactNode }) {
  const t = useT(NS)
  const f = useT('find')
  const locale = useLocale()
  return (
    <WindowShell open onClose={onClose} title={f(`setting.${row.id}`)} subtitle={t('window.usual', { usual: answersOf(row, t, locale).usual })} icon={SlidersHorizontal} size="xl" leave={t('window.close')}>
      <div className="fw-rulewin" ref={bodyRef}>
        {warned && <Banner tone="warning" title={t('window.unsaved')} />}
        <div className="fw-rulewin-page">{children}</div>
      </div>
    </WindowShell>
  )
}
