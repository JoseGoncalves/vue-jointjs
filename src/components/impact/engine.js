// 影响分析引擎 v2（对应设计文档 05）：
//   统一的类型化依赖图 + 变更类型状态机 + 最强路径（max-product Dijkstra）+ ε 阈值 + 证据级别 + 风险矩阵
// 输入既可以是 SOLVENT Insight 导出的 solvent-impact-graph/1，也可以是雏形的旧格式 JSON。

// ───────────────────────── 变更类型 ─────────────────────────
export const CHANGE_TYPES = [
  { key: 'ALTER_KEY', label: '修改主键', needsAttr: 'key', desc: '标识属性的取值规则或结构变化' },
  { key: 'ALTER_ATTR', label: '修改属性', needsAttr: 'any', desc: '类型、长度或数据域变化' },
  { key: 'DROP_ATTR', label: '删除属性', needsAttr: 'any', desc: '删除或重命名属性' },
  { key: 'ADD_REQ_ATTR', label: '新增必填属性', needsAttr: null, desc: '已有记录需要补值' },
  { key: 'ADD_OPT_ATTR', label: '新增可选属性', needsAttr: null, desc: '向后兼容的扩展' },
  { key: 'DROP_ENTITY', label: '删除实体', needsAttr: null, desc: '实体及其数据下线' },
  { key: 'ALTER_PDS', label: '修改目的/定义/范围', needsAttr: null, desc: '不改结构，只改语义' }
];
export const STATE_LABEL = {
  ALTER_KEY: '主键变更', ALTER_ATTR: '属性变更', DROP_ATTR: '属性失效', ADD_REQ_ATTR: '新增必填',
  ADD_OPT_ATTR: '新增可选', DROP_ENTITY: '删除', ALTER_PDS: '语义变更', REVIEW: '需复核', VIEW_UPDATE: '视图需更新'
};
// 实例（ABox）层面的变更类型名称：主键 = 实例名称
export const INSTANCE_CHANGE_LABEL = { ALTER_KEY: '重命名', DROP_ENTITY: '删除实例', ALTER_ATTR: '修改属性值', ALTER_PDS: '修改目的/定义/范围' };
export const MODES = [
  { key: 'impact', label: '影响分析', desc: '它变了，哪些对象需要修改或复核' },
  { key: 'trace', label: '依赖追溯', desc: '哪些对象发生同类变更时会影响它' },
  { key: 'neighbor', label: '关联邻域', desc: '无方向的关联范围，仅供参考，不计影响度' }
];
export const EVIDENCE_LABEL = { PROVEN: '已证实', REACHABLE: '可达', RELATED: '关联' };
export const RISK_LABEL = { high: '高', mid: '中', low: '低' };

const STRUCTURAL = new Set(['ALTER_KEY', 'ALTER_ATTR', 'DROP_ATTR', 'ADD_REQ_ATTR', 'DROP_ENTITY']);
const isModel = n => n.nodeType === 'PROCESS_MODEL' || n.nodeType === 'PRODUCT_MODEL';

// ───────────────────────── 建图 ─────────────────────────
const INSTANCE_ATTRS = [
  { name: '名称', identifier: true, domainName: 'DT_Name' },
  { name: '目的', identifier: false }, { name: '定义', identifier: false }, { name: '范围', identifier: false }
];

export function buildImpactGraph(raw, { instanceCounts = null } = {}) {
  const v2 = raw.format === 'solvent-impact-graph/1';
  const abox = raw.format === 'solvent-instance-graph/1';
  const nodes = raw.entities.map(e => {
    const attributes = abox ? INSTANCE_ATTRS : (e.attributes || []).map(a => ({ name: a.name, identifier: !!a.identifier, domainName: a.domainName }));
    return {
      id: String(e.id), name: e.name ?? String(e.id),
      // 实例图：type 是它所属的 TBox 实体类型
      entityType: abox ? e.type : null,
      nodeType: e.nodeType || (e.isView ? 'VIEW' : 'ERM_ENTITY'), modelType: e.modelType || null,
      isAssoc: !!e.isAssoc, isView: !!e.isView, purpose: e.目的 ?? e.purpose, definition: e.定义 ?? e.definition, scope: e.范围 ?? e.scope,
      source: e.source, attributeCount: e.attributeCount, crud: e.crud ?? null,
      instanceCount: instanceCounts ? instanceCounts[e.id] ?? null : null,
      attributes, keys: attributes.filter(a => a.identifier).map(a => a.name)
    };
  });
  const byId = new Map(nodes.map(n => [n.id, n]));

  let links;
  if (v2 || abox) {
    links = raw.edges
      .filter(e => byId.has(e.provider) && byId.has(e.dependent))
      .map(e => ({
        source: e.provider, target: e.dependent, kind: e.kind || 'FK',
        fkFields: e.fkFields || (e.kind === 'FK' ? [{ field: e.field, refAttribute: '名称' }] : []),
        roles: e.roles || 1, evidence: e.evidence, via: e.via, field: e.field
      }));
  } else {
    // 旧格式：source 依赖 target；组合/关联视为外键，泛化单独处理；平行边合并
    const seen = new Map();
    for (const r of raw.relationships) {
      const p = String(r.target), c = String(r.source);
      if (!byId.has(p) || !byId.has(c) || p === c) continue;
      const key = p + '\u0000' + c;
      if (seen.has(key)) { seen.get(key).roles++; continue; }
      const kind = r.type === 'Generalization' ? 'GEN' : 'FK';
      const keys = byId.get(p).keys;
      seen.set(key, { source: p, target: c, kind, roles: 1, fkFields: keys.map(k => ({ field: `${p}.${k}`, refAttribute: k })), unknownMapping: !keys.length });
    }
    links = [...seen.values()];
    // 旧数据没有关联表标记：名称形如 "A_B" 且其上级恰好包含 A、B 的，视为关联表
    const prov = new Map();
    for (const l of links) { if (!prov.has(l.target)) prov.set(l.target, new Set()); prov.get(l.target).add(l.source); }
    for (const n of nodes) {
      const parts = n.name.split('_');
      const ps = prov.get(n.id);
      if (parts.length >= 2 && ps && ps.size >= 2 && [...ps].every(p => parts.includes(byId.get(p).name))) n.isAssoc = true;
    }
  }

  const down = new Map(nodes.map(n => [n.id, []]));
  const up = new Map(nodes.map(n => [n.id, []]));
  const assoc = new Map(nodes.map(n => [n.id, []]));
  for (const l of links) {
    if (l.kind === 'ASSOC') {
      // 实例层的直接 N:M 关联（平台只返回了对端实例，没有中间关联记录）
      assoc.get(l.source).push({ to: l.target, via: l.via || '关联', links: [l] });
      assoc.get(l.target).push({ to: l.source, via: l.via || '关联', links: [l] });
      continue;
    }
    down.get(l.source).push({ to: l.target, link: l });
    up.get(l.target).push({ to: l.source, link: l });
  }
  // 关联表 T 的各个上级之间是 N:M 关系：作为一条虚拟边，经由 T
  for (const t of nodes) {
    if (!t.isAssoc) continue;
    const ends = up.get(t.id);
    for (const a of ends) for (const b of ends) {
      if (a.to !== b.to) assoc.get(a.to).push({ to: b.to, via: t.id, links: [a.link, b.link] });
    }
  }
  for (const n of nodes) {
    n.inDeg = up.get(n.id).length;
    n.outDeg = down.get(n.id).length;
    n.degree = n.inDeg + n.outDeg;
  }
  const g = {
    nodes, links, byId, down, up, assoc, v2, abox, source: raw.source || null, name: raw.group_name,
    gaps: raw.gaps || [], diagrams: raw.diagrams || []
  };
  computeImportance(g);
  return g;
}

// ───────────────────────── 重要性（用于风险矩阵）─────────────────────────
function computeImportance(g) {
  const desc = new Map();
  for (const n of g.nodes) {
    const seen = new Set([n.id]);
    const q = [n.id];
    for (let i = 0; i < q.length; i++) for (const e of g.down.get(q[i])) if (!seen.has(e.to)) { seen.add(e.to); q.push(e.to); }
    desc.set(n.id, seen.size - 1);
  }
  const use = new Map(g.nodes.map(n => [n.id, new Set(g.assoc.get(n.id).map(a => a.to)).size]));
  const maxD = Math.log1p(Math.max(1, ...desc.values()));
  const maxU = Math.log1p(Math.max(1, ...use.values()));
  // 有实例数时（来自平台 describe_node），把数据规模作为第三个分量
  const hasCounts = g.nodes.some(n => n.instanceCount != null);
  const maxC = Math.log1p(Math.max(1, ...g.nodes.map(n => n.instanceCount || 0)));
  for (const n of g.nodes) {
    n.descendants = desc.get(n.id);
    n.usage = use.get(n.id);
    const d = Math.log1p(n.descendants) / maxD, u = Math.log1p(n.usage) / maxU;
    n.importance = hasCounts
      ? 0.4 * d + 0.3 * u + 0.3 * (Math.log1p(n.instanceCount || 0) / maxC)
      : 0.55 * d + 0.45 * u;
  }
  // 按分位数分档：前 15% 为高，接下来 35% 为中
  const sorted = g.nodes.map(n => n.importance).sort((a, b) => b - a);
  const hiT = sorted[Math.floor(sorted.length * 0.15)] ?? 1;
  const midT = sorted[Math.floor(sorted.length * 0.5)] ?? 1;
  for (const n of g.nodes) n.importanceTier = n.importance >= hiT && n.importance > 0 ? 'high' : n.importance >= midT && n.importance > 0 ? 'mid' : 'low';
}

const RISK_MATRIX = {
  high: { low: 'mid', mid: 'high', high: 'high' },
  mid: { low: 'low', mid: 'mid', high: 'high' },
  low: { low: 'low', mid: 'low', high: 'mid' }
};
export function riskOf(score, importanceTier) {
  const band = score >= 0.7 ? 'high' : score >= 0.3 ? 'mid' : 'low';
  return RISK_MATRIX[band][importanceTier || 'mid'];
}

// ───────────────────────── 传播规则 ─────────────────────────
// 返回 null（不传播）或 { k, type, attr, proven, rule }
function rule(state, kind, from, to, edge, opts) {
  const t = state.type;
  // 视图（WFM 等模型图）：图按名称引用元素，重命名/删除时图必须同步；其余变更不改变图
  if (edge.kind === 'VIEW') {
    if (kind !== 'DOWN') return null;
    if (t === 'ALTER_KEY' || t === 'DROP_ENTITY') return { k: 1, type: 'VIEW_UPDATE', proven: true, rule: `${to.name} 按名称引用了「${from.name}」（${edge.field || '节点'}）→ 图需同步更新` };
    if (t === 'REVIEW' || t === 'ALTER_PDS' || t === 'ADD_REQ_ATTR') return { k: 0.3, type: 'REVIEW', proven: false, rule: '流程图中的该节点需复核' };
    return null;
  }
  // 流程顺序（WFM 中 任务 → 后续任务）：前序任务的产出变化，后续任务需复核衔接
  if (edge.kind === 'FLOW') {
    if (kind !== 'DOWN') return null;
    if (t === 'DROP_ENTITY') return { k: 0.6, type: 'REVIEW', proven: false, rule: `流程图 ${edge.via} 中前序任务被删除 → 衔接断开` };
    if (t === 'ALTER_ATTR' || t === 'DROP_ATTR' || t === 'ADD_REQ_ATTR') return { k: 0.3, type: 'REVIEW', proven: false, rule: `流程图 ${edge.via} 中前序任务的产出可能变化` };
    return null;
  }
  if (kind === 'DOWN') {
    // 上级 → 下级：下级持有上级标识的外键
    const gen = edge.kind === 'GEN';
    // 实例记录缺少外键字段、关系只能从显示标签恢复：改名不会破坏外键，但关系需要人工核对
    if (edge.evidence === 'label' && (t === 'ALTER_KEY' || t === 'DROP_ENTITY')) {
      return { k: 0.9, type: 'REVIEW', proven: false, rule: `记录缺少外键字段 ${edge.field}，仅凭显示标签关联 → 需核对并补齐外键` };
    }
    if (t === 'ALTER_KEY') {
      const fk = edge.fkFields.find(f => f.refAttribute === state.attr || f.field === state.attr) || edge.fkFields[0];
      const field = fk ? fk.field : `${from.name}.${state.attr || '标识'}`;
      if (edge.unknownMapping) return { k: 0.8, type: 'ALTER_ATTR', attr: field, proven: false, rule: '引用上级（缺少外键映射，按可能命中处理）' };
      return opts.cascade || gen
        ? { k: 1, type: 'ALTER_KEY', attr: field, proven: true, rule: `外键 ${field} 是复合主键的一部分 → 主键随之变化` }
        : { k: 1, type: 'ALTER_ATTR', attr: field, proven: true, rule: `外键 ${field} 引用被修改的标识 → 同步修改` };
    }
    if (t === 'DROP_ENTITY') {
      return opts.cascade || gen
        ? { k: 1, type: 'DROP_ENTITY', proven: true, rule: '标识依赖上级 → 级联失效' }
        : { k: 1, type: 'DROP_ATTR', attr: edge.fkFields[0]?.field, proven: true, rule: '外键指向的对象被删除 → 外键失效' };
    }
    if (gen && (t === 'ALTER_ATTR' || t === 'DROP_ATTR' || t === 'ADD_REQ_ATTR')) return { k: 0.9, type: t, attr: state.attr, proven: false, rule: '子类继承父类属性' };
    if (gen && t === 'ADD_OPT_ATTR') return { k: 0.6, type: t, proven: false, rule: '子类继承新增属性' };
    if ((t === 'ALTER_ATTR' || t === 'DROP_ATTR') && edge.fkFields.some(f => f.refAttribute === state.attr)) {
      return { k: 1, type: 'ALTER_ATTR', attr: `${from.name}.${state.attr}`, proven: true, rule: `外键 ${from.name}.${state.attr} 命中` };
    }
    if (t === 'ALTER_PDS' && isModel(from) && isModel(to)) return { k: 0.2, type: 'ALTER_PDS', proven: false, rule: '下级的定义承接上级语义' };
    return null; // 非标识属性变更不会经外键向下传播（外键只引用标识）
  }
  if (kind === 'UP') {
    // 下级 → 上级：流程/产品模型按层级上卷复核；数据实体基本不受影响
    const rollUp = isModel(to) && (isModel(from) || from.isAssoc);
    if (rollUp) {
      if (STRUCTURAL.has(t)) return { k: 0.5, type: 'REVIEW', proven: false, rule: '下层结构变化 → 上层需复核' };
      if (t === 'REVIEW') return { k: 0.6, type: 'REVIEW', proven: false, rule: '复核需求逐层上卷' };
      if (t === 'ALTER_PDS') return { k: 0.3, type: 'REVIEW', proven: false, rule: '上层定义需与下层保持一致' };
      if (t === 'ADD_OPT_ATTR') return { k: 0.15, type: 'REVIEW', proven: false, rule: '下层扩展，上层知悉' };
      return null;
    }
    if (t === 'DROP_ENTITY') return { k: 0.3, type: 'REVIEW', proven: false, rule: '上级失去一类下级对象' };
    return null;
  }
  // ASSOC：经关联表的 N:M 关系
  // 步骤_实体 等记录带 CRUD 标记时，区分"写入方"和"读取方"（与 BRM 的读写语义一致）
  if (edge.crud != null && (from.entityType === '步骤' || to.entityType === '步骤')) {
    const writes = /[CUD]/.test(edge.crud), reads = /R/.test(edge.crud);
    const flags = edge.crud || '无';
    if (to.entityType === '步骤') {
      // 实体（或其他被使用对象）变了 → 使用它的步骤
      const k = { ALTER_KEY: writes ? 0.6 : 0.4, DROP_ENTITY: 0.8, ALTER_ATTR: writes ? 0.5 : 0.35, DROP_ATTR: writes ? 0.5 : 0.35, ADD_REQ_ATTR: writes ? 0.6 : 0.1, ADD_OPT_ATTR: writes ? 0.2 : 0.05, ALTER_PDS: 0.15 }[t] || 0;
      if (!k) return null;
      return { k, type: 'REVIEW', proven: false, rule: `步骤经 ${edge.via} ${writes ? '写入' : reads ? '读取' : '使用'}该对象（CRUD=${flags}）→ 步骤需复核` };
    }
    // 步骤变了 → 它写入/读取的对象
    const k = { ALTER_ATTR: writes ? 0.4 : 0.05, DROP_ENTITY: writes ? 0.5 : 0.1, ADD_REQ_ATTR: writes ? 0.3 : 0, REVIEW: writes ? 0.3 : 0 }[t] || 0;
    if (!k) return null;
    return { k, type: 'REVIEW', proven: false, rule: `步骤${writes ? '写入' : '读取'}该对象（CRUD=${flags}）→ ${writes ? '数据可能随之变化' : '影响很小'}` };
  }
  const proc = isModel(from) && isModel(to);
  const table = {
    ALTER_KEY: 0.3, DROP_ENTITY: 0.7, ALTER_ATTR: 0.35, DROP_ATTR: 0.35, ADD_REQ_ATTR: 0.3,
    ADD_OPT_ATTR: 0.1, ALTER_PDS: 0.15, REVIEW: proc ? 0.5 : 0
  };
  const k = table[t] || 0;
  if (!k) return null;
  const why = {
    ALTER_KEY: '关联记录的外键随之变化，另一端需复核关联',
    DROP_ENTITY: '另一端失去这条关联',
    REVIEW: '流程上关联的对象需同步复核',
    ALTER_PDS: '关联方的语义理解可能变化'
  }[t] || '使用方需复核（如步骤的输入输出）';
  return { k, type: 'REVIEW', proven: false, rule: `经关联表 ${edge.via}：${why}` };
}

function normalizeChange(g, sourceId, changeType, attr) {
  const n = g.byId.get(sourceId);
  let type = changeType, a = attr;
  if ((type === 'ALTER_ATTR' || type === 'DROP_ATTR') && a && n.keys.includes(a)) type = 'ALTER_KEY';
  if (type === 'ALTER_KEY' && !(a && n.keys.includes(a))) a = n.keys[0] || null;
  return { type, attr: a };
}

// ───────────────────────── 传播：最强路径 ─────────────────────────
class MaxHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p].s >= a[i].s) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].s > a[m].s) m = l; if (r < a.length && a[r].s > a[m].s) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
}

function* neighbors(g, u) {
  for (const e of g.down.get(u)) yield { kind: 'DOWN', to: e.to, edge: e.link, links: [e.link] };
  for (const e of g.up.get(u)) yield { kind: 'UP', to: e.to, edge: e.link, links: [e.link] };
  // 注：VIEW / FLOW 边的方向语义在 rule() 中处理（反向一律不传播）
  for (const e of g.assoc.get(u)) yield { kind: 'ASSOC', to: e.to, edge: { via: e.via }, links: e.links, via: e.via };
}

/**
 * 从变更源出发的影响分析。
 * 返回 Map 结构与雏形的视觉层兼容：sourceId / hop / score / edges / layers，另加 evidence / state / steps / risk。
 */
export function analyzeImpact(g, sourceId, { changeType = 'ALTER_KEY', attr = null, cascade = true, epsilon = 0.1 } = {}) {
  const opts = { cascade };
  const start = normalizeChange(g, sourceId, changeType, attr);
  const key = (id, t) => id + '|' + t;
  const best = new Map(); // stateKey -> {s, node, state, proven, prev, step, hop}
  const heap = new MaxHeap();
  const s0 = { s: 1, node: sourceId, state: start, proven: true, prev: null, step: null, hop: 0 };
  best.set(key(sourceId, start.type), s0);
  heap.push(s0);
  const arrivals = new Map(); // node -> 有效入边数（汇聚度）
  while (heap.size) {
    const cur = heap.pop();
    if (best.get(key(cur.node, cur.state.type)) !== cur) continue;
    const from = g.byId.get(cur.node);
    for (const nb of neighbors(g, cur.node)) {
      if (nb.to === sourceId) continue;
      const to = g.byId.get(nb.to);
      const viaNode = nb.via ? g.byId.get(nb.via) : null;
      const r = rule(cur.state, nb.kind, from, to, { ...nb.edge, via: nb.via ?? nb.edge.via, crud: viaNode?.crud }, opts);
      if (!r) continue;
      const s = cur.s * r.k;
      if (s < epsilon) continue;
      arrivals.set(nb.to, (arrivals.get(nb.to) || 0) + 1);
      const k2 = key(nb.to, r.type);
      const old = best.get(k2);
      const proven = cur.proven && r.proven;
      if (old && (old.s > s || (old.s === s && (old.proven || !proven) && old.hop <= cur.hop + 1))) continue;
      const nx = {
        s, node: nb.to, state: { type: r.type, attr: r.attr }, proven, prev: cur, hop: cur.hop + 1,
        step: { from: cur.node, to: nb.to, kind: nb.kind, via: nb.via, links: nb.links, link: nb.links[0], rule: r.rule, k: r.k, stateFrom: cur.state.type, stateTo: r.type, attrFrom: cur.state.attr ?? null, attrTo: r.attr ?? null }
      };
      best.set(k2, nx);
      heap.push(nx);
    }
  }
  // 每个节点取最强状态（同分优先已证实）
  const top = new Map();
  for (const st of best.values()) {
    const o = top.get(st.node);
    if (!o || st.s > o.s || (st.s === o.s && st.proven && !o.proven)) top.set(st.node, st);
  }
  return packResult(g, sourceId, 'impact', top, arrivals, start);
}

function packResult(g, sourceId, mode, top, arrivals, start) {
  const hop = new Map(), score = new Map(), evidence = new Map(), state = new Map(), steps = new Map(), risk = new Map(), convergence = new Map();
  const edges = [];
  for (const [id, st] of top) {
    hop.set(id, st.hop);
    score.set(id, st.s);
    evidence.set(id, st.proven ? 'PROVEN' : 'REACHABLE');
    state.set(id, st.state.type);
    convergence.set(id, arrivals?.get(id) || 0);
    const chain = [];
    for (let c = st; c && c.step; c = c.prev) chain.unshift(c.step);
    steps.set(id, chain);
    if (id !== sourceId) risk.set(id, riskOf(st.s, g.byId.get(id).importanceTier));
  }
  // 传播边：每个受影响节点的最强入边（用于粒子和连线高亮）
  for (const [id, chain] of steps) {
    if (!chain.length) continue;
    const s = chain[chain.length - 1];
    edges.push({ from: s.from, to: id, link: s.link, links: s.links, hop: hop.get(id), proven: evidence.get(id) === 'PROVEN' });
  }
  const layers = [];
  for (const [id, h] of hop) (layers[h] ||= []).push(id);
  for (let i = 0; i < layers.length; i++) layers[i] ||= [];
  return { mode, sourceId, start, hop, score, evidence, state, steps, risk, convergence, edges, layers, paths: convergence };
}

/** 依赖追溯：对每个其他对象做一次同类变更，看它能否影响目标 */
export function traceDependencies(g, targetId, opts) {
  const top = new Map();
  top.set(targetId, { s: 1, node: targetId, state: { type: 'TARGET' }, proven: true, prev: null, step: null, hop: 0 });
  for (const n of g.nodes) {
    if (n.id === targetId) continue;
    if (opts.changeType === 'ALTER_KEY' && !n.keys.length) continue;
    const r = analyzeImpact(g, n.id, { ...opts, attr: null });
    if (!r.score.has(targetId)) continue;
    // 把 n → … → target 的链反过来挂在 n 上：n 是"会影响目标的上游"
    const chain = r.steps.get(targetId);
    top.set(n.id, { s: r.score.get(targetId), node: n.id, state: { type: r.start.type }, proven: r.evidence.get(targetId) === 'PROVEN', hop: chain.length, chain });
  }
  const res = packResult(g, targetId, 'trace', new Map([...top].map(([id, st]) => [id, { ...st, step: null }])), null, { type: 'TARGET' });
  // 追溯模式的解释链方向是 上游 → 目标
  for (const [id, st] of top) if (st.chain) res.steps.set(id, st.chain);
  res.edges = [];
  for (const [id, chain] of res.steps) {
    if (!chain.length) continue;
    const s = chain[0];
    res.edges.push({ from: id, to: s.to === targetId ? targetId : s.to, link: s.link, links: s.links, hop: res.hop.get(id), proven: res.evidence.get(id) === 'PROVEN' });
  }
  return res;
}

/** 关联邻域：无方向 BFS，不计影响度 */
export function neighborhood(g, sourceId, depth = 2) {
  const top = new Map([[sourceId, { s: 1, node: sourceId, state: { type: 'SOURCE' }, proven: true, prev: null, step: null, hop: 0 }]]);
  let frontier = [sourceId];
  for (let d = 1; d <= depth && frontier.length; d++) {
    const next = [];
    for (const u of frontier) {
      for (const nb of neighbors(g, u)) {
        if (top.has(nb.to)) continue;
        const prev = top.get(u);
        top.set(nb.to, {
          s: 0.35, node: nb.to, state: { type: 'RELATED' }, proven: false, hop: d, prev,
          step: { from: u, to: nb.to, kind: nb.kind, via: nb.via, links: nb.links, link: nb.links[0], rule: nb.kind === 'ASSOC' ? `经关联表 ${nb.via}` : nb.kind === 'DOWN' ? '下级' : '上级', k: 1, stateFrom: 'RELATED', stateTo: 'RELATED' }
        });
        next.push(nb.to);
      }
    }
    frontier = next;
  }
  const res = packResult(g, sourceId, 'neighbor', top, null, { type: 'SOURCE' });
  for (const id of res.evidence.keys()) if (id !== sourceId) res.evidence.set(id, 'RELATED');
  res.risk.clear();
  return res;
}

/**
 * 面向 AI / Tool 的结果：纯数据，不含任何视觉信息。
 * 字段与 SOLVENT Insight 的 ImpactResult 对齐，并按设计文档 05 §9.1 扩展（score / evidence / risk / steps）。
 * 约定：只有 evidence = PROVEN 的对象可以表述为"必须修改"；score 只用于排序和聚焦。
 */
export function toToolResult(g, res, ctx = {}) {
  const src = g.byId.get(res.sourceId);
  const typeOf = n => n.entityType || n.id;
  const items = [];
  for (const [id, h] of res.hop) {
    if (h === 0) continue;
    const n = g.byId.get(id);
    const steps = res.steps.get(id) || [];
    items.push({
      name: n.name,
      entityType: typeOf(n),
      level: g.abox ? 'ABOX_INSTANCE' : 'TBOX_ENTITY',
      isAssociation: n.isAssoc || undefined,
      isView: n.isView || undefined,
      depth: h,
      score: +res.score.get(id).toFixed(3),
      evidence: res.evidence.get(id),
      risk: res.risk.get(id) ? res.risk.get(id).toUpperCase() : undefined,
      changeType: res.state.get(id),
      instanceCount: n.instanceCount ?? undefined,
      path: steps.length ? [g.byId.get(steps[0].from).name, ...steps.map(s => g.byId.get(s.to).name)] : [],
      steps: steps.map(s => ({
        from: g.byId.get(s.from).name, to: g.byId.get(s.to).name,
        edge: s.kind === 'ASSOC' ? 'ASSOCIATION' : { VIEW: 'VIEW', FLOW: 'FLOW' }[s.link?.kind] || (s.kind === 'UP' ? 'ROLL_UP' : 'FK_REF'),
        via: s.via || s.link?.field || undefined, rule: s.rule, k: s.k, change: `${s.stateFrom}→${s.stateTo}`,
        // 逐跳字段：出发时变更落在哪个字段、到达时落在哪个字段（未知为 undefined）
        fieldFrom: s.attrFrom || undefined, fieldTo: s.attrTo || undefined
      }))
    });
  }
  items.sort((a, b) => (a.evidence === b.evidence ? 0 : a.evidence === 'PROVEN' ? -1 : 1) || b.score - a.score || a.depth - b.depth);
  const proven = items.filter(i => i.evidence === 'PROVEN');
  const reach = items.filter(i => i.evidence === 'REACHABLE');
  const weighted = items.reduce((s, i) => s + i.score, 0) / Math.max(1, g.nodes.length - 1);
  return {
    analysisType: g.abox ? 'ABOX_INSTANCE' : 'TBOX_STRUCTURAL',
    engine: 'impact-v2',
    mode: res.mode,
    source: { name: src.name, entityType: typeOf(src), attribute: g.abox ? undefined : res.start?.attr || undefined },
    change: res.mode === 'impact' ? { type: res.start.type, requestedType: ctx.changeType } : undefined,
    parameters: { epsilon: ctx.epsilon, keyCascade: ctx.cascade },
    summary: {
      mustModify: proven.length,
      needReview: reach.filter(i => i.risk === 'HIGH' || i.risk === 'MID').length,
      highRisk: items.filter(i => i.risk === 'HIGH').length,
      affected: items.length,
      weightedCoverage: +weighted.toFixed(3),
      affectedInstances: g.abox ? undefined : Math.round(items.reduce((s, i) => s + (i.instanceCount || 0) * i.score, 0)) || undefined
    },
    items,
    coverage: {
      // 未覆盖不等于无影响（沿用平台 ImpactCoverage 口径）
      dataSource: g.source || undefined,
      knownGaps: g.gaps.length ? Object.entries(g.gaps.reduce((m, x) => ((m[x.type] = (m[x.type] || 0) + 1), m), {})).map(([type, count]) => ({ type, count })) : [],
      notAssessed: g.abox ? ['BRM 业务规则图（步骤读写实体的权威来源）当前无法通过 MCP 读取，步骤-实体关系取自 #步骤_X 关联表'] : ['实例层（ABox）影响需在实例图上分析']
    },
    statement: '已证实（PROVEN）= 整条链都是命中的外键或按名称的视图引用，必须修改；可达（REACHABLE）= 需要人工评估。score 仅用于排序。'
  };
}

/** 影响力排行：每个对象作为变更源，按 Σ影响度 与"必须处理"数排序 */
export function rankInfluence(g, opts, { candidates = 120 } = {}) {
  // 每个候选都要跑一次完整传播，代价是 O(候选数 × 子图)。只评估度数最高的若干枢纽，避免随数据量平方增长。
  const pool = g.nodes.length <= candidates
    ? g.nodes
    : [...g.nodes].filter(n => !n.isAssoc).sort((a, b) => b.degree - a.degree).slice(0, candidates);
  const rows = [];
  for (const n of pool) {
    if (n.isAssoc) continue;
    if (opts.changeType === 'ALTER_KEY' && !n.keys.length) continue;
    const r = analyzeImpact(g, n.id, { ...opts, attr: null });
    let sum = 0, must = 0;
    for (const [id, s] of r.score) {
      if (id === n.id) continue;
      sum += s;
      if (r.evidence.get(id) === 'PROVEN') must++;
    }
    if (r.score.size > 1) rows.push({ id: n.id, name: n.name, reach: r.score.size - 1, index: sum, must });
  }
  return rows.sort((a, b) => b.index - a.index);
}
