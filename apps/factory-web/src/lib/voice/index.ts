/**
 * owr-s1-5 step 5.1 — THE ONE voice recorder (common § 8): the hook every door uses (`useVoiceRecorder({ maxSeconds })`), its pure core
 * (`startVoice`), the type pick (`voiceTypeOf`) and the length for the server's check (`measureVoice`). The floor's VoiceCapture and the
 * chat's recording bar draw it; nothing else opens a `MediaRecorder`.
 */
export { browserVoiceEnv, decodedSeconds, heldSeconds, measureVoice, startVoice, voiceTypeOf, type VoiceEnv, type VoiceSession, type VoiceStage, type VoiceTake } from './voice-core'
export { useVoiceRecorder, type VoiceRecorder } from './use-voice-recorder'
