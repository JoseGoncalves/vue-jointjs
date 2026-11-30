<template>
  <div class="ia-root" :class="{ study: theme === 'study' }">
    <div ref="stageEl" class="ia-stage"></div>

    <!-- 顶栏 -->
    <header class="ia-top">
      <div class="ia-brand">
        <span class="ia-logo"></span>
        <div>
          <div class="ia-title">影响性分析</div>
          <div class="ia-subtitle">SOLVENT Insight · 3D 传播模拟{{ provider.kind === 'remote' ? ' · 远程接口' : '' }}</div>
        </div>
      </div>

      <div class="ia-search">
        <svg viewBox="0 0 20 20" class="ia-search-icon"><circle cx="9" cy="9" r="6" /><path d="M14 14l4 4" /></svg>
        <input
          ref="searchEl"
          v-model="query"
          placeholder="搜索实体，回车开始分析"
          @keydown.down.prevent="moveSug(1)"
          @keydown.up.prevent="moveSug(-1)"
          @keydown.enter.prevent="pickSug"
          @keydown.esc="query = ''; searchEl.blur()"
          @focus="searchFocused = true"
          @blur="searchFocused = false"
        />
        <kbd>/</kbd>
        <ul v-if="searchFocused && suggestions.length" class="ia-sug">
          <li
            v-for="(n, i) in suggestions"
            :key="n.id"
            :class="{ active: i === sugIdx }"
            @mousedown.prevent="analyze(n.id, n)"
            @mouseenter="sugIdx = i"
          >
            <span v-html="highlight(n.name)"></span>
            <em>{{ typeLabel(n) }}</em>
          </li>
        </ul>
      </div>

      <div class="ia-top-right">
        <!-- 查看模式：演示（深色发光，适合讲解）/ 研读（浅色、无辉光与流动粒子，适合长时间阅读）；快捷键 T -->
        <button class="ia-ghost-btn ia-theme-btn" :title="theme === 'study' ? '切换到演示模式（深色、发光、动效）· T' : '切换到研读模式（浅色、无发光，适合长时间阅读）· T'" @click="toggleTheme">
          {{ theme === 'study' ? '☾ 演示模式' : '☀ 研读模式' }}
        </button>
        <select v-model="dataset" class="ia-select" title="切换数据集">
          <option v-for="d in DATASETS" :key="d.file" :value="d.file">{{ d.label }}</option>
        </select>
        <a class="ia-ghost-btn" href="?legacy=1" title="查看旧版效果">旧版对比</a>
      </div>
    </header>

    <!-- 侧边面板 -->
    <aside class="ia-panel" v-if="g">
      <!-- 分析设置 -->
      <section class="ia-card">
        <div class="ia-seg">
          <button v-for="m in MODES" :key="m.key" :class="{ on: mode === m.key }" :title="m.desc" @click="mode = m.key">{{ m.label }}</button>
        </div>
        <div class="ia-hint">{{ currentMode.desc }}</div>

        <template v-if="mode !== 'neighbor'">
          <div class="ia-row">
            <label>变更类型</label>
            <select v-model="changeType" class="ia-select sm">
              <option v-for="c in changeTypes" :key="c.key" :value="c.key">{{ c.label }}</option>
            </select>
          </div>
          <div class="ia-row" v-if="mode === 'impact' && sourceNode && currentChange.needsAttr">
            <label>变更属性</label>
            <select v-model="attr" class="ia-select sm">
              <option v-for="a in attrOptions" :key="a.name" :value="a.name">{{ a.identifier ? '🔑 ' : '' }}{{ a.name }}</option>
            </select>
          </div>
          <div class="ia-row">
            <label title="ε：低于该影响度的传播不再继续">影响阈值 ε</label>
            <input type="range" min="0.05" max="0.5" step="0.05" v-model.number="epsilon" class="ia-range" />
            <b class="ia-depth">{{ Math.round(epsilon * 100) }}%</b>
          </div>
          <div class="ia-row">
            <label title="外键沿层级逐级继承：#活动 同时持有 公司/业务领域/价值流 的标识">主键级联</label>
            <span class="ia-row-note">{{ cascade ? '复合主键：上级标识逐级继承' : '仅直接外键' }}</span>
            <button class="ia-switch" :class="{ on: cascade }" @click="cascade = !cascade"><i></i></button>
          </div>
        </template>
        <div class="ia-row" v-else>
          <label>邻域深度</label>
          <input type="range" min="1" max="4" v-model.number="depth" class="ia-range" />
          <b class="ia-depth">{{ depth }} 跳</b>
        </div>
        <!-- 布局只能三选一：横向位置的含义（无 / 传播距离 / 业务阶段）必须唯一 -->
        <div class="ia-row">
          <label>布局</label>
          <div class="ia-seg ia-seg-layout">
            <button v-for="l in LAYOUTS" :key="l.key" :class="{ on: layout === l.key }" @click="layout = l.key">{{ l.label }}</button>
          </div>
        </div>
        <p class="ia-layout-note">{{ layoutNote }}</p>
        <div class="ia-row">
          <label>节点样式</label>
          <div class="ia-seg ia-seg-layout">
            <button v-for="s in NODE_STYLES" :key="s.key" :class="{ on: nodeStyle === s.key }" :aria-pressed="nodeStyle === s.key" @click="nodeStyle = s.key">{{ s.label }}</button>
          </div>
        </div>
        <p class="ia-layout-note">{{ nodeStyleNote }}</p>
        <div class="ia-row">
          <label title="3D 场景最多渲染多少个节点；不影响计算结果、汇总数字和导出">场景节点数</label>
          <select v-model="limitChoice" class="ia-select sm">
            <option value="auto">自动（概览 {{ OVERVIEW_BUDGET }} · 分析 {{ FOCUS_BUDGET }}）</option>
            <option v-for="n in LIMIT_PRESETS" :key="n" :value="n">最多 {{ n }} 个</option>
            <option value="all">全部</option>
            <option value="custom">自定义…</option>
          </select>
          <input
            v-if="limitChoice === 'custom'"
            :value="customLimit"
            type="number"
            :min="LIMIT_MIN"
            :max="LIMIT_ALL"
            step="10"
            class="ia-num"
            title="回车或移开焦点后生效"
            @change="setCustomLimit"
          />
        </div>
        <p class="ia-layout-note">{{ limitNote }}</p>
      </section>

      <!-- 概览 -->
      <template v-if="!result">
        <section class="ia-card">
          <div class="ia-kpis">
            <div><b>{{ g.total.nodes }}</b><span>实体</span></div>
            <div><b>{{ g.total.assoc }}</b><span>关联表</span></div>
            <div><b>{{ g.total.links }}</b><span>外键关系</span></div>
          </div>
          <p class="ia-empty" v-if="g.source">
            数据来自 SOLVENT Insight {{ g.abox ? '实例图' : '本体快照' }} <code>{{ g.source.library }}</code>（{{ fmtDate(g.source.snapshotGeneratedAt || g.source.crawledAt) }}）<template v-if="g.source.ermFiles?.length">，合并 {{ g.source.ermFiles.length }} 份 ERM 源文件</template>。
          </p>
          <p class="ia-empty" v-else>点击任意节点，或在下方排行中选择一个实体开始分析。</p>
          <p class="ia-empty" v-if="sceneInfo.kind === 'overview'">
            场景仅显示度数最高的 {{ sceneInfo.shown }} 个枢纽实体（共 {{ sceneInfo.total }}）。搜索或选择实体后，只渲染其影响范围。
          </p>
        </section>
        <section class="ia-card ia-grow" v-if="mode !== 'neighbor'">
          <h3>影响力排行 <small>「{{ currentChange.label }}」时的 Σ影响度{{ rankMeta.eligible > rankMeta.evaluated ? `（评估前 ${rankMeta.evaluated} 个枢纽）` : '' }}</small></h3>
          <ol class="ia-rank">
            <li v-for="(r, i) in ranking.slice(0, 20)" :key="r.id" @click="analyze(r.id)">
              <span class="ia-rank-no" :class="{ top: i < 3 }">{{ i + 1 }}</span>
              <span class="ia-rank-name">{{ r.name }}</span>
              <span class="ia-rank-bar"><i :style="{ width: (r.index / ranking[0].index) * 100 + '%', background: heatCss(r.index / ranking[0].index) }"></i></span>
              <span class="ia-rank-val" title="波及 / 必须修改">{{ r.reach }}<small>/{{ r.must }}</small></span>
            </li>
          </ol>
          <div class="ia-foot-note">数字 = 波及对象数 / 必须修改数（已证实）</div>
        </section>
      </template>

      <!-- 分析结果 -->
      <template v-else>
        <section class="ia-card ia-source">
          <div class="ia-source-head">
            <span class="ia-badge-src">{{ mode === 'trace' ? '追溯目标' : mode === 'neighbor' ? '中心' : '变更源' }}</span>
            <h2>{{ sourceNode.name }}</h2>
            <button class="ia-icon-btn" title="重播传播动画" @click="replay">▶</button>
            <button class="ia-icon-btn" title="退出分析 (Esc)" @click="clearAnalysis">✕</button>
          </div>
          <div class="ia-source-meta">
            {{ typeLabel(sourceNode) }} · 上级 {{ sourceNode.inDeg }} · 下级 {{ sourceNode.outDeg }} ·
            <a href="#" @click.prevent="showAttrs = !showAttrs">属性 {{ sourceNode.attributes.length }} {{ showAttrs ? '▴' : '▾' }}</a>
          </div>
          <p v-if="sourceNode.definition" class="ia-def" :class="{ open: showDef }" @click="showDef = !showDef">{{ sourceNode.definition }}</p>
          <ul v-if="showAttrs && sourceNode.attributes.length" class="ia-attrs">
            <li v-for="a in sourceNode.attributes" :key="a.name" :class="{ on: a.name === attr && currentChange.needsAttr }" @click="pickAttr(a)">
              <span>{{ a.name }}</span>
              <em v-if="a.identifier" class="pk">标识</em>
              <code v-if="a.domainName">{{ a.domainName }}</code>
            </li>
          </ul>
          <div v-if="mode === 'impact'" class="ia-change-line">
            模拟：<b>{{ g.abox ? currentChange.label : STATE_LABEL[result.start.type] || currentChange.label }}</b>
            <template v-if="result.start.attr && !g.abox"> · <code>{{ sourceNode.name }}.{{ result.start.attr }}</code></template>
            <span v-if="result.start.type !== changeType" class="ia-warn">（所选属性是标识，按主键变更计算）</span>
          </div>

          <div class="ia-kpis four" v-if="mode === 'impact'">
            <div class="hi" title="整条链都是命中的外键：必须同步修改"><b>{{ counts.proven }}</b><span>必须修改</span></div>
            <div title="可达、且风险为高/中：需要人工评估"><b>{{ counts.review }}</b><span>需要评估</span></div>
            <div title="影响度 × 重要性 落在高风险格"><b>{{ counts.high }}</b><span>高风险</span></div>
            <div title="Σ影响度 / (N−1)"><b>{{ weightedCoverage }}%</b><span>加权覆盖率</span></div>
          </div>
          <div class="ia-kpis four" v-else-if="mode === 'trace'">
            <div class="hi"><b>{{ counts.proven }}</b><span>已证实上游</span></div>
            <div><b>{{ counts.reach }}</b><span>可达上游</span></div>
            <div><b>{{ counts.affected }}</b><span>上游合计</span></div>
            <div><b>{{ weightedCoverage }}%</b><span>加权覆盖率</span></div>
          </div>
          <div class="ia-kpis" v-else>
            <div><b>{{ counts.affected }}</b><span>关联对象</span></div>
            <div><b>{{ hopDist.length }}</b><span>层数</span></div>
            <div><b>{{ counts.assoc }}</b><span>其中关联表</span></div>
          </div>

          <div class="ia-hops">
            <div v-for="h in hopDist" :key="h.hop" class="ia-hop-row">
              <span>{{ h.hop }} 跳</span>
              <span class="ia-hop-bar">
                <i :style="{ width: (h.proven / maxHopCount) * 100 + '%', background: mode === 'neighbor' ? '#a78bfa' : heatCss(h.avg) }"></i>
                <i class="reach" :style="{ width: ((h.count - h.proven) / maxHopCount) * 100 + '%', borderColor: mode === 'neighbor' ? '#a78bfa' : heatCss(h.avg) }"></i>
              </span>
              <b>{{ h.count }}</b>
            </div>
          </div>
        </section>

        <section class="ia-card ia-grow">
          <h3>
            {{ mode === 'trace' ? '上游清单' : mode === 'neighbor' ? '关联清单' : '受影响清单' }}
            <span class="ia-chips" v-if="mode !== 'neighbor'">
              <button v-for="f in EVIDENCE_FILTERS" :key="f.key" :class="[f.key, { on: evFilter === f.key }]" @click="evFilter = f.key">
                {{ f.label }}<small v-if="f.key !== 'all'">{{ f.key === 'PROVEN' ? counts.proven : counts.reach }}</small>
              </button>
            </span>
          </h3>
          <div class="ia-list">
            <template v-for="grp in groupedAffected" :key="grp.hop">
              <div class="ia-list-hop">第 {{ grp.hop }} 跳 · {{ grp.items.length }}</div>
              <div
                v-for="it in grp.items"
                :key="it.id"
                class="ia-item"
                :class="{ on: focusId === it.id }"
                @click="setFocus(it.id)"
                @dblclick="analyze(it.id)"
              >
                <span class="ia-dot" :class="{ hollow: it.evidence !== 'PROVEN' }" :style="dotStyle(it)"></span>
                <span class="ia-item-name">{{ it.name }}<i v-if="it.isAssoc" class="ia-assoc">关联表</i></span>
                <span v-if="it.risk" class="ia-risk" :class="it.risk">{{ RISK_LABEL[it.risk] }}</span>
                <span class="ia-score">{{ mode === 'neighbor' ? '' : Math.round(it.score * 100) + '%' }}</span>
              </div>
            </template>
            <div v-if="listHidden" class="ia-empty">另有 {{ listHidden }} 个对象未列出，完整清单请导出 CSV / Tool JSON。</div>
            <div v-if="!groupedAffected.length" class="ia-empty">
              {{ counts.affected ? '当前筛选下没有对象' : emptyHint }}
            </div>
          </div>
          <div class="ia-actions">
            <button class="ia-ghost-btn primary" @click="openReport" :disabled="!counts.affected" title="面向发布与汇报的静态报告">汇报视图</button>
            <button class="ia-ghost-btn" @click="exportToolJson" :disabled="!counts.affected" title="面向 AI / Tool 的纯数据结果">Tool JSON</button>
            <button class="ia-ghost-btn" @click="exportCsv" :disabled="!counts.affected">CSV</button>
          </div>
          <div class="ia-foot-note">
            单击看传播链 · 双击以其为新的分析对象<template v-if="sceneInfo.truncated"> · 场景只渲染最重要的 {{ sceneInfo.shown }} 个（{{ sceneInfo.truncated }} 个仅在清单中）</template>
          </div>
        </section>
      </template>
    </aside>

    <!-- 视图缩放 -->
    <nav v-if="g" class="ia-zoom" aria-label="视图缩放">
      <button title="放大（+）" aria-label="放大" @click="zoomIn">＋</button>
      <button title="缩小（-）" aria-label="缩小" @click="zoomOut">－</button>
      <button :title="result ? '适应影响范围（0）' : '适应全部节点（0）'" aria-label="适应窗口" @click="zoomFit">⤢</button>
      <button v-if="result" title="定位到变更源" aria-label="定位到变更源" @click="zoomSource">◎</button>
    </nav>

    <!-- 传播链 -->
    <transition name="ia-fade">
      <div v-if="focusSteps.length" class="ia-chain">
        <div class="ia-chain-head">
          <span>{{ mode === 'trace' ? '依赖链' : mode === 'neighbor' ? '关联路径' : '传播链' }}</span>
          <b v-if="mode !== 'neighbor'" :style="{ color: heatCss(focusInfo.score) }">影响度 {{ Math.round(focusInfo.score * 100) }}%</b>
          <span v-if="mode !== 'neighbor'" class="ia-ev" :class="focusInfo.evidence">{{ EVIDENCE_LABEL[focusInfo.evidence] }}</span>
          <span class="ia-chain-sub">{{ chainNote }}</span>
          <button class="ia-icon-btn sm" @click="analyze(focusId)" title="以该对象为新的分析对象">以此为源</button>
          <button class="ia-icon-btn sm" @click="setFocus(null)">✕</button>
        </div>
        <div class="ia-chain-body">
          <template v-for="(s, i) in focusSteps" :key="i">
            <span v-if="i === 0" class="ia-chain-node" :class="{ src: s.from === result.sourceId }">{{ g.byId.get(s.from).name }}</span>
            <span class="ia-chain-edge" :title="s.rule">
              <i>{{ edgeKindLabel(s) }}<template v-if="mode !== 'neighbor'"> ×{{ s.k }}</template></i>
              <svg viewBox="0 0 40 10"><path :class="{ dashed: s.k < 1 }" d="M0 5h36M31 1l5 4-5 4" /></svg>
            </span>
            <span class="ia-chain-node" :class="{ src: s.to === result.sourceId }">{{ g.byId.get(s.to).name }}</span>
          </template>
        </div>
        <ol class="ia-rules" v-if="mode !== 'neighbor'">
          <li v-for="(s, i) in focusSteps" :key="i">
            <b>{{ g.byId.get(s.from).name }} → {{ g.byId.get(s.to).name }}</b>
            <span>{{ s.rule }}</span>
            <em>{{ STATE_LABEL[s.stateFrom] || '' }} → {{ STATE_LABEL[s.stateTo] }}</em>
            <small v-if="s.attrFrom || s.attrTo" class="ia-rule-field">
              字段：{{ g.byId.get(s.from).name }} · {{ s.attrFrom || '（实体级）' }} → {{ g.byId.get(s.to).name }} · {{ s.attrTo || '（字段待确认）' }}
            </small>
          </li>
        </ol>
      </div>
    </transition>

    <!-- 图例：跟随模式。空闲时颜色表示连接度；分析时颜色表示影响度；聚焦传播链时收成一行移到左上 -->
    <div class="ia-legend" :class="{ focus: focusSteps.length }">
      <div class="ia-legend-head">
        <b>{{ result ? '影响图例' : '图例' }}</b>
        <button v-if="semantic && !focusSteps.length && (withIcons || pipeline)" class="ia-legend-more" @click="legendOpen = !legendOpen">{{ legendOpen ? '收起' : '全部图例' }}</button>
      </div>
      <template v-if="result">
        <div class="ia-legend-bar"><span>影响度 低</span><i></i><span>高</span></div>
        <div class="ia-legend-items">
          <span><em class="src"></em>变更源</span>
          <span><em class="proven"></em>{{ EVIDENCE_LABEL.PROVEN }}（实心）</span>
          <span><em class="reach"></em>{{ EVIDENCE_LABEL.REACHABLE }}（线框，待核对）</span>
          <span><em class="dim"></em>未波及</span>
        </div>
        <div v-if="pipeline && !focusSteps.length" class="ia-legend-items ia-legend-board">
          <span>流程看板：</span>
          <span><em class="blk proven"></em>{{ EVIDENCE_LABEL.PROVEN }}</span>
          <span><em class="blk reach"></em>{{ EVIDENCE_LABEL.REACHABLE }}</span>
          <span><em class="blk related"></em>相关（邻域）</span>
          <span><em class="blk unloaded"></em>结果未载入</span>
        </div>
      </template>
      <div v-else class="ia-legend-bar ia-legend-idle"><span>节点颜色 = 连接度：少</span><i></i><span>多</span></div>
      <template v-if="semantic && !focusSteps.length">
        <!-- 按业务阶段时左下是结构层标签区：形状对照收进"全部图例" -->
        <div v-if="legendOpen || !pipeline" class="ia-legend-sem">
          <span v-for="k in LEGEND_KINDS" :key="k.key"><b>{{ k.glyph }}</b>{{ k.label }}</span>
        </div>
        <template v-if="legendOpen && withIcons">
          <div class="ia-legend-sem"><i>动作</i><span v-for="a in LEGEND_ACTIONS" :key="a.key">{{ a.icon }}{{ a.label }}</span></div>
          <div class="ia-legend-sem"><i>对象（右下角标）</i><span v-for="o in LEGEND_OBJECTS" :key="o.key">{{ o.icon }}{{ o.label }}</span></div>
        </template>
      </template>
      <div v-if="!focusSteps.length && !pipeline" class="ia-keys">拖拽旋转 · 滚轮或 +/- 缩放 · 0 适应窗口 · 右键平移 · Esc 返回</div>
    </div>

    <!-- 流程看板正视详情：完整任务名 + 本次分析对每个任务的判定 -->
    <transition name="ia-fade">
      <div v-if="boardDetail" class="ia-board-detail" @click.self="boardDetail = null">
        <div class="ia-board-card">
          <div class="ia-board-head">
            <b>{{ boardDetail.title }}</b>
            <span v-if="boardDetail.auto" class="ia-board-auto">自动版式 · 非原图排版</span>
            <span class="ia-chain-sub">{{ boardDetail.summary }}</span>
            <button class="ia-icon-btn sm" @click="boardDetail = null">✕</button>
          </div>
          <img :src="boardDetail.image" alt="" />
          <ul class="ia-board-tasks">
            <li v-for="t in boardDetail.tasks" :key="t.name" :class="t.verdict" @click="t.focusable && focusFromBoard(t.id)">
              <i></i><span>{{ t.name }}</span><em>{{ t.label }}</em>
            </li>
          </ul>
          <p class="ia-foot-note">分支点为自动排版补出（快照中没有网关类型），不表示"二选一"；跨泳道交接为虚线。点任务查看传播链。</p>
        </div>
      </div>
    </transition>

    <ImpactReport
      v-if="showReport && toolResult"
      :tool="toolResult"
      :mode-label="currentMode.label"
      :change-label="currentChange.label"
      :data-label="datasetLabel"
      @close="showReport = false"
    />

    <div v-if="loading || laying" class="ia-loading" role="status"><span></span>{{ loading ? '加载模型数据…' : '正在展开布局…' }}</div>
    <div v-if="error" class="ia-error">{{ error }}</div>
  </div>
</template>

<script setup>
import { ref, shallowRef, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { CHANGE_TYPES, MODES, STATE_LABEL, EVIDENCE_LABEL, RISK_LABEL, INSTANCE_CHANGE_LABEL } from './impact/engine.js';
import { createImpactScene, heatCss } from './impact/scene.js';
import { DATASETS } from './impact/service.js';
import { OVERVIEW_BUDGET, FOCUS_BUDGET } from './impact/focus.js';
import { createProviderFromEnv } from './impact/providers.js';
import { createClientGraph } from './impact/client.js';
import ImpactReport from './ImpactReport.vue';
import { KIND_META, ACTION_META, OBJECT_META } from './impact/semantics.js';

const LEGEND_KINDS = ['domain', 'stream', 'activity', 'task', 'step', 'role', 'event', 'entity', 'product', 'view'].map(key => ({ key, ...KIND_META[key] }));
LEGEND_KINDS.find(k => k.key === 'entity').label = '实体（每层一个属性）';
const LEGEND_ACTIONS = Object.entries(ACTION_META).map(([key, v]) => ({ key, ...v }));
const LEGEND_OBJECTS = Object.entries(OBJECT_META).map(([key, v]) => ({ key, ...v }));
const LAYOUTS = [
  { key: 'free', label: '自由' },
  { key: 'radial', label: '按跳数' },
  { key: 'pipeline', label: '按业务阶段' }
];

// 界面只通过 provider 取数据（设计文档 09 §6）：本地模式在浏览器里计算，远程模式调用接口，两者返回相同的 JSON
const provider = createProviderFromEnv();
const store = createClientGraph();

const EVIDENCE_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'PROVEN', label: '已证实' },
  { key: 'REACHABLE', label: '可达' }
];
const LIMIT_PRESETS = [50, 100, 200, 500, 1000];
const LIMIT_MIN = 10;
const LIMIT_ALL = 100000; // "全部"：远大于任何数据集的节点数
const ZOOM_STEP = 1.3;
const TYPE_NAMES = { PROCESS_MODEL: '流程模型', PRODUCT_MODEL: '产品模型', ENTITY_MODEL: '实体模型', ERM_ENTITY: 'ERM 实体' };
const KIND_LABEL = { DOWN: '外键 ↓', UP: '上卷 ↑', ASSOC: '关联' };

const stageEl = ref(null);
const searchEl = ref(null);
const dataset = ref(DATASETS[0].file);
// g：当前数据集的元信息 + 客户端已知节点（byId）。不再持有整张图。
const g = shallowRef(null);
// result：清单与场景对象的 Map 结构（由接口响应还原）；analysis：接口原始响应（汇总、清单、分组）
const result = shallowRef(null);
const analysis = shallowRef(null);
const mode = ref('impact');
const changeType = ref('ALTER_KEY');
const attr = ref(null);
const cascade = ref(true);
const epsilon = ref(0.1);
const depth = ref(2);
const radial = ref(true);
// 节点样式是个人偏好：原始球形 / 按 TBox 类型区分形状 / 类型形状再叠加动作、对象图标
const NODE_STYLES = [
  { key: 'sphere', label: '原始球形', note: '发光球体，大小和颜色表示连接度；分析时颜色表示影响度，线框球表示待核对' },
  { key: 'shape', label: '类型形状', note: '按节点所属的 TBox 类型区分形状，ERM 实体画成表格板' },
  { key: 'icon', label: '形状 + 图标', note: '类型 → 形状，名称中的动词 / 宾语 → 图标' }
];
function loadNodeStyle() {
  try {
    const v = localStorage.getItem('ia-node-style');
    return NODE_STYLES.some(s => s.key === v) ? v : 'icon';
  } catch {
    return 'icon';
  }
}
const nodeStyle = ref(loadNodeStyle());
const nodeStyleNote = computed(() => NODE_STYLES.find(s => s.key === nodeStyle.value).note);
const semantic = computed(() => nodeStyle.value !== 'sphere');
const withIcons = computed(() => nodeStyle.value === 'icon');
const pipeline = ref(false);
const layout = ref('radial');
// 查看模式记在本机浏览器里（只是个人偏好，读写失败时退回演示模式）
function loadTheme() {
  try {
    return localStorage.getItem('ia-theme') === 'study' ? 'study' : 'show';
  } catch {
    return 'show';
  }
}
const theme = ref(loadTheme());
function toggleTheme() {
  theme.value = theme.value === 'study' ? 'show' : 'study';
}
watch(theme, v => {
  scene?.setTheme(v);
  try {
    localStorage.setItem('ia-theme', v);
  } catch {
    /* 隐私模式等情况下无法保存，不影响使用 */
  }
});
const legendOpen = ref(false);
const boardDetail = ref(null);
const layoutNote = computed(() => ({
  free: '力导向：位置没有业务含义，只表示连接疏密',
  radial: '同心环 = 传播跳数（距离变更源几跳）',
  pipeline: '横向 = 业务阶段（不是传播距离，也不是执行顺序）· 流程图展开为看板，点看板看详情'
}[layout.value]));
watch(layout, l => {
  radial.value = l === 'radial';
  pipeline.value = l === 'pipeline';
});
// 场景节点数：auto 沿用默认预算（概览 / 分析各自一个值），手动选择时两种场景都用同一个上限
const limitChoice = ref('auto');
const customLimit = ref(200);
const nodeLimit = computed(() => {
  if (limitChoice.value === 'auto') return null;
  if (limitChoice.value === 'all') return LIMIT_ALL;
  return limitChoice.value === 'custom' ? customLimit.value : limitChoice.value;
});
function setCustomLimit(e) {
  const n = Math.round(Number(e.target.value));
  if (Number.isFinite(n) && n > 0) customLimit.value = Math.min(LIMIT_ALL, Math.max(LIMIT_MIN, n));
  e.target.value = customLimit.value;
}
const focusId = ref(null);
const evFilter = ref('all');
const showAttrs = ref(false);
const showDef = ref(false);
const query = ref('');
const sugIdx = ref(0);
const searchFocused = ref(false);
const suggestions = ref([]);
const ranking = ref([]);
const rankMeta = ref({ evaluated: 0, eligible: 0 });
const loading = ref(false);
// 数据到达后，力导向布局还要几秒才铺开；铺开并取景完毕才算加载完成
const laying = ref(false);
const error = ref('');
let scene = null;
let overviewIds = { nodes: [], links: [] };
// 场景当前渲染的子图：{ kind: all|overview|focus, shown, total, truncated }
const sceneInfo = ref({ kind: 'all', shown: 0, total: 0, truncated: 0 });
let sceneSig = '';
function showView(view) {
  if (view.view.sig !== sceneSig) {
    sceneSig = view.view.sig;
    scene.setData(view);
  }
}

const showReport = ref(false);
const toolResult = shallowRef(null);
const currentMode = computed(() => MODES.find(m => m.key === mode.value));
// 实例图：变更对象是具体实例，只有 重命名 / 删除 / 改属性值 / 改 PDS 有意义
const changeTypes = computed(() =>
  g.value?.abox
    ? CHANGE_TYPES.filter(c => INSTANCE_CHANGE_LABEL[c.key]).map(c => ({ ...c, label: INSTANCE_CHANGE_LABEL[c.key], needsAttr: null }))
    : CHANGE_TYPES
);
const currentChange = computed(() => changeTypes.value.find(c => c.key === changeType.value) || changeTypes.value[0]);
const sourceNode = computed(() => result.value && g.value.byId.get(result.value.sourceId));
const engineOpts = computed(() => ({ changeType: changeType.value, cascade: cascade.value, epsilon: epsilon.value }));
const attrOptions = computed(() => {
  const n = sourceNode.value;
  if (!n) return [];
  return currentChange.value.needsAttr === 'key' ? n.attributes.filter(a => a.identifier) : n.attributes;
});

// 清单：接口返回的前若干项（已排序）；汇总数字来自接口的完整结果
const affected = computed(() => analysis.value?.items || []);
const counts = computed(() => {
  const s = analysis.value?.summary;
  if (!s) return { review: 0, proven: 0, reach: 0, high: 0, affected: 0, assoc: 0 };
  return { review: s.needReview.value, proven: s.mustModify.value, reach: s.reachable.value, high: s.highRisk.value, affected: s.affected.value, assoc: s.assoc.value };
});
const weightedCoverage = computed(() => analysis.value?.summary.weightedCoverage ?? 0);
const hopDist = computed(() => analysis.value?.hops || []);
const maxHopCount = computed(() => Math.max(1, ...hopDist.value.map(h => h.count)));
const listHidden = computed(() => (analysis.value ? analysis.value.itemsTotal - analysis.value.items.length : 0));
const groupedAffected = computed(() => {
  const groups = [];
  for (const a of affected.value) {
    if (evFilter.value !== 'all' && a.evidence !== evFilter.value) continue;
    let grp = groups[groups.length - 1];
    if (!grp || grp.hop !== a.hop) groups.push((grp = { hop: a.hop, items: [] }));
    grp.items.push(a);
  }
  return groups;
});
const focusSteps = computed(() => (result.value && focusId.value ? result.value.steps.get(focusId.value) || [] : []));
const focusInfo = computed(() => {
  const r = result.value;
  if (!r || !focusId.value) return { score: 0, evidence: 'REACHABLE' };
  return { score: r.score.get(focusId.value), evidence: r.evidence.get(focusId.value) };
});
const chainNote = computed(() => {
  if (!focusId.value || !result.value) return '';
  const conv = result.value.convergence.get(focusId.value) || 0;
  if (mode.value === 'neighbor') return '无方向的关联路径，仅供参考';
  const base = focusInfo.value.evidence === 'PROVEN' ? '每一跳都是命中的外键，系数均为 1' : '链上存在需要人工确认的环节（系数 < 1）';
  return conv > 1 ? `${base} · 共 ${conv} 条有效入边，展示最强的一条` : base;
});
const emptyHint = computed(() =>
  mode.value === 'trace'
    ? '在当前变更类型下，没有对象会影响它。'
    : '在当前变更类型和阈值下没有外溢影响。例如修改非标识属性不会经外键传播；可以试试"修改主键"或降低阈值。'
);

const limitNote = computed(() => {
  const info = sceneInfo.value;
  const rest = result.value && info.truncated ? `，另有 ${info.truncated} 个受影响对象仅在清单中` : '';
  const heavy = info.shown > 500 ? ' · 节点较多，可能卡顿' : '';
  // 分析时会补齐传播链上的中转节点，实际数量可能略多于上限
  const chain = result.value && nodeLimit.value && info.shown > nodeLimit.value ? '（含补齐传播链的节点）' : '';
  return `当前渲染 ${info.shown} 个节点${chain}${rest}${heavy}`;
});

// ---------- 搜索（接口） ----------
let searchSeq = 0;
watch(query, async q => {
  sugIdx.value = 0;
  const my = ++searchSeq;
  if (!q.trim() || !g.value) {
    suggestions.value = [];
    return;
  }
  try {
    const r = await provider.search(dataset.value, { q, limit: 8 });
    if (my === searchSeq) suggestions.value = r.items;
  } catch {
    if (my === searchSeq) suggestions.value = [];
  }
});

// ---------- 影响力排行（接口） ----------
let rankSeq = 0;
async function loadRanking() {
  const my = ++rankSeq;
  if (!g.value || mode.value === 'neighbor') {
    ranking.value = [];
    return;
  }
  try {
    const r = await provider.rank(dataset.value, { ...engineOpts.value, candidates: 120 });
    if (my !== rankSeq) return;
    ranking.value = r.rows;
    rankMeta.value = { evaluated: r.evaluated, eligible: r.eligible };
  } catch (e) {
    if (my === rankSeq) error.value = `排行加载失败：${e.message}`;
  }
}
watch([g, mode, engineOpts], loadRanking);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function highlight(name) {
  const q = query.value.trim();
  const i = name.toLowerCase().indexOf(q.toLowerCase());
  if (!q || i < 0) return escapeHtml(name);
  return escapeHtml(name.slice(0, i)) + '<mark>' + escapeHtml(name.slice(i, i + q.length)) + '</mark>' + escapeHtml(name.slice(i + q.length));
}
function moveSug(d) {
  const n = suggestions.value.length;
  if (n) sugIdx.value = (sugIdx.value + d + n) % n;
}
function pickSug() {
  const n = suggestions.value[sugIdx.value];
  if (n) analyze(n.id, n);
}
function typeLabel(n) {
  if (n.isView) return '流程图（WFM）';
  if (n.entityType) return (n.isAssoc ? '关联记录 · ' : '实例 · ') + n.entityType;
  if (n.isAssoc) return '关联表';
  return (n.modelType ? n.modelType.replace(/_/g, ' ').toLowerCase() + ' · ' : '') + (TYPE_NAMES[n.nodeType] || n.nodeType);
}
function edgeKindLabel(s) {
  return s.kind === 'ASSOC' ? `关联 ${s.via}` : KIND_LABEL[s.kind] || s.kind;
}
function dotStyle(it) {
  const c = mode.value === 'neighbor' ? '#a78bfa' : heatCss(it.score);
  return it.evidence === 'PROVEN' ? { background: c, boxShadow: '0 0 8px ' + c } : { borderColor: c };
}
function fmtDate(s) {
  return s ? s.slice(0, 10) : '';
}

// ---------- 动作 ----------
const datasetLabel = computed(() => {
  const d = DATASETS.find(x => x.file === dataset.value);
  const s = g.value?.source;
  return (d ? d.label : dataset.value) + (s?.snapshotGeneratedAt ? `（快照 ${fmtDate(s.snapshotGeneratedAt)}）` : s?.crawledAt ? `（抓取 ${fmtDate(s.crawledAt)}）` : '');
});
function download(content, mime, filename) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const el = document.createElement('a');
  el.href = url;
  el.download = filename;
  el.click();
  URL.revokeObjectURL(url);
}
async function fetchTool() {
  const id = result.value?.analysisId;
  if (!id) return null;
  if (toolResult.value?.__analysisId !== id) {
    const t = await provider.tool(id);
    Object.defineProperty(t, '__analysisId', { value: id });
    toolResult.value = t;
  }
  return toolResult.value;
}
async function openReport() {
  try {
    await fetchTool();
    showReport.value = true;
  } catch (e) {
    error.value = `报告生成失败：${e.message}`;
  }
}
async function exportToolJson() {
  try {
    const t = await fetchTool();
    download(JSON.stringify(t, null, 2), 'application/json', `impact_${sourceNode.value.name}_${mode.value}.json`);
  } catch (e) {
    error.value = `导出失败：${e.message}`;
  }
}
async function exportCsv() {
  try {
    const { content, mime } = await provider.exportCsv(result.value.analysisId);
    download(content, mime, `影响分析_${sourceNode.value.name}_${currentMode.value.label}_${mode.value === 'neighbor' ? depth.value + '跳' : currentChange.value.label}.csv`);
  } catch (e) {
    error.value = `导出失败：${e.message}`;
  }
}

function defaultAttr(n) {
  if (!n) return null;
  const need = (changeTypes.value.find(c => c.key === changeType.value) || {}).needsAttr;
  if (need === 'key') return n.attributes.find(a => a.identifier)?.name ?? null;
  if (need === 'any') return (n.attributes.find(a => !a.identifier) || n.attributes[0])?.name ?? null;
  return null;
}

let analyzeSeq = 0;
async function runAnalysis(sourceId, opts = {}) {
  const my = ++analyzeSeq;
  error.value = '';
  laying.value = false;
  let resp;
  try {
    resp = await provider.analyze(dataset.value, {
      source: { id: sourceId },
      mode: mode.value,
      change: { type: changeType.value, attribute: attr.value },
      params: { epsilon: epsilon.value, keyCascade: cascade.value, depth: depth.value },
      budget: nodeLimit.value ? { sceneNodes: nodeLimit.value } : undefined
    });
  } catch (e) {
    if (my === analyzeSeq) error.value = `分析失败：${e.message}`;
    return;
  }
  // 更晚发出的请求已经返回过，丢弃这次的结果
  if (my !== analyzeSeq) return;
  const { result: r, sceneResult, sceneView } = store.adaptAnalysis(resp, g.value.total.nodes);
  showReport.value = false;
  toolResult.value = null;
  analysis.value = resp;
  result.value = r;
  if (focusId.value && !r.hop.has(focusId.value)) focusId.value = null;
  sceneInfo.value = { ...sceneView.view, truncated: resp.subgraph.truncated };
  showView(sceneView);
  // full：完整清单结果，看板和表格板按它判定，避免与清单出现两种答案；
  // listComplete：清单是否包含全部受影响对象，决定"不在结果里"能否说成"未波及"
  scene.setAnalysis(sceneResult, { radial: radial.value, ...opts, full: r, listComplete: resp.itemsTotal <= resp.items.length });
  if (focusId.value) scene.setFocus(r.steps.get(focusId.value) || []);
  // 变更源不在客户端已知节点中时（例如从排行直接选择），拿到资料后再补上默认属性；会触发一次重新分析
  if (attr.value == null && mode.value === 'impact' && currentChange.value.needsAttr) {
    const a = defaultAttr(sourceNode.value);
    if (a) attr.value = a;
  }
}
function showOverview() {
  const v = store.view(overviewIds.nodes, overviewIds.links, g.value.truncated ? 'overview' : 'all', g.value.total.nodes);
  sceneInfo.value = { ...v.view, truncated: 0 };
  showView(v);
}
const overviewOpts = () => (nodeLimit.value ? { budget: nodeLimit.value } : {});
function applyOverview(ov) {
  store.addNodes(ov.nodes);
  store.addLinks(ov.links);
  overviewIds = { nodes: ov.nodes.map(n => n.id), links: ov.links.map(l => l.id) };
}
// 上限变化：重新取概览子图；分析中则同时按新上限重算场景
let limitSeq = 0;
async function reloadForLimit() {
  if (!g.value) return;
  const my = ++limitSeq;
  const loadAtStart = loadSeq;
  if (result.value) runAnalysis(result.value.sourceId, { refit: true });
  try {
    const ov = await provider.overview(dataset.value, overviewOpts());
    if (my !== limitSeq || loadAtStart !== loadSeq) return;
    applyOverview(ov);
    g.value = { ...g.value, truncated: ov.truncated };
    if (!result.value) showOverview();
  } catch (e) {
    if (my === limitSeq) error.value = `场景更新失败：${e.message}`;
  }
}
function zoomIn() {
  scene.zoomBy(1 / ZOOM_STEP);
}
function zoomOut() {
  scene.zoomBy(ZOOM_STEP);
}
function zoomFit() {
  scene.zoomFit();
}
function zoomSource() {
  if (result.value) scene.flyTo(result.value.sourceId);
}
function focusFromBoard(id) {
  boardDetail.value = null;
  if (result.value?.hop.has(id)) setFocus(id);
}

function analyze(id, dto) {
  if (dto) store.addNodes([dto]);
  query.value = '';
  searchEl.value?.blur();
  focusId.value = null;
  evFilter.value = 'all';
  showAttrs.value = false;
  showDef.value = false;
  attr.value = defaultAttr(g.value.byId.get(id));
  runAnalysis(id);
}
function pickAttr(a) {
  if (!currentChange.value.needsAttr) return;
  if (currentChange.value.needsAttr === 'key' && !a.identifier) changeType.value = 'ALTER_ATTR';
  attr.value = a.name;
}
function clearAnalysis() {
  analyzeSeq++;
  result.value = null;
  analysis.value = null;
  focusId.value = null;
  scene.setAnalysis(null);
  showOverview();
}
function setFocus(id) {
  focusId.value = id;
  scene.setFocus(id && result.value ? result.value.steps.get(id) || [] : []);
}
function replay() {
  scene.replay();
}

watch(changeType, (now, before) => {
  if (!sourceNode.value) return;
  const cur = attrOptions.value.find(a => a.name === attr.value);
  // 从"修改主键"切到属性类变更时，默认换成一个非标识属性，否则结果仍按主键变更计算
  const leavingKey = before === 'ALTER_KEY' && cur?.identifier && currentChange.value.needsAttr === 'any';
  if (!cur || leavingKey) attr.value = defaultAttr(sourceNode.value);
});
watch([mode, changeType, attr, cascade, epsilon, depth], () => {
  if (result.value) runAnalysis(result.value.sourceId, { refit: true });
});
watch(radial, v => scene.setRadial(v));
watch(nodeStyle, v => {
  scene.setNodeStyle(v);
  try {
    localStorage.setItem('ia-node-style', v);
  } catch {
    /* 隐私模式等情况下无法保存，不影响使用 */
  }
});
watch(pipeline, v => scene.setPipeline(v));
watch(nodeLimit, reloadForLimit);
watch(dataset, loadDataset);

let loadSeq = 0;
async function loadDataset() {
  const my = ++loadSeq;
  analyzeSeq++;
  loading.value = true;
  laying.value = false;
  error.value = '';
  try {
    const limitAtStart = nodeLimit.value;
    const ov = await provider.overview(dataset.value, overviewOpts());
    if (my !== loadSeq) return;
    if (ov.abox && !INSTANCE_CHANGE_LABEL[changeType.value]) changeType.value = 'ALTER_KEY';
    store.reset();
    applyOverview(ov);
    showReport.value = false;
    toolResult.value = null;
    result.value = null;
    analysis.value = null;
    focusId.value = null;
    query.value = '';
    g.value = { byId: store.byId, abox: ov.abox, source: ov.source, name: ov.name, total: ov.total, truncated: ov.truncated, snapshot: ov.snapshot };
    sceneSig = ''; // setData 会同时清空场景中的分析状态
    showOverview();
    // 业务阶段布局的节点位置是固定的，不需要等待展开
    if (!pipeline.value) {
      laying.value = true;
      scene.onceSettled(() => {
        if (my === loadSeq) laying.value = false;
      });
    }
    // 加载期间用户改过上限：按新值再取一次
    if (limitAtStart !== nodeLimit.value) reloadForLimit();
  } catch (e) {
    if (my === loadSeq) error.value = `数据加载失败：${e.message}`;
  } finally {
    if (my === loadSeq) loading.value = false;
  }
}

function onKey(e) {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  const plain = !typing && !e.metaKey && !e.ctrlKey && !e.altKey;
  if ((e.key === 't' || e.key === 'T') && plain) {
    toggleTheme();
  } else if (plain && g.value && ['+', '=', '-', '0'].includes(e.key)) {
    if (e.key === '0') zoomFit();
    else if (e.key === '-') zoomOut();
    else zoomIn();
  } else if (e.key === '/' && document.activeElement !== searchEl.value) {
    e.preventDefault();
    searchEl.value?.focus();
  } else if (e.key === 'Escape' && document.activeElement !== searchEl.value) {
    if (boardDetail.value) boardDetail.value = null;
    else if (focusId.value) setFocus(null);
    else if (result.value) clearAnalysis();
  }
}
function onResize() {
  if (!scene) return;
  scene.resize();
  scene.setPanelInset(window.innerWidth > 820 ? 376 : 0);
}

onMounted(() => {
  scene = createImpactScene(stageEl.value, {
    onNodeClick(n) {
      // 流程看板：打开正视详情（完整任务名 + 判定），不直接改变分析对象
      if (n.__vis?.mode === 'board') {
        boardDetail.value = scene.getBoardDetail(n.id);
        return;
      }
      const r = result.value;
      if (r && r.hop.has(n.id) && n.id !== r.sourceId) setFocus(focusId.value === n.id ? null : n.id);
      else if (!r || n.id !== r.sourceId) analyze(n.id);
    },
    onBackgroundClick() {
      if (focusId.value) setFocus(null);
    }
  });
  scene.setTheme(theme.value);
  scene.setNodeStyle(nodeStyle.value);
  scene.setPipeline(pipeline.value);
  if (import.meta.env.DEV) window.__iaScene = scene;
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  onResize();
  loadDataset();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', onResize);
  scene?.destroy();
});
</script>

<style>
/* 3D 场景内的标签与提示（由 three 渲染层创建，不能 scoped） */
.ia-label-layer { position: absolute; top: 0; left: 0; pointer-events: none; }
.ia-node-label {
  font: 500 11px/1.4 -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  color: #dce3ff;
  padding: 1px 7px;
  border-radius: 6px;
  background: rgba(8, 12, 26, 0.62);
  border: 1px solid rgba(140, 160, 255, 0.14);
  white-space: nowrap;
  margin-top: -2px;
  animation: ia-label-in 0.35s ease-out;
}
.ia-node-label.src { background: #ff3366; border-color: #ff8fab; color: #fff; font-weight: 700; font-size: 13px; padding: 2px 10px; box-shadow: 0 0 18px rgba(255, 51, 102, 0.7); }
.ia-node-label.high { color: #ffd1dc; border-color: rgba(255, 51, 102, 0.55); }
.ia-node-label.mid { color: #fff1c2; border-color: rgba(250, 204, 21, 0.4); }
.ia-node-label.low { color: #c8f6ff; border-color: rgba(34, 211, 238, 0.35); }
.ia-node-label.reach { border-style: dashed; background: rgba(8, 12, 26, 0.4); }
.ia-node-label.rel { color: #ddd6fe; border-color: rgba(167, 139, 250, 0.4); }
.ia-node-label.on-path { background: rgba(255, 255, 255, 0.92); color: #0a0f1f; font-weight: 600; }
.ia-node-label.src.on-path { background: #ff3366; color: #fff; }
.ia-node-label.faded, .ia-node-label.dim { opacity: 0.6; }
@keyframes ia-label-in { from { opacity: 0; } to { opacity: 1; } }
/* 研读模式：浅底深字、稍大字号、去掉发光阴影 */
.ia-root.study .ia-node-label { color: #1e2433; background: rgba(255, 255, 255, 0.92); border-color: rgba(40, 52, 100, 0.18); font-size: 12px; }
.ia-root.study .ia-node-label.src { background: #e11d48; border-color: #be123c; color: #fff; box-shadow: none; }
.ia-root.study .ia-node-label.high { color: #9f1239; border-color: rgba(225, 29, 72, 0.5); }
.ia-root.study .ia-node-label.mid { color: #92400e; border-color: rgba(217, 119, 6, 0.5); }
.ia-root.study .ia-node-label.low { color: #155e75; border-color: rgba(8, 145, 178, 0.45); }
.ia-root.study .ia-node-label.reach { background: rgba(255, 255, 255, 0.78); }
.ia-root.study .ia-node-label.rel { color: #5b21b6; border-color: rgba(124, 58, 237, 0.4); }
.ia-root.study .ia-node-label.on-path { background: #1e2433; color: #fff; }
.ia-root.study .ia-node-label.src.on-path { background: #e11d48; }
.ia-root.study .ia-ring-label { color: rgba(40, 52, 100, 0.8); background: rgba(255, 255, 255, 0.85); }
.ia-root.study .ia-tip { color: #1e2433; background: rgba(255, 255, 255, 0.98); border-color: rgba(40, 52, 100, 0.18); box-shadow: 0 8px 24px rgba(30, 40, 80, 0.15); }
.ia-root.study .ia-tip b { color: #111827; }
.ia-root.study .ia-tip-sub { color: #5a6378; }
.ia-root.study .ia-tip-tag { background: #d5dae8; color: #1e2433; }
.ia-ring-label {
  font: 600 10px/1 -apple-system, 'PingFang SC', sans-serif;
  color: rgba(220, 228, 255, 0.7);
  letter-spacing: 0.08em;
  padding: 2px 6px;
  border-radius: 10px;
  background: rgba(10, 14, 30, 0.5);
}
.float-tooltip-kap { background: transparent !important; padding: 0 !important; }
.ia-tip {
  font: 12px/1.6 -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  color: #dfe5ff;
  background: rgba(12, 16, 34, 0.92);
  border: 1px solid rgba(140, 160, 255, 0.25);
  border-radius: 10px;
  padding: 8px 12px;
  backdrop-filter: blur(8px);
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.45);
}
.ia-tip b { color: #fff; }
.ia-tip-sub { color: #8f9bc7; font-size: 11px; }
.ia-tip-src, .ia-tip-tag { margin-left: 8px; font-size: 11px; padding: 0 6px; border-radius: 6px; background: #ff3366; color: #fff; }
.ia-tip-tag { background: #3b4470; }
</style>

<style scoped>
.ia-root {
  --bg: #05070d;
  --glass: rgba(13, 18, 38, 0.74);
  --line: rgba(140, 160, 255, 0.16);
  --text: #e3e8ff;
  --muted: #8b96c2;
  --accent: #7c8cff;
  --hot: #ff3366;
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: radial-gradient(1200px 800px at 30% 40%, #0b1030 0%, var(--bg) 60%);
  color: var(--text);
  font: 13px/1.5 -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
}
.ia-stage { position: absolute; inset: 0; z-index: 0; isolation: isolate; }
code { font: 11px ui-monospace, Menlo, monospace; color: #c4cbff; background: rgba(124, 140, 255, 0.12); padding: 0 4px; border-radius: 4px; }

/* 顶栏 */
.ia-top { position: absolute; top: 16px; left: 16px; right: 16px; display: flex; align-items: center; gap: 16px; pointer-events: none; z-index: 5; }
.ia-top > * { pointer-events: auto; }
.ia-brand { display: flex; align-items: center; gap: 10px; min-width: 200px; }
.ia-logo {
  width: 30px; height: 30px; border-radius: 50%;
  background: radial-gradient(circle at 50% 50%, #fff 0 18%, var(--hot) 19% 34%, transparent 35% 52%, rgba(250, 204, 21, 0.9) 53% 60%, transparent 61% 76%, rgba(34, 211, 238, 0.8) 77% 82%, transparent 83%);
  box-shadow: 0 0 18px rgba(255, 51, 102, 0.55);
}
.ia-title { font-size: 17px; font-weight: 700; letter-spacing: 0.04em; }
.ia-subtitle { font-size: 11px; color: var(--muted); letter-spacing: 0.06em; white-space: nowrap; }
.ia-search { position: relative; flex: 0 1 420px; margin: 0 auto; }
.ia-search input {
  width: 100%; box-sizing: border-box; height: 40px; padding: 0 40px 0 38px; border-radius: 12px;
  border: 1px solid var(--line); background: var(--glass); backdrop-filter: blur(14px);
  color: var(--text); font-size: 14px; outline: none; transition: border-color 0.2s, box-shadow 0.2s;
}
.ia-search input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(124, 140, 255, 0.2); }
.ia-search input::placeholder { color: #6a75a3; }
.ia-search-icon { position: absolute; left: 12px; top: 11px; width: 18px; height: 18px; fill: none; stroke: var(--muted); stroke-width: 2; stroke-linecap: round; }
.ia-search kbd { position: absolute; right: 10px; top: 10px; font: 11px monospace; color: var(--muted); border: 1px solid var(--line); border-radius: 5px; padding: 1px 6px; }
.ia-sug { position: absolute; top: 46px; left: 0; right: 0; margin: 0; padding: 6px; list-style: none; background: rgba(13, 18, 38, 0.96); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5); }
.ia-sug li { display: flex; justify-content: space-between; gap: 10px; padding: 8px 10px; border-radius: 8px; cursor: pointer; }
.ia-sug li.active { background: rgba(124, 140, 255, 0.18); }
.ia-sug em { font-style: normal; color: var(--muted); font-size: 11px; white-space: nowrap; }
.ia-sug :deep(mark) { background: none; color: #ffd166; font-weight: 700; }
.ia-top-right { display: flex; gap: 8px; align-items: center; }
.ia-select { height: 36px; border-radius: 10px; border: 1px solid var(--line); background: var(--glass); color: var(--text); padding: 0 10px; backdrop-filter: blur(14px); outline: none; max-width: 260px; }
.ia-num { width: 68px; flex: none; height: 28px; box-sizing: border-box; border-radius: 8px; border: 1px solid var(--line); background: rgba(0, 0, 0, 0.3); color: var(--text); padding: 0 6px; font-size: 12px; outline: none; }
.ia-root.study .ia-num { background: #fff; }
/* 视图缩放菜单：贴着右侧面板左缘、垂直居中，避开底部的传播链面板 */
.ia-zoom { position: absolute; right: 388px; top: 50%; transform: translateY(-50%); display: flex; flex-direction: column; gap: 4px; padding: 4px; border-radius: 12px; background: var(--glass); border: 1px solid var(--line); backdrop-filter: blur(14px); z-index: 4; }
.ia-zoom button { width: 32px; height: 32px; border: 0; border-radius: 8px; background: transparent; color: var(--text); font-size: 15px; cursor: pointer; }
.ia-zoom button:hover { background: rgba(124, 140, 255, 0.22); }
.ia-select.sm { height: 28px; flex: 1; min-width: 0; font-size: 12px; background: rgba(0, 0, 0, 0.3); }
.ia-ghost-btn { display: inline-flex; align-items: center; height: 32px; padding: 0 12px; border-radius: 9px; border: 1px solid var(--line); background: rgba(124, 140, 255, 0.08); color: var(--text); font-size: 12px; text-decoration: none; white-space: nowrap; cursor: pointer; }
.ia-ghost-btn:hover { background: rgba(124, 140, 255, 0.2); }
.ia-ghost-btn:disabled { opacity: 0.4; cursor: default; }
.ia-ghost-btn.primary { background: linear-gradient(135deg, #5b6cff, #8b5cf6); border-color: transparent; }
@media print {
  .ia-root { position: static; background: #fff; overflow: visible; }
  .ia-stage, .ia-top, .ia-panel, .ia-legend, .ia-chain, .ia-zoom, .ia-loading { display: none !important; }
}

/* 面板 */
.ia-panel { position: absolute; top: 76px; right: 16px; bottom: 16px; width: 360px; display: flex; flex-direction: column; gap: 10px; z-index: 4; overflow-y: auto; scrollbar-width: thin; }
.ia-panel > .ia-card { flex-shrink: 0; }
.ia-panel > .ia-grow { flex-shrink: 1; min-height: 260px; }
.ia-card { background: var(--glass); border: 1px solid var(--line); border-radius: 14px; padding: 14px; backdrop-filter: blur(16px); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35); }
.ia-grow { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.ia-card h3 { margin: 0 0 10px; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ia-card h3 small { color: var(--muted); font-weight: 400; font-size: 11px; }
.ia-seg { display: grid; grid-template-columns: repeat(3, 1fr); background: rgba(0, 0, 0, 0.3); border-radius: 10px; padding: 3px; }
.ia-seg button { border: 0; background: none; color: var(--muted); padding: 7px 0; border-radius: 8px; cursor: pointer; font-size: 12px; }
.ia-seg button.on { background: linear-gradient(135deg, #5b6cff, #8b5cf6); color: #fff; box-shadow: 0 4px 14px rgba(91, 108, 255, 0.45); }
.ia-hint { color: var(--muted); font-size: 11px; margin: 8px 2px 2px; }
.ia-row { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.ia-row label { color: var(--muted); font-size: 12px; min-width: 76px; white-space: nowrap; }
.ia-row-note { flex: 1; color: #6b76a5; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ia-range { flex: 1; accent-color: #8b5cf6; min-width: 0; }
.ia-depth { min-width: 34px; text-align: right; }
.ia-switch { flex: none; width: 38px; height: 22px; border-radius: 11px; border: 0; background: #2a3050; position: relative; cursor: pointer; transition: background 0.2s; }
.ia-switch i { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform 0.2s; }
.ia-switch.on { background: #7c5cff; }
.ia-switch.on i { transform: translateX(16px); }

.ia-kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.ia-kpis.four { grid-template-columns: repeat(4, 1fr); margin-top: 12px; }
.ia-kpis div { background: rgba(255, 255, 255, 0.04); border-radius: 10px; padding: 8px 4px; text-align: center; }
.ia-kpis b { display: block; font-size: 19px; font-variant-numeric: tabular-nums; }
.ia-kpis span { font-size: 10.5px; color: var(--muted); }
.ia-kpis .hi b { color: var(--hot); text-shadow: 0 0 12px rgba(255, 51, 102, 0.6); }
.ia-empty { color: var(--muted); font-size: 12px; margin: 10px 2px 0; line-height: 1.7; }

.ia-rank { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1; min-height: 0; }
.ia-rank li { display: grid; grid-template-columns: 22px 1fr 64px 52px; align-items: center; gap: 8px; padding: 6px 6px; border-radius: 8px; cursor: pointer; }
.ia-rank li:hover { background: rgba(124, 140, 255, 0.12); }
.ia-rank-no { font-size: 11px; color: var(--muted); text-align: center; }
.ia-rank-no.top { color: #fff; background: linear-gradient(135deg, #ff3366, #f59e0b); border-radius: 6px; }
.ia-rank-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ia-rank-bar, .ia-hop-bar { height: 6px; border-radius: 3px; background: rgba(255, 255, 255, 0.06); overflow: hidden; display: flex; }
.ia-rank-bar i, .ia-hop-bar i { display: block; height: 100%; }
.ia-hop-bar i.reach { box-sizing: border-box; border: 1px dashed; border-left: 0; background: transparent; }
.ia-rank-val { text-align: right; font-variant-numeric: tabular-nums; }
.ia-rank-val small { color: var(--hot); }
.ia-foot-note { color: #6b76a5; font-size: 10.5px; margin-top: 8px; }

.ia-source-head { display: flex; align-items: center; gap: 8px; }
.ia-source-head h2 { margin: 0; font-size: 18px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ia-badge-src { font-size: 10.5px; padding: 2px 7px; border-radius: 6px; background: var(--hot); color: #fff; box-shadow: 0 0 12px rgba(255, 51, 102, 0.6); white-space: nowrap; }
.ia-icon-btn { border: 1px solid var(--line); background: rgba(255, 255, 255, 0.05); color: var(--text); border-radius: 8px; min-width: 28px; height: 28px; cursor: pointer; font-size: 12px; }
.ia-icon-btn:hover { background: rgba(124, 140, 255, 0.22); }
.ia-icon-btn.sm { height: 24px; padding: 0 8px; font-size: 11px; white-space: nowrap; }
.ia-source-meta { color: var(--muted); font-size: 12px; margin-top: 4px; }
.ia-source-meta a { color: #a5b1ff; text-decoration: none; }
.ia-def { margin: 6px 0 0; font-size: 11.5px; color: #aab3dd; line-height: 1.6; cursor: pointer; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ia-def.open { -webkit-line-clamp: unset; }
.ia-attrs { list-style: none; margin: 8px 0 0; padding: 6px; max-height: 130px; overflow-y: auto; background: rgba(0, 0, 0, 0.25); border-radius: 8px; }
.ia-attrs li { display: flex; gap: 6px; align-items: center; padding: 3px 6px; font-size: 12px; border-radius: 6px; cursor: pointer; }
.ia-attrs li:hover { background: rgba(124, 140, 255, 0.12); }
.ia-attrs li.on { background: rgba(124, 140, 255, 0.25); }
.ia-attrs li span { flex: 1; }
.ia-attrs .pk { font-style: normal; font-size: 10px; color: #ffd166; border: 1px solid #ffd16688; border-radius: 4px; padding: 0 4px; }
.ia-attrs code { background: none; color: var(--muted); }
.ia-change-line { margin-top: 8px; font-size: 12px; color: var(--muted); }
.ia-change-line b { color: var(--text); }
.ia-warn { color: #fbbf24; font-size: 11px; }
.ia-hops { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; }
.ia-hop-row { display: grid; grid-template-columns: 36px 1fr 30px; align-items: center; gap: 8px; font-size: 11.5px; color: var(--muted); }
.ia-hop-row b { color: var(--text); text-align: right; font-variant-numeric: tabular-nums; }
.ia-hop-bar { height: 8px; }

.ia-chips { display: inline-flex; gap: 4px; margin-left: auto; }
.ia-chips button { border: 1px solid var(--line); background: none; color: var(--muted); border-radius: 12px; padding: 1px 8px; font-size: 11px; cursor: pointer; }
.ia-chips button small { margin-left: 3px; opacity: 0.8; }
.ia-chips button.on { color: #fff; background: rgba(124, 140, 255, 0.25); border-color: var(--accent); }
.ia-chips button.REACHABLE.on { border-style: dashed; }
.ia-list { flex: 1; min-height: 0; overflow-y: auto; margin: 0 -6px; padding: 0 6px; }
.ia-list-hop { position: sticky; top: 0; background: rgba(13, 18, 38, 0.95); color: var(--muted); font-size: 11px; padding: 6px 4px 4px; letter-spacing: 0.05em; z-index: 1; }
.ia-item { display: grid; grid-template-columns: 10px 1fr auto 38px; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 8px; cursor: pointer; }
.ia-item:hover { background: rgba(124, 140, 255, 0.1); }
.ia-item.on { background: rgba(255, 255, 255, 0.12); box-shadow: inset 2px 0 0 #fff; }
.ia-dot { width: 8px; height: 8px; border-radius: 50%; box-sizing: border-box; }
.ia-dot.hollow { border: 1.5px dashed; background: transparent; }
.ia-item-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ia-assoc { font-style: normal; font-size: 10px; color: var(--muted); margin-left: 6px; }
.ia-risk { font-size: 10px; padding: 0 6px; border-radius: 5px; }
.ia-risk.high { color: #ff8fab; background: rgba(255, 51, 102, 0.16); }
.ia-risk.mid { color: #fde68a; background: rgba(250, 204, 21, 0.13); }
.ia-risk.low { color: #a5f3fc; background: rgba(34, 211, 238, 0.12); }
.ia-score { text-align: right; font-variant-numeric: tabular-nums; color: var(--muted); font-size: 12px; }
.ia-actions { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
.ia-actions .ia-foot-note { margin: 0; }

/* 传播链 */
.ia-chain {
  position: absolute; left: 50%; bottom: 22px; transform: translateX(calc(-50% - 188px)); max-width: calc(100vw - 440px);
  background: var(--glass); border: 1px solid var(--line); border-radius: 14px; padding: 10px 14px 12px;
  backdrop-filter: blur(16px); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45); z-index: 4;
}
.ia-chain-head { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--muted); margin-bottom: 8px; }
.ia-chain-head > span:first-child { color: var(--text); font-weight: 600; }
.ia-chain-sub { flex: 1; font-size: 11px; }
.ia-ev { font-size: 10.5px; padding: 1px 7px; border-radius: 6px; border: 1px solid; }
.ia-ev.PROVEN { color: #fff; background: rgba(255, 51, 102, 0.3); border-color: #ff3366; }
.ia-ev.REACHABLE { color: #fde68a; border-style: dashed; border-color: #fbbf24; }
.ia-chain-body { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; max-height: 120px; overflow-y: auto; }
.ia-chain-node { padding: 4px 10px; border-radius: 8px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.05); font-weight: 600; white-space: nowrap; }
.ia-chain-node.src { background: var(--hot); border-color: #ff8fab; color: #fff; }
.ia-chain-edge { display: inline-flex; flex-direction: column; align-items: center; color: var(--muted); font-size: 10px; }
.ia-chain-edge i { font-style: normal; white-space: nowrap; }
.ia-chain-edge svg { width: 44px; height: 10px; fill: none; stroke: #c3cbff; stroke-width: 1.4; }
.ia-chain-edge path.dashed { stroke-dasharray: 3 3; }
.ia-rules { margin: 10px 0 0; padding: 8px 0 0 18px; border-top: 1px solid var(--line); font-size: 11.5px; color: var(--muted); max-height: 120px; overflow-y: auto; }
.ia-rules li { margin: 2px 0; }
.ia-rules b { color: var(--text); font-weight: 500; margin-right: 6px; }
.ia-rules em { font-style: normal; margin-left: 6px; color: #a5b1ff; }
.ia-fade-enter-active, .ia-fade-leave-active { transition: opacity 0.25s; }
.ia-fade-enter-from, .ia-fade-leave-to { opacity: 0; }

/* 图例 */
.ia-legend { position: absolute; left: 16px; bottom: 16px; background: var(--glass); border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; backdrop-filter: blur(14px); font-size: 11px; color: var(--muted); z-index: 3; }
.ia-legend-bar { display: flex; align-items: center; gap: 8px; }
.ia-legend-bar i { width: 140px; height: 8px; border-radius: 4px; background: linear-gradient(90deg, rgb(34, 211, 238), rgb(250, 204, 21) 45%, rgb(255, 51, 102)); box-shadow: 0 0 10px rgba(255, 51, 102, 0.3); }
.ia-legend-items { display: flex; gap: 10px; margin-top: 8px; }
.ia-legend-items em { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; vertical-align: -1px; box-sizing: border-box; }
.ia-legend-items em.src { background: #fff; box-shadow: 0 0 8px #ff3366, 0 0 0 2px #ff3366; }
.ia-legend-items em.proven { background: #facc15; box-shadow: 0 0 6px #facc15; }
.ia-legend-items em.reach { border: 1.5px dashed #facc15; }
.ia-legend-items em.dim { background: #1b2340; border: 1px solid #36406a; }
:deep(.ia-field-label) { color: #fff6d8; font: 12px/1.35 "PingFang SC", sans-serif; background: rgba(40, 30, 10, 0.82); border: 1px solid rgba(255, 233, 168, 0.55); padding: 2px 8px; border-radius: 6px; white-space: nowrap; pointer-events: none; }
:deep(.ia-field-label b) { color: #ffe9a8; }
:deep(.ia-more-label) { color: #9aa6d6; font: 11px/1.2 "PingFang SC", sans-serif; white-space: nowrap; pointer-events: none; }
:deep(.ia-board-short) { display: none; }
:deep(.far .ia-board-short) { display: inline; }
:deep(.far .ia-board-full) { display: none; }
:deep(.ia-board-count) { font-size: 11px; color: #c7d0ff; font-weight: normal; }
.ia-seg-layout { flex: 1; }
.ia-layout-note { margin: 4px 0 0; color: #7d8bc4; font-size: 11px; line-height: 1.45; }
.ia-legend.focus { bottom: auto; top: 72px; }
.ia-legend-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; color: #c7d0ff; }
.ia-legend-more { margin-left: auto; border: 0; background: none; color: #8b9cff; cursor: pointer; font-size: 11px; padding: 0; }
.ia-legend-idle i { background: linear-gradient(90deg, #3b4fd8, #9fb0ff) !important; box-shadow: none !important; }
.ia-legend-sem i { font-style: normal; color: #6f7bb0; margin-right: 2px; }
.ia-legend-items em.blk { border-radius: 2px; width: 12px; height: 8px; }
.ia-legend-items em.blk.proven { background: rgba(255, 140, 60, 0.35); border: 1.5px solid #ff8c3c; }
.ia-legend-items em.blk.reach { border: 1.5px solid #ff8c3c; }
.ia-legend-items em.blk.related { background: rgba(167, 139, 250, 0.2); border: 1.5px solid #a78bfa; }
.ia-legend-items em.blk.unloaded { border: 1.5px solid #8b93b8; }
.ia-board-detail { position: absolute; inset: 0; background: rgba(3, 5, 12, 0.6); z-index: 20; display: flex; align-items: center; justify-content: center; padding: 24px 400px 24px 24px; }
.ia-board-card { background: var(--glass); border: 1px solid var(--line); border-radius: 14px; padding: 12px 14px; backdrop-filter: blur(16px); max-width: 100%; max-height: 100%; overflow: auto; }
.ia-board-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; color: #e6ebff; }
.ia-board-head .ia-icon-btn { margin-left: auto; }
.ia-board-auto { color: #facc15; font-size: 11px; border: 1px solid rgba(250, 204, 21, 0.5); border-radius: 999px; padding: 1px 8px; }
.ia-board-card img { display: block; width: 100%; border-radius: 8px; }
.ia-board-tasks { list-style: none; margin: 10px 0 4px; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 6px; }
.ia-board-tasks li { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; background: rgba(255, 255, 255, 0.04); font-size: 12px; color: #d7ddff; cursor: pointer; }
.ia-board-tasks li i { width: 10px; height: 10px; border-radius: 2px; flex: none; border: 1.5px solid #4a5280; }
.ia-board-tasks li span { flex: 1; }
.ia-board-tasks li em { font-style: normal; font-size: 11px; color: #9aa6d6; }
.ia-board-tasks li.proven i { background: rgba(255, 140, 60, 0.4); border-color: #ff8c3c; }
.ia-board-tasks li.reach i { border-color: #ff8c3c; }
.ia-board-tasks li.related i { background: rgba(167, 139, 250, 0.3); border-color: #a78bfa; }
.ia-board-tasks li.unloaded i, .ia-board-tasks li.unmapped i { border-color: #8b93b8; border-style: dashed; }
@media (max-width: 820px) { .ia-board-detail { padding: 16px; } }
/* ───── 研读模式（浅色）───── */
.ia-root.study {
  --bg: #eef0f4;
  --glass: rgba(255, 255, 255, 0.9);
  --line: rgba(40, 52, 100, 0.14);
  --text: #1e2433;
  --muted: #5a6378;
  --accent: #4f5bd5;
  --hot: #e11d48;
  background: #eef0f4;
}
.ia-root.study .ia-card, .ia-root.study .ia-chain, .ia-root.study .ia-legend, .ia-root.study .ia-board-card { box-shadow: 0 6px 24px rgba(30, 40, 80, 0.08); backdrop-filter: none; }
.ia-root.study code { color: #3b48a8; background: rgba(79, 91, 213, 0.08); }
.ia-root.study .ia-sug { background: rgba(255, 255, 255, 0.98); box-shadow: 0 12px 30px rgba(30, 40, 80, 0.15); }
.ia-root.study .ia-sug :deep(mark) { color: #b45309; }
.ia-root.study .ia-switch { background: #cfd4e4; }
.ia-root.study .ia-switch.on { background: #6d5ce8; }
.ia-root.study .ia-list-hop { background: rgba(255, 255, 255, 0.97); }
.ia-root.study .ia-ghost-btn { background: rgba(79, 91, 213, 0.06); }
.ia-root.study .ia-attrs .pk { color: #92400e; border-color: rgba(180, 83, 9, 0.5); }
.ia-root.study .ia-warn { color: #b45309; }
.ia-root.study .ia-chips button.on { color: #1e2433; background: rgba(79, 91, 213, 0.14); }
.ia-root.study .ia-risk.high { color: #be123c; background: rgba(225, 29, 72, 0.1); }
.ia-root.study .ia-risk.mid { color: #92400e; background: rgba(217, 119, 6, 0.12); }
.ia-root.study .ia-ev.PROVEN { color: #9f1239; background: rgba(225, 29, 72, 0.1); border-color: #e11d48; }
.ia-root.study .ia-ev.REACHABLE { color: #92400e; border-color: #d97706; }
.ia-root.study .ia-error { color: #be123c; }
.ia-root.study .ia-legend-head, .ia-root.study .ia-board-head { color: var(--text); }
.ia-root.study .ia-legend-sem, .ia-root.study .ia-board-tasks li em, .ia-root.study .ia-layout-note { color: var(--muted); }
.ia-root.study .ia-legend-sem b { color: var(--text); }
.ia-root.study .ia-legend-bar i { background: linear-gradient(90deg, rgb(8, 145, 178), rgb(217, 119, 6) 45%, rgb(225, 29, 72)); box-shadow: none; }
.ia-root.study .ia-legend-idle i { background: linear-gradient(90deg, #9aa5dc, #34428f) !important; }
.ia-root.study .ia-legend-items em.src { background: #111827; box-shadow: 0 0 0 2px #e11d48; }
.ia-root.study .ia-legend-items em.proven { background: #d97706; box-shadow: none; }
.ia-root.study .ia-legend-items em.reach { border-color: #d97706; }
.ia-root.study .ia-legend-items em.dim { background: #c3c9d8; border-color: #a3abc0; }
.ia-root.study .ia-legend-items em.blk.proven { background: rgba(217, 119, 6, 0.25); border-color: #d97706; }
.ia-root.study .ia-legend-items em.blk.reach { border-color: #d97706; }
.ia-root.study .ia-legend-items em.blk.related { background: rgba(124, 58, 237, 0.15); border-color: #7c3aed; }
.ia-root.study .ia-legend-items em.blk.unloaded { border-color: #6b7280; }
.ia-root.study .ia-board-detail { background: rgba(225, 229, 238, 0.7); }
.ia-root.study .ia-board-auto { color: #b45309; border-color: rgba(180, 83, 9, 0.45); }
.ia-root.study .ia-board-tasks li { background: rgba(30, 40, 80, 0.04); color: var(--text); }
.ia-root.study .ia-board-tasks li.proven i { background: rgba(217, 119, 6, 0.3); border-color: #d97706; }
.ia-root.study .ia-board-tasks li.reach i { border-color: #d97706; }
.ia-root.study .ia-rule-field { color: #92400e; }
.ia-root.study :deep(.ia-stage-label) { color: #2b3360; background: rgba(255, 255, 255, 0.94); border-color: rgba(60, 72, 140, 0.35); }
.ia-root.study :deep(.ia-stage-label.side) { color: #6b7280; background: rgba(246, 246, 249, 0.94); border-color: rgba(107, 114, 128, 0.45); }
.ia-root.study :deep(.ia-layer-label) { color: #5a6378; }
.ia-root.study :deep(.ia-field-label) { color: #3b2a05; background: #fff7e0; border-color: #e0b85a; }
.ia-root.study :deep(.ia-field-label b) { color: #92400e; }
.ia-root.study :deep(.ia-more-label) { color: #6b7280; }
.ia-root.study :deep(.ia-board-count) { color: #4b5578; }
.ia-theme-btn { cursor: pointer; }
.ia-rule-field { display: block; margin-top: 2px; color: #ffe9a8; font-size: 11px; }
.ia-legend-sem {display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 7px; max-width: 360px; color: #9aa6d6; }
.ia-legend-sem b { display: inline-block; width: 14px; text-align: center; margin-right: 3px; color: #c7d0ff; font-weight: normal; }
:deep(.ia-stage-label) { color: #c7d0ff; font: 600 13px/1.2 "PingFang SC", sans-serif; background: rgba(20, 28, 70, 0.75); border: 1px solid rgba(120, 145, 255, 0.4); padding: 3px 10px; border-radius: 999px; white-space: nowrap; pointer-events: none; }
:deep(.ia-stage-label.side) { color: #9aa0b8; background: rgba(30, 32, 44, 0.75); border-style: dashed; border-color: rgba(154, 160, 184, 0.45); }
:deep(.ia-layer-label) { color: #7d8bc4; font: 12px/1.2 "PingFang SC", sans-serif; white-space: nowrap; transform: translateX(-100%); pointer-events: none; }
.ia-keys { margin-top: 6px; color: #5d6896; font-size: 10.5px; }

.ia-loading, .ia-error { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); padding: 12px 18px; border-radius: 12px; background: var(--glass); border: 1px solid var(--line); display: flex; gap: 10px; align-items: center; }
.ia-loading { pointer-events: none; white-space: nowrap; } /* 展开过程中仍可拖拽、点击场景 */
.ia-error { color: #ff8fab; }
.ia-loading span { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--accent); border-top-color: transparent; animation: ia-spin 0.8s linear infinite; }
@keyframes ia-spin { to { transform: rotate(360deg); } }

/* 窄屏：面板变为底部抽屉 */
@media (max-width: 820px) {
  .ia-top { flex-wrap: wrap; gap: 8px; }
  .ia-brand { min-width: 0; }
  .ia-subtitle, .ia-legend, .ia-search kbd { display: none; }
  .ia-search { order: 3; flex: 1 1 100%; }
  .ia-select { max-width: 160px; }
  .ia-panel { top: auto; left: 16px; right: 16px; width: auto; max-height: 50vh; overflow-y: auto; }
  .ia-panel .ia-grow { min-height: 200px; }
  .ia-zoom { right: 16px; top: 30%; }
  .ia-chain { left: 16px; right: 16px; transform: none; max-width: none; bottom: calc(50vh + 26px); }
}
</style>
