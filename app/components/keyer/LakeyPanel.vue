<script setup lang="ts">
import ContactTest from './ContactTest.vue'
import LakeyCapture from './LakeyCapture.vue'
</script>

<!-- a mouse-emulating adapter: no connection step -->
<template>
  <div>
    <p class="text-xs leading-snug text-zinc-500">
      Nothing to connect: plug it in, rest the cursor in the box below and key.
      On Send and QSO the whole page listens, except buttons and links.
    </p>
    <ContactTest>
      <LakeyCapture variant="panel" />
    </ContactTest>
  </div>
</template>
