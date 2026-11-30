import { z } from 'zod'
import { id, output } from '@nexus/factory-domain/core/contracts'
import { FACE_SIDES, FACE_TONES } from '@nexus/factory-domain/threads/chat/faces'

/**
 * THE one face as an answer shape (owr- S1 THE CHAT; S1-contract § 1), in a module of its own: chat/contract.ts (which reads
 * threads/contract.ts for its message shapes) and threads/contract.ts (a quiet line's `whom`, owr-s1-2) both read it without a loop.
 */
const words = output({ en: z.string(), it: z.string() })

/** THE one face (factory-domain threads/chat/faces): office names · portal "The factory" (`hidden`) · never the floor. */
export const faceView = output({
  /** Stable in one answer: `u:<userId>` named · `factory:<n>` a hidden factory person. */
  key: z.string(),
  /** Null: a hidden factory person (the portal only). */
  userId: id().nullable(),
  /** Null: draw "The factory". */
  name: z.string().nullable(),
  side: z.enum(FACE_SIDES),
  role: words.nullable(),
  /** The portal: the factory's name for a factory face · the office: the customer's name for a customer face. */
  company: z.string().nullable(),
  /** 1–2 letters ('F' when hidden); no photos (D13). */
  letters: z.string(),
  tone: z.enum([...FACE_TONES, 'slate']),
  hidden: z.boolean(),
  /** The reader. */
  you: z.boolean(),
})
