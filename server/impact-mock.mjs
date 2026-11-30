#!/usr/bin/env node
/**
 * 影响分析接口 P0 模拟服务（设计文档 09 §3、§8 P0）。
 *
 * 与浏览器 LocalProvider 运行同一份 src/components/impact/service.js，数据仍是 public/data 下的 JSON。
 * 目的是先把接口形状定下来；平台后端（P1/P2）实现同样的接口即可替换。
 *
 *   npm run mock:impact                       # 默认端口 5289
 *   IMPACT_PORT=5299 IMPACT_DELAY_MS=400 npm run mock:impact   # 模拟网络延迟
 *
 * 仅依赖 Node 内置模块。
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createImpactService, ApiError } from '../src/components/impact/service.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(ROOT, '../public/data');
const PORT = +(process.env.IMPACT_PORT || 5289);
const DELAY = +(process.env.IMPACT_DELAY_MS || 0);
const PREFIX = '/api/impact/v2';
const MAX_BODY = 1 << 20;

const service = createImpactService({
  async loadRaw(file) {
    // 只允许读取数据目录下的文件名（service 另外按 DATASETS 白名单校验）
    const p = path.resolve(DATA_DIR, path.basename(file));
    return JSON.parse(await readFile(p, 'utf8'));
  }
});

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new ApiError(413, '请求体过大'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new ApiError(400, '请求体不是合法的 JSON'));
      }
    });
    req.on('error', reject);
  });
}

const need = (v, name) => {
  if (v == null || v === '') throw new ApiError(400, `缺少参数 ${name}`);
  return v;
};

async function route(req, url) {
  const q = Object.fromEntries(url.searchParams);
  const p = url.pathname.slice(PREFIX.length) || '/';
  let m;
  if (req.method === 'GET' && p === '/datasets') return service.datasets();
  if (req.method === 'GET' && p === '/overview') return service.overview(need(q.dataset, 'dataset'), q.budget ? { budget: +q.budget } : {});
  if (req.method === 'GET' && p === '/search') return service.search(need(q.dataset, 'dataset'), q);
  if (req.method === 'GET' && p === '/rank') return service.rank(need(q.dataset, 'dataset'), q);
  if (req.method === 'POST' && p === '/analyze') {
    const { dataset, ...request } = await readBody(req);
    return service.analyze(need(dataset, 'dataset'), request);
  }
  if (req.method === 'GET' && (m = p.match(/^\/analyze\/([^/]+)\/groups\/([^/]+)$/))) return service.groupPage(decodeURIComponent(m[1]), decodeURIComponent(m[2]), q);
  if (req.method === 'GET' && (m = p.match(/^\/analyze\/([^/]+)\/tool$/))) return service.tool(decodeURIComponent(m[1]));
  if (req.method === 'GET' && (m = p.match(/^\/analyze\/([^/]+)\/export$/))) {
    if ((q.format || 'csv') !== 'csv') throw new ApiError(400, '目前只支持 format=csv（JSON 请用 /tool）');
    return service.exportCsv(decodeURIComponent(m[1]));
  }
  throw new ApiError(404, `没有这个接口：${req.method} ${url.pathname}`);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const t0 = performance.now();
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type' });
    return res.end();
  }
  try {
    if (!url.pathname.startsWith(PREFIX)) throw new ApiError(404, `没有这个接口：${url.pathname}`);
    if (DELAY) await new Promise(r => setTimeout(r, DELAY));
    send(res, 200, await route(req, url));
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 500;
    if (status === 500) console.error(e);
    send(res, status, { error: e.message });
  } finally {
    console.log(`${req.method} ${url.pathname}${url.search} → ${res.statusCode} ${(performance.now() - t0).toFixed(0)}ms`);
  }
});

server.listen(PORT, () => console.log(`影响分析模拟接口：http://localhost:${PORT}${PREFIX}（数据目录 ${DATA_DIR}）`));
