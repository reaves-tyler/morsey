<script setup lang="ts">
import type { Component } from 'vue'
import { KEY_TYPE_LABELS, type KeyType } from '~/composables/useProgress'
import { KEYER_INPUTS, type InputMethod } from '~/utils/keyerInputs'
import KeyboardPanel from '~/components/keyer/KeyboardPanel.vue'
import LakeyPanel from '~/components/keyer/LakeyPanel.vue'
import LakeyCapture from '~/components/keyer/LakeyCapture.vue'
import PicoPanel from '~/components/keyer/PicoPanel.vue'

/**
 * Floating rig-control bar, styled after an HF transceiver's front panel:
 * a slim status strip of lit "pills" that pulls up into a soft-key config
 * panel (key type, paddle reverse, keyer speed, sidetone, USB bridge).
 */

const { progress } = useProgress()
const keyer = useKeyer()
const rx = useCwStreamDecoder()

const open = ref(false)

const s = computed(() => progress.value.settings)

/** what the panel shows under the selected input method */
const PANELS: Record<InputMethod, Component> = {
  keyboard: KeyboardPanel,
  lakey: LakeyPanel,
  pico: PicoPanel
}

// The selected method always has a pill; so does any other input with a live
// connection, because it still keys.
const inputPills = computed(() => KEYER_INPUTS
  .map(i => ({ ...i, linked: keyer.links.value[i.id] }))
  .filter(i => i.id === s.value.inputMethod || i.linked))

const lakeyInBar = computed(() => s.value.inputMethod === 'lakey' && !open.value)

const usesPaddles = computed(() => s.value.keyType !== 'straight')

// Two physical kinds of key; iambic A/B is a preference within "paddle", kept
// while the operator switches to a straight key and back. B unless they say so.
const paddleMode = ref<KeyType>('iambic-b')
watch(() => s.value.keyType, (t) => { if (t !== 'straight') paddleMode.value = t }, { immediate: true })

const KEYS = [
  { paddle: false, label: 'Straight key', detail: 'You time every dit and dah. Also bugs and sideswipers.' },
  { paddle: true, label: 'Paddle', detail: 'The keyer times them. Single or dual lever.' }
]
const PADDLE_MODES: KeyType[] = ['iambic-a', 'iambic-b']

const modeHint = computed(() => ({
  'straight': `Release under ${keyer.dahThresholdMs.value} ms = dit, longer = dah${s.value.adaptiveDit ? ' (adapts to your fist)' : ''}.`,
  'iambic-a': 'Squeeze both levers to alternate; letting go stops after the current element.',
  'iambic-b': 'Squeeze both levers to alternate; letting go adds one more opposite element.'
}[s.value.keyType]))

/** soft key: lit when it is the current choice */
const softKey = (on: boolean) => on
  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300 shadow-[0_0_10px_-2px_theme(colors.emerald.500/60%)]'
  : 'border-zinc-700 bg-zinc-800/60 text-zinc-300 hover:border-zinc-500 hover:text-zinc-100'
</script>

<template>
  <div class="fixed inset-x-0 bottom-0 z-40" data-lakey-ignore>
    <div class="mx-auto max-w-5xl px-4">
      <!-- Expanded config panel -->
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="translate-y-4 opacity-0"
        enter-to-class="translate-y-0 opacity-100"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="translate-y-0 opacity-100"
        leave-to-class="translate-y-4 opacity-0"
      >
        <div
          v-if="open"
          class="max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain rounded-t-xl border border-b-0 border-zinc-700/80 bg-zinc-900/95 p-4 shadow-2xl shadow-black/60 backdrop-blur"
        >
          <div class="grid gap-5 md:grid-cols-[auto_1fr_auto]">
            <!-- KEY TYPE soft keys -->
            <div class="md:w-56">
              <div class="mb-2 font-mono text-[10px] uppercase tracking-widest text-zinc-500">Key type</div>
              <div class="flex flex-col gap-1.5" role="group" aria-label="Key type">
                <button
                  v-for="k in KEYS"
                  :key="k.label"
                  class="rounded border px-3 py-2 text-left transition"
                  :class="softKey(usesPaddles === k.paddle)"
                  :aria-pressed="usesPaddles === k.paddle"
                  @click="s.keyType = k.paddle ? paddleMode : 'straight'"
                >
                  <span class="block font-mono text-xs uppercase tracking-wider">{{ k.label }}</span>
                  <span class="mt-0.5 block text-xs leading-snug text-zinc-400">{{ k.detail }}</span>
                </button>
              </div>

              <div v-if="usesPaddles" class="mt-3 space-y-1.5">
                <div class="grid grid-cols-2 gap-1.5" role="group" aria-label="Iambic mode">
                  <button
                    v-for="m in PADDLE_MODES"
                    :key="m"
                    class="rounded border px-3 py-1.5 font-mono text-xs uppercase tracking-wider transition"
                    :class="softKey(s.keyType === m)"
                    :aria-pressed="s.keyType === m"
                    @click="s.keyType = m"
                  >
                    {{ KEY_TYPE_LABELS[m] }}
                  </button>
                </div>
                <label class="flex cursor-pointer items-center justify-between gap-3 py-1 text-xs text-zinc-300">
                  Swap dit and dah sides
                  <USwitch v-model="s.paddleReverse" size="sm" />
                </label>
              </div>

              <p class="mt-2 text-xs leading-snug text-zinc-500">
                {{ modeHint }}
                <template v-if="usesPaddles">A single lever can't squeeze, so A and B feel the same.</template>
              </p>
              <NuxtLink to="/settings" class="mt-1.5 inline-block text-xs text-zinc-400 underline hover:text-zinc-200">
                Fine-tune keyer feel
              </NuxtLink>
            </div>

            <!-- Sliders -->
            <div class="space-y-3">
              <div class="flex items-center gap-3">
                <span class="w-14 shrink-0 font-mono text-[10px] uppercase tracking-widest text-zinc-500">Speed</span>
                <USlider v-model="s.sendWpm" :min="8" :max="30" :step="1" size="sm" class="flex-1" />
                <span class="w-16 shrink-0 text-right font-mono text-xs text-emerald-400">{{ s.sendWpm }} WPM</span>
              </div>
              <div class="flex items-center gap-3">
                <span class="w-14 shrink-0 font-mono text-[10px] uppercase tracking-widest text-zinc-500">Tone</span>
                <USlider v-model="s.freq" :min="400" :max="1000" :step="10" size="sm" class="flex-1" />
                <span class="w-16 shrink-0 text-right font-mono text-xs text-emerald-400">{{ s.freq }} Hz</span>
              </div>
              <div class="flex items-center gap-3">
                <span class="w-14 shrink-0 font-mono text-[10px] uppercase tracking-widest text-zinc-500">Vol</span>
                <USlider v-model="s.volume" :min="0.05" :max="1" :step="0.05" size="sm" class="flex-1" />
                <span class="w-16 shrink-0 text-right font-mono text-xs text-emerald-400">{{ Math.round(s.volume * 100) }}%</span>
              </div>

              <!-- Simulated band conditions (receive playback only) -->
              <div class="border-t border-zinc-800 pt-3">
                <div class="mb-2 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                  Band conditions — train through the noise
                </div>
                <div class="space-y-3">
                  <div class="flex items-center gap-3">
                    <span class="w-14 shrink-0 font-mono text-[10px] uppercase tracking-widest text-zinc-500" title="Atmospheric static">QRN</span>
                    <USlider v-model="s.qrnLevel" :min="0" :max="1" :step="0.05" size="sm" class="flex-1" />
                    <span class="w-16 shrink-0 text-right font-mono text-xs" :class="s.qrnLevel > 0 ? 'text-amber-400' : 'text-zinc-500'">
                      {{ s.qrnLevel > 0 ? Math.round(s.qrnLevel * 100) + '%' : 'OFF' }}
                    </span>
                  </div>
                  <div class="flex items-center gap-3">
                    <span class="w-14 shrink-0 font-mono text-[10px] uppercase tracking-widest text-zinc-500" title="Signal fading">QSB</span>
                    <USlider v-model="s.qsbDepth" :min="0" :max="0.9" :step="0.05" size="sm" class="flex-1" />
                    <span class="w-16 shrink-0 text-right font-mono text-xs" :class="s.qsbDepth > 0 ? 'text-amber-400' : 'text-zinc-500'">
                      {{ s.qsbDepth > 0 ? Math.round(s.qsbDepth * 100) + '%' : 'OFF' }}
                    </span>
                  </div>
                  <div class="flex items-center gap-3">
                    <span class="w-14 shrink-0 font-mono text-[10px] uppercase tracking-widest text-zinc-500" title="Interfering station">QRM</span>
                    <button
                      class="rounded border px-3 py-1 font-mono text-[11px] uppercase tracking-wider transition"
                      :class="s.qrm
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300 shadow-[0_0_10px_-2px_theme(colors.amber.500/60%)]'
                        : 'border-zinc-700 bg-zinc-800/60 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'"
                      @click="s.qrm = !s.qrm"
                    >
                      {{ s.qrm ? 'ON — off-freq station' : 'OFF' }}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- INPUT METHOD: how contacts reach the keyer. Selecting one never
                 disables the others — keyboard, on-screen keys and a connected
                 bridge keep working; this picks what the panel and bar show. -->
            <div class="flex flex-col md:w-56">
              <div class="mb-2 font-mono text-[10px] uppercase tracking-widest text-zinc-500">Input method</div>
              <div class="flex flex-col gap-1.5" role="group" aria-label="Input method">
                <button
                  v-for="m in KEYER_INPUTS"
                  :key="m.id"
                  class="rounded border px-3 py-2 text-left transition"
                  :class="softKey(s.inputMethod === m.id)"
                  :aria-pressed="s.inputMethod === m.id"
                  @click="s.inputMethod = m.id"
                >
                  <span class="block font-mono text-xs uppercase tracking-wider">{{ m.label }}</span>
                  <span class="mt-0.5 block text-xs leading-snug text-zinc-400">{{ m.detail }}</span>
                </button>
              </div>

              <component :is="PANELS[s.inputMethod]" class="mt-3" />
            </div>
          </div>
        </div>
      </Transition>

      <!-- Status strip -->
      <!-- The capture surface is a sibling of the toggle, never inside it: a
           button in a button is re-parented by the HTML parser and breaks hydration. -->
      <div
        class="flex flex-wrap items-center gap-x-2 gap-y-2 border border-zinc-700/80 bg-zinc-900/95 shadow-2xl shadow-black/60 backdrop-blur transition hover:bg-zinc-900"
        :class="[
          open ? 'border-t-0 rounded-b-none' : 'rounded-t-xl',
          lakeyInBar ? 'px-3 py-2' : ''
        ]"
      >
      <button
        class="flex min-w-0 grow items-center gap-2"
        :class="lakeyInBar ? '' : 'px-3 py-2'"
        :aria-expanded="open"
        title="Keyer configuration"
        @click="open = !open"
      >
        <UIcon
          :name="open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'"
          class="size-4 shrink-0 text-zinc-500"
        />
        <span class="mr-1 hidden font-mono text-[10px] uppercase tracking-widest text-zinc-500 sm:inline">Keyer</span>

        <span class="rounded-sm border border-emerald-500/50 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-emerald-300">
          {{ KEY_TYPE_LABELS[s.keyType] }}
        </span>
        <span
          v-if="s.paddleReverse && usesPaddles"
          class="rounded-sm border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-amber-300"
        >
          Rev
        </span>
        <span class="rounded-sm border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-zinc-300">
          {{ s.sendWpm }} wpm
        </span>
        <span class="hidden rounded-sm border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-zinc-300 sm:inline">
          {{ s.freq }} Hz
        </span>
        <span
          v-for="cond in ([['QRN', s.qrnLevel > 0], ['QSB', s.qsbDepth > 0], ['QRM', s.qrm]] as const).filter(c => c[1])"
          :key="cond[0]"
          class="rounded-sm border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-amber-300"
        >
          {{ cond[0] }}
        </span>
        <span
          v-for="i in inputPills"
          :key="i.id"
          class="rounded-sm border px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider"
          :class="i.linked
            ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
            : i.linked === false
              ? 'border-zinc-800 bg-zinc-900 text-zinc-500'
              : 'border-zinc-700 bg-zinc-800/80 text-zinc-300'"
        >
          {{ i.pill }}{{ i.linked === undefined ? '' : i.linked ? ' ●' : ' ○' }}
        </span>

        <span
          v-if="rx.listening.value"
          class="rounded-sm border border-sky-500/50 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-sky-300"
          :title="rx.source.value === 'mic' ? 'Stream decoder listening — keyer sidetone muted' : 'Stream decoder running'"
        >
          RX {{ rx.source.value === 'mic' ? '● mute' : '●' }}
        </span>

        <!-- beside a Lakey surface TX keeps its place while unlit: appearing would
             shift the surface out from under the cursor mid-closure -->
        <span
          v-if="keyer.keyed.value || lakeyInBar"
          :class="{ invisible: !keyer.keyed.value }"
          class="ml-auto rounded-sm border border-rose-500/60 bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-rose-300"
        >
          TX
        </span>
      </button>
      <LakeyCapture
        v-if="lakeyInBar"
        variant="bar"
        class="grow-[2] basis-full sm:basis-64"
      />
      </div>
    </div>
  </div>
</template>
