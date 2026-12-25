'use client'

import { useEffect, useState } from 'react'
import { Archive } from 'lucide-react'
import { Banner, KeyValue } from '@nexus/ui/components'
import { Button, Skeleton, Spinner } from '@nexus/ui/primitives'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { formatDateTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useStateOf } from '../../../../lib/use-state-of'
import { WithMessages } from '../../../../record-panels/i18n'
import { LABOUR_NAMESPACE } from '../model'
import { putAway, readRefusedScan, stateOf, type RefusedScan } from './api'
import { pageTimeZone } from '../../../../lib/i18n/clock'

type Read = { readonly status: 'loading' } | { readonly status: 'failed'; readonly gone: boolean } | { readonly status: 'ready'; readonly scan: RefusedScan }
const LOADING: Read = { status: 'loading' }

/** `?refused=<id>` of Labour & corrections: what the tablet sent, why it was refused, and "Put it away" once the pieces are right. */
export function RefusedScanWindow({ api, id, onClose, onDone }: { readonly api: ApiClient; readonly id: string; readonly onClose: () => void; readonly onDone: () => void }) {
  const [read, setRead] = useStateOf<Read>([id], LOADING)
  const [again, setAgain] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useStateOf([id], false)
  useEffect(() => {
    const control = new AbortController()
    readRefusedScan(api, id, control.signal).then(
      (scan) => setRead({ status: 'ready', scan }),
      (error: unknown) => !control.signal.aborted && setRead({ status: 'failed', gone: isApiError(error) && error.kind === 'not_found' }),
    )
    return () => control.abort()
  }, [api, id, again])
  const away = async () => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      await putAway(api, id, newIdempotencyKey())
      onDone()
    } catch {
      setFailed(true)
      setAgain((count) => count + 1)
    } finally {
      setBusy(false)
    }
  }
  return (
    <WithMessages namespaces={['floor', LABOUR_NAMESPACE]}>
      <RefusedScanView read={read} busy={busy} failed={failed} onAway={() => void away()} onClose={onClose} onRetry={() => setAgain((count) => count + 1)} />
    </WithMessages>
  )
}

export function RefusedScanView({ read, busy, failed, onAway, onClose, onRetry }: { readonly read: Read; readonly busy: boolean; readonly failed: boolean; readonly onAway: () => void; readonly onClose: () => void; readonly onRetry: () => void }) {
  const t = useT(LABOUR_NAMESPACE)
  const floor = useT('floor')
  const locale = useLocale()
  const scan = read.status === 'ready' ? read.scan : null
  const state = scan ? stateOf(scan) : null
  // The words the tablet said, in the reader's language; a code without words says the server's.
  const key = scan ? `sync.refusal.${scan.code}.message` : ''
  const why = scan ? (floor(key) === key ? scan.message : floor(key)) : ''
  return (
    <Modal
      open
      onClose={onClose}
      title={t('refused.title')}
      size="sm"
      busy={busy}
      footer={
        <>
          <Button onClick={onClose}>{t(state === 'WAITS' ? 'common.back' : 'refused.close')}</Button>
          {state === 'WAITS' && (
            <Button variant="primary" heldReason={busy ? t('held.busy') : null} onClick={onAway}>
              {busy ? <Spinner size={13} /> : <Archive size={14} aria-hidden />} {t('refused.away')}
            </Button>
          )}
        </>
      }
    >
      {read.status === 'loading' ? (
        <Skeleton height={140} />
      ) : read.status === 'failed' ? (
        <Banner tone="warning" title={t(read.gone ? 'refused.gone' : 'refused.notRead')} action={read.gone ? undefined : <Button size="sm" onClick={onRetry}>{t('refused.again')}</Button>} />
      ) : (
        <div className="fw-labour-refused">
          {failed && <Banner tone="danger" title={t('refused.failed')} />}
          <Banner tone={state === 'WAITS' ? 'warning' : 'success'} title={t(`refused.state.${state}`)}>
            {why}
          </Banner>
          <KeyValue
            columns={2}
            items={[
              { label: t('refused.scanned'), value: read.scan.scanned ?? '—' },
              { label: t('refused.tablet'), value: read.scan.device.name },
              { label: t('refused.when'), value: formatDateTime(read.scan.serverTime, { locale, timeZone: pageTimeZone() }) },
              { label: t('refused.pieces'), value: t('refused.counts', { good: read.scan.goodQuantity, rework: read.scan.reworkQuantity, scrap: read.scan.scrapQuantity }) },
              ...(read.scan.worker ? [{ label: t('refused.who'), value: read.scan.worker.name }] : []),
            ]}
          />
          {state === 'WAITS' && <p>{t('refused.first')}</p>}
        </div>
      )}
    </Modal>
  )
}
