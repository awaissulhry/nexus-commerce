/**
 * NextStepHero — its rules, pure (Node tests import them). The part draws what these return.
 *
 *   NEXT_STEP_TONES          neutral · info · success · warning · danger (the surface tint; the words carry the meaning)
 *   nextStepIcon(tone, icon) which glyph: the host's pick, else by tone (danger / warning → alert, success → ok, else go)
 *   nextStepView(p)          what is drawn: loading (spinner + "Reading…" + skeletons, no button), else the title, the
 *                            description, the due line and the action (each only when given)
 */
export const NEXT_STEP_TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const
export type NextStepTone = (typeof NEXT_STEP_TONES)[number]

/** `alert` (a blocker), `pause` (on hold, snoozed), `go` (the next step of the flow), `ok` (nothing left to do). */
export type NextStepIcon = 'alert' | 'pause' | 'go' | 'ok'

export function isNextStepTone(v: unknown): v is NextStepTone {
  return typeof v === 'string' && (NEXT_STEP_TONES as readonly string[]).includes(v)
}

export function nextStepIcon(tone: NextStepTone, icon?: NextStepIcon | null): NextStepIcon {
  if (icon) return icon
  if (tone === 'danger' || tone === 'warning') return 'alert'
  if (tone === 'success') return 'ok'
  return 'go'
}

export interface NextStepViewInput {
  tone?: string | null
  icon?: NextStepIcon | null
  loading?: boolean
  hasTitle: boolean
  hasDescription: boolean
  hasDue: boolean
  hasAction: boolean
}

export interface NextStepView {
  tone: NextStepTone
  /** null while loading (the spinner stands in). */
  icon: NextStepIcon | null
  loading: boolean
  showTitle: boolean
  showDescription: boolean
  showDue: boolean
  /** The action, or the skeleton of one while loading. */
  action: 'button' | 'skeleton' | null
}

export function nextStepView(p: NextStepViewInput): NextStepView {
  const tone: NextStepTone = p.loading ? 'neutral' : isNextStepTone(p.tone) ? p.tone : 'neutral'
  if (p.loading) {
    // The due line may already be known (the list row had the ship-by): it stays, so nothing jumps when the read lands.
    return { tone, icon: null, loading: true, showTitle: false, showDescription: false, showDue: p.hasDue, action: 'skeleton' }
  }
  return {
    tone,
    icon: nextStepIcon(tone, p.icon),
    loading: false,
    showTitle: p.hasTitle,
    showDescription: p.hasDescription,
    showDue: p.hasDue,
    action: p.hasAction ? 'button' : null,
  }
}
