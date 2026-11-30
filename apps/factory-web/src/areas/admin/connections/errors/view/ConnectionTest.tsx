'use client'

import { Plug, Activity } from 'lucide-react'
import { Banner, KeyValue, type MenuItemDef } from '@nexus/ui/components'
import { Button, Spinner } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { TestAnswer } from '../api'
import { testHeldKey, testWords } from '../model'
import { ErrorQueueMessages } from './ErrorQueueSection'

export interface ConnectionTestModel {
  account: { id: string; status: 'ACTIVE' | 'PAUSED' | 'DISABLED'; mode: 'LIVE' | 'SANDBOX' | 'FAKE'; provider: string }
  /** integrations.manage. */
  canManage: boolean
  /** The answer panel is open. */
  open: boolean
  running: 'test' | 'reconnect' | null
  answer: TestAnswer | null
  /** A refusal of the request itself (a key of `admin`). */
  problem: string | null
}

export interface ConnectionTestActions {
  onTest?: () => void
  onReconnect?: () => void
  onClose?: () => void
}

/**
 * A connection's Test and Reconnect (B-W2b-415; PLT-196; design admin.connections pop:test; SCR-602): Test makes one harmless
 * call through the gateway and opens the answer in words (a small dialog: Esc or Close — the DS toggletip's trigger is an inline
 * icon, not a button); Reconnect first closes the account's circuit (forgets its failures in a row), then tests. Held in words
 * where it cannot run (no right, disabled, paused for Reconnect, a live service without a harmless test call yet). `place`:
 * the record's header (both buttons and the answer), the Overview's "Test the connection" card (Test only) or the record band's
 * main (Test only, the primary). Fetches nothing
 * (use-connection-test.ts).
 */
export function ConnectionTest({ model, actions, place = 'header' }: { model: ConnectionTestModel; actions?: ConnectionTestActions; place?: 'header' | 'card' | 'band' }) {
  return (
    <ErrorQueueMessages>
      <Test model={model} actions={actions} place={place} />
    </ErrorQueueMessages>
  )
}

function Test({ model, actions, place }: { model: ConnectionTestModel; actions?: ConnectionTestActions; place: 'header' | 'card' | 'band' }) {
  const t = useT('admin-integration-health')
  const running = model.running ? 'aih.test.held.running' : null
  const testHeld = running ?? testHeldKey(model.account, false, model.canManage)
  const reconnectHeld = running ?? testHeldKey(model.account, true, model.canManage)
  // owr-b-28 (28.1; look B-18): `place="band"` — the record band's ONE main, drawn as the primary (prototype v2.css:97
  // `.band .acts .btn.primary`); the Overview card's Test stays a plain button.
  const test = (
    <Button size="sm" variant={place === 'band' ? 'primary' : undefined} heldReason={testHeld ? t(testHeld) : null} onClick={() => actions?.onTest?.()}>
      <Activity size={13} aria-hidden /> {t('aih.test.action')}
    </Button>
  )
  if (place === 'card' || place === 'band') return test
  return (
    <span className="fw-aih-test">
      {test}
      <Button size="sm" heldReason={reconnectHeld ? t(reconnectHeld) : null} onClick={() => actions?.onReconnect?.()}>
        <Plug size={13} aria-hidden /> {t('aih.reconnect.action')}
      </Button>
      <Modal open={model.open} onClose={() => actions?.onClose?.()} title={t('aih.test.title')} size="sm">
        <TestPanel model={model} onClose={() => actions?.onClose?.()} />
      </Modal>
    </span>
  )
}

// ---- owr-b-6a (plan § 3 D12, band rule R6): the connection record's design band holds ONE main — Test (this part's `place="band"` button)
// or Resume —, so Reconnect (and Test while Resume leads) are lines of the band's ⋯, with the same words, held reasons and acts; the
// answer opens in the same small window (ConnectionTestAnswer, mounted by the record once). `t` is this part's words
// (`admin-integration-health`; the record loads them with ErrorQueueMessages).
export interface ConnectionTestLines {
  readonly test: MenuItemDef
  readonly reconnect: MenuItemDef
}
export function connectionTestLines(model: ConnectionTestModel, actions: ConnectionTestActions | undefined, t: (key: string) => string): ConnectionTestLines {
  const running = model.running ? 'aih.test.held.running' : null
  const testHeld = running ?? testHeldKey(model.account, false, model.canManage)
  const reconnectHeld = running ?? testHeldKey(model.account, true, model.canManage)
  return {
    test: { id: 'test', label: t('aih.test.action'), icon: <Activity size={15} aria-hidden />, disabled: testHeld !== null, ...(testHeld ? { description: t(testHeld) } : {}), onSelect: () => actions?.onTest?.() },
    reconnect: { id: 'reconnect', label: t('aih.reconnect.action'), icon: <Plug size={15} aria-hidden />, disabled: reconnectHeld !== null, ...(reconnectHeld ? { description: t(reconnectHeld) } : {}), onSelect: () => actions?.onReconnect?.() },
  }
}

/** owr-b-6a: the test's answer window alone (the record's band draws Test and Reconnect as its main and ⋯ lines). */
export function ConnectionTestAnswer({ model, actions }: { model: ConnectionTestModel; actions?: ConnectionTestActions }) {
  return (
    <ErrorQueueMessages>
      <Answer model={model} actions={actions} />
    </ErrorQueueMessages>
  )
}

function Answer({ model, actions }: { model: ConnectionTestModel; actions?: ConnectionTestActions }) {
  const t = useT('admin-integration-health')
  return (
    <Modal open={model.open} onClose={() => actions?.onClose?.()} title={t('aih.test.title')} size="sm">
      <TestPanel model={model} onClose={() => actions?.onClose?.()} />
    </Modal>
  )
}
// ---- end owr-b-6a

/** The answer in words. */
function TestPanel({ model, onClose }: { model: Pick<ConnectionTestModel, 'running' | 'answer' | 'problem'>; onClose?: () => void }) {
  const t = useT('admin-integration-health')
  const ta = useT('admin')
  const locale = useLocale()
  const answer = model.answer
  return (
    <div className="fw-aih-panel">
      {model.running ? (
        <p className="fw-adm-loading" role="status">
          <Spinner size={14} /> {t(model.running === 'reconnect' ? 'aih.reconnect.running' : 'aih.test.running')}
        </p>
      ) : model.problem ? (
        <Banner tone="danger" title={ta(model.problem)} />
      ) : answer ? (
        <>
          <Banner tone={testWords(answer).tone} title={t(testWords(answer).key, testWords(answer).params)} />
          <KeyValue
            columns={1}
            labelCase="sentence"
            items={[
              { label: t('aih.test.at'), value: formatDateTime(answer.testedAt, { locale }) },
              ...(answer.reconnected ? [{ label: t('aih.test.circuit'), value: answer.circuitBefore && (answer.circuitBefore.failures > 0 || answer.circuitBefore.openUntil) ? t('aih.test.circuitClosed', { count: answer.circuitBefore.failures }) : t('aih.test.circuitWasClosed') }] : []),
              ...(answer.message ? [{ label: t('aih.test.theirWords'), value: <q className="fw-aih-quote">{answer.message}</q> }] : []),
              { label: t('aih.test.ledger'), value: t('aih.test.ledgerHint') },
            ]}
          />
        </>
      ) : (
        <p className="fw-adm-hint">{t('aih.test.what')}</p>
      )}
      <div className="fw-aih-actions">
        <Button size="sm" onClick={onClose}>
          {t('aih.test.close')}
        </Button>
      </div>
    </div>
  )
}
