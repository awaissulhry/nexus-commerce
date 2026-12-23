'use client'

import { Files, FileWarning } from 'lucide-react'
import { useId, type ReactElement } from 'react'
import { Banner } from '@nexus/ui/components'
import { useT } from '../../../../../../../lib/i18n/provider'
import { PartReading } from '../../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../../lib/window-shell/view/WindowShell'
import type { DrawingPages } from '../../api'
import type { Said } from '../../model'
import { pageKeyOf, samePage, toSaveOf, withoutPage, type DrawingPage, type PageChoice } from '../model'
import '../../print.css'

/**
 * The window "Which page is which product?": under each product the pages of the approved drawing as small pictures, one of them chosen. Where the numbers fit
 * it is filled in when the window opens: a person looks and saves. Each product is one group of radio buttons (the arrow keys go from page to page), so it is
 * done by keyboard too. Draws its model; fetches nothing.
 */
export interface DrawingPagesViewModel {
  readonly open: boolean
  readonly state: 'reading' | 'failed' | 'none' | 'ready'
  /** Why it could not be read: words of `shipments` (problem.read.*), or `pages.notForYou`. */
  readonly readProblem: string | null
  readonly read: DrawingPages | null
  readonly pages: readonly DrawingPage[]
  readonly choice: PageChoice
  /** Filled in by the window itself: a person looks before they save. */
  readonly filled: boolean
  readonly busy: boolean
  readonly problem: { readonly key: string; readonly detail: string | null } | null
}
export interface DrawingPagesViewActions {
  readonly onClose: () => void
  readonly onChoose?: (salesOrderLineId: string, page: { readonly fileId: string; readonly page: number } | null) => void
  readonly onSave?: () => void
}
const NO_ACTIONS: DrawingPagesViewActions = Object.freeze({ onClose: () => undefined })

/** Why "Save" waits. */
export function pagesHeldOf(model: Pick<DrawingPagesViewModel, 'read' | 'choice' | 'state'>): Said | null {
  if (model.state !== 'ready' || !model.read) return { key: 'held.reading' }
  return toSaveOf(model.read, model.choice).length === 0 ? { key: 'pages.nothing' } : null
}

export function DrawingPagesView({ model, actions = NO_ACTIONS }: { readonly model: DrawingPagesViewModel; readonly actions?: DrawingPagesViewActions }): ReactElement {
  const t = useT('print-start')
  const { read } = model
  const held = pagesHeldOf(model)
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={t('pages.title')}
      subtitle={read?.files.map((file) => file.name).join(', ')}
      icon={Files}
      tone="violet"
      size="lg"
      act={model.state === 'ready' ? { words: t('pages.save'), onAct: () => actions.onSave?.(), busy: model.busy, held: held ? t(held.key, held.params) : null } : null}
      above={read && model.state === 'ready' && withoutPage(read, model.choice).length > 0 ? <WithoutPage read={read} choice={model.choice} /> : undefined}
    >
      <DrawingPagesInside model={model} actions={actions} />
    </WindowShell>
  )
}

/** Read right above "Save": which products start without a page. */
export function WithoutPage({ read, choice }: Pick<DrawingPagesViewModel, 'choice'> & { readonly read: DrawingPages }): ReactElement {
  const t = useT('print-start')
  const open = withoutPage(read, choice)
  return <p className="fw-pages-open">{t('pages.without', { count: open.length, names: open.map((line) => line.name).join(', ') })}</p>
}

/** The window's inside (its frame is drawn in a browser only). */
export function DrawingPagesInside({ model, actions = NO_ACTIONS }: { readonly model: DrawingPagesViewModel; readonly actions?: DrawingPagesViewActions }): ReactElement {
  const t = useT('print-start')
  const ship = useT('shipments')
  const { read } = model
  return (
      <div className="fw-pages">
        {model.state === 'reading' ? <PartReading /> : null}
        {model.state === 'failed' ? <Banner tone="danger" title={model.readProblem?.startsWith('pages.') ? t(model.readProblem) : ship(model.readProblem ?? 'problem.read.other')} /> : null}
        {model.state === 'none' ? <Banner tone="info" title={t('pages.none')} /> : null}
        {model.problem ? <Banner tone="danger" title={model.problem.detail ?? ship(model.problem.key)} /> : null}
        {model.state === 'ready' && read ? (
          <>
            <p className="fw-pages-say">{t(model.filled ? 'pages.filled' : 'pages.pick')}</p>
            {read.lines.map((line) =>
              line.own ? (
                <p key={line.salesOrderLineId} className="fw-pages-own">
                  {t('pages.own', { name: line.name })}
                </p>
              ) : (
                <Product key={line.salesOrderLineId} line={line} pages={model.pages} chosen={model.choice[line.salesOrderLineId] ?? null} disabled={model.busy} onChoose={(page) => actions.onChoose?.(line.salesOrderLineId, page)} />
              ),
            )}
          </>
        ) : null}
      </div>
  )
}

function Product({ line, pages, chosen, disabled, onChoose }: { readonly line: DrawingPages['lines'][number]; readonly pages: readonly DrawingPage[]; readonly chosen: { readonly fileId: string; readonly page: number } | null; readonly disabled: boolean; readonly onChoose: (page: { readonly fileId: string; readonly page: number } | null) => void }): ReactElement {
  const t = useT('print-start')
  const group = useId()
  return (
    <fieldset className="fw-pages-product" disabled={disabled}>
      <legend>
        <b>{line.name}</b> <span>{line.label}</span>
      </legend>
      <div className="fw-pages-row">
        {pages.map((page) => (
          <label key={pageKeyOf(page)} className="fw-pages-page">
            <input type="radio" name={group} checked={samePage(page, chosen)} onChange={() => onChoose({ fileId: page.fileId, page: page.page })} />
            {page.drawn ? <img src={page.drawn.src} alt="" /> : <span className="fw-pages-blank">{page.drawn === null ? <FileWarning size={18} aria-hidden /> : null}</span>}
            <span>{t('pages.page', { number: page.number })}</span>
          </label>
        ))}
        {/* A page that was said already is changed for another one, never for none: the product keeps a page. */}
        {line.page === null ? (
          <label className="fw-pages-page is-none">
            <input type="radio" name={group} checked={chosen === null} onChange={() => onChoose(null)} />
            <span>{t('pages.noPage')}</span>
          </label>
        ) : null}
      </div>
    </fieldset>
  )
}
