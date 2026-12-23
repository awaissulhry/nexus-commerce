'use client'

import { Columns3, List, Sheet, type LucideIcon } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { OrderLook } from '../look'
import '../acts/acts.css'

const ICONS: Readonly<Record<OrderLook, LucideIcon>> = { where: Columns3, list: List, sheet: Sheet }

/** Where it is · List · Sheet: the same orders in another look; the page keeps the last one. */
export function LookSwitch({ look, looks, onPick }: { readonly look: OrderLook; readonly looks: readonly OrderLook[]; readonly onPick: (look: OrderLook) => void }) {
  const t = useT('portal-order-acts')
  if (looks.length < 2) return null
  return (
    <span className="fw-oact-looks" role="group" aria-label={t('look.label')}>
      {looks.map((each) => {
        const Icon = ICONS[each]
        return (
          <Button key={each} size="sm" variant={look === each ? 'secondary' : 'quiet'} aria-pressed={look === each} onClick={() => onPick(each)}>
            <Icon size={14} aria-hidden /> {t(`look.${each}`)}
          </Button>
        )
      })}
    </span>
  )
}
