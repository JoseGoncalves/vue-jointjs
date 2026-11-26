<template>
  <div class="rp-mask" @click.self="$emit('close')">
    <article class="rp" ref="paper">
      <header class="rp-head">
        <div>
          <div class="rp-kicker">影响分析报告 · {{ modeLabel }}</div>
          <h1>{{ title }}</h1>
          <div class="rp-meta">
            <span>数据：{{ dataLabel }}</span>
            <span>生成：{{ generatedAt }}</span>
            <span>参数：ε = {{ pct(tool.parameters.epsilon) }}，主键级联{{ tool.parameters.keyCascade ? '开' : '关' }}</span>
          </div>
        </div>
        <div class="rp-actions no-print">
          <button @click="print">打印 / 存为 PDF</button>
          <button @click="copyMd">{{ copied ? '已复制' : '复制 Markdown' }}</button>
          <button @click="$emit('close')">关闭</button>
        </div>
      </header>

      <section class="rp-conclusion">
        <h2>结论</h2>
        <p v-for="(s, i) in narrative" :key="i" v-html="s"></p>
      </section>

      <section class="rp-kpis">
        <div class="must"><b>{{ tool.summary.mustModify }}</b><span>必须修改（已证实）</span></div>
        <div><b>{{ tool.summary.needReview }}</b><span>需要评估（可达，风险中/高）</span></div>
        <div><b>{{ tool.summary.highRisk }}</b><span>高风险</span></div>
        <div><b>{{ tool.summary.affected }}</b><span>波及对象</span></div>
        <div v-if="tool.summary.affectedInstances"><b>{{ tool.summary.affectedInstances }}</b><span>加权受影响实例</span></div>
      </section>

      <section v-if="proven.length">
        <h2>必须修改 <small>{{ proven.length }} 项 · 整条链都是命中的外键或按名称引用</small></h2>
        <table>
          <thead><tr><th>#</th><th>对象</th><th>类型</th><th>层</th><th>到达时的变更</th><th>依据（最后一跳）</th></tr></thead>
          <tbody>
            <tr v-for="(it, i) in proven.slice(0, limit)" :key="it.name + i">
              <td>{{ i + 1 }}</td><td><b>{{ it.name }}</b></td><td>{{ typeText(it) }}</td><td>{{ it.depth }}</td>
              <td>{{ stateLabel[it.changeType] || it.changeType }}</td><td class="rule">{{ it.steps.at(-1)?.rule }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="proven.length > limit" class="rp-more">另有 {{ proven.length - limit }} 项，完整清单见 CSV / Tool JSON 导出。</p>
      </section>

      <section v-if="review.length">
        <h2>需要评估 <small>{{ review.length }} 项 · 存在需要人工确认的环节</small></h2>
        <table>
          <thead><tr><th>#</th><th>对象</th><th>影响度</th><th>风险</th><th>传播链</th></tr></thead>
          <tbody>
            <tr v-for="(it, i) in review.slice(0, limit)" :key="it.name + i">
              <td>{{ i + 1 }}</td><td><b>{{ it.name }}</b></td><td>{{ pct(it.score) }}</td>
              <td><span class="risk" :class="it.risk">{{ riskText[it.risk] }}</span></td>
              <td class="rule">{{ it.path.join(' → ') }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="review.length > limit" class="rp-more">另有 {{ review.length - limit }} 项。</p>
      </section>

      <section>
        <h2>口径与覆盖说明</h2>
        <ul class="rp-notes">
          <li>{{ tool.statement }}</li>
          <li>影响度由"变更类型 × 关系类型"的传播规则逐跳相乘得到，低于 ε 的传播不计入。除外键规则外，系数为经验先验，尚未用历史变更校准。</li>
          <li v-for="g in tool.coverage.knownGaps" :key="g.type">数据缺口 {{ gapText[g.type] || g.type }}：{{ g.count }} 处。</li>
          <li v-for="(n, i) in tool.coverage.notAssessed" :key="i">未评估：{{ n }}</li>
          <li>本报告是评审输入，不替代正式评审结论。</li>
        </ul>
      </section>

      <footer class="rp-foot">
        引擎 {{ tool.engine }} · {{ tool.analysisType }} · 源 {{ tool.source.entityType }} / {{ tool.source.name }}
        <template v-if="fingerprint"> · 本体指纹 {{ fingerprint.slice(0, 12) }}</template>
      </footer>
    </article>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { STATE_LABEL } from './impact/engine.js';

const props = defineProps({
  tool: { type: Object, required: true },
  modeLabel: String,
  changeLabel: String,
  dataLabel: String
});
defineEmits(['close']);

const limit = 40;
const stateLabel = STATE_LABEL;
const riskText = { HIGH: '高', MID: '中', LOW: '低' };
const gapText = {
  TRUNCATED: '子实例超过单次读取上限被截断', NOT_FOUND: '引用的实例在库中不存在', NO_WFM: '活动没有对应的 WFM 流程图',
  WFM_TASK_UNRESOLVED: '流程图中的任务在库中没有记录', DANGLING_REFERENCE: '被引用但没有主记录的实例'
};
const copied = ref(false);
const generatedAt = new Date().toLocaleString('zh-CN', { hour12: false });

const proven = computed(() => props.tool.items.filter(i => i.evidence === 'PROVEN'));
const review = computed(() => props.tool.items.filter(i => i.evidence !== 'PROVEN' && (i.risk === 'HIGH' || i.risk === 'MID')));
const fingerprint = computed(() => props.tool.coverage.dataSource?.sourceFingerprint);
const title = computed(() => {
  const s = props.tool.source;
  const obj = s.attribute ? `${s.name}.${s.attribute}` : s.name;
  return props.tool.mode === 'impact' ? `${props.changeLabel}：${obj}` : `${obj}`;
});
const pct = v => (v == null ? '-' : Math.round(v * 100) + '%');
const typeText = it => (it.isView ? '视图' : it.isAssociation ? '关联表' : it.entityType);

const narrative = computed(() => {
  const t = props.tool, s = t.summary;
  const out = [];
  if (t.mode === 'impact') {
    out.push(`对 <b>${title.value}</b> 的变更，<b>必须同步修改 ${s.mustModify} 个对象</b>（已证实），另有 <b>${s.needReview}</b> 个对象需要人工评估，共波及 ${s.affected} 个对象。`);
  } else {
    out.push(`<b>${title.value}</b> 的${props.modeLabel}结果共 ${s.affected} 个对象。`);
  }
  const byDepth = {};
  for (const i of t.items) byDepth[i.depth] = (byDepth[i.depth] || 0) + 1;
  const depths = Object.entries(byDepth).sort((a, b) => b[1] - a[1]);
  if (depths.length) out.push(`影响最集中在第 ${depths[0][0]} 层（${depths[0][1]} 个），最远到第 ${Math.max(...Object.keys(byDepth).map(Number))} 层。`);
  const views = t.items.filter(i => i.isView);
  if (views.length) out.push(`涉及 ${views.length} 张流程图需要同步更新：${views.slice(0, 5).map(v => v.name).join('、')}${views.length > 5 ? ' 等' : ''}。`);
  const top = t.items.filter(i => i.risk === 'HIGH').slice(0, 5).map(i => i.name);
  if (top.length) out.push(`高风险对象（影响度 × 重要性）：${top.join('、')}${s.highRisk > 5 ? ` 等 ${s.highRisk} 个` : ''}。`);
  if (s.mustModify === 0 && t.mode === 'impact') out.push('没有经外键必须修改的对象：该变更不改变被引用的标识，外溢影响都需要人工评估确认。');
  return out;
});

function print() {
  window.print();
}
async function copyMd() {
  const t = props.tool;
  const md = [
    `# 影响分析报告：${title.value}`, '',
    `- 数据：${props.dataLabel}`, `- 生成：${generatedAt}`, `- 参数：ε=${pct(t.parameters.epsilon)}，主键级联${t.parameters.keyCascade ? '开' : '关'}`, '',
    '## 结论', '', ...narrative.value.map(s => s.replace(/<\/?b>/g, '**')), '',
    `## 必须修改（${proven.value.length}）`, '', '| 对象 | 类型 | 层 | 依据 |', '|---|---|---|---|',
    ...proven.value.map(i => `| ${i.name} | ${typeText(i)} | ${i.depth} | ${i.steps.at(-1)?.rule || ''} |`), '',
    `## 需要评估（${review.value.length}）`, '', '| 对象 | 影响度 | 风险 | 传播链 |', '|---|---|---|---|',
    ...review.value.map(i => `| ${i.name} | ${pct(i.score)} | ${riskText[i.risk]} | ${i.path.join(' → ')} |`), '',
    '## 口径', '', `- ${t.statement}`, ...t.coverage.notAssessed.map(n => `- 未评估：${n}`), '- 本报告是评审输入，不替代正式评审结论。'
  ].join('\n');
  try {
    await navigator.clipboard.writeText(md);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    /* 剪贴板不可用时静默 */
  }
}
</script>

<style scoped>
.rp-mask { position: fixed; inset: 0; z-index: 50; background: rgba(3, 5, 12, 0.72); backdrop-filter: blur(6px); overflow-y: auto; padding: 32px 16px; }
.rp {
  max-width: 920px; margin: 0 auto; background: #fbfbfd; color: #1d2333; border-radius: 14px; padding: 36px 44px 28px;
  font: 13.5px/1.7 -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif; box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5);
}
.rp-head { display: flex; justify-content: space-between; gap: 20px; border-bottom: 2px solid #1d2333; padding-bottom: 14px; }
.rp-kicker { font-size: 12px; letter-spacing: 0.12em; color: #c2185b; font-weight: 600; }
.rp h1 { margin: 4px 0 6px; font-size: 24px; }
.rp-meta { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: #5b6478; }
.rp-actions { display: flex; flex-direction: column; gap: 6px; }
.rp-actions button { border: 1px solid #cfd4e2; background: #fff; border-radius: 8px; padding: 5px 12px; font-size: 12px; cursor: pointer; white-space: nowrap; }
.rp-actions button:hover { background: #eef0f7; }
.rp h2 { font-size: 15px; margin: 22px 0 8px; border-left: 4px solid #c2185b; padding-left: 8px; }
.rp h2 small { font-weight: 400; color: #6b7389; font-size: 12px; margin-left: 6px; }
.rp-conclusion p { margin: 4px 0; }
.rp-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-top: 16px; }
.rp-kpis div { border: 1px solid #e1e4ee; border-radius: 10px; padding: 10px 12px; background: #fff; }
.rp-kpis b { display: block; font-size: 22px; font-variant-numeric: tabular-nums; }
.rp-kpis span { font-size: 11.5px; color: #6b7389; }
.rp-kpis .must b { color: #c2185b; }
table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
th { text-align: left; font-weight: 600; color: #5b6478; border-bottom: 1px solid #cfd4e2; padding: 5px 6px; }
td { border-bottom: 1px solid #eceef5; padding: 5px 6px; vertical-align: top; }
td.rule { color: #4a5268; font-size: 12px; }
.risk { font-size: 11px; padding: 0 6px; border-radius: 4px; }
.risk.HIGH { background: #fde2ea; color: #b0124a; }
.risk.MID { background: #fff1c7; color: #8a6100; }
.risk.LOW { background: #dff6fb; color: #0e6b7c; }
.rp-more { font-size: 12px; color: #6b7389; }
.rp-notes { padding-left: 18px; color: #3c4459; }
.rp-foot { margin-top: 24px; padding-top: 10px; border-top: 1px solid #e1e4ee; font-size: 11px; color: #8a91a6; }
@media print {
  .rp-mask { position: static; background: none; padding: 0; overflow: visible; backdrop-filter: none; }
  .rp { box-shadow: none; max-width: none; padding: 0; border-radius: 0; }
  .no-print { display: none !important; }
  tr { page-break-inside: avoid; }
}
</style>
