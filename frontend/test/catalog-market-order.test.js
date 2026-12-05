import assert from 'node:assert/strict';
import test from 'node:test';
import { compareCatalogMarketRegistration, withPendingMarketRegistrations } from '../src/brands.js';

test('registered catalog prices sort before unpriced brands by newest known registration', () => {
    const brands = [
        { id: 'unpriced-1' },
        { id: 'legacy-1', market: 100 },
        { id: 'same-second', market: 300, marketRegisteredAt: '2026-12-05T13:00:00Z' },
        { id: 'legacy-2', market: 150, marketRegisteredAt: null },
        { id: 'newest', market: 50, marketRegisteredAt: '2026-12-05T13:00:00.001001Z' },
        { id: 'unpriced-2', market: null },
        { id: 'older', market: 350, marketRegisteredAt: '2026-12-05T13:00:00.001Z' },
        { id: 'same-batch', market: 70, marketRegisteredAt: '2026-12-05T13:00:00.001001Z' },
    ];

    assert.deepEqual(brands.toSorted(compareCatalogMarketRegistration).map(brand => brand.id),
        ['newest', 'same-batch', 'older', 'same-second', 'legacy-1', 'legacy-2', 'unpriced-1', 'unpriced-2']);
});

test('offline catalog edits keep existing registration times and mark only changed prices', () => {
    const originalTime = '2026-12-05T10:00:00Z';
    const previous = [
        { id: 'same', market: 10, marketRegisteredAt: originalTime },
        { id: 'update', market: 20, marketRegisteredAt: originalTime },
        { id: 'clear', market: 30, marketRegisteredAt: originalTime },
        { id: 'legacy', market: 40 },
    ];
    const edits = [
        { id: 'same', market: 10, tags: ['新标签'] },
        { id: 'update', market: 22 },
        { id: 'clear' },
        { id: 'legacy', market: 40 },
        { id: 'new', market: 50 },
    ];
    const [same, updated, cleared, legacy, added] = withPendingMarketRegistrations(edits, previous);

    assert.equal(same.marketRegisteredAt, originalTime);
    assert.ok(updated.marketRegisteredAt);
    assert.notEqual(updated.marketRegisteredAt, originalTime);
    assert.equal(cleared.marketRegisteredAt, null);
    assert.equal(legacy.marketRegisteredAt, null);
    assert.equal(added.marketRegisteredAt, updated.marketRegisteredAt);
});
