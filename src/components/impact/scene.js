// 3D 渲染层：力导向布局 + 冲击波 + 逐跳点亮 + 传播粒子 + 同心层级环 + 辉光后处理
import ForceGraph3D from '3d-force-graph';
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { forceRadial } from 'd3-force-3d';
import { RISK_LABEL, EVIDENCE_LABEL, STATE_LABEL } from './engine.js';
import { annotate, KIND_META, ACTION_META, OBJECT_META, computePipelineLayout, semanticSummary } from './semantics.js';

export const HOP_MS = 650; // 每一跳点亮的间隔
const RING_GAP = 70; // 同心布局中每一跳的半径
const ZOOM_NEAR = 30; // 按钮缩放时相机到注视点的最近 / 最远距离
const ZOOM_FAR = 6000;
const BG = '#05070d';

// ---------- 颜色 ----------
const HEAT_STOPS = [
  [0, [34, 211, 238]], // 青：低影响
  [0.45, [250, 204, 21]], // 琥珀：中
  [1, [255, 51, 102]] // 洋红：高
];
export function heatRGB(t) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    const [t1, c1] = HEAT_STOPS[i];
    const [t0, c0] = HEAT_STOPS[i - 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
    }
  }
  return HEAT_STOPS[HEAT_STOPS.length - 1][1];
}
export const heatCss = (t, a = 1) => `rgba(${heatRGB(t).join(',')},${a})`;
const colorCache = new Map();
function heatColor(t) {
  const key = Math.round(t * 100);
  if (!colorCache.has(key)) colorCache.set(key, new THREE.Color(`rgb(${heatRGB(key / 100).join(',')})`));
  return colorCache.get(key);
}
// 两种查看模式：演示（深色 + 辉光 + 动效，适合讲解）与研读（浅色纸面、无辉光与流动粒子，适合长时间阅读核对）
const THEMES = {
  show: {
    bg: '#05070d', heat: [[0, [34, 211, 238]], [0.45, [250, 204, 21]], [1, [255, 51, 102]]],
    src: '#ffffff', dim: '#1b2340', neighbor: '#a78bfa', idleLow: '#3b4fd8', idleHigh: '#9fb0ff', unloaded: '#8b93b8',
    edgeTint: '#ffffff', edgeK: 0.45, emissive: 0.35, hiTint: '#ffffff', hiK: 0.55,
    focusLink: '#ffffff', idleLink: 'rgba(120,145,255,0.20)', hiddenLink: 'rgba(70,82,130,0.06)',
    strips: ['#121a3c', '#1a2550', '#161722'], stripOp: 0.55, arrow: 0x6f7fd8,
    bloom: true, glow: true, motion: true
  },
  study: {
    // 背景用浅灰而不是纯白，降低眩光；色阶加深，保证在浅底上的对比度
    bg: '#eef0f4', heat: [[0, [8, 145, 178]], [0.45, [217, 119, 6]], [1, [225, 29, 72]]],
    src: '#111827', dim: '#c3c9d8', neighbor: '#7c3aed', idleLow: '#9aa5dc', idleHigh: '#34428f', unloaded: '#6b7280',
    edgeTint: '#0f172a', edgeK: 0.35, emissive: 0.12, hiTint: '#0f172a', hiK: 0.12,
    focusLink: '#111827', idleLink: 'rgba(52,66,143,0.22)', hiddenLink: 'rgba(52,66,143,0.07)',
    strips: ['#e3e7f0', '#d9dfeb', '#e9e9ee'], stripOp: 0.9, arrow: 0x8a94b8,
    bloom: false, glow: false, motion: false
  }
};
let T = THEMES.show;
const EDGE_TINT = new THREE.Color(T.edgeTint);
const HI_TINT = new THREE.Color(T.hiTint);
const SRC_COLOR = new THREE.Color('#ffffff');
const DIM_COLOR = new THREE.Color('#1b2340');
const NEIGHBOR_COLOR = new THREE.Color('#a78bfa');
const UNLOADED_COLOR = new THREE.Color('#8b93b8');
const IDLE_LOW = new THREE.Color('#3b4fd8');
const IDLE_HIGH = new THREE.Color('#9fb0ff');

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---------- 程序化贴图 ----------
function canvasTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const glowTex = canvasTexture(128, (g, s) => {
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.12)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
});
const ringTex = canvasTexture(256, (g, s) => {
  const grd = g.createRadialGradient(s / 2, s / 2, s * 0.36, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.7, 'rgba(255,255,255,0.9)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
});
const sphereGeo = new THREE.SphereGeometry(1, 24, 16);

// ---------- 语义形状（原型）：单位尺寸的几何体，按节点半径整体缩放 ----------
function hexGeo() {
  return new THREE.CylinderGeometry(1.5, 1.5, 0.35, 6);
}
const SHAPE_GEO = {
  hex: hexGeo(),
  bar: new THREE.BoxGeometry(2.8, 0.45, 0.9),
  plate: new THREE.CylinderGeometry(1.45, 1.45, 0.3, 32),
  cube: new THREE.BoxGeometry(1.35, 1.35, 1.35),
  tile: new THREE.BoxGeometry(1.2, 0.25, 1.2),
  cone: new THREE.ConeGeometry(0.85, 1.8, 20),
  diamond: new THREE.OctahedronGeometry(1.1),
  capsule: new THREE.CapsuleGeometry(0.55, 0.9, 4, 12),
  cylinder: new THREE.CylinderGeometry(0.85, 0.85, 1.5, 28),
  drum: new THREE.CylinderGeometry(1.15, 1.15, 1.1, 28),
  gem: new THREE.IcosahedronGeometry(1.05),
  card: new THREE.BoxGeometry(1.8, 1.2, 0.12),
  dot: new THREE.SphereGeometry(0.45, 12, 8),
  sphere: sphereGeo
};
const EDGE_GEO = {};
for (const [k, geo] of Object.entries(SHAPE_GEO)) {
  if (k !== 'dot' && k !== 'sphere' && k !== 'capsule') EDGE_GEO[k] = new THREE.EdgesGeometry(geo, 25);
}
// emoji 图标贴图：主图标（动作）+ 右下角小图标（业务对象），按组合缓存
const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
const iconTexCache = new Map();
function iconTexture(main, badge) {
  const key = main + '|' + (badge || '');
  if (!iconTexCache.has(key)) {
    iconTexCache.set(key, canvasTexture(128, (g, s) => {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `${s * (badge ? 0.56 : 0.7)}px ${EMOJI_FONT}`;
      g.fillText(main, badge ? s * 0.4 : s / 2, badge ? s * 0.42 : s / 2 + s * 0.04);
      if (badge) {
        g.fillStyle = 'rgba(8,12,28,0.85)';
        g.beginPath();
        g.arc(s * 0.74, s * 0.74, s * 0.22, 0, Math.PI * 2);
        g.fill();
        g.font = `${s * 0.3}px ${EMOJI_FONT}`;
        g.fillText(badge, s * 0.74, s * 0.76);
      }
    }));
  }
  return iconTexCache.get(key);
}
const WHITE = new THREE.Color('#ffffff');
const KEY_TINT = new THREE.Color('#ffe9a8');
// ERM 表格板：每个属性一层
const SLAB_GEO = new THREE.BoxGeometry(1.8, 0.2, 1.15);
const SLAB_EDGE = new THREE.EdgesGeometry(SLAB_GEO);
const SLAB_PITCH = 0.3;
const SLAB_MAX = 12;

// ---------- WFM 泳道看板 ----------
const BOARD_MAX_W = 190; // 世界单位（阶段列宽 220）
const BOARD_BLOCK_GEO = new THREE.BoxGeometry(1, 1, 1);
const BOARD_BLOCK_EDGE = new THREE.EdgesGeometry(BOARD_BLOCK_GEO);
function boardScale(L) {
  return Math.min(0.1, BOARD_MAX_W / L.bounds.w);
}
export function boardSize(L) {
  const s = boardScale(L);
  return { w: L.bounds.w * s, d: L.bounds.h * s };
}
// 看板配色：演示（深色发光）与研读（浅色纸面）两套
const BOARD_PAL = {
  show: {
    bg: 'rgba(10,16,40,0.92)', laneA: 'rgba(60,80,160,0.06)', laneB: 'rgba(60,80,160,0.16)', laneLine: 'rgba(120,145,255,0.35)',
    laneText: 'rgba(160,178,255,0.9)', divider: 'rgba(120,145,255,0.55)', link: 'rgba(190,205,255,0.75)', handoff: 'rgba(250,204,21,0.75)',
    taskFill: 'rgba(40,58,140,0.85)', taskLine: 'rgba(160,178,255,0.9)', taskText: '#e6ebff', branch: 'rgba(190,205,255,0.85)',
    gw: '#facc15', gwFill: 'rgba(250,204,21,0.25)', start: '#34d399', startFill: 'rgba(52,211,153,0.35)', end: '#ff4d7d', endFill: 'rgba(255,77,125,0.35)',
    tag: '#facc15', tagFill: 'rgba(250,204,21,0.18)'
  },
  study: {
    bg: 'rgba(255,255,255,0.97)', laneA: 'rgba(60,72,120,0.03)', laneB: 'rgba(60,72,120,0.07)', laneLine: 'rgba(60,72,120,0.22)',
    laneText: '#3b4566', divider: 'rgba(60,72,120,0.35)', link: 'rgba(55,65,95,0.8)', handoff: 'rgba(180,83,9,0.85)',
    taskFill: '#eef1fb', taskLine: '#5a67b8', taskText: '#1c2240', branch: 'rgba(55,65,95,0.8)',
    gw: '#b45309', gwFill: 'rgba(217,119,6,0.15)', start: '#059669', startFill: 'rgba(5,150,105,0.15)', end: '#be123c', endFill: 'rgba(190,18,60,0.12)',
    tag: '#b45309', tagFill: 'rgba(217,119,6,0.12)'
  }
};
let boardPal = BOARD_PAL.show;

// 把整张流程图画进一张贴图：泳道、角色名、连线、事件、网关、任务框与名称
function drawBoardTexture(L) {
  const P = boardPal;
  // 贴图分辨率：看板宽 190 单位，拉近时文字仍要清晰
  const k = Math.min(2.5, 3072 / L.bounds.w);
  const W = Math.ceil(L.bounds.w * k), H = Math.ceil(L.bounds.h * k);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.scale(k, k);
  g.fillStyle = P.bg;
  g.fillRect(0, 0, L.bounds.w, L.bounds.h);
  L.lanes.forEach((ln, i) => {
    g.fillStyle = i % 2 ? P.laneB : P.laneA;
    g.fillRect(ln.x, ln.y, ln.w, ln.h);
    g.strokeStyle = P.laneLine;
    g.lineWidth = 1;
    g.strokeRect(ln.x + 0.5, ln.y + 0.5, ln.w - 1, ln.h - 1);
    g.fillStyle = P.laneText;
    g.font = '600 13px "PingFang SC","Microsoft YaHei",sans-serif';
    g.textBaseline = 'middle';
    wrapText(g, ln.name, 42, ln.y + ln.h / 2, 76, 15);
  });
  g.strokeStyle = P.divider;
  g.beginPath();
  g.moveTo(84, 0);
  g.lineTo(84, L.bounds.h);
  g.stroke();
  const ctr = v => [v.x + v.w / 2, v.y + v.h / 2];
  for (const l of L.links) {
    const a = L.vertices[l.from], b = L.vertices[l.to];
    const [ax, ay] = ctr(a), [bx, by] = ctr(b);
    const sx = ax + a.w / 2, ex = bx - b.w / 2;
    g.strokeStyle = l.kind === 'handoff' ? P.handoff : P.link;
    g.setLineDash(l.kind === 'handoff' ? [5, 4] : []);
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(sx, ay);
    const mx = (sx + ex) / 2;
    g.lineTo(mx, ay);
    g.lineTo(mx, by);
    g.lineTo(ex, by);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = g.strokeStyle;
    g.beginPath();
    g.moveTo(ex, by);
    g.lineTo(ex - 7, by - 4);
    g.lineTo(ex - 7, by + 4);
    g.fill();
  }
  for (const v of L.vertices) {
    const [cx, cy] = ctr(v);
    if (v.kind === 'event') {
      g.beginPath();
      g.arc(cx, cy, v.w / 2, 0, Math.PI * 2);
      g.fillStyle = v.sub === 'start' ? P.startFill : P.endFill;
      g.fill();
      g.lineWidth = v.sub === 'end' ? 3 : 1.6;
      g.strokeStyle = v.sub === 'start' ? P.start : P.end;
      g.stroke();
    } else if (v.kind === 'gateway') {
      g.beginPath();
      g.moveTo(cx, v.y);
      g.lineTo(v.x + v.w, cy);
      g.lineTo(cx, v.y + v.h);
      g.lineTo(v.x, cy);
      g.closePath();
      if (v.sub === 'inferred') {
        // 自动版式补出的分支点：模型里没有网关类型，只画空心菱形，不画排他 ×
        g.setLineDash([3, 3]);
        g.strokeStyle = P.branch;
        g.lineWidth = 1.4;
        g.stroke();
        g.setLineDash([]);
      } else {
        g.fillStyle = P.gwFill;
        g.fill();
        g.strokeStyle = P.gw;
        g.lineWidth = 1.6;
        g.stroke();
        g.fillStyle = P.gw;
        g.font = 'bold 14px sans-serif';
        g.textAlign = 'center';
        g.fillText(v.sub === 'parallel' ? '+' : '×', cx, cy + 1);
        g.textAlign = 'left';
      }
    } else {
      g.fillStyle = P.taskFill;
      g.strokeStyle = P.taskLine;
      g.lineWidth = 1.4;
      roundRect(g, v.x, v.y, v.w, v.h, 7);
      g.fill();
      g.stroke();
      g.fillStyle = P.taskText;
      g.font = '600 14px "PingFang SC","Microsoft YaHei",sans-serif';
      g.textAlign = 'center';
      wrapText(g, v.name, cx, cy, v.w - 8, 16);
      g.textAlign = 'left';
    }
  }
  if (L.auto) {
    // 让读者一眼区分演示版式与原图
    g.font = '600 12px "PingFang SC","Microsoft YaHei",sans-serif';
    const tag = '自动版式 · 非原图排版';
    const tw = g.measureText(tag).width + 16;
    g.fillStyle = P.tagFill;
    g.fillRect(L.bounds.w - tw - 6, L.bounds.h - 24, tw, 18);
    g.fillStyle = P.tag;
    g.textBaseline = 'middle';
    g.fillText(tag, L.bounds.w - tw + 2, L.bounds.h - 15);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function wrapText(g, text, cx, cy, maxW, lh) {
  const lines = [];
  let cur = '';
  for (const ch of text) {
    if (g.measureText(cur + ch).width > maxW && cur) {
      lines.push(cur);
      cur = ch;
    } else cur += ch;
  }
  if (cur) lines.push(cur);
  const shown = lines.slice(0, 2);
  if (lines.length > 2) shown[1] = shown[1].slice(0, -1) + '…';
  g.textBaseline = 'middle';
  shown.forEach((l, i) => g.fillText(l, cx, cy + (i - (shown.length - 1) / 2) * lh));
}

export function createImpactScene(container, handlers) {
  let g = null; // 当前图
  let res = null; // 当前分析结果（场景子图）
  let full = null; // 完整清单结果：看板、表格板按它判定，避免与清单矛盾
  let listComplete = true; // 清单是否包含全部受影响对象
  let t0 = 0; // 动画起点
  let radial = true;
  let focusNodes = new Set();
  let focusLinks = new Set();
  let hoverId = null;
  let idleLabelIds = new Set();
  let labelIds = new Set();
  let pipeLabelIds = new Set();
  let linkState = new Map(); // link -> {hop, to}
  let timers = [];
  let raf = 0;
  let fittedOnce = false;
  let userInteracted = false;
  let settleCb = null; // 等待"布局展开并完成首次取景"的一次性回调
  // 语义视图（原型）
  let nodeStyle = 'sphere'; // 'sphere' 原始球形 | 'shape' 类型形状 | 'icon' 类型形状 + 图标
  let semantic = false; // nodeStyle !== 'sphere'
  let pipeline = false;
  let pipelineInfo = null;
  let wfmLayouts = {};
  fetch(`${import.meta.env.BASE_URL}data/wfm_layouts.json`)
    .then(r => (r.ok ? r.json() : null))
    .then(j => {
      wfmLayouts = j?.layouts || {};
      if (pipeline && g) rebuildObjects();
    })
    .catch(() => {});

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.classList.add('ia-label-layer');

  const graph = ForceGraph3D({ controlType: 'orbit', extraRenderers: [labelRenderer] })(container)
    .backgroundColor(BG)
    .showNavInfo(false)
    .width(container.clientWidth)
    .height(container.clientHeight)
    .nodeThreeObject(buildNodeObject)
    .nodeLabel(tooltipHtml)
    .linkOpacity(1)
    .linkColor(linkColorFn)
    .linkWidth(linkWidthFn)
    .linkCurvature(0.08)
    .enableNodeDrag(false)
    .warmupTicks(60)
    .cooldownTime(6000)
    .onNodeHover(n => {
      hoverId = n ? n.id : null;
      container.style.cursor = n ? 'pointer' : '';
      handlers.onNodeHover?.(n);
    })
    .onNodeClick(n => handlers.onNodeClick?.(n))
    .onBackgroundClick(() => handlers.onBackgroundClick?.())
    .onEngineStop(() => {
      let fitMs = 0;
      if (!fittedOnce) {
        fittedOnce = true;
        fitMs = 900;
        if (pipeline) pipelineCamera(res ? n => res.hop.has(n.id) : null, fitMs);
        else graph.zoomToFit(fitMs, 40);
      }
      if (settleCb) {
        const cb = settleCb;
        settleCb = null;
        timers.push(setTimeout(cb, fitMs));
      }
    });

  graph.d3Force('charge').strength(-70);
  graph.d3Force('link').distance(30);
  const centerForce = graph.d3Force('center');

  const scene = graph.scene();
  const camera = graph.camera();
  const controls = graph.controls();
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.5;
  controls.enableDamping = true;
  controls.addEventListener('start', () => {
    userInteracted = true;
    controls.autoRotate = false;
  });

  // 辉光
  const bloom = new UnrealBloomPass(new THREE.Vector2(container.clientWidth, container.clientHeight), 1.05, 0.55, 0.08);
  graph.postProcessingComposer().addPass(bloom);

  // 星空背景（研读模式隐藏）
  let stars = null;
  {
    const N = 1800, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 1400 + Math.random() * 1600;
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.sin(ph) * Math.sin(th), r * Math.cos(ph)], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    stars = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#7d8bc4', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.55 }));
    scene.add(stars);
  }

  // 冲击波（3 道依次扩散的光环）
  const shockSprites = [0, 1, 2].map(() => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, color: '#ff4d7d', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.visible = false;
    scene.add(s);
    return s;
  });

  // 同心层级环（始终面向镜头）
  const ringGroup = new THREE.Group();
  scene.add(ringGroup);

  // 传播粒子
  let particles = null;
  let particleSpec = [];

  // ---------- 节点 ----------
  function nodeRadius(n) {
    return 2.2 + Math.sqrt(n.degree) * 1.25;
  }
  function idleColor(n) {
    const t = Math.min(1, n.degree / 12);
    return IDLE_LOW.clone().lerp(IDLE_HIGH, t);
  }
  function makeLabel(n, y) {
    const el = document.createElement('div');
    el.className = 'ia-node-label';
    el.textContent = n.name;
    const label = new CSS2DObject(el);
    label.position.set(0, y, 0);
    label.center.set(0.5, 1);
    return { el, label };
  }
  function makeHalo(base, r) {
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: base.clone(), transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.setScalar(r);
    halo.raycast = () => {};
    return halo;
  }
  function litMaterial(color) {
    return new THREE.MeshLambertMaterial({ color: color.clone(), emissive: color.clone().multiplyScalar(T.emissive), transparent: true, opacity: 0.92 });
  }

  function buildNodeObject(n) {
    // 流程看板属于"按业务阶段"布局，不依赖形状开关：只要布局是流水线、且有版式就展开
    if (pipeline && wfmLayouts[n.id] && annotate(n).kind === 'view') return buildBoardObject(n, wfmLayouts[n.id]);
    if (semantic) {
      const sem = annotate(n);
      if ((sem.kind === 'entity' || sem.kind === 'bizobject') && n.attributes?.length) return buildSlabObject(n);
      return buildShapeObject(n, sem);
    }
    return buildSphereObject(n);
  }

  // 语义形状 + 描边 + 动作/对象图标
  function buildShapeObject(n, sem) {
    const r = nodeRadius(n) * (sem.kind === 'assoc' ? 0.7 : 1);
    const base = idleColor(n);
    const meta = KIND_META[sem.kind];
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(SHAPE_GEO[meta.shape], litMaterial(base));
    mesh.scale.setScalar(r);
    group.add(mesh);
    let edges = null;
    if (EDGE_GEO[meta.shape]) {
      edges = new THREE.LineSegments(EDGE_GEO[meta.shape], new THREE.LineBasicMaterial({ color: base.clone(), transparent: true, opacity: 0.9 }));
      edges.raycast = () => {};
      mesh.add(edges);
    }
    const halo = makeHalo(base, r * 3);
    group.add(halo);
    let icon = null;
    const main = sem.action ? ACTION_META[sem.action].icon : sem.kind === 'role' ? '👤' : sem.object ? OBJECT_META[sem.object].icon : null;
    const badge = sem.action && sem.object ? OBJECT_META[sem.object].icon : null;
    if (nodeStyle === 'icon' && main && sem.kind !== 'assoc') {
      icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(main, badge), transparent: true, depthWrite: false, color: new THREE.Color(0.8, 0.8, 0.8) }));
      icon.raycast = () => {};
      group.add(icon);
    }
    const { el, label } = makeLabel(n, r * (icon ? 3.6 : 1.6) + 4);
    group.add(label);
    n.__vis = { mode: 'shape', sphere: mesh, edges, icon, halo, haloK: 3, label, el, r, base, color: base.clone(), opacity: 0.92, scale: 1, haloOp: 0.25, labelOn: null, cls: null };
    return group;
  }

  // ERM 表格板：每个属性一层，主键层偏暖色；最多显示 SLAB_MAX 层，顶部预留一层"虚拟层"，
  // 用来显示不在本实体属性表里的外键字段，或第 SLAB_MAX 层以后的命中属性
  function buildSlabObject(n) {
    const r = nodeRadius(n);
    const base = idleColor(n);
    const group = new THREE.Group();
    const stack = new THREE.Group();
    const mat = litMaterial(base);
    const keyMat = litMaterial(base);
    const edgeMat = new THREE.LineBasicMaterial({ color: base.clone(), transparent: true, opacity: 0.85 });
    const attrs = n.attributes;
    const shown = attrs.slice(0, SLAB_MAX);
    const top = ((shown.length - 1) / 2) * SLAB_PITCH;
    const rows = [];
    shown.forEach((a, i) => {
      const m = new THREE.Mesh(SLAB_GEO, a.identifier ? keyMat : mat);
      // 第一个属性（通常是主键）在最上面，像表头
      m.position.y = top - i * SLAB_PITCH;
      const e = new THREE.LineSegments(SLAB_EDGE, edgeMat);
      e.raycast = () => {};
      m.add(e);
      stack.add(m);
      rows.push({ mesh: m, name: a.name, key: a.identifier });
    });
    const hiMat = new THREE.MeshBasicMaterial({ color: WHITE.clone(), transparent: true, opacity: 0.95 });
    const extra = new THREE.Mesh(SLAB_GEO, hiMat);
    extra.position.y = top + SLAB_PITCH * 1.4;
    extra.scale.set(1.35, 1, 1.2);
    extra.visible = false;
    const extraEdge = new THREE.LineSegments(SLAB_EDGE, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 }));
    extraEdge.raycast = () => {};
    extra.add(extraEdge);
    stack.add(extra);
    stack.scale.setScalar(r);
    group.add(stack);
    const halo = makeHalo(base, r * 3);
    group.add(halo);
    const sem = annotate(n);
    let icon = null;
    if (nodeStyle === 'icon' && sem.object) {
      icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(OBJECT_META[sem.object].icon), transparent: true, depthWrite: false, color: new THREE.Color(0.8, 0.8, 0.8) }));
      icon.raycast = () => {};
      group.add(icon);
    }
    const h = (shown.length + 1.4) * SLAB_PITCH * r;
    const { el, label } = makeLabel(n, h / 2 + r * (icon ? 2.6 : 0.6) + 4);
    group.add(label);
    // 命中字段的文字标注：字段全名 · 变更/到达字段 · 证据
    const fieldEl = document.createElement('div');
    fieldEl.className = 'ia-field-label';
    const fieldLabel = new CSS2DObject(fieldEl);
    fieldLabel.center.set(0, 0.5);
    fieldLabel.visible = false;
    group.add(fieldLabel);
    let moreLabel = null;
    if (attrs.length > SLAB_MAX) {
      const mEl = document.createElement('div');
      mEl.className = 'ia-more-label';
      mEl.textContent = `其余 ${attrs.length - SLAB_MAX} 项`;
      moreLabel = new CSS2DObject(mEl);
      moreLabel.center.set(0.5, 0);
      moreLabel.visible = false;
      group.add(moreLabel);
    }
    n.__vis = {
      mode: 'slab', nodeId: n.id, attrs, sphere: stack, mat, keyMat, hiMat, edgeMat, rows, extra, top, fieldLabel, fieldEl, moreLabel,
      hiFor: null, hitY: null, stackH: h, icon, halo, haloK: 3, label, el, r, base, color: base.clone(), opacity: 0.92, scale: 1, haloOp: 0.25, labelOn: null, cls: null
    };
    return group;
  }

  // WFM 泳道看板：整张流程图贴在一块平放的板上；任务的判定取自完整分析结果（与清单一致），
  // 已证实 = 实心色块，可达（待核对）= 只有描边，邻域 = 紫色"相关"，清单不完整时未返回的任务 = 灰色"未载入"
  function buildBoardObject(n, L) {
    const s = boardScale(L);
    const { w, d } = boardSize(L);
    const base = idleColor(n);
    const group = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: drawBoardTexture(L), transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }));
    plate.rotation.x = -Math.PI / 2;
    group.add(plate);
    const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 2, 1.2, d + 2)), new THREE.LineBasicMaterial({ color: base.clone(), transparent: true, opacity: 0.9 }));
    frame.raycast = () => {};
    group.add(frame);
    const blocks = [];
    for (const v of L.vertices) {
      if (v.kind !== 'task') continue;
      const m = new THREE.Mesh(BOARD_BLOCK_GEO, new THREE.MeshBasicMaterial({ color: base.clone(), transparent: true, opacity: 0, depthWrite: false }));
      const edge = new THREE.LineSegments(BOARD_BLOCK_EDGE, new THREE.LineBasicMaterial({ color: base.clone(), transparent: true, opacity: 0 }));
      edge.raycast = () => {};
      m.add(edge);
      m.scale.set(v.w * s * 1.04, 0.1, v.h * s * 1.08);
      m.position.set((v.x + v.w / 2) * s - w / 2, 0.6, (v.y + v.h / 2) * s - d / 2);
      m.raycast = () => {};
      m.visible = false;
      group.add(m);
      // 用版式里记录的业务任务稳定 ID 关联；没有 ID 的任务不按名称猜
      blocks.push({ mesh: m, edge, id: v.taskId ?? null, name: v.name, h: 0 });
    }
    // 标题贴在看板靠近镜头的左角，避免多块看板的标题叠在一起
    const { el, label } = makeLabel(n, 0);
    label.position.set(-w / 2, 1, d / 2);
    label.center.set(0, 0);
    group.add(label);
    n.__vis = { mode: 'board', layout: L, sphere: plate, frame, blocks, label, el, r: 1, base, color: base.clone(), opacity: 0.95, scale: 1, haloOp: 0, labelOn: null, cls: null, hits: 0 };
    refreshBoardTitle(n);
    return group;
  }

  // 任务在本次分析中的判定（取完整结果，不受场景节点预算影响）
  function taskVerdict(id) {
    const F = full || res;
    if (!F || !id) return id ? null : 'unmapped';
    if (F.hop.has(id)) {
      if (F.mode === 'neighbor') return 'related';
      return F.evidence.get(id) === 'PROVEN' ? 'proven' : 'reach';
    }
    return listComplete ? 'none' : 'unloaded';
  }
  // 每个阶段列中命中最多的看板（远景只显示它的标题）
  function markColumnTops() {
    if (!g) return;
    const best = new Map();
    for (const n of g.nodes) {
      const v = n.__vis;
      if (v?.mode !== 'board') continue;
      v.columnTop = false;
      const col = n.sem?.stageIdx ?? -1;
      const cur = best.get(col);
      if (!cur || v.hits > cur.__vis.hits) best.set(col, n);
    }
    for (const n of best.values()) n.__vis.columnTop = true;
  }
  function refreshBoardTitle(n) {
    const v = n.__vis;
    if (!v || v.mode !== 'board') return;
    const c = { proven: 0, reach: 0, related: 0, unloaded: 0, unmapped: 0 };
    for (const b of v.blocks) {
      const k = taskVerdict(b.id);
      if (k && k !== 'none') c[k]++;
    }
    const F = full || res;
    const parts = [];
    if (F && F.mode === 'neighbor') parts.push(`相关任务 ${c.related}`);
    else if (F) parts.push(`${EVIDENCE_LABEL.PROVEN} ${c.proven}`, `${EVIDENCE_LABEL.REACHABLE} ${c.reach}`);
    if (c.unloaded) parts.push(`未载入 ${c.unloaded}`);
    if (c.unmapped) parts.push(`未关联任务 ${c.unmapped}`);
    v.hits = c.proven + c.reach + c.related;
    const raw = n.name.replace(/\.wfm$/i, '');
    const name = escapeHtml(raw);
    // 远景用单行短标题（活动名 + 计数符号），近景用完整两行；由 tick 按相机距离切换 class
    const short = F && F.mode === 'neighbor' ? `相关 ${c.related}` : F ? `✓${c.proven} ◌${c.reach}${c.unloaded ? ` ?${c.unloaded}` : ''}` : '';
    v.el.innerHTML =
      `<span class="ia-board-full"><b>${name}</b> · 流程图${parts.length ? `<br><span class="ia-board-count">${parts.join(' · ')}</span>` : ''}</span>` +
      `<span class="ia-board-short">${escapeHtml(raw.length > 9 ? raw.slice(0, 9) + '…' : raw)}${short ? ` <span class="ia-board-count">${short}</span>` : ''}</span>`;
  }

  function buildSphereObject(n) {
    const r = nodeRadius(n);
    const base = idleColor(n);
    const group = new THREE.Group();
    const sphere = new THREE.Mesh(sphereGeo, new THREE.MeshBasicMaterial({ color: base.clone(), transparent: true, opacity: 0.92 }));
    sphere.scale.setScalar(r);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: base.clone(), transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.setScalar(r * 5);
    halo.raycast = () => {};
    const el = document.createElement('div');
    el.className = 'ia-node-label';
    el.textContent = n.name;
    const label = new CSS2DObject(el);
    label.position.set(0, r + 5, 0);
    label.center.set(0.5, 1);
    group.add(sphere, halo, label);
    n.__vis = { mode: 'sphere', sphere, halo, haloK: 5, label, el, r, base, color: base.clone(), opacity: 0.92, scale: 1, haloOp: 0.25, labelOn: null, cls: null };
    return group;
  }

  // 表格板：命中字段所在的层抽出并点亮，并在旁边写出字段全名与证据。
  // 字段来源（均取完整结果）：
  //   影响分析：变更源 = start.attr（变更字段）；下游 = 末跳 attrTo（到达字段）
  //   依赖追溯：链方向为"上游 → 目标"。上游 = 首跳 attrFrom（变更字段）；目标 = 各链末跳 attrTo（到达字段）
  // 没有字段级证据时不点亮任何层，标注"字段待确认"。
  function slabFields(id) {
    const F = full || res;
    if (!F || F.mode === 'neighbor' || !F.hop.has(id)) return null;
    const uniq = xs => [...new Set(xs.filter(Boolean))];
    if (F.mode === 'trace') {
      if (id === F.sourceId) {
        const ends = [...F.steps.values()].map(ch => ch.length && ch[ch.length - 1].attrTo);
        return { fields: uniq(ends), role: '到达字段', ev: '追溯目标' };
      }
      const chain = F.steps.get(id) || [];
      return { fields: uniq([chain[0]?.attrFrom]), role: '变更字段', ev: EVIDENCE_LABEL[F.evidence.get(id)] };
    }
    if (id === F.sourceId) return { fields: uniq([F.start?.attr]), role: '变更字段', ev: '变更源' };
    const chain = F.steps.get(id) || [];
    return { fields: uniq([chain[chain.length - 1]?.attrTo]), role: '到达字段', ev: EVIDENCE_LABEL[F.evidence.get(id)] };
  }
  // 字段 → 层：先精确匹配全名；外键字段 "上级.属性" 只在末段唯一命中时才落到本表的层；
  // 其余（不在本表属性里的外键、第 SLAB_MAX 层以后的属性）放到顶部虚拟层
  function placeField(v, f) {
    let idx = v.attrs.findIndex(a => a.name === f);
    let fk = false;
    if (idx < 0 && f.includes('.')) {
      const tail = f.split('.').pop();
      const m = v.attrs.map((a, i) => (a.name === tail ? i : -1)).filter(i => i >= 0);
      if (m.length === 1) idx = m[0];
      else fk = true;
    }
    if (idx >= 0 && idx < v.rows.length) return { row: v.rows[idx], name: v.attrs[idx].name };
    return { row: null, name: idx >= 0 ? v.attrs[idx].name : f, fk };
  }
  function updateSlabHighlight(v, now) {
    const id = v.nodeId;
    const F = full || res;
    const on = F && F.hop.has(id) && revealed(F.hop.get(id), now);
    const key = on ? F : null;
    if (v.hiFor !== key) {
      v.hiFor = key;
      const info = on ? slabFields(id) : null;
      const placed = info ? info.fields.map(f => placeField(v, f)) : [];
      const hitRows = placed.filter(p => p.row).map(p => p.row);
      const extras = placed.filter(p => !p.row);
      for (const r of v.rows) {
        const hi = hitRows.includes(r);
        r.mesh.material = hi ? v.hiMat : r.key ? v.keyMat : v.mat;
        r.mesh.scale.set(hi ? 1.35 : 1, 1, hi ? 1.2 : 1);
      }
      v.extra.visible = extras.length > 0;
      const first = hitRows[0]?.mesh || (extras.length ? v.extra : null);
      v.hitY = first ? first.position.y : null;
      if (info) {
        const names = placed.map(p => p.name + (p.fk ? '（外键）' : ''));
        v.fieldEl.innerHTML = names.length
          ? `<b>${escapeHtml(names.slice(0, 2).join('、'))}${names.length > 2 ? ` 等 ${names.length} 个` : ''}</b> · ${info.role} · ${info.ev}`
          : `<b>字段待确认</b> · 仅有实体级证据 · ${info.ev}`;
      }
      v.fieldInfo = !!info;
    }
    if (v.hiFor) {
      v.hiMat.color.copy(v.color).lerp(HI_TINT, T.hiK);
      v.hiMat.opacity = Math.min(1, v.opacity + 0.1);
    }
    // 标注位置跟随缩放：放在命中层右侧；没有命中层时放在表格板顶端
    const k = v.r * v.scale;
    v.fieldLabel.position.set(k * 1.3, (v.hitY ?? v.top + SLAB_PITCH * 1.4) * k, 0);
    v.fieldLabel.visible = !!v.fieldInfo && !!v.labelOn;
    if (v.moreLabel) {
      v.moreLabel.position.set(0, -(v.top + SLAB_PITCH) * k, 0);
      v.moreLabel.visible = !!v.labelOn;
    }
  }

  // 把平滑后的视觉状态写到具体对象上
  function setWire(v, on) {
    const mats = v.mode === 'slab' ? [v.mat, v.keyMat] : v.mode === 'board' ? [] : [v.sphere.material];
    for (const m of mats) if (m.wireframe !== on) m.wireframe = on;
  }
  function applyVis(v, now) {
    const sc = v.r * v.scale;
    if (v.mode === 'sphere') {
      v.sphere.material.color.copy(v.color);
      v.sphere.material.opacity = v.opacity;
      v.sphere.scale.setScalar(sc);
    } else if (v.mode === 'shape' || v.mode === 'slab') {
      const mats = v.mode === 'slab' ? [v.mat, v.keyMat] : [v.sphere.material];
      for (const m of mats) {
        m.color.copy(v.color);
        m.emissive.copy(v.color).multiplyScalar(T.emissive);
        m.opacity = v.opacity;
      }
      if (v.mode === 'slab') {
        updateSlabHighlight(v, now);
        v.keyMat.color.lerp(KEY_TINT, 0.55);
        v.keyMat.emissive.copy(v.keyMat.color).multiplyScalar(0.4);
        v.edgeMat.color.copy(v.color).lerp(EDGE_TINT, T.edgeK);
        v.edgeMat.opacity = v.opacity;
      } else if (v.edges) {
        v.edges.material.color.copy(v.color).lerp(EDGE_TINT, T.edgeK);
        v.edges.material.opacity = v.opacity;
      }
      v.sphere.scale.setScalar(sc);
      if (v.icon) {
        const top = v.mode === 'slab' ? (v.stackH / 2) * v.scale + v.r * 1.4 : sc * 1.9;
        v.icon.position.y = top;
        v.icon.scale.setScalar(v.r * 2.4 * Math.max(1, v.scale * 0.85));
        v.icon.material.opacity = Math.min(1, v.opacity * 1.05);
      }
    } else if (v.mode === 'board') {
      v.frame.material.color.copy(v.color);
      v.sphere.material.opacity = v.opacity;
      const F = full || res;
      for (const b of v.blocks) {
        const verdict = taskVerdict(b.id);
        let target = 0, fill = 0, edge = 0, col = null;
        const shown = verdict && verdict !== 'none' && (verdict === 'unloaded' || verdict === 'unmapped' || revealed(F.hop.get(b.id), now));
        if (F && shown) {
          const sc = F.score.get(b.id) || 0;
          if (verdict === 'proven') { col = heatColor(sc); target = 0.8 + sc * 3; fill = 0.22; edge = 1; }
          else if (verdict === 'reach') { col = heatColor(sc); target = 0.5 + sc * 2; fill = 0; edge = 0.75; }
          else if (verdict === 'related') { col = NEIGHBOR_COLOR; target = 0.5; fill = 0.1; edge = 0.8; }
          else { col = UNLOADED_COLOR; target = 0.25; fill = 0; edge = 0.45; }
          if (focusNodes.size && !focusNodes.has(b.id)) { target *= 0.3; edge *= 0.4; }
        }
        b.h += (target - b.h) * 0.12;
        b.mesh.visible = b.h > 0.05;
        if (!b.mesh.visible) continue;
        if (col) {
          b.mesh.material.color.copy(col);
          b.edge.material.color.copy(col);
          b.fill = fill;
          b.edgeOp = edge;
        }
        const t = Math.min(1, b.h / Math.max(0.25, target || b.h));
        b.mesh.material.opacity = (b.fill ?? 0) * t;
        b.edge.material.opacity = (b.edgeOp ?? 0) * t;
        b.mesh.scale.y = b.h;
        b.mesh.position.y = 0.6 + b.h / 2;
      }
    }
    if (v.halo) {
      // 光晕是叠加混合，在浅色背景上只会发白，研读模式不显示
      v.halo.visible = T.glow;
      v.halo.material.color.copy(v.color);
      v.halo.scale.setScalar(sc * v.haloK);
      v.halo.material.opacity = v.haloOp;
    }
  }

  // 移除节点对象里的 CSS2D 标签元素。three.js 只在标签对象本身被移除时清理它的 DOM，
  // 父级 Group 被替换时不会，旧标签会停在原位、越积越多
  function disposeLabels(n) {
    n.__threeObj?.traverse(o => {
      if (o.isCSS2DObject) o.element.remove();
    });
  }
  function rebuildObjects() {
    if (g) for (const n of g.nodes) disposeLabels(n);
    graph.nodeThreeObject(n => buildNodeObject(n));
  }

  function tooltipHtml(n) {
    let html = `<div class="ia-tip"><b>${escapeHtml(n.name)}</b>`;
    if (n.isAssoc) html += `<span class="ia-tip-tag">关联表</span>`;
    if (semantic) html += `<div class="ia-tip-sub">${escapeHtml(semanticSummary(n))}</div>`;
    // 实例图的表格板只有统一的实例描述字段，不是实体的业务属性
    if (n.__vis?.mode === 'slab' && n.entityType) html += `<div class="ia-tip-sub">表格板各层为实例描述字段（${n.attributes.map(a => a.name).join(' / ')}）</div>`;
    if (res && res.hop.has(n.id)) {
      const h = res.hop.get(n.id);
      if (h === 0) html += `<span class="ia-tip-src">${res.mode === 'trace' ? '追溯目标' : '变更源'}</span>`;
      else if (res.mode === 'neighbor') {
        html += `<div>第 ${h} 跳 · 关联（不计影响度）</div>`;
      } else {
        const s = res.score.get(n.id);
        const ev = res.evidence.get(n.id);
        html += `<div>${EVIDENCE_LABEL[ev]} · 影响度 <b style="color:${heatCss(s)}">${Math.round(s * 100)}%</b> · 风险 ${RISK_LABEL[res.risk.get(n.id)] || '-'}</div>`;
        html += `<div class="ia-tip-sub">到达时：${STATE_LABEL[res.state.get(n.id)] || ''} · 第 ${h} 跳 · 点击查看传播链</div>`;
      }
    } else {
      html += `<div class="ia-tip-sub">下级 ${n.outDeg} · 上级 ${n.inDeg} · 属性 ${n.attributes.length}</div>`;
      html += `<div class="ia-tip-sub">点击：以它为分析对象</div>`;
    }
    return html + '</div>';
  }

  // ---------- 连线 ----------
  function revealed(hop, now = performance.now()) {
    return now >= t0 + hop * HOP_MS - 40;
  }
  function linkColorFn(l) {
    if (!res) return T.idleLink;
    if (focusLinks.has(l)) return T.focusLink;
    const st = linkState.get(l);
    if (st && revealed(st.hop)) {
      if (res.mode === 'neighbor') return `rgba(167,139,250,${focusLinks.size ? 0.12 : 0.45})`;
      const a = (st.proven ? 0.75 : 0.32) * (focusLinks.size ? 0.22 : 1);
      return heatCss(st.score, a);
    }
    return T.hiddenLink;
  }
  function linkWidthFn(l) {
    if (focusLinks.has(l)) return 1.6;
    const st = res && linkState.get(l);
    return st && revealed(st.hop) ? (st.proven ? 0.55 : 0.25) : 0;
  }
  function refreshLinks() {
    graph.linkColor(l => linkColorFn(l)).linkWidth(l => linkWidthFn(l));
  }

  // ---------- 粒子 ----------
  function buildParticles() {
    if (particles) {
      scene.remove(particles);
      particles.geometry.dispose();
      particles.material.dispose();
      particles = null;
    }
    particleSpec = [];
    if (!res) return;
    const per = res.edges.length > 300 ? 1 : 2;
    for (const e of res.edges) {
      const color = res.mode === 'neighbor' ? NEIGHBOR_COLOR : heatColor(res.score.get(res.mode === 'trace' ? e.from : e.to) ?? 0.5);
      for (let i = 0; i < per; i++) {
        particleSpec.push({ e, phase: i / per, color: e.proven === false ? color.clone().multiplyScalar(0.55) : color });
      }
    }
    const n = particleSpec.length;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    particles = new THREE.Points(geo, new THREE.PointsMaterial({ size: 6, map: glowTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    particles.frustumCulled = false;
    scene.add(particles);
  }
  function updateParticles(now) {
    if (!particles) return;
    // 流动粒子是叠加发光，研读模式隐藏（连线本身已按热度着色）
    particles.visible = T.motion;
    if (!T.motion) return;
    const pos = particles.geometry.attributes.position.array;
    const col = particles.geometry.attributes.color.array;
    const travel = HOP_MS * 1.5;
    for (let i = 0; i < particleSpec.length; i++) {
      const { e, phase, color } = particleSpec[i];
      const start = t0 + (e.hop - 1) * HOP_MS;
      const a = g.byId.get(e.from), b = g.byId.get(e.to);
      let k = 0;
      if (now >= start && a.x !== undefined) {
        const t = ((now - start) / travel + phase) % 1;
        // 第一轮只放出 phase=0 的粒子，让"波前"更清晰
        const firstRound = now - start < travel * (1 - phase);
        if (!(firstRound && phase > 0)) {
          pos[i * 3] = a.x + (b.x - a.x) * t;
          pos[i * 3 + 1] = a.y + (b.y - a.y) * t;
          pos[i * 3 + 2] = a.z + (b.z - a.z) * t;
          k = Math.sin(Math.PI * t);
          if (focusLinks.size) k *= focusLinks.has(e.link) ? 1.4 : 0.12;
        }
      }
      col[i * 3] = color.r * k;
      col[i * 3 + 1] = color.g * k;
      col[i * 3 + 2] = color.b * k;
    }
    particles.geometry.attributes.position.needsUpdate = true;
    particles.geometry.attributes.color.needsUpdate = true;
  }

  // ---------- 同心环 ----------
  function buildRings() {
    for (const c of [...ringGroup.children]) {
      ringGroup.remove(c);
      c.traverse(o => {
        o.geometry?.dispose();
        o.material?.dispose();
        if (o.isCSS2DObject) o.element.remove();
      });
    }
    if (!res || !radial || pipeline) return;
    const maxHop = res.layers.length - 1;
    for (let k = 1; k <= maxHop; k++) {
      const r = k * RING_GAP;
      const pts = [];
      for (let i = 0; i <= 128; i++) {
        const a = (i / 128) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
      }
      const t = 1 - (k - 1) / Math.max(1, maxHop);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: heatColor(t * 0.85 + 0.1), transparent: true, opacity: 0, depthWrite: false })
      );
      line.userData.hop = k;
      const el = document.createElement('div');
      el.className = 'ia-ring-label';
      el.textContent = `${k} 跳 · ${res.layers[k].length}`;
      const lab = new CSS2DObject(el);
      lab.position.set(0, r, 0);
      lab.visible = false;
      line.add(lab);
      ringGroup.add(line);
    }
  }
  function updateRings(now) {
    if (!ringGroup.children.length) return;
    const src = res && g.byId.get(res.sourceId);
    if (src && src.x !== undefined) ringGroup.position.set(src.x, src.y, src.z);
    ringGroup.quaternion.copy(camera.quaternion);
    for (const line of ringGroup.children) {
      const on = revealed(line.userData.hop, now);
      const target = on ? (focusLinks.size ? 0.12 : 0.32) : 0;
      line.material.opacity += (target - line.material.opacity) * 0.08;
      const lab = line.children[0];
      if (lab.visible !== on) lab.visible = on;
    }
  }

  // ---------- 冲击波 ----------
  function updateShock(now) {
    // 研读模式不放冲击波：逐跳点亮已经表达了传播顺序
    if (!T.motion) {
      for (const sp of shockSprites) sp.visible = false;
      return;
    }
    const src = res && g.byId.get(res.sourceId);
    const reach = res ? Math.max(2, res.layers.length) * RING_GAP * 2.3 : 0;
    shockSprites.forEach((s, i) => {
      const tt = (now - t0 - i * 260) / 1900;
      if (!src || tt < 0 || tt > 1 || src.x === undefined) {
        s.visible = false;
        return;
      }
      s.visible = true;
      s.position.set(src.x, src.y, src.z);
      s.scale.setScalar(10 + reach * (1 - Math.pow(1 - tt, 2.2)));
      s.material.opacity = Math.pow(1 - tt, 1.6) * 0.75;
    });
  }

  // ---------- 主循环：平滑过渡所有节点的视觉状态 ----------
  const tmpColor = new THREE.Color();
  function tick() {
    raf = requestAnimationFrame(tick);
    if (!g) return;
    const now = performance.now();
    const hasFocus = focusNodes.size > 0;
    const camDist = camera.position.distanceTo(controls.target);
    for (const n of g.nodes) {
      const v = n.__vis;
      if (!v) continue;
      let op, sc, ho, lab, cls;
      if (!res) {
        setWire(v, false);
        tmpColor.copy(v.base);
        op = v.mode === 'board' ? 0.95 : 0.92; sc = 1; ho = 0.25;
        lab = idleLabelIds.has(n.id) || hoverId === n.id;
        cls = '';
      } else {
        const h = res.hop.get(n.id);
        if (h !== undefined && revealed(h, now)) {
          const s = res.score.get(n.id);
          const ev = res.evidence ? res.evidence.get(n.id) : 'PROVEN';
          if (h === 0) {
            tmpColor.copy(SRC_COLOR);
            op = 1; sc = 2; ho = 1.1; cls = 'src';
          } else if (res.mode === 'neighbor') {
            tmpColor.copy(NEIGHBOR_COLOR);
            op = 0.85; sc = 1; ho = 0.3; cls = 'rel';
          } else {
            tmpColor.copy(heatColor(s));
            op = ev === 'PROVEN' ? 1 : 0.8;
            sc = 1 + s * 0.6; ho = (0.25 + s * 0.55) * (ev === 'PROVEN' ? 1 : 0.6);
            cls = (res.risk?.get(n.id) || '') + (ev === 'PROVEN' ? '' : ' reach');
          }
          // 可达（未证实）的节点画成镂空的线框球
          setWire(v, ev !== 'PROVEN' && h !== 0);
          // 受影响实体多时只给关键节点挂标签，避免文字堆叠
          lab = labelIds.has(n.id) || hoverId === n.id;
          if (hasFocus && !focusNodes.has(n.id)) {
            tmpColor.lerp(DIM_COLOR, 0.55);
            op = 0.3; ho *= 0.12; lab = hoverId === n.id; cls += ' faded';
          } else if (hasFocus) {
            lab = true;
            ho += 0.3;
            cls += ' on-path';
          }
          const since = now - (t0 + h * HOP_MS);
          if (since < 600) {
            const pop = 1 - since / 600;
            sc += pop * 0.9;
            ho += pop * 0.9;
          }
        } else {
          tmpColor.copy(DIM_COLOR);
          op = 0.28; sc = 0.75; ho = 0;
          lab = hoverId === n.id;
          cls = 'dim';
          setWire(v, false);
        }
      }
      // 流水线里节点多、标签容易叠成一片：远景只留最关键的几个，拉近或聚焦时再显示
      if (pipeline && !hasFocus && hoverId !== n.id) {
        lab = lab && (pipeLabelIds.has(n.id) || camDist < 260);
      }
      // 看板是一整张图：不缩放、不做镂空，未波及时也保持可读；标题在拉近、悬停或聚焦时显示
      if (v.mode === 'board') {
        sc = 1;
        op = Math.max(op, cls.includes('faded') ? 0.35 : 0.6);
        // 远景：有命中的看板显示"活动名 + 计数"，没有命中的只在拉近或悬停时显示
        const far = camDist >= 420 && hoverId !== n.id;
        // 重建对象是异步的：新看板对象出现后补算一次"每列标题"
        if (v.columnTop === undefined) markColumnTops();
        // 远景：同一阶段列里看板叠得很近，每列只留命中最多的一张的标题，其余悬停或拉近再看
        lab = hoverId === n.id || (hasFocus ? focusNodes.has(n.id) : far ? !!v.columnTop && v.hits > 0 : true);
        if (v.far !== far) {
          v.far = far;
          v.el.classList.toggle('far', far);
        }
      }
      v.color.lerp(tmpColor, 0.14);
      v.opacity += (op - v.opacity) * 0.14;
      v.scale += (sc - v.scale) * 0.18;
      v.haloOp += (ho - v.haloOp) * 0.14;
      applyVis(v, now);
      if (v.labelOn !== lab) {
        v.labelOn = lab;
        v.label.visible = lab;
      }
      if (v.cls !== cls) {
        v.cls = cls;
        v.el.className = 'ia-node-label ' + cls + (v.far ? ' far' : '');
      }
    }
    updateParticles(now);
    updateRings(now);
    updateShock(now);
  }
  raf = requestAnimationFrame(tick);

  // ---------- 布局 ----------
  // 流水线的阶段列、层标签（随布局重建）
  const decorGroup = new THREE.Group();
  scene.add(decorGroup);
  function clearDecor() {
    for (const c of [...decorGroup.children]) {
      decorGroup.remove(c);
      c.traverse(o => {
        o.geometry?.dispose();
        o.material?.dispose();
        if (o.isCSS2DObject) o.element.remove();
      });
    }
  }
  function decorLabel(text, cls, x, y, z) {
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    const o = new CSS2DObject(el);
    o.position.set(x, y, z);
    decorGroup.add(o);
  }
  function buildPipelineDecor(info) {
    clearDecor();
    if (!info) return;
    const yTop = Math.max(...info.layers.map(l => l.y)) + 40;
    const yBot = Math.min(...info.layers.map(l => l.y)) - 30;
    const zM = info.bounds.zMax + 10;
    info.stages.forEach((s, i) => {
      // 生命周期阶段一条色带；横向分组（管理 / 待确认 / 未归类）用更暗的色带，并且不编号
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(200, zM * 2),
        new THREE.MeshBasicMaterial({ color: s.lifecycle ? T.strips[i % 2] : T.strips[2], transparent: true, opacity: T.stripOp, side: THREE.DoubleSide, depthWrite: false })
      );
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(s.x, yBot, 0);
      strip.raycast = () => {};
      decorGroup.add(strip);
      decorLabel(s.num ? `${s.num}  ${s.label}` : s.label, s.lifecycle ? 'ia-stage-label' : 'ia-stage-label side', s.x, yTop, -zM);
    });
    // 流向箭头只连相邻的生命周期列，表示"业务阶段的大致先后"；真实任务顺序看 WFM 看板里的顺序流
    const life = info.stages.filter(s => s.lifecycle);
    for (let i = 0; i < life.length - 1; i++) {
      const x0 = life[i].x + 85, x1 = life[i + 1].x - 85;
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(x0, yBot + 0.5, zM), x1 - x0, T.arrow, 8, 5);
      decorGroup.add(arrow);
    }
    for (const l of info.layers) decorLabel(l.label, 'ia-layer-label', info.bounds.xMin - 20, l.y, zM);
  }

  function applyLayout() {
    for (const n of g.nodes) {
      delete n.fx; delete n.fy; delete n.fz;
    }
    if (pipeline) {
      pipelineInfo = computePipelineLayout(g.nodes, g.links, {
        sizeOf: n => (n.sem?.kind === 'view' && wfmLayouts[n.id] ? boardSize(wfmLayouts[n.id]) : null)
      });
      for (const n of g.nodes) {
        const p = pipelineInfo.pos.get(n.id);
        if (!p) continue;
        n.fx = n.x = p.x; n.fy = n.y = p.y; n.fz = n.z = p.z;
      }
      graph.d3Force('radial', null);
      graph.d3Force('center', null);
      buildPipelineDecor(pipelineInfo);
      markColumnTops();
      controls.autoRotate = false;
      graph.d3ReheatSimulation();
      return;
    }
    pipelineInfo = null;
    clearDecor();
    if (res && radial) {
      const src = g.byId.get(res.sourceId);
      src.fx = 0; src.fy = 0; src.fz = 0;
      const outer = (res.layers.length + 0.8) * RING_GAP;
      graph.d3Force(
        'radial',
        forceRadial(n => (res.hop.has(n.id) ? res.hop.get(n.id) * RING_GAP : outer)).strength(n => (res.hop.has(n.id) ? 0.85 : 0.35))
      );
      graph.d3Force('center', null);
    } else {
      graph.d3Force('radial', null);
      graph.d3Force('center', centerForce);
    }
    graph.d3ReheatSimulation();
  }

  function scheduleReveal() {
    timers.forEach(clearTimeout);
    timers = [];
    if (!res) return;
    for (let k = 0; k < res.layers.length; k++) {
      timers.push(setTimeout(refreshLinks, k * HOP_MS));
    }
  }

  // 流水线：从斜上方俯视（看板平放，正视会看到侧边），再缩放到全部可见
  // zoomToFit 会把相机拉回正前方，这里自己算：方向固定为斜俯视，
  // 把包围盒 8 个角投到相机坐标系，求刚好能装下的距离（比外接球紧凑得多，长条形布局不会缩成一小团）
  const PIPE_DIR = new THREE.Vector3(-0.18, 0.62, 0.76).normalize();
  function pipelineCamera(filter = null, ms = 1000) {
    if (!pipelineInfo || !g) return;
    const box = new THREE.Box3();
    for (const n of g.nodes) if (n.x !== undefined && (!filter || filter(n))) box.expandByPoint(new THREE.Vector3(n.x, n.y, n.z));
    if (box.isEmpty()) return;
    // 看板有面积：把它的边缘也算进去
    for (const n of g.nodes) {
      if (n.__vis?.mode !== 'board' || (filter && !filter(n))) continue;
      const { w, d } = boardSize(wfmLayouts[n.id]);
      box.expandByPoint(new THREE.Vector3(n.x - w / 2, n.y, n.z - d / 2)).expandByPoint(new THREE.Vector3(n.x + w / 2, n.y, n.z + d / 2));
    }
    // 为顶部阶段标签、左侧结构层标签预留位置
    const info = pipelineInfo;
    const yTop = Math.max(...info.layers.map(l => l.y)) + 40;
    box.expandByPoint(new THREE.Vector3(box.min.x, yTop + 10, box.min.z));
    box.expandByPoint(new THREE.Vector3(Math.max(box.min.x, info.bounds.xMin) - 150, box.min.y, box.max.z));
    const center = box.getCenter(new THREE.Vector3());
    const f = PIPE_DIR.clone().negate(); // 视线方向
    const right = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, f).normalize();
    const vHalf = (camera.fov * Math.PI) / 360;
    const w = container.clientWidth, h = container.clientHeight;
    const visibleAspect = Math.max(0.3, (w - panelInset) / h);
    const tH = Math.tan(vHalf) * visibleAspect * 0.92, tV = Math.tan(vHalf) * 0.88;
    let D = 50;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
      const depthOff = p.dot(f); // 该角相对中心沿视线的前后
      D = Math.max(D, Math.abs(p.dot(right)) / tH - depthOff, Math.abs(p.dot(up)) / tV - depthOff);
    }
    // 左下角有图例：视点略向下移，让内容整体上移约 12% 屏高
    center.addScaledVector(up, -Math.tan(vHalf) * D * 0.12);
    const pos = center.clone().addScaledVector(PIPE_DIR, D);
    graph.cameraPosition({ x: pos.x, y: pos.y, z: pos.z }, { x: center.x, y: center.y, z: center.z }, ms);
    controls.target.copy(center);
  }

  // 手动操作视图后：停止自动旋转，也不再让布局稳定时的首次自动取景覆盖用户的选择
  function takeOverCamera() {
    userInteracted = true;
    fittedOnce = true;
    controls.autoRotate = false;
  }

  let panelInset = 0;
  function applyViewOffset() {
    const w = container.clientWidth, h = container.clientHeight;
    if (panelInset > 0) camera.setViewOffset(w, h, panelInset / 2, 0, w, h);
    else camera.clearViewOffset();
  }

  // ---------- 对外 API ----------
  const api = {
    // 仅开发调试用：逐项开关以定位性能瓶颈
    _debug: { graph, bloom, labelRenderer, nodes: () => g?.nodes || [] },
    setData(graphModel) {
      // 离开场景的节点：先清掉它们的标签元素（见 disposeLabels）
      if (g) {
        const keep = new Set(graphModel.nodes.map(n => n.id));
        for (const n of g.nodes) if (!keep.has(n.id)) disposeLabels(n);
      }
      g = graphModel;
      res = null;
      full = null;
      focusNodes = new Set();
      focusLinks = new Set();
      linkState = new Map();
      const sorted = [...g.nodes].sort((a, b) => b.degree - a.degree);
      idleLabelIds = new Set(sorted.filter(n => !n.isAssoc).slice(0, Math.min(24, Math.max(6, Math.round(g.nodes.length / 7)))).map(n => n.id));
      fittedOnce = false;
      buildParticles();
      buildRings();
      graph.d3Force('radial', null);
      graph.graphData({ nodes: g.nodes, links: g.links });
      controls.autoRotate = !userInteracted && T.motion;
      if (pipeline) {
        applyLayout();
        pipelineCamera();
      }
    },
    /** 下一次力导向布局停止、且取景动画结束后调用 cb（只调用一次；后注册的覆盖先前的） */
    onceSettled(cb) {
      settleCb = cb;
    },
    /** 查看模式：'show' 演示（深色、辉光、动效）| 'study' 研读（浅色、无辉光与流动粒子、不自动旋转） */
    setTheme(name) {
      const next = THEMES[name] || THEMES.show;
      if (next === T) return;
      T = next;
      boardPal = BOARD_PAL[name] || BOARD_PAL.show;
      HEAT_STOPS.splice(0, HEAT_STOPS.length, ...T.heat);
      colorCache.clear();
      SRC_COLOR.set(T.src);
      DIM_COLOR.set(T.dim);
      NEIGHBOR_COLOR.set(T.neighbor);
      IDLE_LOW.set(T.idleLow);
      IDLE_HIGH.set(T.idleHigh);
      UNLOADED_COLOR.set(T.unloaded);
      EDGE_TINT.set(T.edgeTint);
      HI_TINT.set(T.hiTint);
      graph.backgroundColor(T.bg);
      if (stars) stars.visible = T.glow;
      bloom.enabled = T.bloom;
      if (!T.motion) controls.autoRotate = false;
      if (!g) return;
      // 材质、看板贴图、空闲底色都在构建时确定：整体重建一次
      rebuildObjects();
      refreshLinks();
      buildRings();
      if (pipelineInfo) buildPipelineDecor(pipelineInfo);
    },
    /** 流程看板详情：正视大图 + 每个任务在本次分析中的判定（与清单同源） */
    getBoardDetail(id) {
      const n = g?.byId.get(id);
      const v = n?.__vis;
      if (!v || v.mode !== 'board') return null;
      const F = full || res;
      const LABEL = {
        proven: EVIDENCE_LABEL.PROVEN, reach: EVIDENCE_LABEL.REACHABLE + '（待核对）', related: '相关（邻域，不计影响）',
        unloaded: '结果未载入', unmapped: '未关联到业务任务', none: F ? '未波及' : '—'
      };
      const tasks = v.blocks.map(b => {
        const k = taskVerdict(b.id) || 'none';
        const sc = F && b.id ? F.score.get(b.id) : null;
        return { id: b.id, name: b.name, verdict: k, label: LABEL[k] + (sc != null && k !== 'related' ? ` · ${Math.round(sc * 100)}%` : ''), focusable: !!(F && b.id && F.hop.has(b.id)) };
      });
      const order = { proven: 0, reach: 1, related: 2, unloaded: 3, unmapped: 4, none: 5 };
      tasks.sort((a, b) => order[a.verdict] - order[b.verdict]);
      return {
        title: n.name.replace(/\.wfm$/i, '') + ' · 流程图',
        auto: !!v.layout.auto,
        summary: v.el.querySelector('.ia-board-count')?.textContent || '',
        image: v.sphere.material.map.image.toDataURL('image/png'),
        tasks
      };
    },
    /** 节点样式：'sphere' 原始球形 | 'shape' 按类型区分形状（ERM 实体画成表格板）| 'icon' 再加动作/对象图标 */
    setNodeStyle(style) {
      if (nodeStyle === style) return;
      nodeStyle = style;
      semantic = style !== 'sphere';
      if (!g) return;
      rebuildObjects();
      if (pipeline) applyLayout();
    },
    /** 业务流水线布局：X = 生命周期阶段，Y = 结构层；WFM 视图展开为泳道看板 */
    setPipeline(on) {
      if (pipeline === on) return;
      pipeline = on;
      // 流水线以阅读为主：辉光减弱、只让亮部发光，看板文字不再发虚
      bloom.strength = on ? 0.55 : 1.05;
      bloom.threshold = on ? 0.32 : 0.08;
      if (!g) return;
      rebuildObjects();
      buildRings();
      applyLayout();
      if (on) pipelineCamera();
      else graph.zoomToFit(1000, 40);
    },
    setAnalysis(result, opts = {}) {
      const sourceChanged = !res || !result || res.sourceId !== result.sourceId;
      res = result;
      full = result ? opts.full || result : null;
      listComplete = opts.listComplete ?? true;
      if (opts.radial !== undefined) radial = opts.radial;
      focusNodes = new Set();
      focusLinks = new Set();
      linkState = new Map();
      if (res) {
        for (const e of res.edges) {
          const score = res.score.get(res.mode === 'trace' ? e.from : e.to) ?? 0.5;
          for (const l of e.links || [e.link]) if (l) linkState.set(l, { hop: e.hop, to: e.to, proven: e.proven !== false, score });
        }
      }
      // 标签：变更源 + 第 1 跳中最重要的 + 影响度 × 重要性最高的若干个，避免数百个标签堆叠
      labelIds = new Set();
      if (res) {
        const ranked = [...res.score.keys()]
          .map(id => ({ id, h: res.hop.get(id), w: (res.score.get(id) || 0) * (0.3 + (g.byId.get(id).importance || 0)) * (g.byId.get(id).isAssoc ? 0.4 : 1) }))
          .sort((a, b) => b.w - a.w);
        if (ranked.length <= 40) ranked.forEach(r => labelIds.add(r.id));
        else {
          ranked.filter(r => r.h <= 1).slice(0, 14).forEach(r => labelIds.add(r.id));
          for (const r of ranked) { if (labelIds.size >= 36) break; labelIds.add(r.id); }
        }
        labelIds.add(res.sourceId);
        // 流水线远景：变更源 + 影响最大的 10 个
        pipeLabelIds = new Set([res.sourceId, ...ranked.slice(0, 10).map(r => r.id)]);
      } else {
        pipeLabelIds = new Set();
      }
      t0 = opts.animate === false ? performance.now() - 1e5 : performance.now();
      controls.autoRotate = !res && !userInteracted && T.motion;
      if (g) for (const n of g.nodes) refreshBoardTitle(n);
      markColumnTops();
      buildParticles();
      buildRings();
      applyLayout();
      refreshLinks();
      scheduleReveal();
      if (res && (sourceChanged || opts.refit)) api.fitAffected(2300);
      if (!res) setTimeout(() => (pipeline ? pipelineCamera() : graph.zoomToFit(1000, 40)), 900);
    },
    setRadial(on) {
      radial = on;
      buildRings();
      applyLayout();
      if (res) api.fitAffected(1500);
    },
    setFocus(steps) {
      focusNodes = new Set();
      focusLinks = new Set();
      for (const s of steps) {
        focusNodes.add(s.from);
        focusNodes.add(s.to);
        if (s.via) focusNodes.add(s.via);
        for (const l of s.links || [s.link]) if (l) focusLinks.add(l);
      }
      refreshLinks();
    },
    replay() {
      if (!res) return;
      t0 = performance.now();
      refreshLinks();
      scheduleReveal();
    },
    /** 按钮缩放：沿当前视线移动相机；factor < 1 拉近，> 1 推远。保留观察角度和注视点 */
    zoomBy(factor) {
      takeOverCamera();
      const target = controls.target.clone();
      const offset = camera.position.clone().sub(target);
      const dist = Math.min(ZOOM_FAR, Math.max(ZOOM_NEAR, offset.length() * factor));
      const pos = target.clone().add(offset.setLength(dist));
      graph.cameraPosition({ x: pos.x, y: pos.y, z: pos.z }, { x: target.x, y: target.y, z: target.z }, 250);
    },
    /** 适应窗口：分析中框住影响范围，否则框住场景内全部节点 */
    zoomFit() {
      takeOverCamera();
      const filter = res ? n => res.hop.has(n.id) : null;
      if (pipeline) pipelineCamera(filter, 600);
      else graph.zoomToFit(600, 60, filter || (() => true));
    },
    fitAffected(delay = 0) {
      setTimeout(() => {
        if (!res) return;
        if (pipeline) pipelineCamera(n => res.hop.has(n.id), 1100);
        else graph.zoomToFit(1100, 60, n => res.hop.has(n.id));
      }, delay);
    },
    flyTo(id) {
      const n = g.byId.get(id);
      if (!n || n.x === undefined) return;
      takeOverCamera();
      // 保持当前观察方向，把注视点移到该节点上（节点位于原点时也成立）
      const dir = camera.position.clone().sub(controls.target).setLength(160);
      graph.cameraPosition({ x: n.x + dir.x, y: n.y + dir.y, z: n.z + dir.z }, { x: n.x, y: n.y, z: n.z }, 1200);
    },
    resize() {
      const w = container.clientWidth, h = container.clientHeight;
      graph.width(w).height(h);
      bloom.setSize(w, h);
      applyViewOffset();
    },
    /** 右侧面板遮挡的宽度：把视觉中心左移，让图形居中在可见区域 */
    setPanelInset(px) {
      panelInset = px;
      applyViewOffset();
    },
    destroy() {
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      graph._destructor();
      labelRenderer.domElement.remove();
    }
  };
  return api;
}
