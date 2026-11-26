// 3D 渲染层：力导向布局 + 冲击波 + 逐跳点亮 + 传播粒子 + 同心层级环 + 辉光后处理
import ForceGraph3D from '3d-force-graph';
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { forceRadial } from 'd3-force-3d';
import { RISK_LABEL, EVIDENCE_LABEL, STATE_LABEL } from './engine.js';

export const HOP_MS = 650; // 每一跳点亮的间隔
const RING_GAP = 70; // 同心布局中每一跳的半径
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
const SRC_COLOR = new THREE.Color('#ffffff');
const DIM_COLOR = new THREE.Color('#1b2340');
const NEIGHBOR_COLOR = new THREE.Color('#a78bfa');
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

export function createImpactScene(container, handlers) {
  let g = null; // 当前图
  let res = null; // 当前分析结果
  let t0 = 0; // 动画起点
  let radial = true;
  let focusNodes = new Set();
  let focusLinks = new Set();
  let hoverId = null;
  let idleLabelIds = new Set();
  let labelIds = new Set();
  let linkState = new Map(); // link -> {hop, to}
  let timers = [];
  let raf = 0;
  let fittedOnce = false;
  let userInteracted = false;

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
      if (!fittedOnce) {
        fittedOnce = true;
        graph.zoomToFit(900, 40);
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

  // 星空背景
  {
    const N = 1800, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const r = 1400 + Math.random() * 1600;
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.sin(ph) * Math.sin(th), r * Math.cos(ph)], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: '#7d8bc4', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.55 })));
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
  function buildNodeObject(n) {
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
    n.__vis = { sphere, halo, label, el, r, base, color: base.clone(), opacity: 0.92, scale: 1, haloOp: 0.25, labelOn: null, cls: null };
    return group;
  }

  function tooltipHtml(n) {
    let html = `<div class="ia-tip"><b>${escapeHtml(n.name)}</b>`;
    if (n.isAssoc) html += `<span class="ia-tip-tag">关联表</span>`;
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
    if (!res) return 'rgba(120,145,255,0.20)';
    if (focusLinks.has(l)) return '#ffffff';
    const st = linkState.get(l);
    if (st && revealed(st.hop)) {
      if (res.mode === 'neighbor') return `rgba(167,139,250,${focusLinks.size ? 0.12 : 0.45})`;
      const a = (st.proven ? 0.75 : 0.32) * (focusLinks.size ? 0.22 : 1);
      return heatCss(st.score, a);
    }
    return 'rgba(70,82,130,0.06)';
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
    if (!res || !radial) return;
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
    for (const n of g.nodes) {
      const v = n.__vis;
      if (!v) continue;
      let op, sc, ho, lab, cls;
      if (!res) {
        if (v.sphere.material.wireframe) v.sphere.material.wireframe = false;
        tmpColor.copy(v.base);
        op = 0.92; sc = 1; ho = 0.25;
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
          const wire = ev !== 'PROVEN' && h !== 0;
          if (v.sphere.material.wireframe !== wire) v.sphere.material.wireframe = wire;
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
          if (v.sphere.material.wireframe) v.sphere.material.wireframe = false;
        }
      }
      v.color.lerp(tmpColor, 0.14);
      v.sphere.material.color.copy(v.color);
      v.halo.material.color.copy(v.color);
      v.opacity += (op - v.opacity) * 0.14;
      v.sphere.material.opacity = v.opacity;
      v.scale += (sc - v.scale) * 0.18;
      v.sphere.scale.setScalar(v.r * v.scale);
      v.halo.scale.setScalar(v.r * v.scale * 5);
      v.haloOp += (ho - v.haloOp) * 0.14;
      v.halo.material.opacity = v.haloOp;
      if (v.labelOn !== lab) {
        v.labelOn = lab;
        v.label.visible = lab;
      }
      if (v.cls !== cls) {
        v.cls = cls;
        v.el.className = 'ia-node-label ' + cls;
      }
    }
    updateParticles(now);
    updateRings(now);
    updateShock(now);
  }
  raf = requestAnimationFrame(tick);

  // ---------- 布局 ----------
  function applyLayout() {
    for (const n of g.nodes) {
      delete n.fx; delete n.fy; delete n.fz;
    }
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
      g = graphModel;
      res = null;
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
      controls.autoRotate = !userInteracted;
    },
    setAnalysis(result, opts = {}) {
      const sourceChanged = !res || !result || res.sourceId !== result.sourceId;
      res = result;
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
      }
      t0 = opts.animate === false ? performance.now() - 1e5 : performance.now();
      controls.autoRotate = !res && !userInteracted;
      buildParticles();
      buildRings();
      applyLayout();
      refreshLinks();
      scheduleReveal();
      if (res && (sourceChanged || opts.refit)) api.fitAffected(2300);
      if (!res) setTimeout(() => graph.zoomToFit(1000, 40), 900);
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
    fitAffected(delay = 0) {
      setTimeout(() => {
        if (!res) return;
        graph.zoomToFit(1100, 60, n => res.hop.has(n.id));
      }, delay);
    },
    flyTo(id) {
      const n = g.byId.get(id);
      if (!n || n.x === undefined) return;
      const d = 160;
      const len = Math.hypot(n.x, n.y, n.z) || 1;
      const r = 1 + d / len;
      graph.cameraPosition({ x: n.x * r, y: n.y * r, z: n.z * r + (len < 1 ? d : 0) }, n, 1200);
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
