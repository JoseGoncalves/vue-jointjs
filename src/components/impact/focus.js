/**
 * 聚焦渲染：场景里只放"有侧重点"的子图，而不是整张图。
 *
 * - 空闲（没有分析对象）：只渲染度数最高的枢纽实体（overviewView）。
 * - 分析中：只渲染影响结果中最重要的对象，以及把它们连回变更源所需的传播链节点（focusView）。
 *
 * 引擎仍在完整图上计算，面板清单使用完整结果；这里只决定 3D 场景画什么。
 * 数据量继续增长时，这两个函数就是服务端查询接口应返回的形状（hub 概览 / 以某实体为中心的有界子图）。
 */

export const OVERVIEW_BUDGET = 150;
export const FOCUS_BUDGET = 300;

const endId = x => (x && typeof x === 'object' ? x.id : x);

function makeView(g, ids, kind) {
  const nodes = g.nodes.filter(n => ids.has(n.id));
  // force-graph 会把 link.source/target 改写为节点对象，两种形态都要兼容
  const links = g.links.filter(l => ids.has(endId(l.source)) && ids.has(endId(l.target)));
  return { ...g, nodes, links, view: { kind, shown: nodes.length, total: g.nodes.length, sig: kind + ':' + nodes.map(n => n.id).join(',') } };
}

/** 枢纽概览：业务实体优先，按度数取前 budget 个 */
export function overviewView(g, budget = OVERVIEW_BUDGET) {
  if (g.nodes.length <= budget) return makeView(g, new Set(g.nodes.map(n => n.id)), 'all');
  const sorted = [...g.nodes].sort((a, b) => (a.isAssoc - b.isAssoc) || b.degree - a.degree);
  return makeView(g, new Set(sorted.slice(0, budget).map(n => n.id)), 'overview');
}

/**
 * 以分析结果为中心的有界子图，并返回裁剪后的结果（供场景使用）。
 * 保留：源 + 按 影响度×重要性 排序的前若干对象 + 它们传播链上的所有节点（含经由的关联表）。
 */
export function focusView(g, res, budget = FOCUS_BUDGET) {
  const keep = new Set([res.sourceId]);
  const addChain = id => {
    for (const s of res.steps.get(id) || []) {
      keep.add(s.from);
      keep.add(s.to);
      if (s.via && g.byId.has(s.via)) keep.add(s.via); // 实例图中 via 可能只是关联名称
    }
  };
  const weight = id => {
    const n = g.byId.get(id);
    return (res.score.get(id) || 0) * (0.3 + (n.importance || 0)) * (n.isAssoc ? 0.4 : 1) + (res.evidence.get(id) === 'PROVEN' ? 1 : 0);
  };
  const ranked = [...res.hop.keys()].filter(id => id !== res.sourceId).sort((a, b) => weight(b) - weight(a) || res.hop.get(a) - res.hop.get(b));
  for (const id of ranked) {
    if (keep.size >= budget) break;
    keep.add(id);
    addChain(id);
  }
  const view = makeView(g, keep, 'focus');
  return { view, result: trimResult(res, keep), truncated: res.hop.size - [...res.hop.keys()].filter(id => keep.has(id)).length };
}

export function trimResult(res, keep) {
  const pick = m => new Map([...m].filter(([id]) => keep.has(id)));
  const hop = pick(res.hop);
  const layers = [];
  for (const [id, h] of hop) (layers[h] ||= []).push(id);
  for (let i = 0; i < layers.length; i++) layers[i] ||= [];
  return {
    ...res,
    hop, layers,
    score: pick(res.score), evidence: pick(res.evidence), state: pick(res.state), steps: pick(res.steps),
    risk: pick(res.risk), convergence: pick(res.convergence), paths: pick(res.convergence),
    edges: res.edges.filter(e => keep.has(e.from) && keep.has(e.to))
  };
}
