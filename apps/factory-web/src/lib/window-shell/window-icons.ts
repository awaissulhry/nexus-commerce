import { AlertTriangle, ArrowLeftRight, Calendar, Check, FileText, Image, Info, Landmark, Package, Pause, Printer, Route, SlidersHorizontal, Trash2, Truck, Users, type LucideIcon } from 'lucide-react'
import type { WindowTone } from './model'

/**
 * owr-b-63 (FINISH row 5; P ui.js:282-285, round 36 QA V1-26 · V2-17: "ONE head for every window: an icon tile, then the title. The
 * icon follows the words of the title. The floor keeps its plain head") — the tile of a window that names no icon of its own: the
 * design's table `M_ICON`, in its order (the first rule whose words the title holds), else the design's `info` in slate. The design's
 * words are English; the office reads Italian too, so each rule also holds the Italian words of the same thing. Pure.
 *
 * A word piece never catches another word: "Discard" is no card, a "task" does not ask, a "profile" is no file, an "update" no date and
 * "registrate" no rate; "un ritiro" is a pickup (a van), "ritirare" takes something away.
 */
const RULES: readonly (readonly [RegExp, LucideIcon, WindowTone])[] = [
  [/(?:\b|re)print|scan code|\bcards?\b|(?:\b|ri)stamp|\bsched[ae]\b|cartellin/i, Printer, 'violet'],
  [/\bteam|squadr/i, Users, 'violet'],
  [/\broute|\bpercors/i, Route, 'orange'],
  [/structure|\brules?\b|struttur|\bregol[ae]\b/i, SlidersHorizontal, 'violet'],
  [/(?:\b|un)ship|parcel|^(?!.*(?:cancel|withdraw)).*\bpick-?ups?\b|(?:\b|ri)spedi|\bpacc(?:o|hi)\b|^(?!.*(?:richiam|annull)).*\britir[oi]\b|\bchi l.ha ritirat|\britira il cliente\b/i, Truck, 'emerald'],
  [/confirm|conferm/i, Check, 'blue'],
  [/basket|\bcest[oi]\b/i, Package, 'cyan'],
  [/\bdesign|mockup|picture|disegn|immagin|\bfoto/i, Image, 'pink'],
  [/\bpric(?:e|ing)|(?:\b|re)pay|\bmoney|\bcost(?!um|ru|itu)|\brates?\b|prezz|pagament|tariff/i, Landmark, 'emerald'],
  // owr-s4-ns-take (lead 43, 2026-12-06): P's `take` meant "Take out" — now "take … out / off / down" (words between, never the
  // "off" of "write-off") and "take … request" (a request withdrawn). A "take … back" that undoes a recorded act deletes nothing:
  // no bin (cost-sheets, piece rates, subcontracting, quality, bank, write-off). "taken" counts; "intake" and "takes" never did mean it.
  [/delete|discard|withdraw|cancel|\btaken?\b[^.?!:]*?(?<![\w-])(?:out|off|down)\b|\btake\b[^.?!:]*\brequest\b|elimin|\bscartare\b|\britir|annull/i, Trash2, 'red'],
  [/problem/i, AlertTriangle, 'red'],
  [/\bhold|blocc|sospes|sospend/i, Pause, 'yellow'],
  [/\bask|answer|chang|review|chied|richiest|rispost|rispond|modific|\bcambi(?!al)|revision/i, ArrowLeftRight, 'blue'],
  [/\bfiles?\b|document|allegat/i, FileText, 'blue'],
  [/\bperson(?!ali[sz])|people|customer|\bunits?\b|client|\brepart[oi]\b|unità/i, Users, 'blue'],
  [/\bdates?\b|promise|scadenz|promess/i, Calendar, 'emerald'],
]

/** The icon tile a window's title gives (the design's table), else `info` in slate. */
export function windowIconOf(title: string): { readonly icon: LucideIcon; readonly tone: WindowTone } {
  const hit = RULES.find(([words]) => words.test(title))
  return hit ? { icon: hit[1], tone: hit[2] } : { icon: Info, tone: 'slate' }
}
