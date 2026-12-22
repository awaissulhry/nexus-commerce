'use client'

import { useEffect, type RefObject } from 'react'
import type { Translate } from '../../../i18n/messages'
import { useLocale } from '../../../i18n/provider'
import { atSpeed, nextSpeed, setVoiceSpeed, useVoiceSpeed, type VoiceSpeed } from '../speed'

/** "1×" on a voice message: a press goes to 1.5×, 2× and back. It holds for every voice message on this device. `words`: the door's own. */
export function SpeedButton({ audio, words }: { audio: RefObject<HTMLAudioElement | null>; words: { readonly t: Translate; readonly key: string } }) {
  const speed = useVoiceSpeed()
  const locale = useLocale()
  useEffect(() => atSpeed(audio.current, speed), [audio, speed])
  const said = (value: VoiceSpeed) => new Intl.NumberFormat(locale === 'en' ? 'en' : 'it').format(value)
  return (
    <button type="button" className="fw-rt-speed" aria-label={words.t(words.key, { speed: said(speed), next: said(nextSpeed(speed)) })} onClick={() => setVoiceSpeed(nextSpeed(speed))}>
      <span dir="ltr">{said(speed)}×</span>
    </button>
  )
}
