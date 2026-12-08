export class ApiError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const pagesBuild = import.meta.env.MODE === 'pages';
const apiBase = (import.meta.env.VITE_API_BASE_URL || (pagesBuild ? '' : '/api')).replace(/\/+$/, '');

async function request(path, { method = 'GET', data, user, signal } = {}) {
    if (pagesBuild && !/^https:\/\//i.test(apiBase)) {
        throw new ApiError(503, '本站尚未接入 HTTPS 后端，暂时无法登录或注册。');
    }
    const headers = { Accept: 'application/json' };
    if (user !== undefined) headers['X-Workspace-User'] = String(user);
    if (method !== 'GET') {
        const csrf = await request('/auth/csrf', { signal });
        headers[csrf.headerName] = csrf.token;
    }

    let body;
    if (data instanceof URLSearchParams || data instanceof FormData) {
        body = data;
    } else if (data !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(data);
    }

    let response;
    try {
        response = await fetch(apiBase + path, { method, headers, body, signal, cache: 'no-store', credentials: 'include' });
    } catch {
        throw new ApiError(0, '服务器不可达');
    }
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        const messages = { 401: '请重新登录', 403: '请求校验失败，请重试', 409: '数据已改变，请重新加载' };
        throw new ApiError(response.status, error.message || messages[response.status] || '请求失败，请重试');
    }
    return response.status === 204
        ? null
        : response.headers.get('Content-Type')?.includes('application/json') ? response.json() : null;
}

export const api = {
    me: () => request('/auth/me'),
    loginOptions: () => request('/auth/options'),
    register: data => request('/auth/register', { method: 'POST', data }),
    login: data => request('/auth/login', { method: 'POST', data: new URLSearchParams(data) }),
    localLogin: data => request('/auth/local-login', { method: 'POST', data }),
    logout: () => request('/auth/logout', { method: 'POST' }),
    async changePassword(user, data) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            return await request('/auth/password', { method: 'PUT', data, user, signal: controller.signal });
        } catch (error) {
            if (controller.signal.aborted) {
                throw new ApiError(408, '修改密码请求超时，暂时无法确认结果。请确认新密码是否已生效。');
            }
            throw error;
        } finally {
            clearTimeout(timeout);
        }
    },
    load: user => request('/workspace', { user }),
    assistantModels: signal => request('/assistant/models', { signal }),
    assistantVoice: signal => request('/assistant/voice', { signal }),
    transcribeAssistantVoice: (user, data, signal) => request('/assistant/voice/transcribe', { method: 'POST', data, user, signal }),
    assistantChat: (user, data, signal) => request('/assistant/chat', { method: 'POST', data, user, signal }),
    assistantHistory: (user, page, signal) => request(`/assistant/conversations?page=${page}`, { user, signal }),
    assistantConversation: (user, id, signal) => request(`/assistant/conversations/${id}`, { user, signal }),
    deleteAssistantConversation: (user, id, signal) => request(`/assistant/conversations/${id}`, { method: 'DELETE', user, signal }),
    assistantMarketPrices: (user, data) => request('/assistant/market-prices', { method: 'POST', data, user }),
    assistantCatalogMarketPrices: (user, data) => request('/assistant/catalog-market-prices', { method: 'POST', data, user }),
    catalog: (user, data) => request('/workspace/catalog', { method: 'PUT', data, user }),
    snapshot: (user, data) => data
        ? request('/workspace/snapshot', { method: 'PUT', data, user })
        : request('/workspace/snapshot', { method: 'DELETE', user }),
    backup: (user, data) => request('/workspace/backup', { method: 'PUT', data, user }),
};
