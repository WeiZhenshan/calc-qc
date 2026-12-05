<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';

const props = defineProps({
    label: { type: String, required: true },
    prefix: String,
    options: { type: Array, required: true },
    placeholder: { type: String, default: '' },
    disabled: Boolean,
    disabledHint: String,
    alignStart: Boolean,
});
const selected = defineModel({ type: String, required: true });

const menuId = useId();
const root = ref(null);
const trigger = ref(null);
const menu = ref(null);
const open = ref(false);
const canOpen = computed(() => !props.disabled && props.options.length > 0);
const currentLabel = computed(() => props.options.find(option => option.value === selected.value)?.label ?? props.placeholder);

watch(canOpen, enabled => { if (!enabled) closeMenu(); });
onMounted(() => document.addEventListener('pointerdown', closeOutside, true));
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeOutside, true));

function closeOutside(event) {
    if (open.value && !root.value.contains(event.target)) closeMenu();
}

function closeOnBlur(event) {
    if (open.value && !root.value.contains(event.relatedTarget)) closeMenu();
}

function closeMenu(restoreFocus = false) {
    open.value = false;
    if (restoreFocus) trigger.value?.focus();
}

async function openMenu(index = props.options.findIndex(option => option.value === selected.value)) {
    if (!canOpen.value) return;
    open.value = true;
    await nextTick();
    menu.value?.children[Math.max(0, index)]?.focus();
}

function toggleMenu() {
    if (open.value) closeMenu();
    else void openMenu();
}

function onTriggerKey(event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    void openMenu(event.key === 'ArrowDown' ? 0 : props.options.length - 1);
}

function onMenuKey(event) {
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
        return;
    }
    if (event.key === 'Tab') {
        closeMenu(true);
        return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(menu.value.children);
    const index = items.indexOf(document.activeElement);
    const next = {
        Home: 0, End: items.length - 1,
        ArrowUp: (index - 1 + items.length) % items.length,
        ArrowDown: (index + 1) % items.length,
    }[event.key];
    items[next]?.focus();
}

function pick(value) {
    selected.value = value;
    closeMenu(true);
}
</script>

<template>
    <div ref="root" class="assistant-picker" @focusout="closeOnBlur">
        <button ref="trigger" type="button" class="picker-trigger" :disabled="!canOpen"
            :aria-label="`${label}：${currentLabel}`" aria-haspopup="menu" :aria-expanded="open"
            :aria-controls="open ? menuId : undefined"
            :title="!canOpen && disabledHint ? disabledHint : currentLabel"
            @click="toggleMenu" @keydown="onTriggerKey">
            <span class="picker-prefix">{{ prefix ?? label }}</span>
            <span class="picker-value">{{ currentLabel }}</span>
            <van-icon :name="open ? 'arrow-up' : 'arrow-down'" aria-hidden="true" />
        </button>
        <div v-if="open" :id="menuId" ref="menu" class="picker-menu" :class="{ 'align-start': alignStart }"
            role="menu" :aria-label="label" @keydown="onMenuKey">
            <button v-for="option in options" :key="option.value" type="button" class="picker-option"
                role="menuitemradio" :aria-checked="option.value === selected" tabindex="-1" @click="pick(option.value)">
                <span>
                    <span class="picker-option-label">{{ option.label }}</span>
                    <span v-if="option.description" class="picker-option-hint">{{ option.description }}</span>
                </span>
                <van-icon v-if="option.value === selected" name="success" aria-hidden="true" />
            </button>
        </div>
    </div>
</template>

<style scoped>
.assistant-picker { position: relative; flex: none; min-width: 0; }
.picker-trigger {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    min-height: 44px;
    padding-inline: 6px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    font-size: 14px;
    white-space: nowrap;
}
.picker-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.picker-trigger:disabled { color: var(--muted); opacity: 1; }
.picker-prefix, .picker-trigger .van-icon { flex: none; color: var(--muted); }
.picker-trigger .van-icon { font-size: 11px; }
.picker-trigger:not(:disabled):hover, .picker-trigger[aria-expanded="true"] { background: var(--mint); }
.picker-menu {
    position: absolute;
    z-index: 5;
    inset-inline-end: 0;
    bottom: calc(100% + 6px);
    width: min(232px, calc(100vw - 104px));
    max-height: min(352px, 52dvh);
    overflow: auto;
    overscroll-behavior: contain;
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 4px;
}
.picker-menu.align-start { inset-inline: 0 auto; }
.picker-option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 48px;
    width: 100%;
    padding: 6px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    text-align: start;
    overflow-wrap: anywhere;
}
.picker-option:hover { background: var(--canvas); }
.picker-option[aria-checked="true"] { background: var(--mint); color: var(--forest); }
.picker-option:focus-visible { outline-offset: -2px; }
.picker-option-label { display: block; font-size: 14px; font-weight: 650; }
.picker-option-hint { display: block; margin-top: 1px; color: var(--muted); font-size: 12px; }
.picker-option .van-icon { font-size: 16px; }
@media (max-width: 680px) {
    .picker-prefix { display: none; }
    .picker-trigger { min-width: 44px; gap: 3px; padding-inline: 4px; font-size: 12px; }
}
</style>
