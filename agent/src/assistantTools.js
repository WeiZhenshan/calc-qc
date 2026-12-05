import brandAliases from '../../docs/data/brand-aliases.json' with { type: 'json' };
import { money, parsePriceTable, priceAmount, priceText } from './priceTable.js';

const normalize = text => text.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
const aliases = new Map(Object.entries(brandAliases).map(([name, target]) => [normalize(name), normalize(target)]));
const baseName = name => name.replace(/\([^)]*\)/g, '');
const text = (description, maxLength) => ({ type: 'string', description, minLength: 1, maxLength });
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const list = items => ({ type: 'array', items, minItems: 1, maxItems: 200 });
const decimal = description => ({ ...text(description, 16), pattern: '^\\d{1,9}(?:\\.\\d{1,6})?$' });
const brandId = text('查品规工具返回的 brandId', 36);
const marketPriceRows = object({
    rows: list(object({ brandId, market: decimal('本次记录的市场价，元/条') }, ['brandId', 'market'])),
}, ['rows']);

function tool(name, label, description, parameters, run) {
    return {
        name, label, description, parameters,
        execute(_id, args) {
            const result = run(args);
            return { content: [{ type: 'text', text: JSON.stringify(result) }] };
        },
    };
}

function resolveProducts(names, brands) {
    return names.map(query => {
        const key = normalize(query);
        if (!key) return { query, status: 'not_found' };
        const exact = brands.filter(brand => normalize(brand.name) === key);
        const alias = aliases.get(key);
        const hits = exact.length || !alias ? exact : brands.filter(brand => normalize(brand.name) === alias);
        if (hits.length === 1) return { query, status: 'matched', product: hits[0] };
        const candidates = hits.length ? hits : brands.filter(brand => {
            const name = normalize(brand.name);
            return key.length > 1 && (name.includes(key) || baseName(name) === baseName(key));
        });
        if (!candidates.length) return { query, status: 'not_found' };
        return {
            query, status: 'ambiguous', count: candidates.length,
            candidates: candidates.slice(0, 6).map(({ brandId, name }) => ({ brandId, name })),
        };
    });
}

function calculate(rows, mode, brandsById, savedById) {
    let cost = 0n, revenue = 0n;
    const fill = [], issues = [], calculated = [];
    for (const [index, row] of rows.entries()) {
        const product = brandsById.get(row.brandId);
        const saved = savedById?.get(row.brandId);
        const name = product?.name ?? row.name ?? '未命名品规';
        const errors = [];
        if (row.brandId && !product) errors.push('品规已变更，请重新查询');
        if (saved?.hidden) errors.push('已保存记录中的隐藏品规不计入汇总');
        const unit = row.unit ?? '条';
        if (unit !== '条') errors.push('价格和数量需要统一为元/条和条数');
        const wholesale = priceAmount(row.wholesale ?? saved?.wholesale ?? product?.wholesale);
        const market = priceAmount(row.market ?? saved?.market ?? product?.market);
        if (wholesale === null) errors.push('缺少有效批发价');
        if (market === null) errors.push('缺少有效市场价');
        const savedQuantity = saved?.quantity == null ? null : Number(saved.quantity);
        const quantity = row.quantity ?? savedQuantity ?? (mode === 'per_carton' ? 1 : null);
        if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999999999) errors.push('请提供有效的条数');
        if (errors.length) {
            issues.push({ row: index + 1, name, errors });
            continue;
        }
        const rowCost = wholesale * BigInt(quantity);
        const rowRevenue = market * BigInt(quantity);
        cost += rowCost;
        revenue += rowRevenue;
        calculated.push({
            row: index + 1, name, brandId: product?.brandId, quantity, unit,
            assumedQuantity: row.quantity == null && savedQuantity == null,
            wholesale: priceText(wholesale),
            wholesaleSource: row.wholesale != null ? '本次输入' : saved?.wholesale != null ? '已保存记录' : '品牌库',
            market: priceText(market),
            marketSource: row.market != null ? '本次输入' : saved?.market != null ? '已保存记录' : '品牌库',
            unitProfit: money(market - wholesale), cost: money(rowCost), revenue: money(rowRevenue),
            profit: money(rowRevenue - rowCost),
        });
        if (product && (row.wholesale != null || row.market != null || row.quantity != null)) {
            fill.push({ brandId: product.brandId, name,
                wholesale: row.wholesale == null ? null : priceText(wholesale),
                market: row.market == null ? null : priceText(market), quantity: row.quantity ?? null });
        }
    }
    const seen = new Set();
    const duplicate = new Set();
    for (const row of calculated) {
        if (!row.brandId) continue;
        if (seen.has(row.brandId)) duplicate.add(row.brandId);
        seen.add(row.brandId);
    }
    return {
        detail: {
            rows: calculated, issues, currency: 'CNY', mode,
            totals: calculated.length && calculated.every(row => !row.assumedQuantity) ? {
                partial: issues.length > 0, quantity: calculated.reduce((sum, row) => sum + row.quantity, 0),
                cost: money(cost), revenue: money(revenue), profit: money(revenue - cost),
            } : null,
        },
        fill: fill.filter(row => !duplicate.has(row.brandId)),
    };
}

function recordedAmounts(messages) {
    const amounts = new Set();
    for (const { role, text: message, attachment } of messages) {
        if (role !== 'user') continue;
        const source = [message, attachment?.text ?? ''].join('\n').normalize('NFKC');
        const grouped = message.normalize('NFKC').match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?/g) ?? [];
        const values = Array.from(source.matchAll(/\d+(?:\.\d+)?/g), match => match[0]);
        for (const value of [...values, ...grouped.map(value => value.replaceAll(',', ''))]) {
            const amount = priceAmount(value);
            if (amount !== null) amounts.add(amount);
        }
    }
    return amounts;
}

function prepareMarketPrices(rows, brandsById, messages) {
    const entered = recordedAmounts(messages);
    const unique = new Map();
    for (const row of rows) {
        const product = brandsById.get(row.brandId);
        const amount = priceAmount(row.market);
        if (!product) throw new Error('品规未匹配，请先查询并确认品规。');
        if (amount === null || !entered.has(amount)) throw new Error(`${product.name} 缺少本次录入的有效市场价。`);
        const market = priceText(amount);
        if (unique.has(row.brandId) && unique.get(row.brandId).market !== market) {
            throw new Error(`${product.name} 有多个市场价，请确认要保存哪一个。`);
        }
        unique.set(row.brandId, { brandId: row.brandId, name: product.name, market });
    }
    return [...unique.values()];
}

export function createAssistantTools(workspace, messages) {
    const { catalogRevision, brands, snapshot, canEditCatalog } = workspace;
    const brandsById = new Map(brands.map(brand => [brand.brandId, brand]));
    const matchedBrands = new Map();
    const savedById = new Map((snapshot?.items ?? []).map(row => [row.brandId, row]));
    const attachments = messages.flatMap(message => message.role === 'user' && message.attachment ? [message.attachment] : []);
    const actions = {};
    const tools = [
        tool('resolve_products', '查品牌库品规和价格',
            '按名称批量查品规及品牌库价格。仅 matched 有可用于计算或保存的 brandId。ambiguous 时请用户确认具体品规。',
            object({ names: list(text('用户给出的品规名称或简称', 120)) }, ['names']),
            ({ names }) => {
                const products = resolveProducts(names, brands);
                for (const { status, product } of products) {
                    if (status === 'matched') matchedBrands.set(product.brandId, product);
                }
                return { catalogRevision, products };
            }),
        tool('calculate_margin', '计算卷烟差价',
            '用程序计算每行差价和金额。只把本次输入的价格作为覆盖值，品牌库价按 brandId 补齐。用户明确要求沿用已保存的计算时用 useSaved。单条试算选 per_carton，整单选 total。',
            object({
                mode: { type: 'string', enum: ['per_carton', 'total'] },
                useSaved: { type: 'boolean' },
                rows: list(object({
                    brandId, name: text('纯试算时的品规描述', 120),
                    wholesale: decimal('用户提供的批发价，元/条'),
                    market: decimal('用户提供的市场价，元/条'),
                    quantity: { type: 'integer', minimum: 1, maximum: 999999999 },
                    unit: text('输入价格和数量的单位，默认条', 8),
                })),
            }, ['mode', 'rows']), ({ rows, mode, useSaved }) => {
                const result = calculate(rows, mode, brandsById, useSaved ? savedById : null);
                if (result.fill.length) actions.draft = { catalogRevision, items: result.fill };
                else delete actions.draft;
                return result.detail;
            }),
        tool('parse_price_attachment', '读取本次上传的报价单',
            '读取已上传的 XLSX、CSV、TXT 报价单，以原始行号返回品规、价格、数量和可疑行。默认读最新附件，序号从 1 开始。',
            object({ attachmentIndex: { type: 'integer', minimum: 1, maximum: 5 } }), ({ attachmentIndex }) => {
                const file = attachmentIndex == null ? attachments.at(-1) : attachments[attachmentIndex - 1];
                if (!file) throw new Error('没有找到该附件，请上传文件或核对附件序号。');
                return { fileName: file.name, attachmentCount: attachments.length, ...parsePriceTable(file) };
            }),
        tool('get_saved_calculation', '读取本人的计算快照',
            '仅当用户明确询问本人已保存的计算或要求沿用上次数据时使用。返回保存时录入的覆盖值及当前品牌库默认价格。',
            object({ offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } }),
            ({ offset = 0, limit = 30 }) => ({
                savedAt: snapshot?.savedAt ?? null, catalogRevision, count: snapshot?.items.length ?? 0, offset,
                items: (snapshot?.items ?? []).slice(offset, offset + limit).map(item => {
                    const brand = brandsById.get(item.brandId);
                    return { ...item, name: brand?.name, catalogWholesale: brand?.wholesale, catalogMarket: brand?.market };
                }),
            })),
        tool('save_market_prices', '保存本次记录的市场价',
            '用户要将市场价保存到本人计算记录时调用。只接受查品牌库工具确认的品规和本次对话或附件中录入的市场价。返回可在页面点击保存的记录，点击前只准备清单。',
            marketPriceRows,
            ({ rows }) => {
                delete actions.marketPrices;
                const items = prepareMarketPrices(rows, brandsById, messages);
                actions.marketPrices = { catalogRevision, items };
                return { status: 'ready_to_save', items };
            }),
    ];
    if (canEditCatalog === true) {
        tools.push(tool('save_catalog_market_prices', '登记共享品牌库市场价',
            '仅在用户明确要求登记或更新共享品牌库市场价时调用。先用 resolve_products 查到唯一品规，再提交用户在对话或附件中给出的新市场价。工具生成待确认清单，请用户点击「登记到共享品牌库」。',
            marketPriceRows,
            ({ rows }) => {
                delete actions.catalogMarketPrices;
                const items = prepareMarketPrices(rows, matchedBrands, messages);
                actions.catalogMarketPrices = { catalogRevision, items };
                return { status: 'ready_to_save', items };
            }));
    }
    return { actions, tools };
}
