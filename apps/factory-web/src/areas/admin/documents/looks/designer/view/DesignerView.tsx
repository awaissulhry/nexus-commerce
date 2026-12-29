'use client'

import { useEffect, useMemo, useRef } from 'react'
import Link from 'next/link'
import { Check, Eye, Redo2, Undo2 } from 'lucide-react'
import { PAPERS, takesOwnColumns, type Paper } from '@nexus/factory-domain/documents/look/papers'
import type { DocumentLanguage } from '@nexus/factory-domain/documents/model'
import { Banner } from '@nexus/ui/components'
import { DetailHeader } from '@nexus/ui/patterns'
import { Button, Pill, SegmentedControl, Select, Skeleton } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { OwnToasts } from '../../../../../../lib/undo/place'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { adminHref } from '../../../../shared/model'
import { RecordProblem, StepUp } from '../../../../shared/view/parts'
import { paperOnScreen, pictureSrcOf } from '../../paper/on-screen'
import { mayLand, moveThing, paysInWords, placeOf } from '../model'
import type { DesignerActions, DesignerModel } from '../state'
import { usePull } from '../use-pull'
import { PaperCanvas } from './PaperCanvas'
import { SidePanel } from './SidePanel'
import { ToolPanel } from './ToolPanel'
import { UseDialog, whomChoices } from './UseDialog'
import { useKeyWords } from '../../../../../../lib/keys/keys'
import '../../looks.css'
import '../designer.css'

export type { DesignerModel } from '../state'

const NAMESPACES = ['admin', 'records', 'admin-looks']

/**
 * The designer of the papers' look: the paper in the middle with a real invoice on it, what can be put on it at the left, what is
 * picked at the right. Every step can be undone and is saved by itself; nothing is in use before "Use it…". Fetches nothing
 * (DesignerPage.tsx reads and writes).
 */
export function DesignerView({ model, actions }: { model: DesignerModel; actions?: DesignerActions }) {
  return (
    <WithMessages namespaces={NAMESPACES}>
      <OwnToasts>
        <Designer model={model} actions={actions} />
      </OwnToasts>
    </WithMessages>
  )
}

function useKeys(model: DesignerModel, actions?: DesignerActions) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || model.dialog) return
      const target = event.target as HTMLElement | null
      const typing = !!target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
      const command = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (command && (key === 'z' || key === 'y')) {
        // Every letter typed is a step of the paper's own: one Undo for the words and for the places.
        event.preventDefault()
        if (key === 'y' || event.shiftKey) actions?.onRedo?.()
        else actions?.onUndo?.()
      } else if (event.key === 'Escape' && model.selected && !target?.closest('[role="menu"],[role="dialog"]')) {
        if (typing) target.blur()
        actions?.onSelect?.(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [model.dialog, model.selected, actions])
}

function Designer({ model, actions }: { model: DesignerModel; actions?: DesignerActions }) {
  const t = useT('admin-looks')
  const back = { href: adminHref(model.prefix, '/documents'), label: t('designer.back') }
  useKeys(model, actions)
  if (model.read.status === 'failed') return <RecordProblem problem={model.read.problem} back={<Link href={back.href}>{back.label}</Link>} onRetry={actions?.onRetry} />
  if (model.read.status === 'loading')
    return (
      <div className="fw-adm fw-lkd" role="status" aria-label={t('designer.loading')}>
        <Skeleton height={56} />
        <Skeleton height={620} />
      </div>
    )
  return <Ready model={model} actions={actions} back={back} />
}

function Ready({ model, actions, back }: { model: DesignerModel; actions?: DesignerActions; back: { href: string; label: string } }) {
  const t = useT('admin-looks')
  const keys = useKeyWords()
  const ta = useT('admin')
  const { design, paper, language } = model
  const page = model.read.status === 'ready' ? model.read.page : null
  const paperRef = useRef<HTMLDivElement>(null)
  const wordsRef = useRef<HTMLTextAreaElement>(null)
  const document = useMemo(() => withWords(model.shown?.paper === paper ? (model.shown.document ?? null) : null, model.shown?.lineKeys ?? [], model.words), [model.shown, model.words, paper])
  const drawn = useMemo(() => (page ? paperOnScreen({ basics: page.basics, design, paper, language, document, today: model.today }) : null), [design, document, language, model.today, page, paper])
  const { pull, start } = usePull({
    paper: paperRef,
    may: (what, target) => mayLand(design, paper, what.kind === 'tool' ? what.tool : (placeOf(design, paper, what.id)?.cell.thing.kind ?? 'text'), target),
    onLand: (what, target) => {
      if (what.kind === 'tool') return actions?.onTool?.(what.tool, target)
      const next = moveThing(design, paper, what.id, target)
      actions?.onDesign?.(next.design)
      actions?.onSelect?.({ kind: 'thing', id: next.id })
    },
  })
  if (!page || !drawn) return null
  const { look, may, basics } = page
  const pictureSrc = pictureSrcOf(basics, model.fresh)
  const title = look.scope === 'PAPER' ? t('designer.titleOne', { name: model.invoice?.party.name ?? look.party?.name ?? '' }) : look.party ? t('designer.titleFor', { name: look.party.name }) : t('designer.title')
  const inUse = look.usedAt !== null
  return (
    <div className="fw-adm fw-lkd">
      <div className="fw-adm-band">
        <DetailHeader
          backAsChild
          backLabel={<Link href={back.href}>{back.label}</Link>}
          title={title}
          status={
            <>
              <SaveWords model={model} actions={actions} />
              <Pill tone={inUse ? 'success' : 'info'}>{look.scope === 'PAPER' ? t(inUse ? 'inUse' : 'designer.notYet') : t(inUse ? 'designer.versionUsed' : 'designer.version', { revision: look.revision })}</Pill>
            </>
          }
          actions={
            <>
              {may.change && (
                <>
                  <Button size="sm" aria-label={t('undo')} title={`${t('undo')} (${keys('⌘Z')})`} disabled={!model.canUndo} onClick={() => actions?.onUndo?.()}>
                    <Undo2 size={15} aria-hidden />
                  </Button>
                  <Button size="sm" aria-label={t('redo')} title={`${t('redo')} (${keys('⇧⌘Z')})`} disabled={!model.canRedo} onClick={() => actions?.onRedo?.()}>
                    <Redo2 size={15} aria-hidden />
                  </Button>
                </>
              )}
              <Button size="sm" disabled={basics.missing.length > 0} title={basics.missing.length > 0 ? t('missing.why') : undefined} onClick={() => actions?.onPdf?.()}>
                <Eye size={15} aria-hidden /> {t('who.pdf')}
              </Button>
              {may.change && whomChoices(model).length > 0 && (
                <Button size="sm" variant="primary" disabled={model.busy !== null || model.save.state === 'waiting'} onClick={() => actions?.onAskUse?.()}>
                  <Check size={15} aria-hidden /> {t('designer.use')}
                </Button>
              )}
            </>
          }
        />
      </div>
      {inUse && (
        <Banner
          tone="info"
          title={t('designer.stays')}
          action={
            may.manage && look.scope !== 'PAPER' ? (
              <Button size="sm" disabled={model.busy !== null} onClick={() => actions?.onNewVersion?.()}>
                {t('designer.newVersion')}
              </Button>
            ) : undefined
          }
        />
      )}
      {model.otherHref && (
        <Banner
          tone="info"
          title={t('designer.other')}
          action={
            <Button size="sm" asChild>
              <Link href={model.otherHref}>{t('designer.goOther')}</Link>
            </Button>
          }
        />
      )}
      {may.change && paysInWords(design, paper, language, model.invoice ? model.words : {}) && <Banner tone="warning" title={t('designer.paying')} />}
      <div className={`fw-lkd-grid${may.change ? '' : ' still'}`}>
        {may.change && (
          <aside className="fw-lkd-left" aria-label={t('tools.title')}>
            <ToolPanel model={model} actions={actions} pictureSrc={pictureSrc} onPull={start} mayPictures={model.mayPictures} />
          </aside>
        )}
        <div className="fw-lkd-middle">
          <PaperBar model={model} actions={actions} madeUp={drawn.madeUp} />
          <PaperCanvas model={model} actions={actions} arranged={drawn.arranged} pictureSrc={pictureSrc} paperRef={paperRef} pull={pull} onPull={start} mayChange={may.change} wordsRef={wordsRef} />
        </div>
        <aside className="fw-lkd-right" aria-label={t('panel.label')}>
          <SidePanel model={model} actions={actions} mayChange={may.change} wordsRef={wordsRef} />
        </aside>
      </div>
      <UseDialog model={model} actions={actions} />
      <StepUp model={model.stepUp} onSubmit={actions?.onSubmitStepUp} onClose={actions?.onCancelStepUp} confirmLabel={ta('stepUp.confirm')} />
    </div>
  )
}

/** The words typed into the columns of one's own, on the paper before they are saved. */
function withWords(document: Readonly<Record<string, unknown>> | null, lineKeys: readonly string[], words: DesignerModel['words']): Readonly<Record<string, unknown>> | null {
  if (!document || Object.keys(words).length === 0 || !Array.isArray(document.lines)) return document
  return { ...document, lines: (document.lines as Record<string, unknown>[]).map((line, index) => ({ ...line, own: Object.fromEntries(Object.entries(words).flatMap(([column, said]) => (said[lineKeys[index]!] ? [[column, said[lineKeys[index]!]]] : []))) })) }
}

function SaveWords({ model, actions }: { model: DesignerModel; actions?: DesignerActions }) {
  const t = useT('admin-looks')
  const locale = useLocale()
  const { save } = model
  if (model.read.status !== 'ready' || !model.read.page.may.change) return null
  if (save.state === 'failed')
    return (
      <span role="alert" className="fw-lkd-save">
        <Pill tone="danger">{t(save.why)}</Pill>
        {save.why === 'kept.stale' ? (
          <>
            <Button size="xs" onClick={() => actions?.onTheirs?.()}>
              {t('kept.theirs')}
            </Button>
            <Button size="xs" onClick={() => actions?.onSave?.()}>
              {t('kept.mine')}
            </Button>
          </>
        ) : save.why === 'kept.failed' || save.why === 'kept.words' ? (
          <Button size="xs" onClick={() => actions?.onSave?.()}>
            {t('kept.again')}
          </Button>
        ) : null}
      </span>
    )
  return (
    <span role="status">
      <Pill tone={save.state === 'waiting' ? 'warning' : 'neutral'}>{save.state === 'saving' ? t('kept.going') : save.state === 'waiting' ? t(save.why) : t('kept.at', { time: formatTime(save.at, { locale }) })}</Pill>
    </span>
  )
}

/** Above the paper: which paper, in which language, with which invoice on it. */
function PaperBar({ model, actions, madeUp }: { model: DesignerModel; actions?: DesignerActions; madeUp: boolean }) {
  const t = useT('admin-looks')
  const { paper, papers, language } = model
  const real = takesOwnColumns(paper) && model.seesPrices
  const listed = papers ?? []
  const current = model.shown?.paper === paper ? model.shown : null
  return (
    <div className="fw-lkd-paperbar">
      <Select size="sm" aria-label={t('bar.paper')} value={paper} disabled={model.invoice !== null} onChange={(event) => actions?.onPaper?.(event.target.value as Paper)}>
        {PAPERS.map((name) => (
          <option key={name} value={name}>
            {t(`paper.${name}`)}
          </option>
        ))}
      </Select>
      <SegmentedControl
        size="sm"
        ariaLabel={t('bar.language')}
        value={language}
        onChange={(next) => actions?.onLanguage?.(next as DocumentLanguage)}
        options={[
          { value: 'en', label: 'English' },
          { value: 'it', label: 'Italiano' },
        ]}
      />
      <span className="grow" />
      {real ? (
        <label className="fw-lkd-shown">
          {t('bar.shown')}
          <Select size="sm" value={current?.invoiceId ?? ''} disabled={model.invoice !== null || papers === null} onChange={(event) => actions?.onShown?.(event.target.value || null)}>
            {current && !listed.some((row) => row.id === current.invoiceId) && <option value={current.invoiceId}>{paperName(t, current)}</option>}
            {listed.map((row) => (
              <option key={row.id} value={row.id}>
                {paperName(t, row)}
              </option>
            ))}
            <option value="">{t('bar.madeUp')}</option>
          </Select>
        </label>
      ) : (
        <span className="fw-adm-hint">{takesOwnColumns(paper) ? t('bar.noPrices') : t('bar.onlyMadeUp')}</span>
      )}
      {real && current && madeUp && <span className="fw-adm-hint">{t('bar.notYet')}</span>}
    </div>
  )
}

/** "INV-0046 · Seed Racing", a draft by its customer. */
const paperName = (t: (key: string, params?: Record<string, string | number>) => string, row: { readonly number: string | null; readonly party: { readonly name: string } }): string => (row.number ? `${row.number} · ${row.party.name}` : t('bar.draft', { name: row.party.name }))

