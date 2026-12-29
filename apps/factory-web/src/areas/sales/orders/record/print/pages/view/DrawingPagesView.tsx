'use client'

import { Files, FileWarning } from 'lucide-react'
import { useId, type ReactElement } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { formatDayTime } from '../../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../../lib/i18n/provider'
import { PartReading } from '../../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../../lib/window-shell/view/WindowShell'
import type { DrawingPages } from '../../api'
import type { Said } from '../../model'
import { alsoFor, keepsOf, linesToSay, olderChosen, openForNone, pageKeyOf, pagesFor, samePage, savesHeldOf, withoutPage, type Chosen, type DrawingPage, type PageChoice } from '../model'
import type { PrintRefusal } from '../../refused'
import { RefusalNote } from '../../view/RefusalNote'
import '../../print.css'

/**
 * The window "Which page is which product?": under each product the pages of the approved drawing as small pictures; a press on one chooses it. Only an order of
 * one product and one page opens filled in. "Save" waits until each product is said: a page, "No page here", or "Keep this page" where it has one of a drawing
 * before. Each product is one group of radio buttons (the arrow keys go from page to page), so it is done by keyboard too. Draws its model; fetches nothing.
 */
export interface DrawingPagesViewModel {
  readonly open: boolean
  readonly state: 'reading' | 'failed' | 'none' | 'ready'
  /** Why it could not be read: words of `shipments` (problem.read.*), or `pages.notForYou`. */
  readonly readProblem: string | null
  readonly read: DrawingPages | null
  readonly pages: readonly DrawingPage[]
  readonly choice: PageChoice
  /** The page each product shows now, drawn, by its file. */
  readonly has: ReadonlyMap<string, { readonly src: string }>
  /** The page that names the product itself, by line. */
  readonly hints: ReadonlyMap<string, { readonly page: { readonly fileId: string; readonly page: number }; readonly name: string }>
  /** Filled in by the window itself: a person looks before they save. */
  readonly filled: boolean
  readonly busy: boolean
  readonly problem: PrintRefusal | null
  /** A person ticked that the older drawing is right for the products that got a page of it. */
  readonly olderSaid: boolean
  /** The locked files that do not even open without their password: they do not print whole either. */
  readonly shut: ReadonlySet<string>
}
export interface DrawingPagesViewActions {
  readonly onClose: () => void
  readonly onChoose?: (salesOrderLineId: string, chosen: Chosen) => void
  readonly onOlder?: (said: boolean) => void
  readonly onSave?: () => void
}
const NO_ACTIONS: DrawingPagesViewActions = Object.freeze({ onClose: () => undefined })

/** Why "Save" waits. */
export function pagesHeldOf(model: Pick<DrawingPagesViewModel, 'read' | 'choice' | 'state' | 'olderSaid'>): Said | null {
  if (model.state !== 'ready' || !model.read) return { key: 'held.reading' }
  return savesHeldOf(model.read, model.choice, model.olderSaid)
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
      above={model.problem || (read && model.state === 'ready' && (held || olderChosen(read, model.choice).length > 0 || withoutPage(read, model.choice).length > 0)) ? <div className="fw-pages-foot">{model.problem ? <RefusalNote refusal={model.problem} /> : null}{read && model.state === 'ready' ? <BeforeSave model={model} read={read} actions={actions} /> : null}</div> : undefined}
    >
      <DrawingPagesInside model={model} actions={actions} />
    </WindowShell>
  )
}

/** Read right above "Save": how many are chosen while it waits, and which products start without a page. */
export function BeforeSave({ model, read, actions = NO_ACTIONS }: { readonly model: DrawingPagesViewModel; readonly read: DrawingPages; readonly actions?: DrawingPagesViewActions }): ReactElement | null {
  const t = useT('print-start')
  const open = model.state === 'ready' ? savesHeldOf(read, model.choice, true) : { key: 'held.reading' }
  const older = olderChosen(read, model.choice)
  const rest = model.state === 'ready' ? openForNone(read, model.choice) : []
  return (
    <>
      {open ? <p className="fw-pages-open" role="status">{t(open.key, open.params)}</p> : null}
      {rest.length > 0 ? (
        <div>
          <Button size="sm" disabled={model.busy} onClick={() => rest.forEach((line) => actions.onChoose?.(line.salesOrderLineId, 'NONE'))}>
            {t('pages.noPageRest', { count: rest.length })}
          </Button>
        </div>
      ) : null}
      {older.length > 0 ? (
        <Checkbox
          checked={model.olderSaid}
          disabled={model.busy}
          onChange={(event) => actions.onOlder?.(event.target.checked)}
          label={t('pages.olderSay', { names: older.map((line) => t('pages.line', { line: line.seq, name: line.name })).join(', ') })}
        />
      ) : null}
      {!open && withoutPage(read, model.choice).length > 0 ? <WithoutPage read={read} choice={model.choice} /> : null}
    </>
  )
}

/** Which products start without a page. */
export function WithoutPage({ read, choice }: Pick<DrawingPagesViewModel, 'choice'> & { readonly read: DrawingPages }): ReactElement {
  const t = useT('print-start')
  const open = withoutPage(read, choice)
  return <p className="fw-pages-open">{t('pages.without', { count: open.length, names: open.map((line) => t('pages.line', { line: line.seq, name: line.name })).join(', ') })}</p>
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
        {model.state === 'ready' && read ? (
          <>
            {read.files.some((file) => file.locked) ? <Banner tone="warning" title={t('pages.locked', { names: read.files.filter((file) => file.locked).map((file) => file.name).join(', ') })}>{t(read.files.some((file) => model.shut.has(file.fileId)) ? 'pages.shutWhy' : read.files.some((file) => file.locked && file.yesAt !== null) ? 'pages.lockedWhy' : 'pages.lockedOwn')}</Banner> : null}
            {model.pages.length > 0 || read.lines.some((line) => line.has?.before) ? <p className="fw-pages-say">{t(model.filled ? 'pages.filled' : 'pages.pick')}</p> : null}
            {read.lines.map((line) =>
              !linesToSay(read).includes(line) ? (
                <p key={line.salesOrderLineId} className="fw-pages-own">
                  {t(line.which ? 'pages.ownWhich' : line.own ? 'pages.own' : 'pages.nothing', { name: t('pages.line', { line: line.seq, name: line.name }) })}
                </p>
              ) : (
                <Product key={line.salesOrderLineId} line={line} model={model} read={read} onChoose={(chosen) => actions.onChoose?.(line.salesOrderLineId, chosen)} />
              ),
            )}
          </>
        ) : null}
      </div>
  )
}

function Product({ line, model, read, onChoose }: { readonly line: DrawingPages['lines'][number]; readonly model: DrawingPagesViewModel; readonly read: DrawingPages; readonly onChoose: (chosen: Chosen) => void }): ReactElement {
  const t = useT('print-start')
  const group = useId()
  const locale = useLocale()
  const chosen = model.choice[line.salesOrderLineId]
  const hint = model.hints.get(line.salesOrderLineId)
  const kept = keepsOf(line)
  return (
    <fieldset className="fw-pages-product" disabled={model.busy}>
      <legend>
        <b>{t('pages.line', { line: line.seq, name: line.name })}</b> <span>{[line.who, line.label].filter(Boolean).join(' · ')}</span>
      </legend>
      {line.which ? <p className="fw-pages-say">{t('pages.which')}</p> : null}
      <div className="fw-pages-row">
        {pagesFor(model.pages, line.salesOrderLineId).map((page) => {
          const also = alsoFor(read, model.choice, page, line.salesOrderLineId)
          return (
            <label key={pageKeyOf(page)} className="fw-pages-page">
              <input type="radio" name={group} checked={samePage(page, chosen)} onChange={() => onChoose({ fileId: page.fileId, page: page.page })} />
              <Drawn src={page.drawn?.src ?? null} />
              <span>{t('pages.page', { number: page.number })}</span>
              {read.files.length > 1 ? <small>{page.file.name}</small> : null}
              {page.file.yesAt && (read.files.length > 1 || page.file.olderFor.length > 0) ? <small>{t(page.file.olderFor.includes(line.salesOrderLineId) ? 'pages.older' : 'pages.yesAt', { when: formatDayTime(page.file.yesAt, { locale }) })}</small> : null}
              {page.file.yesAt === null && page.file.olderFor.includes(line.salesOrderLineId) ? <small>{t('pages.olderOwn')}</small> : null}
              {hint && samePage(hint.page, page) ? <small>{t('pages.says', { name: hint.name })}</small> : null}
              {also.length > 0 ? <small>{t('pages.also', { names: also.map((other) => t('pages.line', { line: other.seq, name: other.name })).join(', ') })}</small> : null}
            </label>
          )
        })}
        {kept ? (
          <label className="fw-pages-page is-before">
            <input type="radio" name={group} checked={chosen === 'KEEP'} onChange={() => onChoose('KEEP')} />
            <Drawn src={model.has.get(kept.fileId)?.src ?? null} />
            <span>{t(line.own ? 'pages.keepDesign' : 'pages.keep')}</span>
            <small>{t(line.own ? 'pages.keepOwn' : 'pages.keepWhy')}</small>
          </label>
        ) : null}
        {line.own || line.which ? null : (
          <label className="fw-pages-page is-none">
            <input type="radio" name={group} checked={chosen === 'NONE'} onChange={() => onChoose('NONE')} />
            <span>{t('pages.noPage')}</span>
          </label>
        )}
      </div>
    </fieldset>
  )
}

const Drawn = ({ src }: { readonly src: string | null }): ReactElement => (src ? <img src={src} alt="" /> : <span className="fw-pages-blank"><FileWarning size={18} aria-hidden /></span>)
