const scale = 1000000n;
const cent = 10000n;

export function priceAmount(value) {
    const text = String(value ?? '').normalize('NFKC').trim();
    if (!/^\d{1,9}(?:\.\d{1,6})?$/.test(text)) return null;
    const [integer, fraction = ''] = text.split('.');
    const amount = BigInt(integer) * scale + BigInt(fraction.padEnd(6, '0'));
    return amount > 0n ? amount : null;
}

export function priceText(amount) {
    const fraction = String(amount % scale).padStart(6, '0').replace(/0+$/, '');
    return String(amount / scale) + (fraction ? '.' + fraction : '');
}

export function money(amount) {
    const absolute = amount < 0n ? -amount : amount;
    const cents = (absolute + cent / 2n) / cent;
    const sign = amount < 0n && cents > 0n ? '-' : '';
    return sign + String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
}

function delimitedRows(text, separator) {
    const rows = [];
    let cells = [], value = '', quoted = false, line = 1, rowNumber = 1;
    for (let i = 0; i < text.length; i++) {
        const character = text[i];
        if (character === '"' && (quoted || value === '')) {
            if (quoted && text[i + 1] === '"') { value += '"'; i++; }
            else quoted = !quoted;
        } else if (character === separator && !quoted) {
            cells.push(value);
            value = '';
        } else if (character === '\n') {
            if (quoted) value += character;
            else {
                rows.push({ rowNumber, cells: [...cells, value] });
                cells = [];
                value = '';
                rowNumber = line + 1;
            }
            line++;
        } else value += character;
    }
    if (quoted) throw new Error('CSV 的引号没有闭合，请检查文件。');
    rows.push({ rowNumber, cells: [...cells, value] });
    return rows.filter(row => row.cells.some(cell => cell.trim()));
}

const headers = {
    name: ['品牌', '品牌名', '品牌名称', '品规', '品规名称', '卷烟名称', '名称'],
    wholesale: ['批发价', '批发单价', '批发指导价'],
    market: ['市场价', '市场单价', '市场价格'],
    quantity: ['数量', '条数', '数量(条)'],
};
const headerFields = new Map(Object.entries(headers).flatMap(([key, labels]) => labels.map(label => [label, key])));

export function parsePriceTable(attachment) {
    const text = attachment.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const firstRow = text.split('\n').find(line => line.trim()) ?? '';
    const separator = /\.xlsx$/i.test(attachment.name) || firstRow.includes('\t') ? '\t'
        : /\.csv$/i.test(attachment.name) || firstRow.includes(',') ? ',' : null;
    const rows = separator ? delimitedRows(text, separator) : text.split('\n').map((line, i) => ({
        rowNumber: i + 1, cells: line.trim().split(/[\s，；]+/u).filter(Boolean),
    })).filter(row => row.cells.length);
    if (!rows.length) return { rows: [], issues: [] };

    const fields = rows[0].cells.map(cell => headerFields.get(cell.normalize('NFKC').trim()));
    const hasHeader = fields.includes('name') && fields.some(field => field === 'market' || field === 'wholesale');
    const recognized = fields.filter(Boolean);
    if (hasHeader && new Set(recognized).size !== recognized.length) {
        throw new Error('报价单有重复的列名，请确认每个价格或数量只保留一列。');
    }
    const issues = [];
    const complete = [];
    const markets = new Map();
    for (const { cells, rowNumber } of rows.slice(hasHeader ? 1 : 0)) {
        if (!hasHeader && (cells.length < 2 || cells.length > 3)) {
            issues.push({ rowNumber, message: '无法识别列，请使用表头，或提供「品规、市场价」两列。' });
            continue;
        }
        const columns = hasHeader ? fields : cells.length === 2 ? ['name', 'market'] : ['name', 'wholesale', 'market'];
        const row = { rowNumber };
        for (const [index, field] of columns.entries()) {
            if (!field) continue;
            const value = cells[index]?.trim();
            if (value) row[field] = value;
        }
        if (!row.name || (!row.market && !row.wholesale) ||
            ['market', 'wholesale'].some(key => row[key] && priceAmount(row[key]) === null) ||
            (row.quantity && !/^[1-9]\d{0,8}$/.test(row.quantity))) {
            issues.push({ rowNumber, message: '请核对品规、价格和数量。' });
            continue;
        }
        complete.push(row);
        if (row.market) {
            const key = row.name.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
            const market = priceAmount(row.market);
            if (markets.has(key) && markets.get(key) !== market) {
                issues.push({ rowNumber, message: `${row.name} 出现不同市场价，请确认要采用的价格。` });
            }
            markets.set(key, market);
        }
    }
    return { rows: complete, issues };
}
