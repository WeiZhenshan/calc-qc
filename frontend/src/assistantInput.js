import { readExcelRows } from './readExcelRows.js';

const normalize = value => value.normalize('NFKC').toLowerCase();
export const messageLimit = 2000;

export function completeBrand(brands, value, caret) {
    const mention = value.slice(0, caret).match(/[@＠]([^\s@＠，。！？；,!?;]*)$/u);
    if (!mention) return { start: caret, names: [] };

    const start = mention.index;
    const query = normalize(mention[1]);
    const names = [...new Set(brands.map(brand => brand.name))];
    if (!query) return { start, names: names.slice(0, 6) };

    const matches = names.map(name => ({ name, normalized: normalize(name) }))
        .filter(item => item.normalized.includes(query))
        .sort((a, b) => Number(b.normalized.startsWith(query)) - Number(a.normalized.startsWith(query)));
    return { start, names: matches.slice(0, 6).map(item => item.name) };
}

export async function readAssistantFile(file) {
    const extension = file.name.split('.').at(-1).toLowerCase();
    if (!['xlsx', 'csv', 'txt'].includes(extension)) throw new Error('请选择 XLSX、CSV 或 TXT 文件。');
    if (file.size > 2 * 1024 * 1024) throw new Error('请选择小于 2 MB 的文件。');
    let text;
    if (extension === 'xlsx') {
        const rows = await readExcelRows(file);
        if (rows.length > 200) throw new Error('首个工作表最多支持 200 行，请拆分后上传。');
        text = rows.map(row => row.map(cell => {
            const value = cell instanceof Date ? cell.toISOString() : String(cell ?? '');
            return /["\t\n\r]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
        }).join('\t')).join('\n');
    } else {
        try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        } catch {
            throw new Error('请将文本文件另存为 UTF-8 编码后上传。');
        }
    }
    if (!text.trim()) throw new Error('文件没有可读取的内容。');
    if (text.length > 10000) throw new Error('文件内容超过 10,000 字符，请拆分后上传。');
    if (file.name.length > 200) throw new Error('文件名过长，请缩短后上传。');
    return { name: file.name, text };
}
