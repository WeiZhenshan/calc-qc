<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from './api.js';
import { completeBrand, messageLimit, readAssistantFile } from './assistantInput.js';
import { newId } from './ids.js';
import { useVoiceInput } from './useVoiceInput.js';
import BotIcon from './BotIcon.vue';
import AssistantHistory from './AssistantHistory.vue';
import AssistantPicker from './AssistantPicker.vue';

const thinkingDescriptions = {
    off: ['关闭', '直接回答'],
    minimal: ['极低', '适合简单问题'],
    low: ['低', '速度优先'],
    medium: ['中', '平衡速度与分析'],
    high: ['高', '适合多步计算'],
    xhigh: ['很高', '适合复杂分析'],
    max: ['最高', '模型支持的最高强度'],
};

const props = defineProps({
    active: Boolean, brands: { type: Array, required: true },
    userId: { type: Number, required: true }, offline: Boolean, busy: Boolean, canEditCatalog: Boolean,
    applyDraft: { type: Function, required: true }, saveMarketPrices: { type: Function, required: true },
});
const models = ref([]);
const modelId = ref('');
const thinkingByModel = ref({});
const loadingModels = ref(false);
const modelError = ref('');
const conversationId = ref(null);
const revision = ref(0);
const historyOpen = ref(false);
const messages = ref([]);
const message = ref('');
const attachment = ref(null);
const reading = ref(false);
const sending = ref(false);
const pendingTurn = ref(null);
const error = ref('');
const field = ref(null);
const brandOptions = ref(null);
const fileInput = ref(null);
const log = ref(null);
const caret = ref(0);
const showSuggestions = ref(false);
const activeSuggestion = ref(-1);
let modelRequest;
let chatRequest;
const { phase: voicePhase, busy: voiceBusy, error: voiceError, toggleVoice, cancelVoice } = useVoiceInput({
    loadAvailability: api.assistantVoice,
    transcribe(audio, filename, signal) {
        const form = new FormData();
        form.append('audio', audio, filename);
        return api.transcribeAssistantVoice(props.userId, form, signal);
    },
    insertText(text) {
        const separator = message.value && !/\s$/.test(message.value) ? ' ' : '';
        const remaining = messageLimit - message.value.length - separator.length;
        if (remaining <= 0) return '输入框已满，请先删减文字';
        showSuggestions.value = false;
        message.value += separator + text.slice(0, remaining);
        return text.length > remaining ? '输入框已满，已填入部分转写文字' : '';
    },
});
const voiceLabel = computed(() => voicePhase.value === 'recording' ? '停止录音并转文字' : '语音输入');
const voiceStatus = computed(() => ({
    checking: '正在准备麦克风…',
    recording: '正在录音，再点话筒转文字',
    transcribing: '正在转文字…',
})[voicePhase.value]);

const suggestions = computed(() => completeBrand(props.brands, message.value, caret.value));
const choices = computed(() => showSuggestions.value ? suggestions.value.names : []);
const visibleMessages = computed(() => pendingTurn.value ? [...messages.value, pendingTurn.value] : messages.value);
const selected = computed(() => models.value.find(model => model.id === modelId.value));
const modelOptions = computed(() => models.value.map(model => ({
    value: model.id, label: model.label, description: model.available ? '' : '未配置',
})));
const thinkingLevels = computed(() => selected.value?.thinkingLevels ?? ['off']);
const thinkingOptions = computed(() => thinkingLevels.value.map(value => {
    const [label, description] = thinkingDescriptions[value];
    return { value, label, description };
}));
const thinkingLevel = computed({
    get() {
        const saved = thinkingByModel.value[modelId.value];
        return thinkingLevels.value.includes(saved) ? saved : thinkingLevels.value[0];
    },
    set(level) {
        thinkingByModel.value[modelId.value] = level;
    },
});
const canSend = computed(() => !props.offline && selected.value?.available && !sending.value
    && !reading.value && !voiceBusy.value && (message.value.trim() || attachment.value));

async function loadModels() {
    modelRequest?.abort();
    if (props.offline) return;
    const request = new AbortController();
    modelRequest = request;
    loadingModels.value = true;
    modelError.value = '';
    try {
        models.value = await api.assistantModels(request.signal);
        if (!models.value.some(model => model.id === modelId.value)) {
            modelId.value = (models.value.find(model => model.available) ?? models.value[0])?.id ?? '';
        }
    } catch (cause) {
        if (!request.signal.aborted) modelError.value = cause.message;
    } finally {
        if (modelRequest === request) loadingModels.value = false;
    }
}

watch(() => [props.active, props.offline], ([active, offline]) => {
    if (!active || offline) cancelVoice();
    if (!active) {
        historyOpen.value = false;
        showSuggestions.value = false;
    }
    if (active && !offline) void loadModels();
}, { immediate: true });
onMounted(() => document.addEventListener('pointerdown', dismissSuggestions, true));
onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', dismissSuggestions, true);
    modelRequest?.abort();
    chatRequest?.abort();
    cancelVoice();
});

function trackCaret(event) {
    caret.value = event.target.selectionStart;
    activeSuggestion.value = -1;
    showSuggestions.value = true;
}

function dismissSuggestions(event) {
    if (showSuggestions.value && event.target !== field.value && !brandOptions.value?.contains(event.target)) {
        showSuggestions.value = false;
    }
}

async function pickBrand(name) {
    const before = message.value.slice(0, suggestions.value.start);
    const after = message.value.slice(caret.value);
    const insertion = before + name + (after ? '' : ' ');
    if (insertion.length + after.length > messageLimit) return;
    const input = field.value;
    input.focus({ preventScroll: true });
    message.value = insertion + after;
    caret.value = insertion.length;
    activeSuggestion.value = -1;
    showSuggestions.value = false;
    await nextTick();
    input.setSelectionRange(insertion.length, insertion.length);
}

function onKey(event) {
    if (event.isComposing || event.keyCode === 229) return;
    const { key } = event;
    if (key === 'Escape' || key === 'Tab') {
        showSuggestions.value = false;
    } else if (choices.value.length && ['ArrowDown', 'ArrowUp'].includes(key)) {
        event.preventDefault();
        const index = activeSuggestion.value;
        const length = choices.value.length;
        activeSuggestion.value = key === 'ArrowDown' ? (index + 1) % length
            : (index < 0 ? length - 1 : (index - 1 + length) % length);
        nextTick(() => document.getElementById('assistant-brand-' + activeSuggestion.value)?.scrollIntoView({ block: 'nearest' }));
    } else if (key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        const choice = choices.value[activeSuggestion.value];
        if (choice) void pickBrand(choice);
        else void send();
    }
}

async function attach(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    reading.value = true;
    error.value = '';
    try {
        attachment.value = await readAssistantFile(file);
    } catch (cause) {
        error.value = cause.message;
    } finally {
        reading.value = false;
    }
}

async function scrollToLatest() {
    await nextTick();
    if (props.active && log.value) log.value.scrollTop = log.value.scrollHeight;
}

async function send() {
    if (!canSend.value) return;
    const turn = {
        role: 'user', text: message.value.trim(), attachment: attachment.value,
    };
    const model = modelId.value;
    const level = thinkingLevel.value;
    const request = new AbortController();
    chatRequest = request;
    sending.value = true;
    pendingTurn.value = turn;
    showSuggestions.value = false;
    error.value = '';
    void scrollToLatest();
    try {
        conversationId.value ??= newId();
        const conversation = { id: conversationId.value, revision: revision.value };
        const result = await api.assistantChat(props.userId, { model, thinkingLevel: level, conversation, messages: [turn] }, request.signal);
        revision.value++;
        const priceActions = [
            { target: 'snapshot', patch: result.marketPrices, label: '保存本次市场价', saved: false },
            { target: 'catalog', patch: result.catalogMarketPrices, label: '登记到共享品牌库', saved: false },
        ].filter(action => action.patch);
        messages.value.push(turn, {
            role: 'assistant', text: result.text, attachment: null, draft: result.draft,
            priceActions, actionError: '',
        });
        message.value = '';
        attachment.value = null;
        caret.value = 0;
    } catch (cause) {
        if (!request.signal.aborted) error.value = cause.message;
    } finally {
        pendingTurn.value = null;
        sending.value = false;
        void scrollToLatest();
    }
}

async function applyDraft(entry) {
    entry.actionError = '';
    try {
        await props.applyDraft(entry.draft);
    } catch (cause) {
        entry.actionError = cause.message;
    }
}

async function saveMarkets(entry, action) {
    entry.actionError = '';
    try {
        action.saved = await props.saveMarketPrices(action.patch, action.target);
        if (action.saved) void scrollToLatest();
    } catch (cause) {
        entry.actionError = cause.message;
    }
}

function resetChat() {
    cancelVoice();
    voiceError.value = '';
    conversationId.value = null;
    revision.value = 0;
    messages.value = [];
    message.value = '';
    attachment.value = null;
    caret.value = 0;
    error.value = '';
    showSuggestions.value = false;
}

function openConversation(conversation) {
    const current = conversation.id === conversationId.value;
    if (!current) resetChat();
    if (!current || revision.value !== conversation.revision) messages.value = conversation.messages;
    conversationId.value = conversation.id;
    revision.value = conversation.revision;
    error.value = '';
    void scrollToLatest();
}

function onConversationDeleted(id) {
    if (id === conversationId.value) resetChat();
}
</script>

<template>
    <section v-show="active" id="page-assistant" class="assistant-page" role="tabpanel" aria-labelledby="tab-assistant">
        <header class="page-head">
            <h1>智能助手</h1>
            <div class="actions">
                <button v-if="conversationId" type="button" class="text-button" :disabled="sending || reading || voiceBusy" @click="resetChat">新对话</button>
                <van-button icon="clock-o" class="icon-button" aria-label="历史对话" title="历史对话"
                    aria-haspopup="dialog" :disabled="sending || reading || voiceBusy" @click="historyOpen = true" />
            </div>
        </header>
        <AssistantHistory v-model="historyOpen" :user-id="userId" :current-id="conversationId" :offline="offline"
            @select="openConversation" @delete="onConversationDeleted" />
        <div class="chat">
            <div ref="log" class="chat-log" role="log" aria-label="对话消息" tabindex="0">
                <div v-if="!messages.length && !sending" class="chat-empty">
                    <span class="chat-bot"><BotIcon /></span>
                    <h2>今天想算哪款卷烟的差价？</h2>
                    <p>用 @ 查找品规，也可以附上价格表。</p>
                </div>
                <div v-for="(entry, index) in visibleMessages" :key="index" class="chat-message" :class="'chat-' + entry.role">
                    <span v-if="entry.role === 'assistant'" class="chat-avatar"><BotIcon /></span>
                    <span class="sr-only">{{ entry.role === 'assistant' ? '智能助手' : '你' }}</span>
                    <div class="chat-bubble">
                        <p v-if="entry.text">{{ entry.text }}</p>
                        <p v-if="entry.attachment" class="chat-message-file"><van-icon name="description" /> {{ entry.attachment.name }}</p>
                        <div v-if="entry.draft || entry.priceActions?.length" class="chat-result-actions">
                            <van-button v-if="entry.draft" :disabled="busy || sending" @click="applyDraft(entry)">回填计算器</van-button>
                            <div v-for="action in entry.priceActions" :key="action.target" class="chat-price-action">
                                <ul class="chat-market-prices" :aria-label="action.label">
                                    <li v-for="row in action.patch.items" :key="row.brandId">
                                        <span>{{ row.name }}</span><span>¥{{ row.market }}/条</span>
                                    </li>
                                </ul>
                                <p v-if="action.saved" class="chat-market-saved" role="status">
                                    <van-icon name="success" aria-hidden="true" />
                                    {{ action.target === 'catalog' ? '已登记到共享品牌库' : '已保存到本人计算记录' }}
                                    {{ action.patch.items.length }} 项市场价
                                </p>
                                <van-button v-else-if="action.target === 'snapshot' || canEditCatalog" type="primary"
                                    :disabled="busy || sending" @click="saveMarkets(entry, action)">{{ action.label }}</van-button>
                            </div>
                            <p v-if="entry.actionError" class="chat-error" role="alert">{{ entry.actionError }}</p>
                        </div>
                    </div>
                </div>
                <div v-if="sending" class="chat-message chat-assistant">
                    <span class="chat-avatar"><BotIcon /></span>
                    <p class="chat-bubble">正在等待模型回复…</p>
                </div>
            </div>
            <form class="chat-form" @submit.prevent="send">
                <div v-if="choices.length" id="assistant-brand-list" ref="brandOptions" class="brand-options" role="listbox" aria-label="品牌联想">
                    <button v-for="(name, index) in choices" :id="'assistant-brand-' + index" :key="name"
                        type="button" role="option" tabindex="-1" :aria-selected="index === activeSuggestion" class="brand-option"
                        @click="pickBrand(name)">{{ name }}</button>
                </div>
                <div v-if="offline || modelError || (selected && !selected.available)" class="chat-status" role="status">
                    <span>{{ offline ? '离线时可以编辑消息，发送需要连接服务器。' : modelError || '所选模型尚未配置，请选择已配置的模型。' }}</span>
                    <button v-if="!offline" type="button" class="text-button" :disabled="loadingModels" @click="loadModels">刷新</button>
                </div>
                <p v-if="error" class="chat-error" role="alert">{{ error }}</p>
                <p v-if="voiceError" class="chat-error" role="alert">{{ voiceError }}</p>
                <div v-if="voiceBusy" class="chat-voice-status">
                    <span role="status">{{ voiceStatus }}</span>
                    <button type="button" class="text-button" @click="cancelVoice">取消</button>
                </div>
                <div class="chat-compose">
                    <div v-if="attachment" class="chat-attachment">
                        <van-icon name="description" aria-hidden="true" />
                        <span>{{ attachment.name }}</span>
                        <button type="button" :disabled="sending || reading" aria-label="移除附件" @click="attachment = null">
                            <van-icon name="cross" aria-hidden="true" />
                        </button>
                    </div>
                    <label class="sr-only" for="assistant-prompt">输入消息</label>
                    <textarea id="assistant-prompt" ref="field" v-model="message" rows="2" :maxlength="messageLimit"
                        placeholder="输入消息，或用 @ 查找品规" :readonly="sending"
                        :aria-controls="choices.length ? 'assistant-brand-list' : undefined" aria-autocomplete="list"
                        :aria-activedescendant="choices[activeSuggestion] ? 'assistant-brand-' + activeSuggestion : undefined"
                        @input="trackCaret" @click="trackCaret" @keyup.left="trackCaret" @keyup.right="trackCaret"
                        @focus="trackCaret" @keydown="onKey"></textarea>
                    <div class="chat-actions">
                        <input ref="fileInput" type="file" hidden accept=".xlsx,.csv,.txt" @change="attach">
                        <button type="button" class="chat-file-button" :disabled="reading || sending"
                            :aria-label="reading ? '正在读取文件' : '上传文件'" title="上传文件" @click="fileInput.click()">
                            <van-icon name="plus" aria-hidden="true" />
                        </button>
                        <button type="button" class="chat-file-button chat-voice-button"
                            :disabled="offline || sending || (voiceBusy && voicePhase !== 'recording')"
                            :aria-label="voiceLabel" :title="voiceLabel" :aria-pressed="voicePhase === 'recording'"
                            @click="toggleVoice">
                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
                                stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
                                <rect v-if="voicePhase === 'recording'" x="6.5" y="6.5" width="11" height="11" rx="2"
                                    fill="currentColor" stroke="none" />
                                <template v-else>
                                    <rect x="9" y="2.5" width="6" height="12" rx="3" />
                                    <path d="M5.5 10.5v1a6.5 6.5 0 0 0 13 0v-1M12 18v3.5m-3 0h6" />
                                </template>
                            </svg>
                        </button>
                        <div class="chat-send-actions">
                            <AssistantPicker v-model="modelId" class="chat-model-picker" label="模型"
                                :options="modelOptions" :placeholder="loadingModels ? '正在加载…' : '暂无可选模型'"
                                :disabled="!active || loadingModels || sending" align-start />
                            <AssistantPicker v-model="thinkingLevel" label="思考强度" prefix="思考" :options="thinkingOptions"
                                :disabled="!active || loadingModels || sending || thinkingLevels.length < 2"
                                :disabled-hint="selected && thinkingLevels.length === 1 ? '当前模型仅支持直接回答' : undefined" />
                            <van-button type="primary" native-type="submit" :disabled="!canSend" :loading="sending">发送</van-button>
                        </div>
                    </div>
                </div>
                <p class="chat-hint">支持 XLSX、CSV、TXT上传</p>
            </form>
        </div>
    </section>
</template>

<style scoped>
.assistant-page {
    margin-inline: auto;
    max-width: 780px;
}
.chat {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 390px;
    height: calc(100dvh - 220px - env(safe-area-inset-bottom));
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 14px;
}
.chat-log:focus-visible {
    outline: 2px solid #548776;
    outline-offset: -2px;
}
.chat-status {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 2px 8px;
    margin-bottom: 8px;
    border-radius: 8px;
    background: var(--canvas);
    color: var(--muted);
    font-size: 13px;
    min-height: 40px;
}
.chat-log {
    flex: 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    min-height: 0;
    padding: 20px;
    scrollbar-color: #bdc9bf transparent;
}
.chat-empty {
    display: grid;
    justify-items: center;
    align-content: center;
    min-height: 100%;
    gap: 8px;
    text-align: center;
}
.chat-empty p, .chat-hint { color: var(--muted); font-size: 13px; line-height: 1.45; }
.chat-bot, .chat-avatar {
    display: grid;
    place-items: center;
    flex: none;
    background: var(--mint);
    color: var(--forest);
    border-radius: 9px;
}
.chat-bot { width: 46px; height: 46px; font-size: 26px; margin-bottom: 4px; }
.chat-avatar { width: 30px; height: 30px; font-size: 18px; }
.chat-message { display: flex; gap: 10px; align-items: flex-start; margin-bottom: 14px; }
.chat-message:last-child { margin-bottom: 0; }
.chat-user { justify-content: flex-end; }
.chat-bubble {
    min-width: 0;
    max-width: min(85%, 65ch);
    padding: 10px 14px;
    background: var(--canvas);
    border-radius: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 1.55;
    font-size: 15px;
}
.chat-user .chat-bubble { background: var(--mint); }
.chat-message-file { font-size: 13px; color: var(--muted); }
.chat-message-file:not(:first-child) { margin-top: 8px; }
.chat-result-actions { margin-top: 10px; white-space: normal; }
.chat-market-prices {
    max-height: 150px;
    overflow-y: auto;
    padding: 0;
    margin: 0 0 8px;
    list-style: none;
    font-size: 14px;
}
.chat-market-prices li { display: flex; justify-content: space-between; gap: 10px; padding: 5px 0; border-bottom: 1px solid var(--line); }
.chat-market-prices li span + span { white-space: nowrap; }
.chat-result-actions > * + * { margin-top: 8px; }
.chat-market-saved { margin-top: 6px; color: var(--forest); font-size: 14px; }
.chat-form { position: relative; padding: 10px 16px 12px; background: #fff; border-radius: 0 0 14px 14px; }
.chat-compose { padding: 8px; border: 1px solid var(--line); border-radius: 12px; }
.chat-compose:focus-within { outline: 2px solid #548776; outline-offset: 1px; }
.chat-compose textarea { border: 0; padding: 5px 7px; outline: none; resize: none; }
.chat-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.chat-send-actions { display: flex; align-items: center; gap: 4px; max-width: 100%; margin-inline-start: auto; }
.chat-send-actions > .van-button { flex: none; }
.chat-model-picker { flex-shrink: 1; }
.chat-file-button, .chat-attachment button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    border: 0;
    padding: 0 8px;
    color: var(--forest);
    background: transparent;
    border-radius: 8px;
    font-size: 14px;
}
.chat-file-button { width: 44px; padding: 0; justify-content: center; font-size: 19px; }
.chat-file-button:hover, .chat-attachment button:hover { background: var(--mint); }
.chat-voice-button[aria-pressed="true"] { color: var(--loss); background: var(--canvas); }
.chat-voice-status {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
    padding-inline: 8px;
    border-radius: 8px;
    background: var(--canvas);
    color: var(--muted);
    font-size: 13px;
}
.chat-attachment {
    display: flex;
    align-items: center;
    gap: 6px;
    width: fit-content;
    max-width: 100%;
    padding-left: 8px;
    background: var(--canvas);
    border-radius: 8px;
    font-size: 13px;
}
.chat-attachment span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chat-attachment button { min-width: 44px; justify-content: center; }
.chat-hint { margin-top: 8px; }
.chat-error { color: var(--loss); font-size: 14px; margin: 0 0 8px; }
.brand-options {
    position: absolute;
    z-index: 2;
    bottom: calc(100% - 6px);
    inset-inline: 16px;
    max-height: min(200px, 32dvh);
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: #fff;
    padding: 4px;
}
.brand-option {
    display: block;
    width: 100%;
    min-height: 44px;
    padding: 11px 12px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--ink);
    text-align: start;
    overflow-wrap: anywhere;
}
.brand-option:hover, .brand-option[aria-selected="true"] { background: var(--mint); }
@media (max-width: 680px) {
    .chat { height: calc(100dvh - 188px - env(safe-area-inset-bottom)); }
    .chat-log { padding-inline: 12px; }
    .chat-form { padding-inline: 10px; }
    .chat-actions { flex-wrap: nowrap; gap: 4px; }
    .chat-file-button { flex: none; }
    .chat-send-actions { min-width: 0; }
    .chat-send-actions > .van-button { min-width: 44px; padding-inline: 8px; font-size: 13px; }
    .brand-options { inset-inline: 10px; }
}
</style>
