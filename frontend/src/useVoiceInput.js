import { computed, ref } from 'vue';

const maxDuration = 60000;
const maxBytes = 10 * 1024 * 1024;
const formats = [
    ['audio/webm;codecs=opus', 'webm'],
    ['audio/webm', 'webm'],
    ['audio/mp4', 'mp4'],
    ['audio/ogg;codecs=opus', 'ogg'],
    ['audio/ogg', 'ogg'],
];

function extensionFor(type) {
    return formats.find(([mime]) => mime.split(';')[0] === type.split(';')[0])?.[1];
}

function releaseMicrophone(session) {
    session.stream?.getTracks().forEach(track => track.stop());
}

export function useVoiceInput({ loadAvailability, transcribe, insertText }) {
    const phase = ref('idle');
    const error = ref('');
    const busy = computed(() => phase.value !== 'idle');
    let activeSession;

    function cancelVoice() {
        if (!activeSession) return;
        const session = activeSession;
        activeSession = undefined;
        session.controller.abort();
        clearTimeout(session.timer);
        if (session.recorder?.state === 'recording') session.recorder.stop();
        releaseMicrophone(session);
        phase.value = 'idle';
    }

    function fail(session, message) {
        if (activeSession !== session) return;
        error.value = message;
        cancelVoice();
    }

    async function finishRecording(session, chunks) {
        if (activeSession !== session) return;
        if (phase.value !== 'transcribing') {
            fail(session, '录音已中断，请重新录制');
            return;
        }
        releaseMicrophone(session);
        session.stream = undefined;
        const type = session.recorder.mimeType || chunks[0]?.type || '';
        const extension = extensionFor(type);
        if (!extension) return fail(session, '当前浏览器的录音格式不支持转文字');
        const audio = new Blob(chunks, { type: type.split(';')[0] });
        if (!audio.size) return fail(session, '录音为空，请重新录制');
        if (audio.size > maxBytes) return fail(session, '录音超过 10 MB，请缩短录音');
        try {
            const { text } = await transcribe(audio, 'recording.' + extension, session.controller.signal);
            if (activeSession === session) error.value = insertText(text) ?? '';
        } catch (cause) {
            fail(session, cause.message || '转文字失败，请重试');
        } finally {
            if (activeSession === session) cancelVoice();
        }
    }

    function stopVoice() {
        if (phase.value !== 'recording') return;
        const session = activeSession;
        if (session.recorder.state !== 'recording') {
            return fail(session, '录音已中断，请重新录制');
        }
        clearTimeout(session.timer);
        phase.value = 'transcribing';
        session.recorder.stop();
    }

    async function toggleVoice() {
        if (phase.value === 'recording') return stopVoice();
        if (busy.value) return;
        const session = { controller: new AbortController() };
        activeSession = session;
        phase.value = 'checking';
        error.value = '';
        try {
            const { available } = await loadAvailability(session.controller.signal);
            if (activeSession !== session) return;
            if (!available) return fail(session, '语音转文字服务尚未配置');
            if (!globalThis.isSecureContext) return fail(session, '请通过 HTTPS 或 localhost 使用麦克风');
            if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) {
                return fail(session, '当前浏览器不支持录音，请换一个浏览器');
            }
            const mimeType = formats.find(([type]) => MediaRecorder.isTypeSupported(type))?.[0];
            if (!mimeType) return fail(session, '当前浏览器的录音格式不支持转文字');
            session.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (activeSession !== session) {
                releaseMicrophone(session);
                return;
            }
            const recorder = new MediaRecorder(session.stream, { mimeType });
            session.recorder = recorder;
            const chunks = [];
            recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
            recorder.onstop = () => { void finishRecording(session, chunks); };
            recorder.onerror = () => fail(session, '录音失败，请重新录制');
            recorder.start();
            phase.value = 'recording';
            session.timer = setTimeout(stopVoice, maxDuration);
        } catch (cause) {
            const message = {
                NotAllowedError: '未获得麦克风权限，请在浏览器设置中允许访问',
                NotFoundError: '未找到麦克风',
                NotReadableError: '麦克风暂不可用，请检查设备或关闭占用麦克风的应用',
            }[cause.name] ?? cause.message;
            fail(session, message || '无法开始录音，请重试');
        }
    }

    return { phase, busy, error, toggleVoice, cancelVoice };
}
