#!/usr/bin/env python3
"""从 SOLVENT Insight 的本体快照导出"类型化影响图"（只读，不修改 SOLVENT Insight 的任何文件）。

输入（只读）：
  <solvent>/backend/ontology/cache/<LIB>/erm.erm.json   运行态语义快照：实体、层级、关联表、属性、PDS
  <solvent>/backend/ontology/erm.node-types.json        节点类型（流程模型/产品模型/实体模型）
  <solvent>/backup/ontology/*.ERM                       ERM 源文件：补全快照中被菜单层级去重掉的连线
  <solvent>/backend/erm_visibility_filter.yaml          禁显实体

关系语义（依据 docs/04-api-and-data-design/erm_collection_relationship_research_report.md §4）：
  ERM 连线 上级 → 下级 = 下级持有上级标识的外键（#ID_$#上级$标识属性）；
  外键沿层级逐级继承（例如 #活动 同时持有 公司/业务领域/价值流 的标识），即"标识继承 / 复合主键"。

用法：
  python3 -I scripts/export_solvent_graph.py <solventWeb 目录> [库名] [输出文件]
"""
import json
import re
import sys
from pathlib import Path

SOLVENT = Path(sys.argv[1] if len(sys.argv) > 1 else '../../../java/solventWeb').expanduser().resolve()
LIB = sys.argv[2] if len(sys.argv) > 2 else 'BANK_WORKSHOP_V0_6'
OUT = Path(sys.argv[3] if len(sys.argv) > 3 else 'public/data/solvent_bank_workshop.json')

# 支撑性存储与系统对象，不属于业务本体（研究报告 §1 第 5 点）
SYSTEM = {'TRASHBIN', '用户密码', 'Diagram', 'Version', 'XMLJSON', 'FILEGUID'}


def clean(name):
    return re.sub(r'^[#*]+', '', name or '').strip()


cache = json.loads((SOLVENT / 'backend/ontology/cache' / LIB / 'erm.erm.json').read_text('utf-8'))
node_types = json.loads((SOLVENT / 'backend/ontology/erm.node-types.json').read_text('utf-8'))
deny = set()
vis = SOLVENT / 'backend/erm_visibility_filter.yaml'
if vis.exists():
    m = re.search(r'deny:\s*\n((?:\s*-\s*.+\n)+)', vis.read_text('utf-8'))
    if m:
        deny = {clean(x.strip().strip('-').strip().strip('"')) for x in m.group(1).splitlines() if x.strip()}

meta = cache['entityMeta']
assoc = set(cache['assocTables'])
excluded = SYSTEM | deny

# ---- 连线：快照层级 + ERM 源文件 ----
edges = {}  # (provider, dependent) -> {sources:set, roles:int}


def add_edge(p, c, src):
    if p == c or p not in meta or c not in meta:
        return
    e = edges.setdefault((p, c), {'sources': set(), 'roles': 0})
    e['sources'].add(src)


for p, cs in cache['hierarchyChildren'].items():
    for c in cs:
        add_edge(p, c, 'cache')

erm_files = sorted((SOLVENT / 'backup/ontology').glob('*.ERM'))
cardinalities = set()
for f in erm_files:
    x = f.read_text('utf-8')
    names = [clean(n) for n in re.findall(r'xsi:type="erm:ERMEntity"[^>]*?\bname="([^"]*)"', x)]
    for s, t, attrs in re.findall(r'<links [^>]*?source="//@nodes\.0/@nodes\.(\d+)" target="//@nodes\.0/@nodes\.(\d+)"([^>]*)', x):
        p, c = names[int(s)], names[int(t)]
        add_edge(p, c, 'erm')
        if (p, c) in edges:
            edges[(p, c)]['roles'] += 1
        cardinalities.add(tuple(re.findall(r'(\w+Cardinality)="([^"]*)"', attrs)))

# ---- 排除系统对象，以及只挂在系统对象下面的实体 ----
parents = {}
for (p, c) in edges:
    parents.setdefault(c, set()).add(p)
changed = True
while changed:
    changed = False
    for e in meta:
        if e in excluded:
            continue
        ps = parents.get(e)
        if ps and ps <= excluded:
            excluded.add(e)
            changed = True

keep = [e for e in meta if e not in excluded]
keep_set = set(keep)

# ---- 节点类型：显式映射优先，否则继承第一个上级 ----
mappings = node_types.get('mappings', {})
memo = {}


def node_type(e, depth=0):
    if e in memo:
        return memo[e]
    m = mappings.get(e, {})
    nt, mt = m.get('nodeType'), m.get('modelType')
    inherit = m.get('inheritNodeTypeFromParent', node_types.get('inheritNodeTypeFromParent', True))
    if not nt and inherit and depth < 30:
        for p in sorted(parents.get(e, [])):
            if p in keep_set and p not in assoc:
                nt = node_type(p, depth + 1)[0]
                if nt != node_types['defaultNodeType']:
                    break
    memo[e] = (nt or node_types['defaultNodeType'], mt)
    return memo[e]


def own_keys(e):
    m = meta[e]
    ids = [i for i in (m.get('nameIdentifiers') or []) + (m.get('otherIdentifiers') or []) if '.' not in i]
    return ids


entities = []
for e in keep:
    m = meta[e]
    keys = own_keys(e)
    attrs = [{'name': a, 'identifier': a in keys, 'domainName': d.get('domainName')}
             for a, d in (m.get('attributeDomains') or {}).items()]
    for k in keys:
        if not any(a['name'] == k for a in attrs):
            attrs.insert(0, {'name': k, 'identifier': True, 'domainName': None})
    nt, mt = node_type(e)
    entities.append({
        'id': e, 'name': e, 'nodeType': nt, 'modelType': mt,
        'isAssoc': e in assoc, 'hasDb': bool(m.get('hasDb')),
        'purpose': m.get('purpose'), 'definition': m.get('definition'), 'scope': m.get('scope'),
        'attributes': attrs,
    })

out_edges = []
for (p, c), info in sorted(edges.items()):
    if p not in keep_set or c not in keep_set:
        continue
    out_edges.append({
        'provider': p, 'dependent': c, 'kind': 'FK',
        # 下级持有上级标识的外键：#ID_$#上级$标识属性 → 展平为 "上级.标识属性"
        'fkFields': [{'field': f'{p}.{k}', 'refAttribute': k} for k in own_keys(p)],
        'mandatory': True,
        'roles': max(1, info['roles']),
        'evidence': sorted(info['sources']),
    })

doc = {
    'format': 'solvent-impact-graph/1',
    'group_name': f'SOLVENT Insight · {LIB}',
    'source': {
        'library': LIB,
        'snapshotGeneratedAt': cache.get('generatedAt'),
        'sourceFingerprint': cache.get('sourceFingerprint'),
        'ermFiles': [f.name for f in erm_files],
        'excluded': sorted(excluded),
        'keyInheritance': 'ERM 上级→下级连线为标识继承外键（研究报告 §4：#活动 持有 公司/业务领域/价值流 标识）',
    },
    'entities': entities,
    'edges': out_edges,
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=1), 'utf-8')

from collections import Counter
print(f'{LIB}: {len(entities)} 实体（关联表 {sum(e["isAssoc"] for e in entities)}），{len(out_edges)} 条外键边 → {OUT}')
print('节点类型', Counter(e['nodeType'] for e in entities))
print('边来源', Counter('+'.join(e['evidence']) for e in out_edges))
print('ERM 连线基数组合', len(cardinalities), list(cardinalities)[:3])
print('排除', len(excluded))
