'use client'

import Link from 'next/link'
import { Package, Tags } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { Button, Select, Skeleton, Toggle } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { SettingsCard } from '../../shipping/test-mode/settings-card'
import type { PackageRules, ProductsWithoutKind } from '../api'
import type { OfficeWords } from '../words'

/**
 * Carriers & shipping › "Packages customers ask for": the company's switch (off until somebody turns it on), the couriers the customers may
 * pick, and the products nobody gave a kind (for these only the same product can go instead of a missing piece), with the window to give it.
 */
export interface SettingsActions {
  readonly onSwitch: (on: boolean) => void
  readonly onCouriers: (text: string) => void
  readonly onSaveCouriers: () => void
  readonly onKinds: () => void
  readonly onRetry: () => void
}
export function PackagesSettingsView({ words, rules, failed, couriers, mayManage, busy, actions }: { readonly words: OfficeWords; readonly rules: PackageRules | null; readonly failed: boolean; readonly couriers: string; readonly mayManage: boolean; readonly busy: boolean; readonly actions: SettingsActions }) {
  const { t } = words
  const missing = rules?.withoutKind ?? 0
  const saved = (rules?.company.couriers ?? []).join('\n')
  return (
    <SettingsCard id="packages" wide icon={<Package size={16} aria-hidden />} title={t('settings.title')} intro={t('settings.intro')}>
      {failed ? <Banner tone="danger" title={t('settings.failed')} action={<Button size="sm" onClick={actions.onRetry}>{t('group.retry')}</Button>} /> : null}
      {!rules && !failed ? <Skeleton height={96} /> : null}
      {rules ? (
        <div className="fw-opk-rules">
          <div>
            <div className="fw-opk-switch">
              <span>
                <strong>{t('settings.on')}</strong>
                <span>{t(rules.company.portalOn ? 'settings.isOn' : 'settings.isOff')}</span>
                {mayManage ? null : <span>{t('settings.askManage')}</span>}
              </span>
              <Toggle checked={rules.company.portalOn} disabled={!mayManage || busy} onChange={actions.onSwitch} aria-label={t('settings.on')} />
            </div>
            {missing > 0 ? (
              <Banner tone="warning" title={t('settings.noKind', { count: missing })} action={<Button size="sm" onClick={actions.onKinds}>{t('settings.giveKind')}</Button>}>
                {t('settings.noKindText')}
              </Banner>
            ) : null}
          </div>
          <div>
            <Field label={t('settings.couriers')} hint={t('settings.couriersHint')}>
              <Textarea value={couriers} rows={3} readOnly={!mayManage} onChange={(event) => actions.onCouriers(event.target.value)} />
            </Field>
            {mayManage ? (
              <span>
                <Button size="sm" heldReason={busy ? t('held.busy') : couriers.trim() === saved.trim() ? t('held.nothing') : null} onClick={actions.onSaveCouriers}>
                  {t('settings.saveCouriers')}
                </Button>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </SettingsCard>
  )
}

export function KindsWindow({ words, prefix, read, failed, busy, onGive, onClose }: { readonly words: OfficeWords; readonly prefix: string; readonly read: ProductsWithoutKind | null; readonly failed: boolean; readonly busy: string | null; readonly onGive: (product: ProductsWithoutKind['products'][number], kindId: string) => void; readonly onClose: () => void }) {
  const { t } = words
  return (
    <Modal open onClose={onClose} size="lg" icon={Tags} title={t('kinds.title')} subtitle={t('kinds.sub')} footer={<Button onClick={onClose}>{t('act.close')}</Button>}>
      <div className="fw-opk-form">
        {failed ? <Banner tone="danger" title={t('settings.failed')} /> : null}
        {!read && !failed ? <Skeleton height={160} /> : null}
        {read && read.products.length === 0 ? <EmptyState title={t('kinds.none')} /> : null}
        {read && read.products.length > 0 && read.kinds.length === 0 ? (
          <Banner
            tone="info"
            title={t('kinds.noKinds')}
            action={
              <Button asChild size="sm">
                <Link href={`${prefix}/products/settings`}>{t('kinds.open')}</Link>
              </Button>
            }
          />
        ) : null}
        {read && read.kinds.length > 0 ? (
          <ul className="fw-opk-list">
            {read.products.map((product) => (
              <li key={product.id}>
                <span>
                  <strong>{product.name}</strong>
                  <span>{product.maySet ? product.code : `${product.code} · ${t('kinds.ask')}`}</span>
                </span>
                <Select aria-label={t('kinds.of', { name: product.name })} value="" disabled={!product.maySet || busy === product.id} onChange={(event) => (event.target.value === '' ? undefined : onGive(product, event.target.value))}>
                  <option value="">{t('kinds.pick')}</option>
                  {read.kinds.map((kind) => (
                    <option key={kind.id} value={kind.id}>
                      {kind.name}
                    </option>
                  ))}
                </Select>
              </li>
            ))}
          </ul>
        ) : null}
        {read && read.count > read.products.length ? <p>{t('kinds.more', { count: read.count - read.products.length })}</p> : null}
      </div>
    </Modal>
  )
}
