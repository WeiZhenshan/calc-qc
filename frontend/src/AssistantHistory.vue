<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { api } from './api.js';
import WorkSheet from './WorkSheet.vue';

const props = defineProps({ userId: Number, currentId: String, offline: Boolean });
const emit = defineEmits(['select', 'delete']);
const open = defineModel({ type: Boolean });

const conversations = ref([]);
const busy = ref('');
const error = ref('');
const hasMore = ref(false);
const list = ref(null);
const mutating = computed(() => busy.value === 'open' || busy.value === 'delete');
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
let nextPage = 0;
let request;

async function run(action, task) {
    if (busy.value || props.offline) return;
    const controller = new AbortController();
    request = controller;
    busy.value = action;
    error.value = '';
    try {
        await task(controller.signal);
    } catch (cause) {
        if (!controller.signal.aborted) error.value = cause.message;
    } finally {
        if (request === controller) {
            request = undefined;
            busy.value = '';
        }
    }
}

async function load(signal) {
    const result = await api.assistantHistory(props.userId, nextPage, signal);
    if (signal.aborted) return;
    const seen = new Set(conversations.value.map(row => row.id));
    conversations.value.push(...result.conversations.filter(row => !seen.has(row.id)));
    hasMore.value = result.hasMore;
    nextPage++;
}

watch(() => [open.value, props.offline], ([visible, offline]) => {
    request?.abort();
    request = undefined;
    busy.value = '';
    conversations.value = [];
    hasMore.value = false;
    error.value = '';
    nextPage = 0;
    if (visible && !offline) void run('list', load);
});
onBeforeUnmount(() => request?.abort());

function select(id) {
    return run('open', async signal => {
        const conversation = await api.assistantConversation(props.userId, id, signal);
        if (signal.aborted) return;
        emit('select', conversation);
        open.value = false;
    });
}

async function remove(conversation) {
    if (!window.confirm(`删除「${conversation.title}」？删除后无法恢复。`)) return;
    await run('delete', async signal => {
        await api.deleteAssistantConversation(props.userId, conversation.id, signal);
        if (signal.aborted) return;
        conversations.value = conversations.value.filter(row => row.id !== conversation.id);
        emit('delete', conversation.id);
        if (hasMore.value) {
            conversations.value = [];
            hasMore.value = false;
            nextPage = 0;
            await load(signal);
        }
    });
    await nextTick();
    const first = list.value?.querySelector('button');
    (first ?? list.value)?.focus();
}
</script>

<template>
    <WorkSheet v-model="open" title="历史对话" :busy="mutating">
        <p v-if="offline" class="history-status" role="status">连接服务器后可查看历史对话。</p>
        <template v-else>
            <p v-if="error" class="history-error" role="alert">{{ error }}</p>
            <div ref="list" tabindex="-1" :aria-busy="Boolean(busy)">
                <ul v-if="conversations.length" class="history-list">
                    <li v-for="conversation in conversations" :key="conversation.id" class="history-row">
                        <button type="button" class="history-entry" :aria-current="conversation.id === currentId ? 'true' : undefined"
                            :disabled="Boolean(busy)" @click="select(conversation.id)">
                            <span class="history-title">{{ conversation.title }}</span>
                            <time :datetime="conversation.updatedAt">{{ dateFormat.format(new Date(conversation.updatedAt)) }}</time>
                        </button>
                        <button type="button" class="remove" :aria-label="`删除对话：${conversation.title}`" title="删除对话"
                            :disabled="Boolean(busy)" @click="remove(conversation)">
                            <van-icon name="delete-o" aria-hidden="true" />
                        </button>
                    </li>
                </ul>
                <p v-else-if="!busy && !error" class="history-status">还没有历史对话</p>
            </div>
            <p v-if="busy" class="history-status" role="status">
                {{ busy === 'delete' ? '正在删除…' : busy === 'open' ? '正在打开对话…' : '正在加载历史对话…' }}
            </p>
            <button v-else-if="hasMore || (error && !conversations.length)" type="button" class="text-button history-more"
                @click="run('list', load)">{{ error && !conversations.length ? '重新加载' : '加载更多' }}</button>
        </template>
    </WorkSheet>
</template>

<style scoped>
.history-list {
    list-style: none;
    margin: 0;
    padding: 0;
}
.history-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-block: 4px;
    border-top: 1px solid var(--line);
}
.history-entry {
    display: grid;
    flex: 1;
    gap: 4px;
    min-width: 0;
    min-height: 54px;
    padding: 7px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    text-align: start;
}
.history-entry:hover:not(:disabled), .history-entry[aria-current=true] {
    background: var(--mint);
}
.history-title {
    overflow-wrap: anywhere;
    font-size: 16px;
    font-weight: 600;
    line-height: 1.4;
}
.history-entry time, .history-status, .history-error {
    color: var(--muted);
    font-size: 14px;
    line-height: 1.5;
}
.history-status, .history-error {
    padding: 10px;
}
.history-error {
    color: var(--loss);
}
.history-more {
    display: block;
    margin: 6px auto 0;
}
</style>
