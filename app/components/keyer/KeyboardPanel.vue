<script setup lang="ts">
import ContactTest from './ContactTest.vue'

const keyer = useKeyer()
</script>

<template>
  <div>
    <p class="text-xs leading-snug text-zinc-500">
      <template v-if="keyer.keyType.value === 'straight'">Hold <kbd class="font-mono text-zinc-300">Space</kbd> to key.</template>
      <template v-else>
        <kbd class="font-mono text-zinc-300">[</kbd> and <kbd class="font-mono text-zinc-300">]</kbd>,
        or left and right <kbd class="font-mono text-zinc-300">Ctrl</kbd>, are the two paddle contacts.
      </template>
    </p>
    <ContactTest />
  </div>
</template>
