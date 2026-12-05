import assert from 'node:assert/strict';
import test from 'node:test';
import { useVoiceInput } from '../src/useVoiceInput.js';

function useBrowser(t, getUserMedia) {
    class Recorder {
        static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }
        constructor(_stream, { mimeType }) {
            this.mimeType = mimeType;
            this.state = 'inactive';
        }
        start() { this.state = 'recording'; }
        stop() {
            this.state = 'inactive';
            this.ondataavailable({ data: new Blob(['sample'], { type: this.mimeType }) });
            this.onstop();
        }
    }
    for (const [key, value] of Object.entries({
        isSecureContext: true, navigator: { mediaDevices: { getUserMedia } }, MediaRecorder: Recorder,
    })) {
        const original = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { configurable: true, value });
        t.after(() => {
            if (original) Object.defineProperty(globalThis, key, original);
            else delete globalThis[key];
        });
    }
}

test('a missing speech key does not request microphone access', async t => {
    useBrowser(t, () => assert.fail('unexpected microphone request'));
    const voice = useVoiceInput({ loadAvailability: async () => ({ available: false }) });
    await voice.toggleVoice();
    assert.equal(voice.phase.value, 'idle');
    assert.match(voice.error.value, /尚未配置/);
});

test('start and stop release the microphone and insert the transcription once', async t => {
    const track = { stop: t.mock.fn() };
    useBrowser(t, async () => ({ getTracks: () => [track] }));
    const insertText = t.mock.fn();
    const voice = useVoiceInput({
        loadAvailability: async () => ({ available: true }),
        async transcribe(audio, filename) {
            assert.equal(audio.type, 'audio/webm');
            assert.equal(filename, 'recording.webm');
            assert.equal(track.stop.mock.callCount(), 1);
            return { text: '核对中华的市场价' };
        },
        insertText,
    });
    await voice.toggleVoice();
    assert.equal(voice.phase.value, 'recording');
    await voice.toggleVoice();
    assert.equal(voice.phase.value, 'idle');
    assert.deepEqual(insertText.mock.calls.map(call => call.arguments), [['核对中华的市场价']]);
    assert.equal(track.stop.mock.callCount(), 1);
});

test('cancelling while the permission prompt is open releases a late microphone stream', async t => {
    const track = { stop: t.mock.fn() };
    let allowMicrophone;
    const permission = new Promise(resolve => { allowMicrophone = resolve; });
    useBrowser(t, () => permission);
    const voice = useVoiceInput({ loadAvailability: async () => ({ available: true }) });
    const recording = voice.toggleVoice();
    await Promise.resolve();
    voice.cancelVoice();
    allowMicrophone({ getTracks: () => [track] });
    await recording;
    assert.equal(voice.phase.value, 'idle');
    assert.equal(track.stop.mock.callCount(), 1);
});
