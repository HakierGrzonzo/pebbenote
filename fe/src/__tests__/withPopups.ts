import { defineComponent, h, type Component } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import PopupHost from '@/components/PopupHost.vue'

/**
 * The component with the popup host next to it. Its props pass through, so it
 * is typed as the component.
 */
export function withPopups<C extends Component>(component: C): C {
  return defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      return () => [h(component, attrs), h(PopupHost)]
    },
  }) as unknown as C
}

/** Clicks the button with this label in the popup shown */
export async function answerPopup(wrapper: VueWrapper, label: string) {
  const button = wrapper
    .get('[role=dialog]')
    .findAll('button')
    .find((b) => b.text() === label)
  if (!button) throw new Error(`No "${label}" button in the popup`)
  await button.trigger('click')
}
