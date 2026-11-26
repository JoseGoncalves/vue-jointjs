// 影响性分析的纯算法部分：与渲染无关，便于单独测试和复用。

// 关系类型对传播强度的权重：组合关系最强，泛化次之，普通关联最弱。
const TYPE_WEIGHT = { Composition: 0.92, Generalization: 0.85, Association: 0.65 };

export const DIRECTIONS = [
  { key: 'in', label: '下游影响', desc: '谁依赖它：变更会波及到哪些实体' },
  { key: 'out', label: '上游依赖', desc: '它依赖谁：哪些实体的变更会影响它' },
  { key: 'both', label: '双向', desc: '不区分方向，查看完整的关联范围' }
];

export function linkWeight(link) {
  const base = TYPE_WEIGHT[link.type] ?? TYPE_WEIGHT.Association;
  // 端点下限为 0 的是可选引用，传播强度打折
  const optional = link.endLowerCardinality === '0' ? 0.8 : 1;
  return base * optional;
}

export function riskOf(score) {
  if (score >= 0.55) return 'high';
  if (score >= 0.3) return 'mid';
  return 'low';
}

export const RISK_LABEL = { high: '高', mid: '中', low: '低' };

/** 把原始 JSON 归一化为图结构并建立邻接表 */
export function buildGraph(raw) {
  const nodes = raw.entities.map(e => ({
    id: String(e.id),
    name: e.name ?? String(e.id),
    attributes: Array.isArray(e.attributes) ? e.attributes : [],
    group: e.group
  }));
  const byId = new Map(nodes.map(n => [n.id, n]));
  const links = raw.relationships
    .filter(r => byId.has(String(r.source)) && byId.has(String(r.target)) && r.source !== r.target)
    .map(r => ({ ...r, source: String(r.source), target: String(r.target), type: r.type || 'Association' }));

  const adjIn = new Map(nodes.map(n => [n.id, []]));
  const adjOut = new Map(nodes.map(n => [n.id, []]));
  for (const l of links) {
    const w = linkWeight(l);
    // source → target：source 引用/依赖 target
    adjOut.get(l.source).push({ id: l.target, link: l, w });
    adjIn.get(l.target).push({ id: l.source, link: l, w });
  }
  for (const n of nodes) {
    n.inDeg = adjIn.get(n.id).length;
    n.outDeg = adjOut.get(n.id).length;
    n.degree = n.inDeg + n.outDeg;
  }
  return { nodes, links, byId, adjIn, adjOut };
}

function neighborsFn(g, direction) {
  if (direction === 'in') return id => g.adjIn.get(id);
  if (direction === 'out') return id => g.adjOut.get(id);
  return id => g.adjIn.get(id).concat(g.adjOut.get(id));
}

/**
 * 分层 BFS + Noisy-OR 传播：
 *  - hop：最短传播距离
 *  - score：任一上游路径传播成功即受影响，score = 1 - Π(1 - s_parent * w)
 *  - parent：贡献最大的上游，用于解释"为什么受影响"
 *  - paths：最短路径条数（暴露面）
 */
export function computeImpact(g, sourceId, direction, depth) {
  const nbrs = neighborsFn(g, direction);
  const hop = new Map([[sourceId, 0]]);
  const score = new Map([[sourceId, 1]]);
  const parent = new Map();
  const paths = new Map([[sourceId, 1]]);
  const edges = []; // 传播边 {from, to, link, hop}
  const layers = [[sourceId]];
  let frontier = [sourceId];

  for (let k = 1; k <= depth && frontier.length; k++) {
    const next = new Map();
    for (const u of frontier) {
      for (const e of nbrs(u)) {
        if (hop.has(e.id)) continue;
        if (!next.has(e.id)) next.set(e.id, []);
        next.get(e.id).push({ from: u, link: e.link, w: e.w });
      }
    }
    for (const [v, ins] of next) {
      let miss = 1, best = null, bestC = -1, pc = 0;
      for (const i of ins) {
        const c = score.get(i.from) * i.w;
        miss *= 1 - c;
        if (c > bestC) { bestC = c; best = i; }
        pc += paths.get(i.from);
        edges.push({ from: i.from, to: v, link: i.link, hop: k });
      }
      hop.set(v, k);
      score.set(v, Math.min(0.99, 1 - miss));
      parent.set(v, best);
      paths.set(v, pc);
    }
    frontier = [...next.keys()];
    if (frontier.length) layers.push(frontier);
  }
  return { sourceId, direction, depth, hop, score, parent, paths, edges, layers };
}

/** 回溯一条从变更源到目标的解释路径 */
export function tracePath(res, targetId) {
  const steps = [];
  let cur = targetId;
  while (cur !== res.sourceId) {
    const p = res.parent.get(cur);
    if (!p) break;
    steps.unshift({ from: p.from, to: cur, link: p.link });
    cur = p.from;
  }
  return steps;
}

/** 每个实体作为变更源时的影响力排行 */
export function rankInfluence(g, direction, depth) {
  return g.nodes
    .map(n => {
      const r = computeImpact(g, n.id, direction, depth);
      let sum = 0, high = 0;
      for (const [id, s] of r.score) {
        if (id === n.id) continue;
        sum += s;
        if (riskOf(s) === 'high') high++;
      }
      return { id: n.id, name: n.name, reach: r.hop.size - 1, index: sum, high };
    })
    .filter(r => r.reach > 0)
    .sort((a, b) => b.index - a.index);
}
