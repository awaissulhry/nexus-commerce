/**
 * Labels for the way back — who may buy one. Until 29 December 2026 a line on the server had to open it for everybody. Now:
 *
 *   a press that names the price     buys at that price or below, and nothing when the carrier asks more
 *   the rule "Label by itself"       buys with the yes that the rules say by themselves, at most SELF_LABEL_MAX_CENTS each. A rule that was
 *                                    saved before sleeps (`ReturnPolicy.autoLabelAt` is empty) until an owner saves it again
 *   everything else                  buys none: an old page, a step or a request from before that names no price
 *
 * NEXUS_ENABLE_RETURN_LABELS: =0 stops them all; =true (the old way to open it) lets everything through as it did then. Without
 * NEXUS_ENABLE_SENDCLOUD_REAL=true every label is a test that no carrier takes.
 */
import { lineStops } from '../email/mail-service.js'

const LINE = 'NEXUS_ENABLE_RETURN_LABELS'
export const labelsAreReal = (): boolean => process.env.NEXUS_ENABLE_SENDCLOUD_REAL === 'true'
/** The old line of the server is on: as before, no price has to be named. */
export const labelsByLine = (): boolean => process.env[LINE] === 'true'
/** Must a yes name the price of the label? */
export const priceFirst = (): boolean => labelsAreReal() && !labelsByLine()
/** Why no real return label can be made here; null = it can (or it is a test label, which says so itself). */
export const returnLabelsHeld = (): string | null => (labelsAreReal() && lineStops(LINE) ? 'The server does not let Nexus buy labels for returns. Attach a label of the carrier.' : null)
/** A label that nobody pressed for never costs more. */
export const SELF_LABEL_MAX_CENTS = 2000
/** Is the rule "Label by itself" awake? */
export const ruleAwake = (row: { autoLabel?: boolean | null; autoLabelAt?: Date | null }): boolean => !!row.autoLabel && (!!row.autoLabelAt || labelsByLine())
/** What allows this one label: the price a person saw, or the rule. */
export interface LabelYes { cents?: number | null; byRule?: boolean }
export const centsOf = (value: unknown): number | null => (Number.isInteger(value) && (value as number) > 0 && (value as number) <= 100_000 ? (value as number) : null)
export const euros = (cents: number): string => `€${(cents / 100).toFixed(2)}`
