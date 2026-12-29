/**
 * Rules & Automation sub-tree layout. Two jobs:
 *   · load the Rules-specific stylesheet (builder · rule-type modal · bulk-edit) in isolation
 *     from the shared ads.css;
 *   · the section's header in the design system (bid page programme, lane SHELL, 2026-10-10): every page keeps
 *     calling `AdsPageHeader` with its own props and gets `RulesHeader` — one compact row, title · Change log ·
 *     market. The section's pages are the second menu's rows (`_frame/menu.ts`); the numbers there are the questions
 *     that wait, from the frame's own read, so this layout reads nothing.
 */
import './rules-automation.css'
import type { ReactNode } from 'react'
import { RulesHeaderFrame } from './_shared/RulesHeader'

export default function RulesAutomationLayout({ children }: { children: ReactNode }) {
  return (
    <RulesHeaderFrame>{children}</RulesHeaderFrame>
  )
}
