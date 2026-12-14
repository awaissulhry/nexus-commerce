/**
 * SupplyLevelPill — the ONE ladder word in its tone (FBA v3 board X01 §1): Out and Critical red (Out filled, so the two
 * differ by more than colour), Low amber, OK green, Over blue. Always with the word; the dot is decoration.
 *
 *   <SupplyLevelPill level="OUT" />
 *
 * No hook: a Server Component may use it. Read only.
 */
import type { SupplyLevel } from '@nexus/shared/supply-status'
import type { ReactNode } from 'react'

import { Pill } from '../../primitives/Pill'
import { SUPPLY_LABELS } from './SupplyLabels'
import { SUPPLY_LEVEL_TONE, isSolidLevel } from './supplyModel'
import './supply.css'

export interface SupplyLevelPillProps {
  level: SupplyLevel
  /** The word, when the host translates it. Default the ladder word ("Out"). */
  children?: ReactNode
  /** Tooltip words (e.g. the rule: "cover 4 d ≤ ½ lead time 9 d"). */
  title?: string
  className?: string
}

export function SupplyLevelPill({ level, children, title, className }: SupplyLevelPillProps) {
  const cls = ['nds-supply-lv', isSolidLevel(level) ? 'is-solid' : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <Pill tone={SUPPLY_LEVEL_TONE[level]} dot className={cls} title={title} data-level={level}>
      {children ?? SUPPLY_LABELS.levels[level]}
    </Pill>
  )
}
