'use client'

import Link from 'next/link'
import { AlertTriangle, BadgeCheck, Check, Clock, FileCheck, FileText, MoreHorizontal, Tag as TagIcon } from 'lucide-react'
import { Banner, Card, EmptyState, Field, Menu } from '@nexus/ui/components'
import { Button, FilterChip, Skeleton, Tag } from '@nexus/ui/primitives'
import type { MissingPaper } from '@nexus/factory-domain/compliance/missing/rules'
import { FileDropzone, Modal } from '../../../lib/i18n/ds-parts'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { PaperTabs } from '../_tabs/PaperTabs'
import { CertificateWindowView } from './CertificateWindowView'
import type { Paper, Product } from './api'
import { Unread } from '../../_shared/Unread'
import { countOf, firstName, keyOf, LABELS, languagesOf, NS, type MissingModel, type OnMissing } from './model'
import './missing.css'

const ICON: Readonly<Record<MissingPaper, typeof BadgeCheck>> = { LABEL_TEMPLATE: TagIcon, CERTIFICATE: BadgeCheck, DECLARATION_OF_CONFORMITY: FileCheck, USER_INFORMATION: FileText }
const TONE = { NOW: 'danger', SOON: 'warning', LATER: 'neutral' } as const

/** Certificates & papers › Missing: one card for each ordered product that lacks a paper, the one needed first on top. View only. */
export function MissingView({ model, onAction }: { readonly model: MissingModel; readonly onAction: OnMissing }) {
  const t = useT(NS)
  const { all, prefix } = model
  return (
    <div className="fw-missing-papers">
      <div className="fw-missing-papers-top">
        <PaperTabs on="missing" prefix={prefix} tabs={model.tabs} count={all ? countOf(all) || null : null} />
        <Menu
          align="right"
          items={[
            { id: 'board', label: t('board'), href: `${prefix}/compliance/status` },
            { id: 'lists', label: t('lists'), href: `${prefix}/compliance/settings` },
          ]}
          label={<MoreHorizontal size={16} aria-hidden />}
          triggerProps={{ 'aria-label': t('more') }}
        />
      </div>
      <p className="fw-missing-papers-hint">{t('intro')}</p>
      {model.problem ? <Banner tone="danger" title={t(model.problem)} action={<Button size="sm" onClick={() => onAction({ type: 'retry' })}>{t('retry')}</Button>} /> : null}
      {all?.more ? <Banner tone="info" title={t('many')} /> : null}
      {model.certificateUnread ? <Unread title={t('problem.certificateUnread')} onRetry={() => onAction({ type: 'certificateAgain' })} /> : null}
      {!all && !model.problem ? (
        <div role="status" aria-label={t('loading')} className="fw-missing-papers">
          <Skeleton height={96} />
          <Skeleton height={96} />
        </div>
      ) : null}
      {all && all.products.length === 0 ? (
        <Card>
          <EmptyState icon={<Check size={20} aria-hidden />} title={t('empty.title')} description={all.complete > 0 ? t('empty.sub', { count: all.complete }) : t('empty.none')} />
        </Card>
      ) : null}
      {all?.products.map((product) => (
        <ProductCard key={product.style.id} product={product} model={model} onAction={onAction} />
      ))}
      {model.dialog ? <Signed model={model} onAction={onAction} /> : null}
      {model.certificate ? <CertificateWindowView window={model.certificate} model={model} onAction={onAction} /> : null}
    </div>
  )
}

function ProductCard({ product, model, onAction }: { readonly product: Product; readonly model: MissingModel; readonly onAction: OnMissing }) {
  const t = useT(NS)
  const locale = useLocale()
  const { style } = product
  return (
    <Card>
      <div className="fw-missing-papers-head">
        <span className="fw-missing-papers-two">
          <Link className="fw-missing-papers-name" href={`${model.prefix}/products/styles/${style.id}?tab=compliance`}>
            {style.name}
          </Link>
          <span className="fw-missing-papers-hint">{style.code}</span>
        </span>
        <span className="fw-missing-papers-two" data-end>
          <span>{product.day ? t('needed', { day: formatDate(`${product.day}T12:00:00Z`, { locale }) }) : t('noDay')}</span>
          <span className="fw-missing-papers-hint">
            {product.orders.length > 0
              ? product.orders.map((order, index) => (
                  <span key={order.id}>
                    {index > 0 ? ' · ' : ''}
                    <Link href={`${model.prefix}/sales/orders/${order.id}`}>{order.number}</Link>
                  </span>
                ))
              : [product.ordersCount > 0 ? t('orders', { count: product.ordersCount }) : null, product.workOrdersCount > 0 ? t('works', { count: product.workOrdersCount }) : null].filter(Boolean).join(' · ')}
          </span>
        </span>
      </div>
      <ul className="fw-missing-papers-lines">
        {product.papers.map((paper) => (
          <PaperLine key={paper.paper} product={product} paper={paper} model={model} onAction={onAction} />
        ))}
      </ul>
    </Card>
  )
}

function PaperLine({ product, paper, model, onAction }: { readonly product: Product; readonly paper: Paper; readonly model: MissingModel; readonly onAction: OnMissing }) {
  const t = useT(NS)
  const locale = useLocale()
  const Icon = ICON[paper.paper]
  const busy = model.busy === keyOf(product, paper)
  const day = (at: string) => formatDate(at, { locale })
  // The first thing it stops says enough: a paper that stops the start stops the shipment too. The label's text stops no start: the print goes on
  // with a yes, and the label itself waits.
  const label = paper.paper === 'LABEL_TEMPLATE'
  const stops = label ? 'LABELS' : paper.stops[0]
  const mine = paper.acts.some((act) => act !== 'ASK')
  const lines = [
    paper.endsBefore ? t('endsBefore') : null,
    stops ? `${t(`stops.${stops}`)}.${label ? '' : ` ${t('law')}`}` : null,
    paper.languages.length > 0 ? t('in', { languages: paper.languages.map((language) => language.toUpperCase()).join(', ') }) : null,
  ].filter(Boolean)
  const who = paper.made ? t('made', { day: day(paper.made.at) }) : paper.asked ? t('asked', { who: paper.asked.who ?? '–', day: day(paper.asked.at) }) : mine ? null : paper.who.length > 0 ? t('who', { count: paper.who.length, names: paper.who.map((one) => one.name).join(', ') }) : t('nobody')
  return (
    <li className="fw-missing-papers-line">
      <span className="fw-missing-papers-icon" data-tone={TONE[paper.urgency]}>
        <Icon size={18} aria-hidden />
      </span>
      <span className="fw-missing-papers-two">
        <span className="fw-missing-papers-title">
          <strong>{t(`paper.${paper.paper}`)}</strong>
          <Tag tone={TONE[paper.urgency]}>
            {paper.urgency === 'NOW' ? <AlertTriangle size={12} aria-hidden /> : <Clock size={12} aria-hidden />} {t(`urgency.${paper.urgency}`)}
          </Tag>
        </span>
        <span className="fw-missing-papers-hint">{lines.join(' · ')}</span>
        {who ? <span className="fw-missing-papers-hint">{who}</span> : null}
      </span>
      <span className="fw-missing-papers-acts">
        {paper.made ? (
          <Button size="sm" asChild>
            <a href={`${model.prefix}/compliance/declarations/pdf?id=${encodeURIComponent(paper.made.documentId)}`} target="_blank" rel="noreferrer">
              {t('see')}
            </a>
          </Button>
        ) : null}
        {paper.acts.map((act, index) => {
          if (act === 'ASK' && paper.asked) return null
          if (act === 'ADD' && paper.paper !== 'CERTIFICATE') {
            return (
              <Button key={act} size="sm" variant="primary" asChild>
                <Link href={`${model.prefix}${LABELS}`}>{t('act.ADD')}</Link>
              </Button>
            )
          }
          const words = act === 'ASK' ? t('act.ASK', { who: firstName(paper.who[0]?.name ?? '') }) : act === 'ADD_SIGNED' && paper.paper === 'USER_INFORMATION' ? t('act.ADD_LEAFLET') : t(`act.${act}`)
          return (
            <Button key={act} size="sm" variant={index === 0 && act !== 'ASK' ? 'primary' : 'secondary'} heldReason={busy ? t('busy') : act === 'ADD_SIGNED' && !product.revision ? t('problem.NO_REVISION') : undefined} onClick={() => onAction({ type: 'act', product, paper, act })}>
              {words}
            </Button>
          )
        })}
      </span>
    </li>
  )
}

function Signed({ model, onAction }: { readonly model: MissingModel; readonly onAction: OnMissing }) {
  const t = useT(NS)
  const dialog = model.dialog!
  const { paper, product } = dialog
  const send = () => {
    if (dialog.file && !model.dialogBusy) onAction({ type: 'send' })
  }
  const languages = languagesOf(paper, dialog.language)
  return (
    <Modal
      open
      onClose={() => onAction({ type: 'close' })}
      icon={FileCheck}
      title={t('signed.title')}
      subtitle={t('signed.sub', { paper: t(`paper.${paper.paper}`), style: product.style.name })}
      size="md"
      footer={
        <>
          <span className="fw-missing-papers-foot">{t('signed.foot')}</span>
          <Button onClick={() => onAction({ type: 'close' })}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={model.dialogBusy ? t('busy') : dialog.file ? undefined : t('signed.held')} onClick={send}>
            {t('signed.send')}
          </Button>
        </>
      }
    >
      <div className="fw-missing-papers">
        {model.dialogProblem ? <Banner tone="danger" title={t(model.dialogProblem)} /> : null}
        <Field label={t('signed.file')} required>
          {dialog.file ? (
            <span className="fw-missing-papers-title">
              {dialog.file.name}
              <Button size="sm" onClick={() => onAction({ type: 'dialog', dialog: { ...dialog, file: null } })}>
                {t('signed.remove')}
              </Button>
            </span>
          ) : (
            <FileDropzone accept=".pdf" onFiles={(files) => onAction({ type: 'dialog', dialog: { ...dialog, file: files[0] ?? null } })} />
          )}
        </Field>
        {languages.length > 1 ? (
          <div className="fw-missing-papers-title" role="group" aria-label={t('signed.language')}>
            <span className="fw-missing-papers-label">{t('signed.language')}</span>
            {languages.map((language) => (
              <FilterChip key={language} size="md" pressed={dialog.language === language} onClick={() => onAction({ type: 'dialog', dialog: { ...dialog, language } })}>
                {language.toUpperCase()}
              </FilterChip>
            ))}
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
