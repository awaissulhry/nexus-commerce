'use client'

import { Plus, Send, Trash2 } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Select, Spinner } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { useLocale, useScopedT, useT } from '../../../../../lib/i18n/provider'
import { NumberStepper } from '../../../../../lib/number-field/NumberField'
import { BUNDLES_NAMESPACE } from '../../model'
import { ASK_WHY, askProblem, newLine, reasonsOf, reasonWords, type AskDraft, type AskKind, type AskLine, type AskState } from '../ask-model'

/**
 * owr-a-ns6 (no-stops S6; research-BUILD-A.md row 4) — the office's "Ask a correction…" of one report on a bundle's Scans: Good, the
 * scrap and the rework lines (a reason each with its garments; the report's own lines to start), and why. Ask sends
 * `POST /production/scans/corrections`; the report stays and ANOTHER person decides the ask (four eyes). The window names no worker:
 * the ask is for the person who took the report. The reasons come from `GET /production/scans/reasons`; unread, the lines keep their
 * codes and no line can be added (said in words).
 */
export function AskCorrectionWindow({ state, seq, onDraft, onAsk, onClose }: { state: AskState; seq: number; onDraft: (draft: AskDraft) => void; onAsk: () => void; onClose: () => void }) {
  const t = useT(BUNDLES_NAMESPACE)
  const scoped = useScopedT(BUNDLES_NAMESPACE)
  const locale = useLocale()
  const { scan, draft, busy } = state
  const reasons = state.reasons.value
  const wait = askProblem(scan, draft)
  const held = busy ? t('held.busy') : wait ? scoped(wait.key, wait.params) : null
  const lines = (kind: AskKind) => (kind === 'SCRAP' ? draft.scrap : draft.rework)
  const setLines = (kind: AskKind, next: readonly AskLine[]) => onDraft(kind === 'SCRAP' ? { ...draft, scrap: next } : { ...draft, rework: next })
  const change = (kind: AskKind, key: string, patch: Partial<AskLine>) => setLines(kind, lines(kind).map((line) => (line.key === key ? { ...line, ...patch } : line)))
  const kindPart = (kind: AskKind) => {
    const choices = reasonsOf(reasons, kind)
    const word = kind === 'SCRAP' ? 'scrap' : 'rework'
    return (
      <fieldset className="fw-pr-list fw-bd-ask-kind">
        <legend className="fw-pr-h3">{t(`scans.ask.${word}`)}</legend>
        {lines(kind).length === 0 && <p className="fw-pr-hint">{t(`scans.ask.no.${word}`)}</p>}
        {lines(kind).map((line) => {
          const name = line.reason ? reasonWords(line.reason, reasons, locale) : t('scans.ask.pickReason')
          return (
            <div key={line.key} className="fw-bd-ask-line">
              <Select aria-label={t('scans.ask.reasonOf', { kind: t(`scans.ask.${word}`) })} value={line.reason} disabled={busy} onChange={(event) => change(kind, line.key, { reason: event.target.value })}>
                {line.reason === '' && <option value="">{t('scans.ask.pickReason')}</option>}
                {line.reason !== '' && !choices.some((choice) => choice.code === line.reason) && <option value={line.reason}>{name}</option>}
                {choices.map((choice) => (
                  <option key={choice.code} value={choice.code}>
                    {reasonWords(choice.code, reasons, locale)}
                  </option>
                ))}
              </Select>
              <NumberStepper
                aria-label={t('scans.ask.garmentsOf', { reason: name })}
                value={line.quantity}
                min={1}
                max={100000}
                size="sm"
                disabled={busy}
                decrementLabel={t('scans.ask.less', { reason: name })}
                incrementLabel={t('scans.ask.more', { reason: name })}
                onChange={(next) => change(kind, line.key, { quantity: next })}
              />
              <Button size="sm" variant="quiet" aria-label={t('scans.ask.remove', { reason: name })} heldReason={busy ? t('held.busy') : null} onClick={() => setLines(kind, lines(kind).filter((entry) => entry.key !== line.key))}>
                <Trash2 size={13} aria-hidden />
              </Button>
            </div>
          )
        })}
        <div>
          <Button size="sm" variant="quiet" heldReason={busy ? t('held.busy') : choices.length === 0 ? t(state.reasons.problem ? 'scans.ask.held.noReasons' : 'scans.ask.held.readingReasons') : null} onClick={() => setLines(kind, [...lines(kind), newLine()])}>
            <Plus size={13} aria-hidden /> {t(`scans.ask.add.${word}`)}
          </Button>
        </div>
      </fieldset>
    )
  }
  return (
    <Modal
      open
      onClose={() => (busy ? undefined : onClose())}
      title={t('scans.ask.title', { n: seq })}
      size="md"
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={onClose} heldReason={busy ? t('held.busy') : null}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={held} onClick={onAsk}>
            {busy ? <Spinner size={12} /> : <Send size={13} aria-hidden />} {t('scans.ask.go')}
          </Button>
        </>
      }
    >
      <div className="fw-pr-dialog">
        <p>{t('scans.ask.body', { operation: `${scan.operation.seq} ${scan.operation.code}` })}</p>
        {state.problem && <Banner tone="danger" title={scoped(state.problem.key, state.problem.params)} />}
        {state.reasons.problem && <Banner tone="warning" title={t('scans.ask.reasonsFailed')} />}
        <Field label={t('scans.ask.good')}>
          <NumberStepper value={draft.good} min={0} max={100000} size="sm" disabled={busy} decrementLabel={t('scans.ask.lessGood')} incrementLabel={t('scans.ask.moreGood')} onChange={(next) => onDraft({ ...draft, good: next })} />
        </Field>
        {kindPart('SCRAP')}
        {kindPart('REWORK')}
        <Field label={t('scans.ask.why')} hint={t('scans.ask.whyHint')}>
          <Textarea value={draft.why} onChange={(event) => onDraft({ ...draft, why: event.target.value })} rows={2} maxLength={ASK_WHY.max} disabled={busy} />
        </Field>
      </div>
    </Modal>
  )
}
