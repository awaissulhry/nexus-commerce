import type { HTMLAttributes, ReactNode } from 'react'

// HTMLElement, not HTMLDivElement: the root is a <div> OR a <button> depending on `onClick`, and
// div-specific attributes do not spread onto a button. This is the set common to both, which is
// what a caller actually wants here — title, aria-*, data-*, id, style.
export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title' | 'onClick'> {
  /** padded body (ignored when `header` is set — header layout has its own padding) */
  padded?: boolean
  /** resting card shadow */
  elevated?: boolean
  /** optional header title; renders a bordered head + padded body */
  header?: ReactNode
  /** 9.3 — sub-line under the header title. 105 call sites across the platform wanted one and
   *  had to keep a second Card implementation to get it. Ignored without `header`. */
  description?: ReactNode
  /** optional right-aligned header slot (e.g. an action button) */
  headerAction?: ReactNode
  /**
   * Renders the header title as a real heading (`<h2>`…`<h6>`) instead of a `<span>`, so a page of
   * cards can be navigated by heading. A list of shares or assortments is exactly that page, and a
   * heading placed INSIDE the span was invalid HTML. Unset keeps the span: every existing card is
   * unchanged. Styling is the same either way (`.nds-card-head .t`).
   */
  headingLevel?: 2 | 3 | 4 | 5 | 6
  /**
   * Makes the whole card a `<button>` — a KPI tile that filters a chart, a card that scrolls to
   * its section. Four surfaces hand-rolled this because `Card` was not interactive and `Button`
   * is not a card (`.hl-tile`, `.rpt-kpi` and two more).
   *
   * ⚠️ A card with an interactive `headerAction` must NOT also take `onClick` — a button inside
   * a button is invalid HTML and browsers resolve it unpredictably. Put the click on the action
   * or on the card, never both.
   */
  onClick?: () => void
  /** engaged state for a tile that toggles something; emits `aria-pressed`. Needs `onClick`. */
  pressed?: boolean
  /**
   * Outbound visual pass (Tracking channel cards): with `onClick`, the card stays a `<div>` and ONE stretched button,
   * named by `pressLabel`, covers it — so the card may hold its own focusable parts (an InfoTip, a link), which sit
   * above the press. Without it, `onClick` makes the whole card the `<button>` (as before).
   */
  pressLabel?: string
  /** A warning edge (a channel in dry run or off): the border says it; the words inside must say it too. */
  tone?: 'warning'
  children?: ReactNode
  className?: string
}

/** Surface container (H10 panel/`.h10-am-card` look). */
export function Card({ padded, elevated, header, description, headerAction, headingLevel, onClick, pressed, pressLabel, tone, children, className, ...rest }: CardProps) {
  if (onClick && pressLabel != null && header == null) {
    const cls = ['nds-card', 'has-press', padded ? 'pad' : '', elevated ? 'shadow' : '', className ?? ''].filter(Boolean).join(' ')
    return (
      <div className={cls} data-tone={tone} {...rest}>
        <button
          type="button"
          className="nds-card-press"
          aria-label={pressLabel}
          onClick={onClick}
          {...(pressed !== undefined ? { 'aria-pressed': pressed } : {})}
        />
        {children}
      </div>
    )
  }
  const cls = ['nds-card', onClick ? 'btn' : '', padded && header == null ? 'pad' : '', elevated ? 'shadow' : '', className ?? '']
    .filter(Boolean)
    .join(' ')
  const Root = onClick ? 'button' : 'div'
  const rootProps = onClick
    ? { type: 'button' as const, onClick, ...(pressed !== undefined ? { 'aria-pressed': pressed } : {}) }
    : {}
  const Title = headingLevel ? (`h${headingLevel}` as const) : 'span'
  if (header != null) {
    // 9.3 — `padded` now also reaches the BODY of a headed card. It previously applied only to
    // headerless cards, so a card with a header always got 16px however it was configured, and
    // a chart or table that needs to meet its own edges could not use this component. Defaults
    // to padded, and no existing caller passes both props, so nothing shifts.
    const body = ['nds-card-body', padded === false ? 'flush' : ''].filter(Boolean).join(' ')
    return (
      <Root className={cls} data-tone={tone} {...rootProps} {...rest}>
        <div className={['nds-card-head', description != null ? 'stacked' : ''].filter(Boolean).join(' ')}>
          {description != null ? (
            <div className="nds-card-headmain">
              <Title className="t">{header}</Title>
              <span className="d">{description}</span>
            </div>
          ) : (
            <Title className="t">{header}</Title>
          )}
          {headerAction}
        </div>
        <div className={body}>{children}</div>
      </Root>
    )
  }
  return (
    <Root className={cls} data-tone={tone} {...rootProps} {...rest}>
      {children}
    </Root>
  )
}
