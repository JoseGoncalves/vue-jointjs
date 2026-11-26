#!/usr/bin/env node
/**
 * P0 验收（设计文档 09 §8）：
 *   1. 远程 = 本地：模拟服务（HTTP）与进程内 service 的响应逐字节一致（忽略 analysisId）
 *   2. 行为不变：service 的清单、汇总与直接调用引擎（改造前的界面逻辑）一致
 *   3. 客户端还原：client.js 还原出的场景子图自洽（连线端点都在场景中、传播链连线都能找到）
 *
 *   npm run test:provider
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createImpactService, DATASETS } from '../src/components/impact/service.js';
import { buildImpactGraph, analyzeImpact, traceDependencies, neighborhood } from '../src/components/impact/engine.js';
import { createClientGraph } from '../src/components/impact/client.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'public/data');
const PORT = 5391;
const BASE = `http://localhost:${PORT}/api/impact/v2`;
const loadRaw = async f => JSON.parse(await readFile(path.join(DATA, path.basename(f)), 'utf8'));
const svc = createImpactService({ loadRaw });

let checks = 0;
const ok = (cond, msg) => {
  checks++;
  assert.ok(cond, msg);
};
const strip = x => JSON.parse(JSON.stringify(x, (k, v) => (k === 'analysisId' ? undefined : v)));

async function http(method, p, body) {
  const r = await fetch(BASE + p, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(`${r.status} ${data.error}`);
  return data;
}

// ── 启动模拟服务 ──
const server = spawn(process.execPath, [path.join(ROOT, 'server/impact-mock.mjs')], { env: { ...process.env, IMPACT_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => {
  server.stdout.on('data', d => String(d).includes('模拟接口') && resolve());
  server.on('exit', c => reject(new Error('模拟服务退出 ' + c)));
  setTimeout(() => reject(new Error('模拟服务启动超时')), 8000);
});

try {
  const MODES = [
    { mode: 'impact', change: { type: 'ALTER_KEY' } },
    { mode: 'impact', change: { type: 'DROP_ENTITY' } },
    { mode: 'trace', change: { type: 'ALTER_KEY' } },
    { mode: 'neighbor', change: { type: 'ALTER_KEY' }, params: { depth: 2 } }
  ];
  for (const { file } of DATASETS) {
    const ov = await svc.overview(file);
    // 1a. overview / search / rank：远程 = 本地
    assert.deepEqual(await http('GET', `/overview?dataset=${file}`), strip(ov), `${file} overview`);
    checks++;
    const q = ov.nodes[0].name.slice(0, 1);
    assert.deepEqual(await http('GET', `/search?dataset=${file}&q=${encodeURIComponent(q)}`), strip(await svc.search(file, { q })), `${file} search`);
    checks++;
    const rank = await svc.rank(file, { changeType: 'ALTER_KEY', cascade: true, epsilon: 0.1 });
    assert.deepEqual(await http('GET', `/rank?dataset=${file}&changeType=ALTER_KEY&cascade=true&epsilon=0.1`), strip(rank), `${file} rank`);
    checks++;

    const g = buildImpactGraph(await loadRaw(file), {});
    const sources = [...new Set([...rank.rows.slice(0, 3).map(r => r.id), ov.nodes[ov.nodes.length - 1].id])];
    for (const sourceId of sources) {
      for (const m of MODES) {
        const req = { source: { id: sourceId }, mode: m.mode, change: m.change, params: { epsilon: 0.1, keyCascade: true, ...m.params } };
        const local = await svc.analyze(file, req);
        const remote = await http('POST', '/analyze', { dataset: file, ...req });
        // 1b. analyze：远程 = 本地
        assert.deepEqual(strip(remote), strip(local), `${file} ${sourceId} ${m.mode} analyze`);
        checks++;

        // 2. 行为不变：与直接调用引擎一致
        const opts = { changeType: m.change.type, cascade: true, epsilon: 0.1 };
        const r = m.mode === 'trace' ? traceDependencies(g, sourceId, opts) : m.mode === 'neighbor' ? neighborhood(g, sourceId, 2) : analyzeImpact(g, sourceId, { ...opts, attr: null });
        const all = [...r.hop.keys()].filter(id => id !== sourceId);
        ok(local.itemsTotal === all.length, `${file} ${sourceId} ${m.mode} 总数 ${local.itemsTotal} ≠ ${all.length}`);
        ok(local.summary.mustModify.value === all.filter(id => r.evidence.get(id) === 'PROVEN').length, 'mustModify');
        ok(local.groups.reduce((s, x) => s + x.count.value, 0) === all.length, '分组计数之和 = 总数');
        for (const it of local.items) {
          ok(it.hop === r.hop.get(it.id) && it.score === r.score.get(it.id) && it.evidence === r.evidence.get(it.id), `${it.id} 清单值与引擎不一致`);
        }
        if (m.mode === 'impact') {
          const tool = await svc.tool(local.analysisId);
          ok(tool.summary.affected === all.length && tool.summary.mustModify === local.summary.mustModify.value, 'Tool JSON 与汇总一致');
          const csv = await svc.exportCsv(local.analysisId);
          ok(csv.content.split('\n').length === all.length + 1, 'CSV 行数 = 总数 + 表头');
        }

        // 3. 客户端还原
        const store = createClientGraph();
        store.addNodes(ov.nodes);
        store.addLinks(ov.links);
        const { result, sceneResult, sceneView } = store.adaptAnalysis(structuredClone(remote), ov.total.nodes);
        const sceneIds = new Set(sceneView.nodes.map(n => n.id));
        ok(sceneView.nodes.length === local.subgraph.nodeIds.length, '场景节点都能还原');
        // 结果项都必须有完整数值（否则力导向布局会得到 NaN 坐标）
        for (const it of [...local.items, ...local.sceneItems]) {
          ok(Number.isFinite(it.hop) && Number.isFinite(it.score) && r.hop.has(it.id), `${it.id} 不是结果中的对象或数值缺失`);
        }
        ok([...sceneResult.hop.values()].every(Number.isFinite), '场景结果的跳数均为有效数字');
        ok(sceneIds.has(sourceId), '场景包含变更源');
        ok(sceneView.links.every(l => sceneIds.has(l.source) && sceneIds.has(l.target)), '场景连线端点都在场景中');
        ok([...sceneResult.hop.keys()].every(id => sceneIds.has(id)), '场景结果只含场景节点');
        ok(sceneResult.edges.every(e => e.link && sceneView.links.includes(e.link)), '场景传播边的连线都在场景中');
        for (const it of remote.items) ok(result.steps.has(it.id), `${it.id} 缺少传播链`);
      }
    }
    // 分组分页
    // 分组分页（本地与远程各自用自己的 analysisId，逐页结果应一致）
    const req = { source: { id: sources[0] }, mode: 'impact', change: { type: 'ALTER_KEY' } };
    const a = await svc.analyze(file, req);
    const ra = await http('POST', '/analyze', { dataset: file, ...req });
    if (a.groups.length) {
      const grp = [...a.groups].sort((x, y) => y.count.value - x.count.value)[0];
      let seen = 0, cursor = '0';
      while (cursor != null) {
        const page = await svc.groupPage(a.analysisId, grp.groupId, { cursor, limit: 3 });
        const rpage = await http('GET', `/analyze/${ra.analysisId}/groups/${grp.groupId}?cursor=${cursor}&limit=3`);
        assert.deepEqual(rpage, strip(page), `${file} 分页 ${cursor}`);
        seen += page.items.length;
        cursor = page.next;
      }
      ok(seen === grp.count.value, `${file} 分组分页合计 ${seen} ≠ ${grp.count.value}`);
    }
    console.log(`✓ ${file}`);
  }

  // 错误处理
  const bad = await fetch(`${BASE}/overview?dataset=../../package.json`);
  ok(bad.status === 404, '数据集白名单');
  const gone = await fetch(`${BASE}/analyze/nope/tool`);
  ok(gone.status === 404, '过期的分析返回 404');
  const noSrc = await fetch(`${BASE}/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataset: DATASETS[0].file, source: { id: '不存在' } }) });
  ok(noSrc.status === 404, '找不到变更源返回 404');

  console.log(`\n全部通过：${checks} 项检查`);
} finally {
  server.kill();
}
