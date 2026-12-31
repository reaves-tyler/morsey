<script setup lang="ts">
import ContactTest from './ContactTest.vue'

const keyer = useKeyer()
const error = ref('')

async function toggle() {
  error.value = ''
  if (keyer.serialConnected.value) keyer.disconnectSerial()
  else error.value = await keyer.connectSerial() ?? ''
}
</script>

<template>
  <div>
    <button
      class="w-full rounded border px-4 py-2 font-mono text-xs uppercase tracking-wider transition"
      :class="keyer.serialConnected.value
        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300 shadow-[0_0_10px_-2px_theme(colors.emerald.500/60%)]'
        : 'border-zinc-700 bg-zinc-800/60 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200'"
      @click="toggle"
    >
      {{ keyer.serialConnected.value ? 'Connected ●' : 'Connect' }}
    </button>
    <p v-if="error" class="mt-2 text-xs leading-snug text-rose-400">{{ error }}</p>
    <p v-else class="mt-2 text-xs leading-snug text-zinc-500">
      Pick the Pico's serial port when the browser asks. Chrome and Edge only.
    </p>
    <ContactTest />
    <p v-if="keyer.serialConnected.value" class="mt-2 font-mono text-[11px] text-zinc-500">
      <span :class="keyer.bridgeReady.value ? 'text-emerald-400' : 'text-zinc-500'">
        {{ keyer.bridgeReady.value ? 'BRIDGE READY' : 'awaiting bridge…' }}
      </span>
      · {{ keyer.bridgeEvents.value }} events
    </p>
  </div>
</template>
