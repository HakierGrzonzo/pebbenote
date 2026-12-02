import { afterEach, describe, expect, it } from 'vitest'
import { answer, ask, confirmPopup, dismissAll, popups } from '@/popup'

afterEach(dismissAll)

const yesNo = [
  { label: 'Yes', value: 'yes' },
  { label: 'No', value: 'no' },
]

describe('popup', () => {
  it('resolves with the value of the answer', async () => {
    const result = ask('Sure?', yesNo)
    expect(popups[0]!.message).toBe('Sure?')
    answer(popups[0]!, 'no')
    expect(await result).toBe('no')
    expect(popups).toHaveLength(0)
  })

  it('shows popups one after another', async () => {
    const first = ask('First', yesNo)
    const second = ask('Second', yesNo)
    expect(popups.map((p) => p.message)).toEqual(['First', 'Second'])
    answer(popups[0]!, 'yes')
    expect(popups[0]!.message).toBe('Second')
    answer(popups[0]!, null)
    expect(await first).toBe('yes')
    expect(await second).toBeNull()
  })

  it('takes the popup away when the signal aborts', async () => {
    const controller = new AbortController()
    const shown = ask('Shown', yesNo)
    const waiting = ask('Waiting', yesNo, { signal: controller.signal })
    controller.abort()
    expect(await waiting).toBeNull()
    expect(popups.map((p) => p.message)).toEqual(['Shown'])
    answer(popups[0]!, 'yes')
    expect(await shown).toBe('yes')
  })

  it('does not show a popup for an aborted signal', async () => {
    expect(await ask('Late', yesNo, { signal: AbortSignal.abort() })).toBeNull()
    expect(popups).toHaveLength(0)
  })

  it.each([
    ['Delete', true],
    ['Cancel', false],
  ])('confirms with a button (%s)', async (label, confirmed) => {
    const result = confirmPopup('Delete it?', 'Delete')
    const popup = popups[0]!
    answer(popup, popup.buttons.find((b) => b.label === label)!.value)
    expect(await result).toBe(confirmed)
  })

  it('takes a dismissed confirm as no', async () => {
    const result = confirmPopup('Delete it?')
    dismissAll()
    expect(await result).toBe(false)
  })
})
