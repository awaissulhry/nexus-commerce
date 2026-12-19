'use client'
import { useState } from 'react'
import { AtSign, Bell, Check, Droplet, Eye, EyeOff, Flame, HelpCircle, Power, RotateCcw, Scissors, TriangleAlert } from 'lucide-react'

import { DensityProvider } from '@/design-system/lib/density'
import { FilterChip } from '@/design-system/primitives/FilterChip'
import { IconPicker } from '@/design-system/primitives/IconPicker'
import { RadioCard } from '@/design-system/primitives/RadioCard'
import { Toggle } from '@/design-system/primitives/Toggle'
import { ToolbarButton } from '@/design-system/primitives/ToolbarButton'

import s from './controls.module.css'

const OWN_ICONS = [
  { id: 'power', icon: <Power size={16} />, label: 'No power' },
  { id: 'droplet', icon: <Droplet size={16} />, label: 'Oil leak' },
  { id: 'scissors', icon: <Scissors size={16} />, label: 'Thread cut' },
  { id: 'flame', icon: <Flame size={16} />, label: 'Too hot' },
]

/**
 * ds-controls PR-D (2026-12-19) — the five options the Factory needed (each opt-in; without it a part draws as before).
 * Verify light and dark at 1440 and 390 px: the choice cards draw the tile first and the radio at the right, both on the
 * card's middle, and arrows move the pick; the chip as a tick reads "checkbox, checked" and keeps its engaged look under the
 * mouse; the 36 px toolbar buttons have the 8 px corner; the floor switch is 56 × 32 with the floor's 3 px ring, and a click
 * on its words flips it; the own-icon picker has ONE Tab stop, arrows and Home / End move and pick, each option says its name.
 */
export function ControlOptionsExample() {
  const [claim, setClaim] = useState('complaint')
  const [ask, setAsk] = useState(true)
  const [hidden, setHidden] = useState(false)
  const [without, setWithout] = useState(false)
  const [icon, setIcon] = useState<string | null>('droplet')
  const [tag, setTag] = useState<string | null>('star')
  return (
    <section id="control-options-example">
      <h3>Choice card, chip as a tick, 36 px toolbar button, floor switch, own icon set</h3>
      <p className={s.note}>RadioCard `leading` + `markAt=&quot;end&quot;` · FilterChip `checked` · ToolbarButton `size=&quot;lg&quot;` · Toggle `size=&quot;floor&quot;` · IconPicker `icons`.</p>
      <div className={s.pair}>
        <div className={s.tier}>
          <p className={s.caption}>RadioCard — the choice card</p>
          <div className={s.narrow} role="radiogroup" aria-label="What happened">
            <RadioCard name="ds-choice" value="complaint" checked={claim === 'complaint'} selected={claim === 'complaint'} onChange={() => setClaim('complaint')} markAt="end" leading={<span className={s.tile} aria-hidden="true"><TriangleAlert size={17} /></span>} title="Report a problem" description="Something arrived damaged or wrong" />
            <RadioCard name="ds-choice" value="return" checked={claim === 'return'} selected={claim === 'return'} onChange={() => setClaim('return')} markAt="end" leading={<span className={s.tile} aria-hidden="true"><RotateCcw size={17} /></span>} title="Send it back" description="Return pieces you do not keep, with a reason the factory reads before the parcel leaves" />
          </div>
          <p className={s.caption}>FilterChip — a tick drawn as a chip</p>
          <div className={s.row}>
            <FilterChip checked={ask} onClick={() => setAsk(!ask)}>
              {ask ? <Check size={13} aria-hidden /> : <AtSign size={13} aria-hidden />}
              Ask Dora, factory designer
            </FilterChip>
            <FilterChip pressed>Pressed (toggle, as before)</FilterChip>
          </div>
          <p className={s.caption}>ToolbarButton — 36 px (lg) beside 28 px (md)</p>
          <div className={s.row}>
            <ToolbarButton size="lg" icon={hidden ? <EyeOff size={18} /> : <Eye size={18} />} label="Hide amounts" active={hidden} onClick={() => setHidden(!hidden)} />
            <ToolbarButton size="lg" icon={<Bell size={18} />} label="Notifications" />
            <ToolbarButton size="lg" variant="boxed" icon={<Bell size={18} />} label="Notifications (boxed)" />
            <ToolbarButton icon={<Bell size={16} />} label="Notifications (md)" />
          </div>
        </div>
        <DensityProvider value="floor">
          <div className={s.tier}>
            <p className={s.caption}>Toggle — floor size (floor tier)</p>
            <label className={s.switchRow}>
              <Toggle size="floor" checked={without} aria-labelledby="ds-floor-switch-words" onChange={setWithout} />
              <span id="ds-floor-switch-words">Send without my name</span>
            </label>
            <label className={s.switchRow}>
              <Toggle size="floor" checked disabled aria-labelledby="ds-floor-switch-off" />
              <span id="ds-floor-switch-off">Switched off (on)</span>
            </label>
          </div>
        </DensityProvider>
        <div className={s.tier}>
          <p className={s.caption}>IconPicker — an app&apos;s own icon set</p>
          <IconPicker ariaLabel="Symptom icon" value={icon} onChange={setIcon} icons={OWN_ICONS} noneIcon={<HelpCircle size={16} />} labels={{ none: 'No icon' }} />
          <p className={s.caption}>IconPicker — the tag glyphs (as before)</p>
          <IconPicker ariaLabel="Tag icon" value={tag} onChange={setTag} />
        </div>
      </div>
    </section>
  )
}
