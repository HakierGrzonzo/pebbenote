import { shallowReactive, shallowReadonly } from 'vue'

export interface PopupButton<T> {
  label: string
  value: T
}

export interface Popup<T = unknown> {
  message: string
  buttons: readonly PopupButton<T>[]
  resolve: (value: T | null) => void
}

// The first one is shown, the rest wait their turn
const queue = shallowReactive<Popup[]>([])

export const popups = shallowReadonly(queue)

/** Answers a popup and takes it off the queue, `null` when it was dismissed */
export function answer<T>(popup: Popup<T>, value: T | null) {
  const index = queue.indexOf(popup as Popup)
  if (index === -1) return
  queue.splice(index, 1)
  popup.resolve(value)
}

/**
 * Shows a popup with a button per choice and resolves with the value of the
 * one clicked, or `null` when it is dismissed or `signal` aborts.
 */
export function ask<T>(
  message: string,
  buttons: readonly PopupButton<T>[],
  { signal }: { signal?: AbortSignal } = {},
): Promise<T | null> {
  if (signal?.aborted) return Promise.resolve(null)
  return new Promise((resolve) => {
    const popup: Popup<T> = { message, buttons, resolve }
    queue.push(popup as Popup)
    signal?.addEventListener('abort', () => answer(popup, null), { once: true })
  })
}

export async function confirmPopup(message: string, confirmLabel = 'OK'): Promise<boolean> {
  const confirmed = await ask(message, [
    { label: 'Cancel', value: false },
    { label: confirmLabel, value: true },
  ])
  return confirmed === true
}

/** Dismisses every popup, shown or waiting */
export function dismissAll() {
  while (queue.length > 0) answer(queue[0]!, null)
}
