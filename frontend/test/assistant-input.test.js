import test from 'node:test';
import assert from 'node:assert/strict';
import { completeBrand, readAssistantFile } from '../src/assistantInput.js';

const brands = ['中华（硬）', '小中华', '中华（软）', '利群（新版）'].map(name => ({ name }));

test('brand suggestions replace the part of a phrase before the caret and prefer prefixes', () => {
    const prompt = '请算@中华的差价';
    assert.deepEqual(completeBrand(brands, prompt, 5), {
        start: 2,
        names: ['中华（硬）', '中华（软）', '小中华'],
    });
    assert.deepEqual(completeBrand(brands, '请算＠中华(软', 8), {
        start: 2,
        names: ['中华（软）'],
    });
});

test('brand suggestions require an active @ mention', () => {
    const catalog = [...brands, { name: '品规甲（500）' }];
    for (const prompt of ['中华', '请算中华', '500', '500。', '500元', '@中华，500', '@中华 ']) {
        assert.deepEqual(completeBrand(catalog, prompt, prompt.length), { start: prompt.length, names: [] }, prompt);
    }
    assert.deepEqual(completeBrand(brands, '@', 1), { start: 0, names: brands.map(brand => brand.name) });
});

test('mentions match digits, letters and mixed text, including single characters', () => {
    const numberedBrands = ['红塔山（经典1956）', '黄鹤楼（1916）', '品规甲（500）', '样品（A5）'].map(name => ({ name }));
    const prompt = '批发价500，@红塔山(经典19';
    assert.deepEqual(completeBrand(numberedBrands, prompt, prompt.length), {
        start: prompt.indexOf('@'), names: ['红塔山（经典1956）'],
    });
    assert.deepEqual(completeBrand(numberedBrands, '＠１９１６', 5), { start: 0, names: ['黄鹤楼（1916）'] });
    assert.deepEqual(completeBrand(numberedBrands, '@500', 4), { start: 0, names: ['品规甲（500）'] });
    assert.deepEqual(completeBrand(numberedBrands, '@0', 2), { start: 0, names: ['品规甲（500）'] });
    assert.deepEqual(completeBrand(numberedBrands, '@a', 2), { start: 0, names: ['样品（A5）'] });
});

test('a CSV attachment preserves the text and validates UTF-8 and content length', async () => {
    const text = '品规,市场价\n中华（硬）,400';
    assert.deepEqual(await readAssistantFile(new File([text], '价格.csv')), { name: '价格.csv', text });
    await assert.rejects(readAssistantFile(new File([new Uint8Array([255])], '价格.csv')), /UTF-8/);
    await assert.rejects(readAssistantFile(new File(['1'.repeat(10001)], '价格.txt')), /10,000/);
});
