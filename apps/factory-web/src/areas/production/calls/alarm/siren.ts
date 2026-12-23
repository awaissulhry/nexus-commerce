/**
 * The sound of the alarm on an open office page: two notes, again and again until it is stopped. Made by the browser (no file). A browser plays
 * nothing before the person touched the page once: then `silent` says so, and it tries again on each beat, so the first touch starts it, also a
 * key that the page took for nothing else (./use-stray.ts stops those before anybody hears them).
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
  let stopped = false
  const play = () => {
    if (stopped) return
    silent(context.state !== 'running')
    if (context.state !== 'running') return
    note(context.currentTime, 960)
    note(context.currentTime + 0.42, 720)
  }
  // It only wakes. A browser keeps every ask waiting until the first touch and then settles them all at once: if each of them played, ten silent
  // minutes would end in hundreds of sirens in one moment. The beat plays, and once the moment the sound begins to run.
  const wake = () => void context.resume().catch(() => undefined)
  context.onstatechange = () => (context.state === 'running' ? play() : undefined)
  const beat = () => {
    if (context.state === 'running') return play()
    silent(true)
    wake()
  }
  beat()
  const timer = window.setInterval(beat, 1_400)
  window.addEventListener('pointerdown', wake)
  window.addEventListener('keydown', wake)
  return () => {
    stopped = true
    context.onstatechange = null
    window.clearInterval(timer)
    window.removeEventListener('pointerdown', wake)
    window.removeEventListener('keydown', wake)
    void context.close().catch(() => undefined)
  }
}
