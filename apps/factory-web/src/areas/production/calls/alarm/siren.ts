/**
 * The sound of the alarm on an open office page: two notes, again and again until it is stopped. Made by the browser (no file). A browser plays
 * nothing before the person touched the page once: then `silent` says so, and the first touch starts it.
 */
export function startSiren(silent: (is: boolean) => void): () => void {
  const Audio = typeof window === 'undefined' ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
  if (!Audio) {
    silent(true)
    return () => undefined
  }
  let context: AudioContext
  try {
    context = new Audio()
  } catch {
    silent(true)
    return () => undefined
  }
  const note = (at: number, hz: number) => {
    const tone = context.createOscillator()
    const loud = context.createGain()
    tone.type = 'square'
    tone.frequency.value = hz
    loud.gain.setValueAtTime(0.0001, at)
    loud.gain.exponentialRampToValueAtTime(0.25, at + 0.02)
    loud.gain.exponentialRampToValueAtTime(0.0001, at + 0.38)
    tone.connect(loud).connect(context.destination)
    tone.start(at)
    tone.stop(at + 0.4)
  }
  const play = () => {
    silent(context.state !== 'running')
    if (context.state !== 'running') return
    note(context.currentTime, 960)
    note(context.currentTime + 0.42, 720)
  }
  const wake = () => void context.resume().then(play).catch(() => undefined)
  wake()
  play()
  const timer = window.setInterval(play, 1_400)
  window.addEventListener('pointerdown', wake)
  window.addEventListener('keydown', wake)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener('pointerdown', wake)
    window.removeEventListener('keydown', wake)
    void context.close().catch(() => undefined)
  }
}
