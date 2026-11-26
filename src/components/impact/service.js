/**
 * 影响分析查询服务（设计文档 09 §3 的接口，P0 参考实现）。
 *
 * 浏览器里的 LocalProvider 和 Node 模拟服务（server/impact-mock.mjs）共用这一份代码，
 * 所以两种模式返回的 JSON 完全相同。所有返回值都是可序列化的纯数据：不含 Map、不含对象引用。
 *
 * 平台实现（P1/P2）只需要返回同样形状的 JSON，前端不用改。
 */
import {
  buildImpactGraph, analyzeImpact, traceDependencies, neighborhood, rankInfluence, toToolResult,
  STATE_LABEL, EVIDENCE_LABEL, RISK_LABEL
} from './engine.js';
import { overviewView, focusView, OVERVIEW_BUDGET, FOCUS_BUDGET } from './focus.js';

export const API_VERSION = 'impact-v2/p0';

// instances：本体数据集对应的实例图（借用其中平台统计的实例数），两者必须来自同一个资产库
export const DATASETS = [
  { file: 'solvent_bo_v1_1.json', label: 'BO_V1_1 · 本体模型（TBox）', instances: 'solvent_bo_v1_1_instances.json' },
  { file: 'solvent_bo_v1_1_instances.json', label: 'BO_V1_1 · 业务模型实例（ABox）' },
  { file: 'solvent_bank_workshop.json', label: 'BANK_WORKSHOP_V0_6 · 本体模型（TBox）', instances: 'solvent_instances.json' },
  { file: 'solvent_instances.json', label: 'BANK_WORKSHOP_V0_6 · 业务模型实例（ABox）' },
  { file: 'data4.json', label: '经营策略 · 业务模型（旧导出）' },
  { file: 'data_bank.json', label: '银行业务示例模型' },
  { file: 'data_2.json', label: '保险业务示例模型' }
];

export const DEFAULT_BUDGET = { sceneNodes: FOCUS_BUDGET, listItems: 400, samplesPerGroup: 20 };
const SEARCH_LIMIT_MAX = 50;
const PAGE_LIMIT_MAX = 500;
const RANK_CANDIDATES = 120;
const ANALYSIS_CACHE = 50;

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const endId = x => (x && typeof x === 'object' ? x.id : x);
const typeOf = n => n.entityType || n.id;

// ───────────────────────── 序列化 ─────────────────────────
export function nodeDto(n) {
  return {
    id: n.id, name: n.name, entityType: n.entityType, nodeType: n.nodeType, modelType: n.modelType,
    isAssoc: n.isAssoc, isView: n.isView, definition: n.definition ?? null,
    attributes: n.attributes, inDeg: n.inDeg, outDeg: n.outDeg, degree: n.degree,
    importance: n.importance ?? 0, instanceCount: n.instanceCount ?? null
  };
}
function linkDto(l) {
  return { id: l.lid, source: endId(l.source), target: endId(l.target), kind: l.kind, via: l.via ?? null, field: l.field ?? null };
}
function stepDto(s) {
  return {
    from: s.from, to: s.to, kind: s.kind, via: s.via ?? null,
    linkIds: (s.links || [s.link]).filter(Boolean).map(l => l.lid),
    rule: s.rule, k: s.k, stateFrom: s.stateFrom, stateTo: s.stateTo, attrFrom: s.attrFrom ?? null, attrTo: s.attrTo ?? null
  };
}
function itemDto(r, g, id) {
  const n = g.byId.get(id);
  return {
    id, name: n.name, hop: r.hop.get(id), score: r.score.get(id), evidence: r.evidence.get(id),
    risk: r.risk.get(id) ?? null, state: r.state.get(id), isAssoc: n.isAssoc, convergence: r.convergence.get(id) || 0
  };
}

// ───────────────────────── 服务 ─────────────────────────
/**
 * @param {{ loadRaw: (file: string) => Promise<object> }} io  读取数据文件（浏览器用 fetch，Node 用 fs）
 */
export function createImpactService({ loadRaw }) {
  const graphs = new Map(); // dataset -> Promise<{ g, snapshot }>
  const analyses = new Map(); // analysisId -> { dataset, g, r, req, order, groups }
  let seq = 0;

  function graph(dataset) {
    if (!DATASETS.some(d => d.file === dataset)) throw new ApiError(404, `未知数据集：${dataset}`);
    if (!graphs.has(dataset)) {
      const p = (async () => {
        const raw = await loadRaw(dataset);
        // 本体视图：如果已抓取实例图，借用其中平台统计的实例数（用于重要性和"受影响实例"）
        let instanceCounts = null;
        const paired = DATASETS.find(d => d.file === dataset)?.instances;
        if (raw.format === 'solvent-impact-graph/1' && paired) {
          try {
            instanceCounts = (await loadRaw(paired)).tboxInstanceCounts || null;
          } catch { /* 可选数据：实例图尚未抓取 */ }
        }
        const g = buildImpactGraph(raw, { instanceCounts });
        g.links.forEach((l, i) => (l.lid = 'L' + i));
        const s = g.source || {};
        const snapshot = {
          dataset, library: s.library ?? null, fingerprint: s.sourceFingerprint ?? null,
          asOf: s.snapshotGeneratedAt || s.crawledAt || null, api: API_VERSION
        };
        return { g, snapshot };
      })();
      graphs.set(dataset, p);
      p.catch(() => graphs.delete(dataset));
    }
    return graphs.get(dataset);
  }

  function resolveSource(g, source) {
    if (!source) throw new ApiError(400, '缺少 source');
    if (source.id != null && g.byId.has(String(source.id))) return String(source.id);
    if (source.name != null) {
      const hit = g.nodes.find(n => n.name === source.name && (!source.type || typeOf(n) === source.type));
      if (hit) return hit.id;
    }
    throw new ApiError(404, `找不到变更源：${source.id ?? source.name}`);
  }

  function getAnalysis(id) {
    const a = analyses.get(id);
    if (!a) throw new ApiError(404, `分析结果已过期或不存在：${id}（请重新分析）`);
    return a;
  }

  /** 把一组节点相关的传播链、节点资料打包 */
  function bundle(g, r, ids, extraNodeIds = []) {
    const steps = {};
    const nodeIds = new Set([...ids, ...extraNodeIds]);
    for (const id of ids) {
      const chain = r.steps.get(id) || [];
      steps[id] = chain.map(stepDto);
      for (const s of chain) {
        nodeIds.add(s.from);
        nodeIds.add(s.to);
        // 实例图中 via 可能只是关联名称（不是节点）
        if (s.via && g.byId.has(s.via)) nodeIds.add(s.via);
      }
    }
    return { steps, nodes: [...nodeIds].map(id => nodeDto(g.byId.get(id))) };
  }

  return {
    datasets() {
      return { api: API_VERSION, datasets: DATASETS };
    },

    async overview(dataset, { budget = OVERVIEW_BUDGET } = {}) {
      const { g, snapshot } = await graph(dataset);
      const v = overviewView(g, budget);
      return {
        snapshot, name: g.name ?? null, abox: !!g.abox, source: g.source,
        total: { nodes: g.nodes.length, assoc: g.nodes.filter(n => n.isAssoc).length, links: g.links.length },
        nodes: v.nodes.map(nodeDto),
        links: v.links.map(linkDto),
        truncated: v.view.kind === 'overview' ? { shown: v.view.shown, total: v.view.total, rule: '按度数取枢纽，关联表置后' } : null
      };
    },

    async search(dataset, { q = '', type = null, limit = 8 } = {}) {
      const { g } = await graph(dataset);
      const query = String(q).trim().toLowerCase();
      if (!query) return { items: [], more: false };
      const n = Math.min(Math.max(1, +limit || 8), SEARCH_LIMIT_MAX);
      const rank = x => (x.name.toLowerCase() === query ? 0 : x.name.toLowerCase().startsWith(query) ? 1 : 2);
      const hits = g.nodes
        .filter(x => x.name.toLowerCase().includes(query) && (!type || typeOf(x) === type))
        .sort((a, b) => rank(a) - rank(b) || b.degree - a.degree);
      return {
        items: hits.slice(0, n).map(x => ({ ...nodeDto(x), match: ['exact', 'prefix', 'contains'][rank(x)] })),
        more: hits.length > n
      };
    },

    async rank(dataset, { changeType = 'ALTER_KEY', cascade = true, epsilon = 0.1, candidates = RANK_CANDIDATES } = {}) {
      const { g } = await graph(dataset);
      const opts = { changeType, cascade: cascade !== false && cascade !== 'false', epsilon: +epsilon };
      const eligible = g.nodes.filter(n => !n.isAssoc).length;
      return {
        rows: rankInfluence(g, opts, { candidates: +candidates }),
        evaluated: Math.min(eligible, +candidates),
        eligible
      };
    },

    async analyze(dataset, req = {}) {
      const { g, snapshot } = await graph(dataset);
      const sourceId = resolveSource(g, req.source);
      const mode = req.mode || 'impact';
      const params = { epsilon: 0.1, keyCascade: true, depth: 2, ...req.params };
      const budget = { ...DEFAULT_BUDGET, ...req.budget };
      const engineOpts = { changeType: req.change?.type || 'ALTER_KEY', cascade: !!params.keyCascade, epsilon: +params.epsilon };
      let r;
      if (mode === 'trace') r = traceDependencies(g, sourceId, engineOpts);
      else if (mode === 'neighbor') r = neighborhood(g, sourceId, +params.depth);
      else if (mode === 'impact') r = analyzeImpact(g, sourceId, { ...engineOpts, attr: req.change?.attribute ?? null });
      else throw new ApiError(400, `未知模式：${mode}`);

      // 全部受影响对象，排序与清单一致：跳数 → 影响度 → 已证实优先
      // 比较函数必须自洽（Java 的 TimSort 会拒绝不自洽的比较），稳定排序保证两端顺序一致
      const provenRank = id => (r.evidence.get(id) === 'PROVEN' ? 0 : 1);
      const order = [...r.hop.keys()].filter(id => id !== sourceId).sort((a, b) =>
        r.hop.get(a) - r.hop.get(b) || r.score.get(b) - r.score.get(a) || provenRank(a) - provenRank(b));

      // 汇总（基于完整结果，不受清单和场景上限影响）
      const sum = { affected: order.length, mustModify: 0, reachable: 0, needReview: 0, highRisk: 0, assoc: 0, scoreSum: 0 };
      const hopMap = new Map();
      for (const id of order) {
        const ev = r.evidence.get(id), risk = r.risk.get(id), s = r.score.get(id), h = r.hop.get(id);
        if (ev === 'PROVEN') sum.mustModify++;
        else {
          sum.reachable++;
          if (risk === 'high' || risk === 'mid') sum.needReview++;
        }
        if (risk === 'high') sum.highRisk++;
        if (g.byId.get(id).isAssoc) sum.assoc++;
        sum.scoreSum += s;
        if (!hopMap.has(h)) hopMap.set(h, { hop: h, count: 0, proven: 0, sum: 0 });
        const e = hopMap.get(h);
        e.count++;
        e.sum += s;
        if (ev === 'PROVEN') e.proven++;
      }
      const exact = v => ({ value: v, exact: true });
      const summary = {
        affected: exact(sum.affected), mustModify: exact(sum.mustModify), reachable: exact(sum.reachable),
        needReview: exact(sum.needReview), highRisk: exact(sum.highRisk), assoc: exact(sum.assoc),
        weightedCoverage: g.nodes.length > 1 ? Math.round((sum.scoreSum / (g.nodes.length - 1)) * 100) : 0
      };
      const hops = [...hopMap.values()].sort((a, b) => a.hop - b.hop).map(({ sum: s, ...e }) => ({ ...e, avg: s / e.count }));

      // 分组：(类型, 跳数, 到达时的变更, 证据)
      const groupMap = new Map();
      for (const id of order) {
        const n = g.byId.get(id);
        const key = [typeOf(n), r.hop.get(id), r.state.get(id), r.evidence.get(id)].join('|');
        if (!groupMap.has(key)) {
          groupMap.set(key, {
            groupId: 'g' + groupMap.size, type: typeOf(n), hop: r.hop.get(id), state: r.state.get(id), evidence: r.evidence.get(id),
            scoreMin: 1, scoreMax: 0, ids: []
          });
        }
        const grp = groupMap.get(key);
        grp.ids.push(id);
        grp.scoreMin = Math.min(grp.scoreMin, r.score.get(id));
        grp.scoreMax = Math.max(grp.scoreMax, r.score.get(id));
      }
      const groups = [...groupMap.values()];

      // 场景子图（有界）
      const fv = focusView(g, r, +budget.sceneNodes);
      const sceneIds = fv.view.nodes.map(n => n.id);
      const listIds = order.slice(0, +budget.listItems);
      const listSet = new Set(listIds);
      // 场景里还有"经由"的关联记录：它们只是传播链的中转，不在结果中，只下发节点资料
      const sceneOnly = sceneIds.filter(id => !listSet.has(id) && id !== sourceId && r.hop.has(id));
      const { steps, nodes } = bundle(g, r, [...listIds, ...sceneOnly], [sourceId, ...sceneIds]);

      const analysisId = `a_${Date.now().toString(36)}_${(++seq).toString(36)}`;
      analyses.set(analysisId, { dataset, g, r, engineOpts, order, groups });
      if (analyses.size > ANALYSIS_CACHE) analyses.delete(analyses.keys().next().value);

      const gapCounts = (g.gaps || []).reduce((m, x) => ((m[x.type] = (m[x.type] || 0) + 1), m), {});
      return {
        analysisId, snapshot, complete: true, mode, sourceId,
        start: r.start ?? null,
        request: { mode, change: { type: engineOpts.changeType, attribute: req.change?.attribute ?? null }, params, budget },
        summary, hops,
        groups: groups.map(({ ids, ...grp }) => ({
          ...grp, count: { value: ids.length, exact: true, method: 'in-memory' }, samples: ids.slice(0, +budget.samplesPerGroup)
        })),
        items: listIds.map(id => itemDto(r, g, id)),
        itemsTotal: order.length,
        // 只在场景里出现、不在清单中的对象（含变更源本身）
        sceneItems: [sourceId, ...sceneOnly].map(id => (id === sourceId
          ? { id, name: g.byId.get(id).name, hop: 0, score: 1, evidence: r.evidence.get(id) || 'PROVEN', risk: null, state: r.state.get(id) ?? null, isAssoc: g.byId.get(id).isAssoc, convergence: 0 }
          : itemDto(r, g, id))),
        subgraph: { nodeIds: sceneIds, links: fv.view.links.map(linkDto), truncated: fv.truncated },
        steps, nodes,
        coverage: {
          truncated: [],
          knownGaps: Object.entries(gapCounts).map(([type, count]) => ({ type, count })),
          notAssessed: g.abox ? ['BRM 业务规则图（08 D2：平台未来提供）'] : ['实例层（ABox）影响需在实例图上分析']
        }
      };
    },

    async groupPage(analysisId, groupId, { cursor = '0', limit = 50 } = {}) {
      const a = getAnalysis(analysisId);
      const grp = a.groups.find(x => x.groupId === groupId);
      if (!grp) throw new ApiError(404, `未知分组：${groupId}`);
      // P0：游标是偏移量；平台实现按 _id 排序的游标（09 §3.4）
      const from = Math.max(0, parseInt(cursor, 10) || 0);
      const n = Math.min(Math.max(1, +limit || 50), PAGE_LIMIT_MAX);
      const ids = grp.ids.slice(from, from + n);
      return {
        groupId, items: ids.map(id => itemDto(a.r, a.g, id)), ...bundle(a.g, a.r, ids),
        next: from + n < grp.ids.length ? String(from + n) : null
      };
    },

    async tool(analysisId) {
      const a = getAnalysis(analysisId);
      return toToolResult(a.g, a.r, a.engineOpts);
    },

    async exportCsv(analysisId) {
      const { g, r, order } = getAnalysis(analysisId);
      const name = id => g.byId.get(id).name;
      const rows = [['跳数', '对象', '是否关联表', '影响度', '证据', '风险', '到达时的变更', '传播链', '规则']];
      for (const id of order) {
        const chain = r.steps.get(id) || [];
        const names = chain.length ? [name(chain[0].from), ...chain.map(s => name(s.to))].join(' → ') : '';
        rows.push([r.hop.get(id), name(id), g.byId.get(id).isAssoc ? '是' : '', (r.score.get(id) * 100).toFixed(0) + '%',
          EVIDENCE_LABEL[r.evidence.get(id)], RISK_LABEL[r.risk.get(id)] || '', STATE_LABEL[r.state.get(id)] || '', names, chain.map(s => s.rule).join(' | ')]);
      }
      return { mime: 'text/csv;charset=utf-8', content: '﻿' + rows.map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n') };
    }
  };
}
