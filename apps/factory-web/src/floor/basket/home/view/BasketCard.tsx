'use client'

import { ChevronLeft, ChevronRight, Image as ImageIcon } from 'lucide-react'
import { departmentToneClass } from '../../../../lib/department/model'
import { useT } from '../../../../lib/i18n/provider'
import type { BasketRow } from '../../api'
import { deptOf } from '../../model'
import { BASKET_NS, BasketPic, Flag, RowFlags, StateFlag } from '../../parts'
import './home.css'

/**
 * owb-fl-lm1 (look match; P/floor.js fbRow, css v2 `.fb`) — ONE basket of "In this department" on the phone: a card in its department's
 * colour (the thick left edge), the picture first, the basket's number big, the customer's code, the chips (Do this first, the state,
 * a problem, a new design, late) and the round "›" — the whole card is ONE tap that opens the basket. View only.
 */
export function BasketCard({ row, locale, now, newDesign, rtl, onOpen }: { readonly row: BasketRow; readonly locale: string; readonly now: number; readonly newDesign: boolean; readonly rtl?: boolean; readonly onOpen: () => void }) {
  const tb = useT(BASKET_NS)
  const dept = deptOf(row.step.department, locale)
  return (
    <button type="button" className={`fw-bkc ${dept ? departmentToneClass(dept.tone) : ''}`} data-problem={row.flags.problem ? 'true' : undefined} onClick={onOpen}>
      <span className="fw-bkc-pic">
        <BasketPic id={row.bundleId} code={row.code} picture={row.picture} size="board" now={now} />
      </span>
      <span className="fw-bkc-text">
        <bdi className="fw-bkc-id">{row.code}</bdi>
        {row.customerCode ? <bdi className="fw-bkc-sub">{row.customerCode}</bdi> : null}
        <span className="fw-bkc-chips">
          {row.flags.first ? <RowFlags first /> : null}
          <StateFlag state={row.state} />
          {row.flags.problem ? <RowFlags problem /> : null}
          {newDesign ? (
            <Flag tone="warning" icon={<ImageIcon />}>
              {tb('flag.newDesign')}
            </Flag>
          ) : null}
          {row.flags.late ? <RowFlags late /> : null}
        </span>
      </span>
      <span className="fw-bkc-go" aria-hidden="true">
        {rtl ? <ChevronLeft /> : <ChevronRight />}
      </span>
    </button>
  )
}
