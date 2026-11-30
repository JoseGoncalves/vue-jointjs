/**
 * 数据提供者（设计文档 09 §6）。界面只依赖下面这组异步方法：
 *
 *   datasets()                                   → { api, datasets }
 *   overview(dataset, { budget })                → 09 §3.1
 *   search(dataset, { q, type, limit })          → 09 §3.2
 *   rank(dataset, { changeType, cascade, epsilon, candidates })
 *   analyze(dataset, request)                    → 09 §3.3
 *   groupPage(analysisId, groupId, { cursor, limit })   → 09 §3.4
 *   tool(analysisId)                             → 07 §2.1 Tool JSON
 *   exportCsv(analysisId)                        → { mime, content }
 *
 * LocalProvider：在浏览器里运行同一份 service.js（读取 public/data 下的静态 JSON）。
 * RemoteProvider：调用 HTTP 接口（P0 为 server/impact-mock.mjs，之后为平台后端）。
 */
import { createImpactService } from './service.js';

// 部署到平台时可用 VITE_IMPACT_API_BASE 指向后端地址
export const API_BASE = import.meta.env?.VITE_IMPACT_API_BASE || '/api/impact/v2';

const METHODS = ['datasets', 'overview', 'search', 'rank', 'analyze', 'groupPage', 'tool', 'exportCsv'];

export function createLocalProvider({ dataBase = 'data/' } = {}) {
  const svc = createImpactService({
    async loadRaw(file) {
      const resp = await fetch(dataBase + file);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return resp.json();
    }
  });
  // 深拷贝：保证本地模式和远程模式拿到的都是"脱离服务端对象"的纯数据，行为一致
  const provider = { kind: 'local' };
  for (const m of METHODS) provider[m] = async (...args) => structuredClone(await svc[m](...args));
  return provider;
}

export function createRemoteProvider({ base = API_BASE } = {}) {
  async function call(method, path, { query, body } = {}) {
    const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '')).toString() : '';
    const resp = await fetch(base + path + qs, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await resp.text();
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new Error(`接口返回的不是 JSON（HTTP ${resp.status}）：${text.slice(0, 120)}`);
    }
    if (!resp.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
    return data;
  }
  const enc = encodeURIComponent;
  return {
    kind: 'remote',
    datasets: () => call('GET', '/datasets'),
    overview: (dataset, o = {}) => call('GET', '/overview', { query: { dataset, ...o } }),
    search: (dataset, o = {}) => call('GET', '/search', { query: { dataset, ...o } }),
    rank: (dataset, o = {}) => call('GET', '/rank', { query: { dataset, ...o } }),
    analyze: (dataset, request) => call('POST', '/analyze', { body: { dataset, ...request } }),
    groupPage: (id, gid, o = {}) => call('GET', `/analyze/${enc(id)}/groups/${enc(gid)}`, { query: o }),
    tool: id => call('GET', `/analyze/${enc(id)}/tool`),
    exportCsv: id => call('GET', `/analyze/${enc(id)}/export`, { query: { format: 'csv' } })
  };
}

/** `?provider=remote` 或环境变量 VITE_IMPACT_PROVIDER=remote 时使用远程接口 */
export function createProviderFromEnv() {
  const fromUrl = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('provider') : null;
  const kind = fromUrl || import.meta.env?.VITE_IMPACT_PROVIDER || 'local';
  return kind === 'remote' ? createRemoteProvider() : createLocalProvider();
}
