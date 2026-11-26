/**
 * 客户端图存储：把接口返回的纯数据还原为场景和面板使用的结构。
 *
 * - 节点、连线按 id 只保留一份对象：force-graph 会在节点上写入坐标、在连线上把 source/target 改成节点对象，
 *   同一对象在不同子图之间复用，切换时位置不会跳动。
 * - 传播链里的 linkIds 还原为连线对象，场景依靠对象身份高亮传播路径。
 */
import { trimResult } from './focus.js';

export function createClientGraph() {
  const byId = new Map();
  const links = new Map();

  function addNodes(dtos = []) {
    for (const d of dtos) {
      const n = byId.get(d.id);
      if (n) Object.assign(n, d);
      else byId.set(d.id, { ...d });
    }
  }
  function addLinks(dtos = []) {
    for (const d of dtos) if (!links.has(d.id)) links.set(d.id, { ...d });
  }
  function view(nodeIds, linkIds, kind, total) {
    const nodes = nodeIds.map(id => byId.get(id)).filter(Boolean);
    const ls = linkIds.map(id => links.get(id)).filter(Boolean);
    return { nodes, links: ls, byId, view: { kind, shown: nodes.length, total, sig: kind + ':' + nodeIds.join(',') } };
  }
  function steps(dtos = []) {
    return dtos.map(s => {
      const ls = s.linkIds.map(id => links.get(id)).filter(Boolean);
      return { ...s, links: ls, link: ls[0] ?? null };
    });
  }

  /** 接口的 analyze 响应 → { result（清单 + 场景对象的 Map 结构）, sceneResult（只含场景对象）, sceneView } */
  function adaptAnalysis(resp, total) {
    addNodes(resp.nodes);
    addLinks(resp.subgraph.links);
    const hop = new Map(), score = new Map(), evidence = new Map(), state = new Map(), risk = new Map(), convergence = new Map(), stepMap = new Map();
    for (const it of [...resp.sceneItems, ...resp.items]) {
      hop.set(it.id, it.hop);
      score.set(it.id, it.score);
      evidence.set(it.id, it.evidence);
      state.set(it.id, it.state);
      convergence.set(it.id, it.convergence);
      if (it.risk) risk.set(it.id, it.risk);
    }
    for (const [id, ss] of Object.entries(resp.steps)) stepMap.set(id, steps(ss));
    if (!stepMap.has(resp.sourceId)) stepMap.set(resp.sourceId, []);
    // 传播边：与引擎一致（影响/邻域取最后一跳；追溯的链方向是 上游 → 目标）
    const edges = [];
    for (const [id, chain] of stepMap) {
      if (!chain.length) continue;
      const s = resp.mode === 'trace' ? chain[0] : chain[chain.length - 1];
      edges.push(resp.mode === 'trace'
        ? { from: id, to: s.to, link: s.link, links: s.links, hop: hop.get(id), proven: evidence.get(id) === 'PROVEN' }
        : { from: s.from, to: id, link: s.link, links: s.links, hop: hop.get(id), proven: evidence.get(id) === 'PROVEN' });
    }
    const layers = [];
    for (const [id, h] of hop) (layers[h] ||= []).push(id);
    for (let i = 0; i < layers.length; i++) layers[i] ||= [];
    const result = {
      analysisId: resp.analysisId, mode: resp.mode, sourceId: resp.sourceId, start: resp.start,
      hop, score, evidence, state, steps: stepMap, risk, convergence, edges, layers, paths: convergence
    };
    const sceneIds = resp.subgraph.nodeIds;
    return {
      result,
      sceneResult: trimResult(result, new Set(sceneIds)),
      sceneView: view(sceneIds, resp.subgraph.links.map(l => l.id), 'focus', total)
    };
  }

  function reset() {
    byId.clear();
    links.clear();
  }

  return { byId, links, addNodes, addLinks, view, adaptAnalysis, reset };
}
