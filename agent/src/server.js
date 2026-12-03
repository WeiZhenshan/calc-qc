import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { AssistantError, createAssistant } from './assistant.js';

// Spring sends the account's catalog and snapshot to the private agent in addition to chat messages.
const maxBodyBytes = 6 * 1024 * 1024;

function readJson(request) {
    return new Promise((resolve, reject) => {
        if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
            request.resume();
            reject(new AssistantError(415, '请求必须使用 JSON 格式。'));
            return;
        }
        const chunks = [];
        let bytes = 0;
        request.on('data', chunk => {
            bytes += chunk.length;
            if (bytes <= maxBodyBytes) chunks.push(chunk);
            else reject(new AssistantError(413, '对话内容过大，请开启新对话或缩小附件。'));
        });
        request.on('error', reject);
        request.on('end', () => {
            if (bytes > maxBodyBytes) return;
            try {
                const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
                resolve(body);
            } catch {
                reject(new AssistantError(400, '请求数据格式错误。'));
            }
        });
    });
}

export function createAssistantServer(assistant = createAssistant()) {
    return createServer({ requestTimeout: 15000 }, async (request, response) => {
        function json(status, data) {
            if (response.destroyed) return;
            response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            response.end(JSON.stringify(data));
        }
        if (request.method === 'GET' && request.url === '/models') {
            json(200, assistant.listModels());
            return;
        }
        if (request.method !== 'POST' || request.url !== '/chat') {
            json(404, { message: '接口不存在。' });
            return;
        }
        const disconnected = new AbortController();
        response.on('close', () => disconnected.abort());
        try {
            const body = await readJson(request);
            const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(55000)]);
            json(200, await assistant.reply(body, signal));
        } catch (error) {
            if (error instanceof AssistantError) json(error.status, { message: error.message });
            else if (error.name === 'TimeoutError') json(504, { message: '模型响应超时，请重试。' });
            else json(502, { message: '模型暂时无法回复，请重试或切换模型。' });
        }
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const host = process.env.AGENT_HOST || '127.0.0.1';
    const port = Number(process.env.AGENT_PORT || 3010);
    createAssistantServer().listen(port, host, () => console.log(`Pi Agent listening on ${host}:${port}`));
}
