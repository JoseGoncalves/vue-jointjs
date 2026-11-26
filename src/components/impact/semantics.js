// 语义编码（原型）：节点类型 → 形状；名称中的"动词 + 业务对象" → 动作 / 对象图标；动作 → 信贷生命周期阶段 → 流水线坐标。
// 词典针对银行业务（贷款、信用卡）。只依赖节点的 entityType / name，渲染层和分析引擎都不需要知道这里的规则。

// ───────────── 形状：按结构类型 ─────────────
// shape 是 scene.js 中几何体工厂的键；layer 是流水线布局中的层
export const KIND_META = {
  domain: { label: '业务领域', shape: 'hex', glyph: '⬢', layer: 'domain' },
  stream: { label: '价值流', shape: 'bar', glyph: '▬', layer: 'stream' },
  activity: { label: '活动', shape: 'plate', glyph: '⬭', layer: 'activity' },
  task: { label: '任务', shape: 'cube', glyph: '■', layer: 'task' },
  step: { label: '步骤', shape: 'tile', glyph: '▫', layer: 'step' },
  role: { label: '角色', shape: 'cone', glyph: '▲', layer: 'actor' },
  event: { label: '事件', shape: 'diamond', glyph: '◆', layer: 'actor' },
  component: { label: '业务组件', shape: 'capsule', glyph: '⬮', layer: 'actor' },
  entity: { label: '实体', shape: 'cylinder', glyph: '⛁', layer: 'data' },
  bizobject: { label: '业务对象', shape: 'drum', glyph: '⛃', layer: 'data' },
  product: { label: '产品', shape: 'gem', glyph: '◈', layer: 'data' },
  view: { label: 'WFM 视图', shape: 'card', glyph: '▭', layer: 'view' },
  assoc: { label: '关联记录', shape: 'dot', glyph: '·', layer: 'assoc' },
  other: { label: '其他', shape: 'sphere', glyph: '●', layer: 'data' }
};

const KIND_BY_TYPE = {
  公司: 'domain', 业务领域: 'domain', 价值流: 'stream', 活动: 'activity', 任务: 'task', 步骤: 'step',
  角色: 'role', 事件: 'event', 业务组件: 'component', 监管规则: 'event',
  实体: 'entity', 属性: 'entity', 业务对象: 'bizobject',
  产品: 'product', 产品组: 'product', 产品条件: 'product',
  渠道: 'entity', 渠道分类: 'entity', 客户细分: 'entity', 客户分类: 'entity',
  WFM: 'view', BRM: 'view'
};

export function classifyKind(n) {
  if (n.isView) return 'view';
  // 实例图用 entityType（所属的 TBox 类型）；本体图里节点名本身就是类型名
  const t = n.entityType || n.name;
  if (KIND_BY_TYPE[t]) return KIND_BY_TYPE[t];
  if (n.isAssoc || /^[^_]+_[^_]+$/.test(t)) return 'assoc';
  // 本体图（没有 entityType）里每个类型都是一张 ERM 实体表：有属性就画成表格板
  if (!n.entityType && n.attributes?.length) return 'entity';
  if (n.nodeType === 'ENTITY_MODEL' || n.nodeType === 'ERM_ENTITY') return 'entity';
  if (n.nodeType === 'PRODUCT_MODEL') return 'product';
  return 'other';
}

// ───────────── 动作（动词）与业务对象（宾语） ─────────────
// 中文业务名称以"动词 + 宾语"为主：取最早出现的关键词，位置相同时取更长的词
function earliestHit(name, table) {
  let best = null;
  for (const [key, words] of table) {
    for (const w of words) {
      const i = name.indexOf(w);
      if (i < 0) continue;
      if (!best || i < best.i || (i === best.i && w.length > best.len)) best = { key, i, len: w.length, word: w };
    }
  }
  return best;
}
const earliest = (name, table) => earliestHit(name, table)?.key ?? null;

export const ACTION_META = {
  intake: { label: '受理', icon: '📥' },
  verify: { label: '核查', icon: '🔍' },
  assess: { label: '评估', icon: '📊' },
  approve: { label: '审批', icon: '✅' },
  sign: { label: '签约', icon: '✍️' },
  fund: { label: '资金', icon: '💰' },
  authorize: { label: '授权/额度', icon: '🔑' },
  maintain: { label: '建立/维护', icon: '📝' },
  notify: { label: '通知/出具', icon: '📤' },
  monitor: { label: '监控/贷后', icon: '📡' },
  close: { label: '终止/归档', icon: '🗄️' }
};
const ACTION_WORDS = [
  ['intake', ['受理', '申请', '接收', '接受', '获取', '收集', '提交', '进件', '登记', '填写', '录入']],
  ['verify', ['核查', '核实', '核验', '核保', '检查', '调查', '尽职', '查询', '确认', '面签', '补面签', '识别', '验证', '回访', '公证']],
  ['assess', ['评估', '评级', '测算', '计算', '定价', '分析', '预测', '计息', '结计', '分摊']],
  ['approve', ['审核', '审批', '审查', '批准', '复核', '决策']],
  ['sign', ['签署', '签订', '签发', '签章', '签约', '制作']],
  ['fund', ['发放', '放款', '支用', '出账', '划款', '支付', '扣款', '偿还', '还款', '退还', '退货', '归集', '提取', '清算', '归还', '拨付', '回收', '划转', '缴存', '支取', '转移', '收取', '申领', '放行', '转列']],
  ['authorize', ['授权', '授信', '额度', '占用']],
  ['maintain', ['建立', '创建', '记录', '维护', '更新', '调整', '保存', '设置', '制定', '设计', '提升', '变更', '制卡', '更换', '处理', '分配', '筹备']],
  ['notify', ['通知', '发送', '提供', '出具', '打印', '账单', '报告']],
  ['monitor', ['贷后', '保后', '监控', '监测', '催收', '预警', '跟踪', '考核', '检视', '处置']],
  ['close', ['终止', '注销', '结清', '归档', '关闭', '销户', '结项']]
];
export const classifyAction = name => earliest(name || '', ACTION_WORDS);

export const OBJECT_META = {
  customer: { label: '客户', icon: '👤' },
  contract: { label: '合约/合同', icon: '📄' },
  card: { label: '卡', icon: '💳' },
  account: { label: '账户', icon: '🏦' },
  limit: { label: '额度', icon: '📏' },
  collateral: { label: '押品/担保', icon: '🏠' },
  transaction: { label: '交易/款项', icon: '🧾' },
  product: { label: '产品/价格', icon: '📦' },
  document: { label: '材料/档案', icon: '🗂️' },
  risk: { label: '风险/信用', icon: '⚠️' }
};
const OBJECT_WORDS = [
  ['customer', ['客户', '个人', '借款人', '申请人', '企业', '应聘', '员工']],
  ['contract', ['合同', '合约', '协议']],
  ['card', ['信用卡', '贷记卡', '卡片', '制卡', '卡']],
  ['account', ['账户', '账号', '客户账']],
  ['limit', ['额度', '授信']],
  ['collateral', ['抵押', '押品', '担保', '质押', '房产', '仓储']],
  ['transaction', ['交易', '流水', '消费', '款项', '资金', '存款', '贷款']],
  ['product', ['产品', '价格', '费息', '利率', '费率', '资管计划']],
  ['document', ['材料', '资料', '证件', '影像', '档案', '文件', '申请表', '报名信息']],
  ['risk', ['风险', '信用', '资信', '涉诉', '工商', '能耗']]
];
// 对象取"最具体"的：在动词之后出现的第一个对象词
export function classifyObject(name) {
  name = name || '';
  return earliest(name, OBJECT_WORDS);
}

// ───────────── 流水线：信贷生命周期阶段 ─────────────
export const STAGES = [
  { key: 'apply', label: '申请受理' },
  { key: 'investigate', label: '调查核查' },
  { key: 'approve', label: '评估审批' },
  { key: 'sign', label: '签约' },
  { key: 'fund', label: '放款 / 授权' },
  { key: 'service', label: '贷后 / 账务' },
  { key: 'close', label: '终止' },
  { key: 'manage', label: '管理 / 策略' }
];
// 生命周期阶段（有先后）的个数；其后是横向分组，不参与流程箭头
export const LIFECYCLE_COUNT = 7;
export const AMBIG_STAGE = STAGES.length; // 相邻证据相持：跨阶段 / 待确认
export const OTHER_STAGE = STAGES.length + 1; // 信息不足：未归类
export function stageLabel(idx) {
  if (idx === AMBIG_STAGE) return '跨阶段 / 待确认';
  if (idx === OTHER_STAGE || idx == null) return '未归类';
  return STAGES[idx].label;
}
/** 阶段编号固定，不随当前子图有哪些列而变；横向分组不编号 */
export function stageNumber(idx) {
  return idx < LIFECYCLE_COUNT ? idx + 1 : null;
}
const STAGE_WORDS = [
  [0, ['受理', '申请', '进件', '营销', '获取', '收集', '登记', '填写', '接受', '接收', '提交']],
  [1, ['调查', '核查', '核实', '核保', '尽职', '检查', '现场', '面签', '查询']],
  [2, ['评估', '评级', '审核', '审批', '审查', '授信', '定价', '风险', '决策', '测算']],
  [3, ['合同', '合约', '签署', '签订', '签发', '签章', '签约', '协议']],
  [4, ['放款', '发放', '支用', '出账', '额度', '授权', '占用', '拨付', '放行', '划转', '制卡', '申领']],
  [5, ['贷后', '保后', '还款', '偿还', '账单', '交易', '记账', '催收', '维护', '调整', '服务', '退还', '退货', '归集', '提取', '账务', '归还', '回收', '结计', '分摊', '收取', '缴存', '支取', '转移', '争议', '回访', '更换', '处置', '转列']],
  [6, ['终止', '结清', '注销', '归档', '销户', '结项']],
  // 不属于单笔业务生命周期的管理类活动：单独一列，而不是混进"未归类"
  [7, ['制定', '策略', '考核', '绩效', '政策', '设计', '模板', '筹备', '团队', '组建', '提升']]
];
// 强信号词：出现即决定阶段，不论位置（"受理保后事项"属于贷后，不属于受理）
const STRONG_STAGE = [
  [6, ['结清', '终止', '注销', '销户', '结项']],
  [5, ['贷后', '保后', '催收']]
];
/** 返回 { stage, word }：命中的阶段与命中的词（作为定位依据展示给读者）；未命中返回 null */
export function classifyStageHit(name) {
  name = name || '';
  for (const [stage, words] of STRONG_STAGE) {
    const w = words.find(x => name.includes(x));
    if (w) return { stage, word: w };
  }
  const h = earliestHit(name, STAGE_WORDS);
  return h ? { stage: h.key, word: h.word } : null;
}
export const classifyStage = name => classifyStageHit(name)?.stage ?? null;

export const LAYERS = [
  { key: 'view', label: 'WFM 视图', y: 230 },
  { key: 'domain', label: '业务领域', y: 185 },
  { key: 'stream', label: '价值流', y: 140 },
  { key: 'actor', label: '角色 / 事件', y: 95 },
  { key: 'activity', label: '活动', y: 55 },
  { key: 'task', label: '任务', y: 20 },
  { key: 'step', label: '步骤', y: -15 },
  { key: 'assoc', label: '关联记录', y: -50 },
  { key: 'data', label: '数据层（实体 / 业务对象 / 产品）', y: -100 }
];
const LAYER_Y = Object.fromEntries(LAYERS.map(l => [l.key, l.y]));

export const STAGE_GAP = 220;
const CELL = 22; // 同一格内节点间距
const CELL_COLS = 5; // 每格沿 X 最多几列，其余沿 Z 排开

/** 给节点打上语义标签（就地写入 n.sem，供渲染、提示、布局使用） */
export function annotate(n) {
  if (n.sem && n.sem.name === n.name) return n.sem;
  const kind = classifyKind(n);
  const textual = kind === 'task' || kind === 'activity' || kind === 'step' || kind === 'stream' || kind === 'event';
  const hit = kind === 'view' ? null : classifyStageHit(n.name);
  n.sem = {
    name: n.name,
    kind,
    action: textual ? classifyAction(n.name) : null,
    object: kind === 'role' ? null : classifyObject(n.name),
    stage: hit ? hit.stage : null,
    stageWord: hit ? hit.word : null
  };
  return n.sem;
}

const endId = x => (x && typeof x === 'object' ? x.id : x);

/**
 * 流水线布局：X = 生命周期阶段，Y = 结构层，Z = 同格内展开。
 * 名称里没有阶段关键词的节点（如"建立客户并保留客户证件资料"、实体）取相邻对象中最多的阶段；
 * 最多的阶段有并列时判为"跨阶段 / 待确认"，不取均值（均值会落进没有任何证据的中间阶段）。
 * 每个节点的定位依据写入 n.sem.stageBy：name（名称命中）| inferred（相邻推断）| ambiguous（相持）| none。
 * 返回 { pos: Map(id → {x,y,z}), stages: 实际用到的阶段列, layers: 实际用到的层, bounds }
 */
export function computePipelineLayout(nodes, links, { sizeOf = null } = {}) {
  const ids = new Set(nodes.map(n => n.id));
  const adj = new Map(nodes.map(n => [n.id, []]));
  for (const l of links) {
    const a = endId(l.source), b = endId(l.target);
    if (!ids.has(a) || !ids.has(b) || a === b) continue;
    adj.get(a).push(b);
    adj.get(b).push(a);
  }
  const stage = new Map();
  const basis = new Map(); // id → { by, word?, count?, stages? }
  for (const n of nodes) {
    const sem = annotate(n);
    if (sem.stage !== null) {
      stage.set(n.id, sem.stage);
      basis.set(n.id, { by: 'name', word: sem.stageWord });
    }
  }
  // 众数；并列返回 null
  const majority = vals => {
    const cnt = new Map();
    for (const v of vals) cnt.set(v, (cnt.get(v) || 0) + 1);
    const sorted = [...cnt].sort((a, b) => b[1] - a[1]);
    if (sorted.length > 1 && sorted[0][1] === sorted[1][1]) return { tie: sorted.filter(x => x[1] === sorted[0][1]).map(x => x[0]) };
    return { stage: sorted[0][0] };
  };
  // 结构上层（领域、价值流）跨越多个阶段：不参与向下传播，避免把所有节点拉向中间
  const broad = n => n.sem.kind === 'domain' || n.sem.kind === 'stream' || n.sem.kind === 'view';
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (let iter = 0; iter < 4; iter++) {
    const next = new Map();
    for (const n of nodes) {
      if (stage.has(n.id) || broad(n)) continue;
      // 只用有阶段证据的邻居（名称命中或已推断出确定阶段），相持的不再往外传
      const vals = adj.get(n.id).filter(m => stage.has(m) && stage.get(m) < AMBIG_STAGE && !broad(byId.get(m))).map(m => stage.get(m));
      if (!vals.length) continue;
      const r = majority(vals);
      next.set(n.id, r.tie
        ? { s: AMBIG_STAGE, b: { by: 'ambiguous', stages: r.tie.sort((a, b) => a - b), count: vals.length } }
        : { s: r.stage, b: { by: 'inferred', count: vals.filter(v => v === r.stage).length, of: vals.length } });
    }
    if (!next.size) break;
    for (const [k, v] of next) {
      stage.set(k, v.s);
      basis.set(k, v.b);
    }
  }
  // 领域 / 价值流 / 视图：放在其下属节点阶段的中位
  for (const n of nodes) {
    if (!broad(n)) continue;
    const vals = adj.get(n.id).filter(m => stage.has(m) && stage.get(m) < LIFECYCLE_COUNT).map(m => stage.get(m)).sort((a, b) => a - b);
    if (!stage.has(n.id) && vals.length) {
      stage.set(n.id, vals[vals.length >> 1]);
      basis.set(n.id, { by: 'span', from: vals[0], to: vals[vals.length - 1] });
    }
  }
  for (const n of nodes) n.sem.stageBasis = basis.get(n.id) || { by: 'none' };

  // 同格分组：任务跟随所属活动排在一起（活动 ←→ 活动_任务 ←→ 任务）
  const groupKey = n => {
    if (n.sem.kind !== 'task' && n.sem.kind !== 'step') return n.name;
    const parentKind = n.sem.kind === 'task' ? 'activity' : 'task';
    for (const m of adj.get(n.id)) {
      const mn = byId.get(m);
      if (mn.sem.kind === parentKind) return mn.name + '\u0000' + n.name;
      if (mn.sem.kind === 'assoc') {
        for (const k of adj.get(m)) if (byId.get(k).sem.kind === parentKind) return byId.get(k).name + '\u0000' + n.name;
      }
    }
    return '￿' + n.name;
  };

  const cells = new Map();
  for (const n of nodes) {
    const s = stage.has(n.id) ? stage.get(n.id) : OTHER_STAGE;
    const layer = KIND_META[n.sem.kind].layer;
    const key = s + '|' + layer;
    if (!cells.has(key)) cells.set(key, { s, layer, items: [] });
    cells.get(key).items.push(n);
  }
  const usedStages = [...new Set([...cells.values()].map(c => c.s))].sort((a, b) => a - b);
  // 压缩掉没有节点的阶段；横向分组（管理 / 待确认 / 未归类）与生命周期之间多留半列空隙
  const col = new Map();
  let ci = 0, sideGap = false;
  for (const st of usedStages) {
    if (st >= LIFECYCLE_COUNT && !sideGap && ci > 0) { ci += 0.5; sideGap = true; }
    col.set(st, ci++);
  }
  const lastCol = ci - 1;
  const pos = new Map();
  let zMax = 0;
  for (const c of cells.values()) {
    c.items.sort((a, b) => groupKey(a).localeCompare(groupKey(b), 'zh'));
    // 有实际尺寸的节点（WFM 看板）：在本列内沿 Z 依次排开
    const sized = sizeOf ? c.items.map(sizeOf) : [];
    if (sized.some(Boolean)) {
      const gap = 12;
      const total = sized.reduce((a, s) => a + (s ? s.d : CELL) + gap, -gap);
      let z = -total / 2;
      c.items.forEach((n, i) => {
        const d = sized[i] ? sized[i].d : CELL;
        n.sem.stageIdx = c.s;
        pos.set(n.id, { x: col.get(c.s) * STAGE_GAP, y: LAYER_Y[c.layer], z: z + d / 2 });
        z += d + gap;
      });
      zMax = Math.max(zMax, total / 2);
      continue;
    }
    const cols = Math.min(CELL_COLS, c.items.length);
    const rows = Math.ceil(c.items.length / cols);
    const cx = col.get(c.s) * STAGE_GAP;
    c.items.forEach((n, i) => {
      const x = cx + ((i % cols) - (cols - 1) / 2) * CELL;
      const z = (Math.floor(i / cols) - (rows - 1) / 2) * CELL;
      zMax = Math.max(zMax, Math.abs(z));
      n.sem.stageIdx = c.s;
      pos.set(n.id, { x, y: LAYER_Y[c.layer], z });
    });
  }
  const usedLayers = new Set([...cells.values()].map(c => c.layer));
  return {
    pos,
    stages: usedStages.map(s => ({ x: col.get(s) * STAGE_GAP, label: stageLabel(s), num: stageNumber(s), idx: s, lifecycle: s < LIFECYCLE_COUNT })),
    layers: LAYERS.filter(l => usedLayers.has(l.key)),
    bounds: { xMin: -STAGE_GAP / 2, xMax: (lastCol + 0.5) * STAGE_GAP, zMax: zMax + CELL }
  };
}

export function semanticSummary(n) {
  const s = annotate(n);
  const parts = [KIND_META[s.kind].label];
  if (s.action) parts.push(ACTION_META[s.action].icon + ' ' + ACTION_META[s.action].label);
  if (s.object) parts.push(OBJECT_META[s.object].icon + ' ' + OBJECT_META[s.object].label);
  if (s.stageIdx !== undefined) parts.push('阶段 ' + stageLabel(s.stageIdx) + stageBasisText(s));
  return parts.join(' · ');
}

/** 阶段的定位依据，用读者能核对的话说出来 */
export function stageBasisText(sem) {
  const b = sem.stageBasis;
  if (!b) return '';
  if (b.by === 'name') return `（名称命中"${b.word}"）`;
  if (b.by === 'inferred') return `（按相邻对象推断：${b.of} 个中 ${b.count} 个在此阶段）`;
  if (b.by === 'ambiguous') return `（相邻对象分属 ${b.stages.map(stageLabel).join('、')}，数量相同）`;
  if (b.by === 'span') return `（跨 ${stageLabel(b.from)} 至 ${stageLabel(b.to)}，取中位放置）`;
  return '（名称和相邻对象都没有阶段依据）';
}
