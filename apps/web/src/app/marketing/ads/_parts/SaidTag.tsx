import { Tag } from '@/design-system/primitives'

/** What happened to a line: a short word as a tag. A reason is a sentence, and a tag never breaks: it stands as words, in as many lines as it needs. */
export const SaidTag = ({ ok, words, quiet }: { ok: boolean; words: string; /** It went, and nothing changed at the shop. */ quiet?: boolean }) =>
  (words.length < 34 ? <Tag tone={!ok ? 'danger' : quiet ? 'neutral' : 'positive'}>{words}</Tag> : <span className="ads-small ads-wraps" data-bad={!ok || undefined}>{words}</span>)
