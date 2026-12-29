'use client'

import { Scissors } from 'lucide-react'
import { Banner, KeyValue } from '@nexus/ui/components'
import { Button, RadioCard, Spinner, Tag } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { useT } from '../../../../lib/i18n/provider'
import { recutChoices, recutHeld, recutRequestOf, SCRAP_NAMESPACE, type RecutChoice } from '../model'
import { say } from './ScrapDialogs'
import type { ScrapActions, ScrapModel } from './ScrapView'
import { sized } from '../../../../lib/size'

/**
 * owr-s5-ns-recut-w (no-stops S1b; C56) — Make the recut ticket (from an OPEN recut request of a scrap row with a bundle; no P design:
 * a window of the page's own, as Replace scrapped quantity is; Esc closes): read only, the bundle, its colour and size, the part and
 * the sets of the request; From, one choice in this order: the bundle's own lots, the other lots of its shade, end bits, the lots of
 * another shade (marked). No Why: the ticket carries the request's own reason. Make the ticket sends it; the server decides a lot of
 * another shade (the kit's "Do it anyway…" over this window for who may pass it; its words here for anyone else). Held with why. No
 * money, no person.
 */
export function RecutTicketDialog({ model, actions }: { model: ScrapModel; actions?: ScrapActions }) {
  const t = useT(SCRAP_NAMESPACE)
  const recut = model.recut!
  const row = (model.rows.items ?? []).find((entry) => entry.id === recut.rowId) ?? null
  const options = recut.options
  const request = options ? recutRequestOf(options, recut.replacementId) : null
  const held = say(t, recutHeld(recut, model.can, model.busy))
  const close = () => actions?.onRecut?.(null)
  const facts = (choice: RecutChoice) =>
    [choice.kind === 'own' ? t('recut.own') : choice.kind === 'same' ? t('recut.same') : null, choice.lot?.dyeBatch ? t('recut.dyeBatch', { batch: choice.lot.dyeBatch }) : null, choice.lot?.shade ? t('recut.shade', { shade: choice.lot.shade }) : null]
      .filter((part): part is string => part !== null)
      .join(' · ')
  return (
    <>
      <Modal
        open
        onClose={close}
        title={t('recut.open')}
        subtitle={row ? t(`item.title.${row.kind}`, { count: row.pieces, number: row.workOrder.number }) : undefined}
        size="md"
        footer={
          <>
            <span className="grow" />
            <Button size="sm" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onRecutGo?.()}>
              {model.busy ? <Spinner size={12} /> : <Scissors size={13} aria-hidden />} {t('recut.go')}
            </Button>
          </>
        }
      >
        <div className="fw-scrap-dialog">
          {recut.refusal ? <Banner tone="danger" title={recut.refusal} /> : model.problem ? <Banner tone="danger" title={say(t, model.problem)} /> : null}
          {recut.readProblem ? (
            <Banner tone="danger" title={t('recut.readFailed')}>
              {t(recut.readProblem)}
            </Banner>
          ) : null}
          {!options && !recut.readProblem ? <p className="fw-scrap-hint">{t('held.loading')}</p> : null}
          {options ? (
            <>
              {options.refusal ? <Banner tone="warning" title={options.refusal.message} /> : null}
              {!request ? <Banner tone="info" title={t('recut.held.hasTicket')} /> : null}
              <KeyValue
                columns={2}
                items={[
                  { label: t('item.bundle'), value: options.bundle.code },
                  { label: t('recut.cell'), value: `${options.cell.colourwayCode} ${sized(options.cell.size)}` },
                  { label: t('recut.part'), value: request ? (request.part ?? t('recut.whole')) : '—' },
                  { label: t('recut.sets'), value: request ? String(request.quantity) : '—' },
                ]}
              />
              <fieldset className="fw-scrap-choices">
                <legend className="fw-scrap-h3">{t('recut.from')}</legend>
                {recutChoices(options).map((choice) => (
                  <RadioCard
                    key={choice.id}
                    variant="row"
                    name="fw-sc-recut-from"
                    value={choice.id}
                    checked={recut.source === choice.id}
                    selected={recut.source === choice.id}
                    onChange={() => actions?.onRecutSource?.(choice.id)}
                    title={
                      choice.lot ? (
                        <span className="fw-scrap-inline">
                          {choice.lot.code}
                          {choice.kind === 'other' ? <Tag tone="warning">{t('recut.other')}</Tag> : null}
                        </span>
                      ) : (
                        t('recut.endBits')
                      )
                    }
                    description={facts(choice) || undefined}
                  />
                ))}
              </fieldset>
            </>
          ) : null}
        </div>
      </Modal>
      <DoItAnywayWindow
        open={recut.anyway !== null}
        onClose={() => (model.busy ? undefined : actions?.onRecutAnywayCancel?.())}
        warnings={recut.anyway ?? []}
        act={{ words: t('recut.go'), busy: model.busy, run: (override) => actions?.onRecutGo?.(override) }}
      />
    </>
  )
}
