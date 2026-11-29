<script setup>
import { onMounted, onUnmounted, ref } from 'vue';

const props = defineProps({ heading: Object });
const show = ref(false);

function updateVisibility() {
    show.value = window.scrollY >= 120;
}

function goToTop() {
    props.heading?.focus({ preventScroll: true });
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
}

onMounted(() => {
    updateVisibility();
    window.addEventListener('scroll', updateVisibility, { passive: true });
});
onUnmounted(() => window.removeEventListener('scroll', updateVisibility));
</script>

<template>
    <button v-if="show" type="button" class="back-to-top" aria-label="回到顶部" title="回到顶部" @click="goToTop">
        <van-icon name="back-top" aria-hidden="true" />
    </button>
</template>
