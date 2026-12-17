'use client'

import { useT } from '../../../../../../lib/i18n/provider'
import type { LinesTabActions, LinesTabModel } from '../../lines-tab-model'
import { Frame } from '../Dialogs'

/** What is lost, in words: "line 2 (Race suit No. 27), …", at most 3 then "and {n} more". */
function lostListOf(lost: LinesTabModel['lost'], t: (key: string, params?: Record<string, string | number>) => string): string {
  const names = lost.map((row) => (row.seq === null ? row.name : t('save.lineName', { seq: row.seq, colour: row.name }))).filter(Boolean)
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} ${t('save.discard.more', { count: names.length - 3 })}` : names.join(', ')
}

/**
 * F-OL-07 (Order LINES lane; 11-design-dialogs D-k, W2) — an in-app link away from the order while the Lines tab holds changes not saved:
 * "Leave with {n} changes not saved?", what is lost, **Stay** (the first choice; Esc) and **Leave and discard** (danger). Mounted once
 * for the page, so a link on any tab of the order asks the same; a tab of the order itself never asks. Fetches nothing.
 */
export function LeaveConfirm({ tab, actions }: { tab: LinesTabModel | null | undefined; actions?: LinesTabActions }) {
  const t = useT('orders')
  if (!tab?.leaving) return null
  return (
    <Frame
      title={t('save.discard.leaveTitle', { count: tab.count })}
      held={null}
      go={() => actions?.onLeaveGo?.()}
      goLabel={t('save.discard.leave')}
      onClose={() => actions?.onLeaveStay?.()}
      problem={null}
      size="sm"
      tone="danger"
      closeLabel={t('save.discard.stay')}
    >
      <p className="fw-so-hint">{t('save.discard.body', { list: lostListOf(tab.lost, t) })}</p>
    </Frame>
  )
}
