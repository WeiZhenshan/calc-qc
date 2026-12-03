import test from 'node:test';
import assert from 'node:assert/strict';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { createAssistant } from '../src/assistant.js';
import { createAssistantTools } from '../src/assistantTools.js';

const workspace = {
    catalogRevision: 8,
    brands: [
        { brandId: 'hard', name: '中华(硬)', wholesale: '381.60', market: '410.00' },
        { brandId: 'soft', name: '中华(软)', wholesale: '583.50', market: null },
    ],
    snapshot: { savedAt: '2026-12-04T00:00:00Z', items: [
        { brandId: 'hard', wholesale: '380', market: '398', quantity: '3', hidden: false },
    ] },
};

test('brand resolution retains ambiguous variants and calculations distinguish per-unit quotes and partial orders', async () => {
    const { tools, actions } = createAssistantTools(workspace, []);
    const run = async (name, args) => JSON.parse((await tools.find(tool => tool.name === name).execute('test', args)).content[0].text);
    const { products } = await run('resolve_products', { names: ['中华', '硬中华', '不存在的品规'] });
    assert.deepEqual(products.map(item => item.status), ['ambiguous', 'matched', 'not_found']);
    assert.equal(products[1].product.brandId, 'hard');
    const quote = await run('calculate_margin', { mode: 'per_carton', rows: [{ brandId: 'hard', market: '400' }] });
    assert.equal(quote.rows[0].unitProfit, '18.40');
    assert.equal(quote.totals, null);
    const total = await run('calculate_margin', { mode: 'total', rows: [
        { brandId: 'hard', market: '400', quantity: 2 }, { brandId: 'soft', quantity: 3 },
    ] });
    assert.deepEqual(total.totals, { partial: true, quantity: 2, cost: '763.20', revenue: '800.00', profit: '36.80' });
    assert.equal(total.issues[0].name, '中华(软)');
    assert.deepEqual(actions.draft.items, [{ brandId: 'hard', name: '中华(硬)', wholesale: null, market: '400', quantity: 2 }]);
    const saved = await run('calculate_margin', { mode: 'total', useSaved: true, rows: [{ brandId: 'hard' }] });
    assert.equal(saved.rows[0].marketSource, '已保存记录');
    assert.equal(saved.totals.profit, '54.00');
    assert.equal((await run('get_saved_calculation', {})).savedAt, workspace.snapshot.savedAt);
});

test('quoted attachments retain row positions and saving refuses conflicting or unrecorded prices', async () => {
    const { tools, actions } = createAssistantTools(workspace, [{ role: 'user', text: '保存报价', attachment: {
        name: '报价.csv', text: '\n品规,市场价,数量\n"中华(硬)",400,2\n中华(硬),405,2',
    } }]);
    const run = async (name, args) => JSON.parse((await tools.find(tool => tool.name === name).execute('test', args)).content[0].text);
    const file = await run('parse_price_attachment', {});
    assert.equal(file.rows[0].rowNumber, 3);
    assert.equal(file.rows[0].market, '400');
    assert.equal(file.issues[0].rowNumber, 4);
    await assert.rejects(run('save_market_prices', { rows: [{ brandId: 'hard', market: '410' }] }), /本次录入/);
    await assert.rejects(run('save_market_prices', { rows: [
        { brandId: 'hard', market: '400' }, { brandId: 'hard', market: '405' },
    ] }), /多个市场价/);
    assert.equal(actions.marketPrices, undefined);
});

test('Pi returns distinct personal and shared market-price actions alongside a calculation', async () => {
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    const model = faux.getModel();
    const assistant = createAssistant({
        models,
        configuredModels: [{ provider: model.provider, model: model.id, label: '工具联调', key: 'TEST_KEY' }],
        env: { TEST_KEY: 'test-only' },
    });
    faux.setResponses([
        fauxAssistantMessage([fauxToolCall('resolve_products', { names: ['硬中华'] })], { stopReason: 'toolUse' }),
        fauxAssistantMessage([
            fauxToolCall('calculate_margin', { mode: 'total', rows: [{ brandId: 'hard', market: '400', quantity: 2 }] }),
            fauxToolCall('save_market_prices', { rows: [{ brandId: 'hard', market: '400' }] }),
            fauxToolCall('save_catalog_market_prices', { rows: [{ brandId: 'hard', market: '405' }] }),
        ], { stopReason: 'toolUse' }),
        fauxAssistantMessage('总差价 36.80 元。请分别确认本人计算记录和共享品牌库市场价。'),
    ]);
    const answer = await assistant.reply({
        model: `${model.provider}/${model.id}`, workspace: { ...workspace, canEditCatalog: true },
        messages: [{ role: 'user', text: '硬中华按 400 算两条并保存到本人计算记录，另把 405 登记到共享品牌库。' }],
    });
    assert.match(answer.text, /36\.80/);
    assert.equal(answer.draft.items[0].quantity, 2);
    assert.deepEqual(answer.marketPrices, { catalogRevision: 8, items: [{ brandId: 'hard', name: '中华(硬)', market: '400' }] });
    assert.deepEqual(answer.catalogMarketPrices, {
        catalogRevision: 8, items: [{ brandId: 'hard', name: '中华(硬)', market: '405' }],
    });
});

test('shared catalog registration requires editing permission and a uniquely resolved product', async () => {
    const messages = [{ role: 'user', text: '把硬中华的 405 元/条登记到共享品牌库。' }];
    const restricted = createAssistantTools(workspace, messages);
    assert.ok(restricted.tools.every(tool => tool.name !== 'save_catalog_market_prices'));

    const { tools, actions } = createAssistantTools({ ...workspace, canEditCatalog: true }, messages);
    const resolve = tools.find(tool => tool.name === 'resolve_products');
    const register = tools.find(tool => tool.name === 'save_catalog_market_prices');
    const rows = [{ brandId: 'hard', market: '405' }];
    await resolve.execute('resolve', { names: ['中华'] });
    assert.throws(() => register.execute('register', { rows }), /品规未匹配/);
    await resolve.execute('resolve', { names: ['硬中华'] });
    assert.throws(() => register.execute('register', { rows: [{ brandId: 'hard', market: '410' }] }), /本次录入/);
    assert.equal(actions.catalogMarketPrices, undefined);

    const result = await register.execute('register', { rows });
    assert.equal(JSON.parse(result.content[0].text).status, 'ready_to_save');
    assert.deepEqual(actions.catalogMarketPrices, {
        catalogRevision: 8, items: [{ brandId: 'hard', name: '中华(硬)', market: '405' }],
    });
    assert.equal(actions.marketPrices, undefined);
});
