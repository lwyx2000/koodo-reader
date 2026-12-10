<script setup>
import { confirmState, resolveConfirm } from '../ui/confirm'
</script>

<template>
  <transition name="dlg">
    <div v-if="confirmState" class="dlg-mask" @click.self="resolveConfirm(false)">
      <div class="dlg-card" role="alertdialog" aria-modal="true">
        <div class="dlg-mark" :class="{ danger: confirmState.danger }">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3 2.5 20h19L12 3Z" />
            <path d="M12 9v5M12 17.5h.01" />
          </svg>
        </div>
        <h2 class="dlg-title">{{ confirmState.title }}</h2>
        <p class="dlg-msg">{{ confirmState.message }}</p>
        <div class="dlg-actions">
          <button v-if="confirmState.cancelText" class="btn" @click="resolveConfirm(false)">
            {{ confirmState.cancelText }}
          </button>
          <button
            class="btn"
            :class="confirmState.danger ? 'danger' : 'primary'"
            @click="resolveConfirm(true)"
          >
            {{ confirmState.okText }}
          </button>
        </div>
      </div>
    </div>
  </transition>
</template>
