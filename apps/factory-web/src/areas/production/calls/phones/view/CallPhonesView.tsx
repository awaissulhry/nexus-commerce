'use client'

import Link from 'next/link'
import { BellRing, Smartphone } from 'lucide-react'
import { Banner, Card, SummaryTable } from '@nexus/ui/components'
import { Button, Skeleton, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import type { CallPhone, MineState, PhonesLine } from '../model'
import '../../calls.css'
import '../phones.css'

export interface CallPhonesModel {
  readonly phones: { readonly status: 'loading' } | { readonly status: 'error' } | { readonly status: 'ready'; readonly switchedOn: boolean; readonly line: PhonesLine }
  /** Null: every site of the reader. */
  readonly siteName: string | null
  readonly open: boolean
  readonly mine: MineState
  /** Admin › Devices, for who may open it. */
  readonly devicesHref: string | null
}

export interface CallPhonesActions {
  readonly onOpen: (open: boolean) => void
  readonly onRetry: () => void
  readonly onMine: () => void
}

const MINE_TONE = { rang: 'success', silent: 'warning', denied: 'warning', browser: 'warning', failed: 'danger' } as const

/** One card: how many phones cannot ring and whose, what to do about each, and one press that makes this device ring too. */
export function CallPhonesView({ model, actions }: { model: CallPhonesModel; actions: CallPhonesActions }) {
  const t = useT('production-call-phones')
  const { phones, mine } = model
  const said = mine === 'rang' || mine === 'silent' || mine === 'denied' || mine === 'browser' || mine === 'failed' ? mine : null
  return (
    <Card padded className="fw-prodcall-card">
      <div className="fw-prodcall-card-head">
        <h2 className="fw-prodcall-h2">{t('title')}</h2>
        <span className="fw-prodcall-inline">
          {mine === 'hidden' ? null : (
            <Button size="sm" variant={mine === 'off' ? 'primary' : 'secondary'} heldReason={mine === 'busy' ? t('mine.busy') : null} onClick={actions.onMine}>
              <BellRing size={14} aria-hidden /> {t(mine === 'off' || mine === 'denied' || mine === 'browser' ? 'mine.press' : 'mine.again')}
            </Button>
          )}
          {phones.status === 'ready' && phones.line.phones.length > 0 ? (
            <Button size="sm" variant="secondary" onClick={() => actions.onOpen(true)}>
              {t('list.open')}
            </Button>
          ) : null}
        </span>
      </div>
      {said ? <Banner tone={MINE_TONE[said]} title={t(`mine.${said}`)} /> : null}
      <Line model={model} actions={actions} />
      {phones.status === 'ready' ? (
        <Modal open={model.open} onClose={() => actions.onOpen(false)} size="lg" title={model.siteName === null ? t('list.titleAll') : t('list.title', { site: model.siteName })} footer={<Button onClick={() => actions.onOpen(false)}>{t('list.close')}</Button>}>
          <SummaryTable label={t('title')} columns={[t('list.person'), t('list.state'), t('list.do')]} widths={['30%', '12rem', undefined]} stackOnPhone rows={phones.line.phones.map((phone) => ({ id: phone.deviceId, cells: cellsOf(phone, t) }))} />
        </Modal>
      ) : null}
    </Card>
  )
}

const cellsOf = (phone: CallPhone, t: ReturnType<typeof useT>) => [
  <span key="who" className="fw-prodcall-cell">
    <span>{phone.person}</span>
    <span className="fw-prodcall-sub">{phone.deviceName}</span>
  </span>,
  <Tag key="state" tone={!phone.called ? 'neutral' : phone.readiness === 'READY' ? 'positive' : 'warning'}>
    {t(`state.${phone.readiness}`)}
  </Tag>,
  <span key="do">{phone.called ? t(`do.${phone.readiness}`) : t('list.notCalled')}</span>,
]

function Line({ model, actions }: { model: CallPhonesModel; actions: CallPhonesActions }) {
  const t = useT('production-call-phones')
  const { phones } = model
  if (phones.status === 'loading') {
    return (
      <div aria-busy="true" role="status" aria-label={t('loading')}>
        <Skeleton height={20} />
      </div>
    )
  }
  if (phones.status === 'error') return <Banner tone="danger" title={t('failed')} action={<Button size="sm" onClick={actions.onRetry}>{t('retry')}</Button>} />
  const { line } = phones
  if (!phones.switchedOn) return <Banner tone="warning" title={t('notReady')} />
  const names = line.names.join(', ')
  return (
    <>
      {line.count === 0 ? (
        <Banner tone="warning" title={t('none')} />
      ) : line.broken > 0 ? (
        <Banner tone="warning" title={line.more > 0 ? t('someMore', { broken: line.broken, count: line.count, names, more: line.more }) : t('some', { broken: line.broken, count: line.count, names })} />
      ) : (
        <p className="fw-prodcall-text">{t('all', { count: line.count })}</p>
      )}
      <p className="fw-prodcall-hint">{t(line.ringNow === 0 ? 'now_zero' : 'now', { count: line.ringNow })}</p>
      {line.withoutPhone > 0 ? (
        <p className="fw-prodcall-hint fw-cl-phones-more">
          {t('without', { count: line.withoutPhone })}
          {model.devicesHref ? (
            <Link className="fw-prodcall-link" href={model.devicesHref}>
              <Smartphone size={13} aria-hidden /> {t('devices')}
            </Link>
          ) : null}
        </p>
      ) : null}
    </>
  )
}
