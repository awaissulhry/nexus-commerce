export { type Tone, TONES } from './tone'
export { type Size } from './size'
export { Button, type ButtonProps, type ButtonVariant, type ButtonSize } from './Button'
export { FilterChip, type FilterChipProps } from './FilterChip'
// VP.5 — the Variants page's two band chips (spec 2026-09-11 §3.1 / §4.1).
export { AxisChip, type AxisChipProps } from './AxisChip'
export { MappingChip, type MappingChipProps } from './MappingChip'
export { CheckboxCard, type CheckboxCardProps } from './CheckboxCard'
export { TokenChip, type TokenChipProps } from './TokenChip'
export { NumberStepper, type NumberStepperProps } from './NumberStepper'
export { Pill, type PillProps } from './Pill'
export { Badge, type BadgeProps, type AdProgram } from './Badge'
export { Tag, type TagProps, type TagTone, type LegacyTagTone } from './Tag'
export { Input, type InputProps } from './Input'
// ds-controls PR-A (2026-12-19) — a password field with its show/hide button (the Factory design's "Password (show/hide)").
export { PasswordInput, type PasswordInputProps } from './PasswordInput'
export { PASSWORD_INPUT_LABELS, type PasswordInputLabels } from './PasswordInputLabels'
export { Textarea, type TextareaProps } from './Textarea'
// Reviews parts (2026-10-26) — the Textarea counter's rules: characters as a person sees them, never a block on typing.
export { countCharacters, charactersOver, counterWords, overWords, textareaCount, type TextareaCount } from './textareaCounter'
export { Select, type SelectProps } from './Select'
export { Checkbox, type CheckboxProps } from './Checkbox'
export { Toggle, type ToggleProps } from './Toggle'
export { Radio, type RadioProps } from './Radio'
export { RadioCard, type RadioCardProps } from './RadioCard'
export { Tooltip, TooltipPortalProvider, type TooltipProps } from './Tooltip'
/** An info icon with a viewport-positioned tooltip. For arbitrary triggers/content,
 *  use Tooltip with portal or TooltipPortalProvider in a scrolling host. */
export { InfoTip } from './InfoTip'
export { Spinner, type SpinnerProps } from './Spinner'
export { Skeleton, type SkeletonProps } from './Skeleton'
export { AliasMark, aliasMarkGlyph, aliasMarkName, type AliasMarkProps } from './AliasMark'
export { Kbd, type KbdProps } from './Kbd'
export { Divider, type DividerProps } from './Divider'
export { TagInput, type TagInputProps } from './TagInput'
export { SegmentedControl, type SegmentedControlProps, type SegmentedOption } from './SegmentedControl'
export { ToolbarButton, ToolbarDivider, type ToolbarButtonProps } from './ToolbarButton'

// A closed colour palette — the only version of "choose a colour" that cannot produce an
// unreadable result. See the component docblock for why a free picker is worse.
export { ExpandToggle, type ExpandToggleProps } from './ExpandToggle'
export { IconPicker, type IconPickerIcon, type IconPickerProps } from './IconPicker'
export { TAG_ICONS, TagGlyph, tagIconSpec, type TagGlyphProps, type TagIconSpec } from './icons/tag-icons'
export { ColorSwatchPicker, SWATCHES } from './ColorSwatchPicker'
export type { ColorSwatchPickerProps } from './ColorSwatchPicker'
// DS words in the person's language (B-W2b-04, 2026-10-31): each part's optional `labels` prop; English defaults.
export { TEXTAREA_LABELS, type TextareaLabels } from './TextareaLabels'
export { TAG_INPUT_LABELS, type TagInputLabels } from './TagInputLabels' // B-W2b-F41
export { ICON_PICKER_LABELS, type IconPickerLabels } from './IconPickerLabels'
export { COLOR_SWATCH_PICKER_LABELS, type ColorSwatchPickerLabels } from './ColorSwatchPickerLabels'
