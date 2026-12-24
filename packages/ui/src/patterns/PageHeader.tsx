import type { ReactNode } from 'react'

export interface PageHeaderProps {
  eyebrow?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  /** right-aligned actions slot (buttons, selects, date range…) */
  actions?: ReactNode
  /**
   * On a phone (≤ 760 px) the header is the title and ONE actions row (Outbound fix batch V: a pinned header took 330–400
   * of 844 px): the eyebrow and the subtitle are not drawn, the title stays on one line (an ellipsis, its words in a
   * `title` when it is text) and the actions scroll sideways in one row instead of wrapping. Desktop is unchanged.
   */
  phoneCompact?: boolean
}

/** List-page header (H10 `.h10-hdr`): eyebrow + title + subtitle, actions right. */
export function PageHeader({ eyebrow, title, subtitle, actions, phoneCompact }: PageHeaderProps) {
  return (
    <div className={phoneCompact ? 'nds-pagehdr phone-compact' : 'nds-pagehdr'}>
      <div className="nds-pagehdr-words">
        {eyebrow != null && <div className="eyebrow">{eyebrow}</div>}
        <h1 title={phoneCompact && typeof title === 'string' ? title : undefined}>{title}</h1>
        {subtitle != null && <div className="sub">{subtitle}</div>}
      </div>
      {actions != null && <div className="nds-pagehdr-actions">{actions}</div>}
    </div>
  )
}
