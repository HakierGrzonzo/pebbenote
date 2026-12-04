// Stands in for @/useNoteEvents, without sockets:
// vi.mock('@/useNoteEvents', () => import('@/__tests__/fakeNoteEvents'))
import { onMounted, onUnmounted } from 'vue'
import type { NoteEvent } from '@/noteEvents'

type Handler = (event: NoteEvent) => void

const handlers = new Set<Handler>()
const invalidLinkHandlers = new Set<() => void>()
/** The share token of each mounted shared view */
export const shareTokens: string[] = []

function whileMounted<T>(set: Set<T>, item: T) {
  onMounted(() => set.add(item))
  onUnmounted(() => set.delete(item))
}

export function useNoteEvents(onEvent: Handler): void {
  whileMounted(handlers, onEvent)
}

export function useSharedNoteEvents(
  token: () => string,
  onEvent: Handler,
  onLinkInvalid: () => void,
): void {
  whileMounted(handlers, onEvent)
  whileMounted(invalidLinkHandlers, onLinkInvalid)
  onMounted(() => shareTokens.push(token()))
}

/** Tells the mounted views, like the server would */
export function emit(event: NoteEvent): void {
  handlers.forEach((handler) => handler(event))
}

export function invalidateLink(): void {
  invalidLinkHandlers.forEach((handler) => handler())
}
