import test from 'node:test';
import assert from 'node:assert/strict';
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { createAssistant } from '../src/assistant.js';

test('Pi replies using the selected model, prior dialogue, and attachment text', async () => {
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    const model = faux.getModel();
    const id = `${model.provider}/${model.id}`;
    const assistant = createAssistant({
        models,
        configuredModels: [{ provider: model.provider, model: model.id, label: '测试模型', key: 'TEST_KEY' }],
        env: { TEST_KEY: 'test-only' },
    });
    faux.setResponses([(context, options, _state, calledModel) => {
        assert.equal(calledModel.id, model.id);
        assert.equal(options.maxTokens, 1600);
        assert.deepEqual(context.messages.map(message => message.role), ['system', 'user', 'assistant', 'user']);
        assert.match(context.messages[0].content, /单项总差价/);
        assert.equal(context.messages[2].content[0].text, '请给出数量。');
        assert.match(context.messages[3].content, /报价\.csv/u);
        assert.match(context.messages[3].content, /400/u);
        return fauxAssistantMessage('总差价是 38 元。');
    }]);

    assert.deepEqual(assistant.listModels(), [{ id, label: '测试模型', available: true, thinkingLevels: ['off'] }]);
    const messages = [
        { role: 'user', text: '我想算中华。' },
        { role: 'assistant', text: '请给出数量。' },
        { role: 'user', text: '算两条', attachment: { name: '报价.csv', text: '中华,381,400' } },
    ];
    assert.deepEqual(await assistant.reply({ model: id, messages }), { text: '总差价是 38 元。' });
    await assert.rejects(assistant.reply({ model: id, messages: [{ role: 'system', text: 'bad role' }] }), { status: 400 });
    await assert.rejects(assistant.reply({ model: id, messages, thinkingLevel: 'high' }), { status: 400 });
});

test('a supported thinking level is passed to Pi with a reasoning token budget', async () => {
    const faux = fauxProvider({ models: [{ id: 'reasoning-model', reasoning: true }] });
    const models = createModels();
    models.setProvider(faux.provider);
    const model = faux.getModel();
    const assistant = createAssistant({
        models,
        configuredModels: [{ provider: model.provider, model: model.id, label: '推理模型', key: 'TEST_KEY' }],
        env: { TEST_KEY: 'test-only' },
    });
    const selected = assistant.listModels()[0];
    assert.ok(selected.thinkingLevels.includes('high'));
    faux.setResponses([(_context, options) => {
        assert.equal(options.reasoning, 'high');
        assert.equal(options.maxTokens, 8192);
        return fauxAssistantMessage('已完成多步计算。');
    }]);
    assert.deepEqual(await assistant.reply({
        model: selected.id, thinkingLevel: 'high', messages: [{ role: 'user', text: '请核对差价。' }],
    }), { text: '已完成多步计算。' });
});

test('only DeepSeek is listed and it needs a key to receive chat requests', async () => {
    const assistant = createAssistant({ env: {} });
    assert.deepEqual(assistant.listModels(), [{
        id: 'deepseek/deepseek-flash', label: 'DeepSeek V4.1 Flash', available: false,
        thinkingLevels: ['off', 'low', 'high', 'max'],
    }]);
    await assert.rejects(assistant.reply({ model: 'deepseek/deepseek-flash' }), { status: 503 });
    await assert.rejects(assistant.reply({ model: 'openai/gpt-5.4-mini' }), { status: 400 });
});
