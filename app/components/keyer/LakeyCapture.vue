<script setup lang="ts">
/**
 * Capture surface for a Lakey-compatible USB Morse adapter, which presents as
 * a mouse (left contact = left button = tip, right contact = right button =
 * ring). Closures count only when the press starts inside this surface;
 * releases are handled on the window (utils/keyerInputs/lakey.ts) so leaving the
 * surface mid-closure can't strand a contact. Everything else — the context
 * menu, text selection, dragging, middle-click autoscroll — is suppressed
 * inside it; the rest of the page's mouse behaviour is untouched.
 *
 * Mouse events can't identify their device, so this shows capture readiness
 * (cursor inside) and contact activity, never a hardware "connected".
 */
const props = defineProps<{ variant: 'bar' | 'panel' }>()

import ContactLeds from './ContactLeds.vue'

const keyer = useKeyer()
const inside = ref(false)

const active = computed(() => keyer.tipActive.value || keyer.ringActive.value)

// the panel swapping this surface for the bar's (or navigation) must not leave
// a closure held by a surface that no longer exists
onBeforeUnmount(() => {
  inside.value = false
  keyer.lakeyRelease()
})
</script>

<template>
  <div
    role="group"
    :aria-label="props.variant === 'panel' ? 'Lakey capture area — contact test' : 'Lakey input capture area'"
    class="flex cursor-crosshair touch-none select-none items-center rounded border transition"
    :class="[
      props.variant === 'panel'
        ? 'min-h-24 flex-col justify-center gap-2 px-4 py-3 text-center'
        : 'min-h-11 flex-wrap justify-center gap-x-4 gap-y-1 px-3 py-1.5',
      active
        ? 'border-emerald-400 bg-emerald-500/25 shadow-[0_0_14px_-2px_theme(colors.emerald.500/60%)]'
        : inside
          ? 'border-emerald-500/60 bg-emerald-500/10'
          : 'border-dashed border-zinc-600 bg-zinc-800/40'
    ]"
    @mousedown="keyer.lakeyMouseDown($event)"
    @mouseenter="inside = true"
    @mouseleave="inside = false"
    @contextmenu.prevent
    @dragstart.prevent
    @selectstart.prevent
    @auxclick.prevent
    @click.stop
  >
    <span
      class="font-mono text-[10px] uppercase tracking-widest"
      :class="inside || active ? 'text-emerald-300' : 'text-zinc-500'"
    >
      {{ props.variant === 'panel' ? 'Lakey capture area' : 'Lakey input' }}
    </span>
    <ContactLeds />
    <span v-if="props.variant === 'panel'" class="text-xs text-zinc-500">
      Place cursor here and operate your key.
    </span>
  </div>
</template>
