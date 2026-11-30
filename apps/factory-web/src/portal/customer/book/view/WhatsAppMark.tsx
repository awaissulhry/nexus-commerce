'use client'

import { createLucideIcon } from 'lucide-react'

/**
 * owr-s3-2 — the design's talk mark for WhatsApp (prototype sprite `i-wa`: lucide's message-circle with a handset inside), built the
 * lucide way (`createLucideIcon`: the same stroke, size and caps as every other icon). Lucide ships no brand marks; this is the design's
 * own icon, not the WhatsApp logo. Decorative: the link around it carries the words.
 */
const WhatsApp = createLucideIcon('book-whatsapp', [
  ['path', { d: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z', key: 'bubble' }],
  ['path', { d: 'M9.5 9.5c0 3 2 5 5 5l1.2-1.4-1.9-1-0.8.7c-.9-.4-1.6-1.1-2-2l.7-.8-1-1.9Z', key: 'handset' }],
])

export function WhatsAppMark({ size = 15 }: { size?: number }) {
  return <WhatsApp size={size} aria-hidden />
}
