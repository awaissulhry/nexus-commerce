'use client'

import { IconPicker } from '../../../../lib/i18n/ds-parts'
import { iconOf, SYMPTOM_ICON_IDS } from '../../../../lib/plant/symptom-icons'

/**
 * The icon of a symptom, picked from the plant's own icon set (lib/plant/symptom-icons: the ids factory-domain's starter
 * stores and the floor's tiles draw) plus "No icon" (drawn as the floor draws a symptom without one, the question).
 * ds-controls PR-D (2026-12-19): the DS `IconPicker` with the app's own set (`icons`) — it was a radio group of DS Buttons
 * composed here (the DS picker offered only its TAG glyphs). The DS draws the options and keeps the keys: one radio group,
 * one Tab stop (the chosen icon), arrows move and pick, Home / End; every option has its words as its name and its tooltip
 * (never the icon alone). The value stored is the same: the id, or null for "No icon".
 */
export function SymptomIconPicker({ value, onChange, label, words, disabled }: { value: string | null; onChange: (icon: string | null) => void; label: string; words: (id: string | null) => string; disabled?: boolean }) {
  const None = iconOf(null)
  const icons = SYMPTOM_ICON_IDS.map((id) => {
    const Icon = iconOf(id)
    return { id, icon: <Icon size={16} />, label: words(id) }
  })
  return <IconPicker value={value} onChange={onChange} ariaLabel={label} labels={{ none: words(null) }} icons={icons} noneIcon={<None size={16} />} {...(disabled === undefined ? {} : { disabled })} />
}
