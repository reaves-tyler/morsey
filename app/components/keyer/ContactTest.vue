<script setup lang="ts">
import ContactLeds from './ContactLeds.vue'
</script>

<!-- Raw LEDs, no keyer logic: every input source lights them, so this doubles
     as a wiring-day sanity check. An input can supply its own test in the slot. -->
<template>
  <div class="mt-3 border-t border-zinc-800 pt-3">
    <div class="mb-2 font-mono text-[10px] uppercase tracking-widest text-zinc-500">Contact test</div>
    <slot><ContactLeds /></slot>
  </div>
</template>
