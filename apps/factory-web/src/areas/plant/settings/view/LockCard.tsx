'use client'

import { Banner, Card, EmptyState, Field, KeyValue } from '@nexus/ui/components'
import { LawRef } from '@nexus/ui/components/LawRef/index'
import { Toggle } from '@nexus/ui/primitives'
import { EditModeBar, useDsWords } from '../../../../lib/i18n/ds-parts'
import { lockChangeCount, lockDraftOf, lockHeld, lockLoosens } from '../depth-model'
import type { DepthActions, DepthModel } from '../depth-view-model'
import { CardHead, say, SectionState, useSettingsWords } from './parts'

/** The law the lock rests on (design plant.settings sec:lock LawRef). Its name only: the plain words are the catalogue's. */
export const LOCK_LAW = 'D.Lgs. 81/2008 art. 71'

/**
 * Unsafe lock (design plant.settings sec:lock, QHS-183): who may lock a machine as unsafe and who signs it safe again, said as
 * facts (the API refuses any other choice: 409 refusal/H1_HELD), and whether a lock asks for a hazard report in Plant ›
 * Incidents — one card of the site, saved with the EditModeBar (⌘S). Switching the hazard report off
 * loosens a safety rule: Apply asks the office's fresh code (DS StepUpModal) at the moment of the save, never before.
 */
export function LockCard({ depth, actions }: { depth: DepthModel; actions?: DepthActions }) {
  const t = useSettingsWords()
  const ds = useDsWords()
  const { read, draft, busy, problem } = depth.lock
  return (
    <Card padded>
      <section className="fw-pls-stack" aria-labelledby="fw-pls-lock" data-pls-section="lock">
        <CardHead
          id="fw-pls-lock"
          title={t('lock.title')}
          purpose={t('lock.purpose')}
          side={
            <span className="fw-pls-cardside-row">
              {depth.site && <span className="fw-pls-hint">{t('routing.forSite', { site: depth.site.name })}</span>}
              <LawRef law={LOCK_LAW} plain={t('lock.lawPlain')} labels={ds.lawRef} />
            </span>
          }
        />
        {!depth.site ? (
          <EmptyState title={t('section.noSite')} description={t('section.noSiteBody')} />
        ) : (
          <SectionState read={read} title={t('lock.title')} onRetry={() => actions?.onLockRetry?.()}>
            {(value) => {
              const asRead = lockDraftOf(value)
              const shown = draft ?? asRead
              const manage = value.canManage
              const changes = lockChangeCount(asRead, shown)
              const held = lockHeld(shown, busy)
              const loosening = lockLoosens(asRead, shown)
              const set = (patch: Partial<typeof shown>) => actions?.onLockDraft?.(patch)
              return (
                <>
                  {value.version === null && <p className="fw-pls-hint">{t('lock.defaults')}</p>}
                  {!manage && <p className="fw-pls-hint">{t('lock.readOnly')}</p>}
                  {problem && <Banner tone="danger" title={say(t, problem) ?? ''} />}
                  <KeyValue
                    columns={2}
                    labelCase="sentence"
                    items={[
                      { label: t('lock.lockBy'), value: t(`lock.by.${shown.lockBy}`), hint: t('lock.always') },
                      { label: t('lock.signSafeBy'), value: t(`lock.sign.${shown.signSafeBy}`), hint: t('lock.always') },
                    ]}
                  />
                  <Field label={t('lock.hazard')} hint={t('lock.hazardHint')}>
                    <Toggle checked={shown.hazardReportOnLock} disabled={!manage} aria-label={t('lock.hazard')} onChange={(next) => set({ hazardReportOnLock: next })} />
                  </Field>
                  {loosening && <Banner tone="warning" title={t('lock.looserTitle')}>{t('lock.looserBody')}</Banner>}
                  {changes > 0 && (
                    <EditModeBar
                      message={t('lock.unsaved', { count: changes })}
                      count={changes}
                      busy={busy}
                      applyHeldReason={held ? t(held) : null}
                      applyLabel={t(loosening ? 'lock.applyWithCode' : 'lock.apply')}
                      saveShortcut
                      onDiscard={() => actions?.onLockDiscard?.()}
                      onApply={() => actions?.onLockSave?.()}
                    />
                  )}
                </>
              )
            }}
          </SectionState>
        )}
      </section>
    </Card>
  )
}
