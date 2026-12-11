/**
 * Outbound › FBA automation › FBA settings — the parts that hold no state (board F07FbaSettings, Today half): the
 * numbered sections with their live values, the Owner switches, and the footer's held Reset / Save. Exported for the
 * markup test (Node, no clicks). Every control is a held DS Button (aria-disabled + aria-description), never disabled.
 */
import { Lock } from 'lucide-react'

import { Card, KeyValue } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'

import { OWNER_SWITCHES, SETTINGS_COPY, SETTINGS_HELD, type SettingsSection } from './settingsModel'
import s from '../automationPages.module.css'

/** One numbered section (F07 1–4): its words, its values, its one held control. */
export function SettingsSectionCard({ section, phone }: { section: SettingsSection; phone?: boolean }) {
  return (
    <Card
      header={(
        <span className={s.sectionHead}>
          <span className={s.step} aria-hidden>{section.step}</span>
          {section.title}
          {section.later && <Tag tone="neutral">Coming later</Tag>}
        </span>
      )}
      description={section.text}
      headerAction={section.held
        ? <Button size="sm" heldReason={section.held.reason}>{section.id === 'level' && <Lock size={12} aria-hidden />} {section.held.label}</Button>
        : undefined}
    >
      <KeyValue columns={3} phoneColumns={phone ? 2 : undefined} items={section.items.map((i) => ({ label: i.label, value: i.value, hint: i.hint }))} />
      {section.note && <p className={s.note}>{section.note}</p>}
    </Card>
  )
}

/** The Owner's switches: read-only words, Owner only. */
export function OwnerSwitches() {
  return (
    <Card header={<span className={s.sectionHead}>{SETTINGS_COPY.ownerTitle} <Tag tone="neutral">{SETTINGS_COPY.ownerTag}</Tag></span>}>
      <KeyValue columns={1} items={OWNER_SWITCHES.map((i) => ({ label: i.label, value: i.value, hint: i.hint }))} />
    </Card>
  )
}

/** The footer: "No changes" · Reset · Save — both held. */
export function SettingsFooter() {
  return (
    <div className={s.footer}>
      <span className={s.muted}>{SETTINGS_COPY.noChanges}</span>
      <span className={s.grow} />
      <Button heldReason={SETTINGS_HELD.reset}>{SETTINGS_COPY.reset}</Button>
      <Button variant="primary" heldReason={SETTINGS_HELD.save}>{SETTINGS_COPY.save}</Button>
    </div>
  )
}
