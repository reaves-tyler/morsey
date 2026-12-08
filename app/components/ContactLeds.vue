<script setup lang="ts">
/**
 * Raw TIP / RING contact LEDs. No keyer logic: they follow the contact mux,
 * so every input source (keyboard, on-screen keys, Lakey, USB bridge) lights
 * them — a wiring-day sanity check.
 */
const keyer = useKeyer()
</script>

<template>
  <div class="flex items-center gap-4">
    <span class="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider" :class="keyer.tipActive.value ? 'text-emerald-300' : 'text-zinc-500'">
      <span class="size-2.5 rounded-full transition" :class="keyer.tipActive.value ? 'bg-emerald-400 shadow-[0_0_8px_theme(colors.emerald.400)]' : 'bg-zinc-700'" />
      Tip
    </span>
    <span class="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider" :class="keyer.ringActive.value ? 'text-emerald-300' : 'text-zinc-500'">
      <span class="size-2.5 rounded-full transition" :class="keyer.ringActive.value ? 'bg-emerald-400 shadow-[0_0_8px_theme(colors.emerald.400)]' : 'bg-zinc-700'" />
      Ring
    </span>
  </div>
</template>
