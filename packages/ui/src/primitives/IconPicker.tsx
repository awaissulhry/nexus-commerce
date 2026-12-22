'use client'

/**
 * A glyph for a tag, chosen from the closed set. Same shape as `ColorSwatchPicker` — a
 * radiogroup, so arrow keys move between the options as they do in every other radio group —
 * and the first option is "no glyph", which is what every tag created before this looked like.
 *
 * An app's OWN icon set (ds-controls PR-D, 2026-12-19): `icons` replaces the tag glyphs with the app's ids, drawings and
 * names (the Factory's plant symptoms: ids its floor tiles draw). The value stays the picked id, or null for "No icon".
 * That set is built as a radio group with one Tab stop: the picked option (else the first) takes Tab, the arrows move
 * and pick, Home / End go to the ends. The tag set keeps its keys as they were (every option a Tab stop).
 */
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { TAG_ICONS, TagGlyph } from './icons/tag-icons'
import { labelFor, mergeLabels } from '../lib/labels'
import { ICON_PICKER_LABELS, type IconPickerLabels } from './IconPickerLabels'

/** One icon of an app's own set (`IconPicker icons`). */
export interface IconPickerIcon {
  /** What is stored when it is picked. Stable: renaming one orphans every record that chose it. */
  id: string
  /** What the option draws (about 16 px). Decorative: the option's name is `label`. */
  icon: ReactNode
  /** Its name in the person's language: the option's accessible name and its tooltip (never the icon alone). */
  label: string
}

export interface IconPickerProps {
  /** The chosen icon id, or null for the plain dot. */
  value?: string | null
  onChange: (icon: string | null) => void
  /** Tints the options, so the choice is previewed in the colour the tag will actually wear. */
  color?: string | null
  ariaLabel?: string
  disabled?: boolean
  className?: string
  /** Its words in the person's language (B-W2b-04): the group's name, "No icon", each icon's name. Default English;
   *  `ariaLabel` wins. */
  labels?: Partial<IconPickerLabels>
  /** An app's own icon set instead of the tag glyphs (ds-controls PR-D), after "No icon", in this order. Each option's
   *  name is its `label`; `labels.names` is not read. */
  icons?: readonly IconPickerIcon[]
  /** With `icons`: what "No icon" draws (default the tag dot), e.g. what the app shows for a record without an icon. */
  noneIcon?: ReactNode
}

/** Where a key moves the pick in an own icon set of `count` options (wrapping at the ends), or null for any other key. */
export function iconPickerStep(key: string, index: number, count: number): number | null {
  const to = key === 'ArrowRight' || key === 'ArrowDown' ? index + 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? index - 1 : key === 'Home' ? 0 : key === 'End' ? count - 1 : null
  return to === null ? null : (to + count) % count
}

export function IconPicker({ value, onChange, color, ariaLabel, disabled, className, labels, icons, noneIcon }: IconPickerProps) {
  const words = mergeLabels(ICON_PICKER_LABELS, labels)
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const group = { role: 'radiogroup', 'aria-label': ariaLabel === undefined ? words.group : ariaLabel, className: `nds-iconpick${className ? ` ${className}` : ''}` }
  if (icons) {
    const options: { id: string | null; draw: ReactNode; label: string }[] = [
      { id: null, draw: noneIcon ?? <TagGlyph color={color} />, label: words.none },
      ...icons.map((icon) => ({ id: icon.id, draw: icon.icon, label: icon.label })),
    ]
    const picked = options.findIndex((option) => (option.id === null ? !value : option.id === value))
    const stop = Math.max(0, picked)
    const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      const next = iconPickerStep(event.key, index, options.length)
      if (next === null) return
      event.preventDefault()
      onChange(options[next]?.id ?? null)
      refs.current[next]?.focus()
    }
    return (
      <div {...group}>
        {options.map((option, index) => (
          <button
            key={option.id ?? ''}
            ref={(element) => {
              refs.current[index] = element
            }}
            type="button"
            role="radio"
            aria-checked={index === picked}
            aria-label={option.label}
            title={option.label}
            tabIndex={index === stop ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(option.id)}
            onKeyDown={(event) => move(event, index)}
            className={`nds-iconpick-opt${index === picked ? ' on' : ''}`}
          >
            <span aria-hidden className="nds-iconpick-own" style={color ? { color } : undefined}>
              {option.draw}
            </span>
          </button>
        ))}
      </div>
    )
  }
  return (
    <div {...group}>
      <button
        type="button"
        role="radio"
        aria-checked={!value}
        aria-label={words.none}
        title={words.none}
        disabled={disabled}
        onClick={() => onChange(null)}
        className={`nds-iconpick-opt${!value ? ' on' : ''}`}
      >
        <TagGlyph color={color} />
      </button>
      {TAG_ICONS.map((s) => (
        <button
          key={s.id}
          type="button"
          role="radio"
          aria-checked={value === s.id}
          aria-label={labelFor(words.names, s.id, s.label)}
          title={labelFor(words.names, s.id, s.label)}
          disabled={disabled}
          onClick={() => onChange(s.id)}
          className={`nds-iconpick-opt${value === s.id ? ' on' : ''}`}
        >
          <TagGlyph icon={s.id} color={color} />
        </button>
      ))}
    </div>
  )
}
