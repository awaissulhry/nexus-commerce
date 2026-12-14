/**
 * NextStepHero (Outbound order window, 2026-12-14) — an entry point of its own, NOT re-exported by the components
 * barrel (it brings its own stylesheet). Import this folder (`@/design-system/components/NextStepHero` in the web,
 * `@nexus/ui/components/NextStepHero/index` by package path).
 */
export { NextStepHero, type NextStepHeroProps } from './NextStepHero'
export { NEXT_STEP_HERO_LABELS, type NextStepHeroLabels } from './NextStepHeroLabels'
export { NEXT_STEP_TONES, isNextStepTone, nextStepIcon, nextStepView, type NextStepIcon, type NextStepTone, type NextStepView, type NextStepViewInput } from './nextStepHeroModel'
