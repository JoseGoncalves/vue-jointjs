#!/usr/bin/env python3
"""通过 SOLVENT Insight 的 MCP（只读 Tools）抓取业务模型实例图（ABox）。

抓取范围：
  流程模型实例   公司 → 业务领域 → 价值流 / 事件 → 活动 → 活动_任务 → 任务 → 步骤 / 任务_角色 / 步骤_X
  实体数据模型   步骤_实体 引用的 实体 → 所属 业务对象、属性数量
  视图           每个活动的 WFM 流程图（泳道角色、任务、执行顺序）
  TBox 统计      每个有数据库支撑的实体类型的实例数（describe_node.instanceCount）

只调用只读 Tools：list_children / inspect_diagram / describe_node / relation_query。
令牌从环境变量 SOLVENT_MCP_TOKEN 读取，不写入任何文件。

用法：
  SOLVENT_MCP_TOKEN=... python3 -I scripts/crawl_solvent_instances.py [输出文件] [--counts]
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict

URL = os.environ.get('SOLVENT_MCP_URL', 'http://localhost:8080/mcp')
TOKEN = os.environ.get('SOLVENT_MCP_TOKEN')
if not TOKEN:
    sys.exit('请设置环境变量 SOLVENT_MCP_TOKEN')
OUT = next((a for a in sys.argv[1:] if not a.startswith('--')), 'public/data/solvent_instances.json')
WITH_COUNTS = '--counts' in sys.argv
# 实例按哪份本体解释：必须与令牌绑定的资产库一致
TBOX_FILE = os.environ.get('SOLVENT_TBOX_FILE', 'public/data/solvent_bank_workshop.json')
LIBRARY = os.environ.get('SOLVENT_LIBRARY', 'BANK_WORKSHOP_V0_6')

HEAD = {'Authorization': f'Bearer {TOKEN}', 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'}
session = None
calls = Counter()


def rpc(method, params, notify=False):
    global session
    body = {'jsonrpc': '2.0', 'method': method, 'params': params}
    if not notify:
        body['id'] = 1
    h = dict(HEAD)
    if session:
        h['Mcp-Session-Id'] = session
    req = urllib.request.Request(URL, json.dumps(body, ensure_ascii=False).encode(), h, method='POST')
    with urllib.request.urlopen(req, timeout=90) as r:
        session = session or r.headers.get('Mcp-Session-Id')
        raw = r.read().decode()
    if notify:
        return None
    lines = [l[6:] if l.startswith('data: ') else l for l in raw.splitlines()]
    msg = json.loads([l for l in lines if l.startswith('{')][-1])
    if 'error' in msg:
        raise RuntimeError(msg['error'])
    return msg['result']


MIN_INTERVAL = float(os.environ.get('SOLVENT_MCP_INTERVAL', '0.6'))  # 秒；遵守平台的 MCP 限额
_last = [0.0]
waited = [0.0]


def tool(name, **args):
    calls[name] += 1
    for attempt in range(8):
        gap = MIN_INTERVAL - (time.time() - _last[0])
        if gap > 0:
            time.sleep(gap)
        _last[0] = time.time()
        try:
            res = rpc('tools/call', {'name': name, 'arguments': args})
            break
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 7:
                raise
            delay = float(e.headers.get('Retry-After') or min(60, 2 ** attempt * 2))
            waited[0] += delay
            print(f'  限流 429，等待 {delay:.0f}s 后重试（{name}）', flush=True)
            time.sleep(delay)
    text = ''.join(c.get('text', '') for c in res.get('content', []))
    try:
        return json.loads(text)
    except Exception:
        return {'_raw': text}


rpc('initialize', {'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'impact-prototype-crawler', 'version': '1'}})
rpc('notifications/initialized', {}, notify=True)

tbox = json.load(open(TBOX_FILE, encoding='utf-8'))
T = {e['id']: e for e in tbox['entities']}
providers = defaultdict(list)  # 依赖方 → [被依赖方]
dependents = defaultdict(set)  # 被依赖方 → {依赖方}
for e in tbox['edges']:
    providers[e['dependent']].append(e['provider'])
    dependents[e['provider']].add(e['dependent'])


def assoc_table_between(a, b):
    """TBox 中同时以 a、b 为上级的关联表"""
    for t in dependents.get(a, ()):
        if T.get(t, {}).get('isAssoc') and b in providers.get(t, ()):
            return t
    return None
key_of = {e['id']: next((a['name'] for a in e['attributes'] if a['identifier']), None) for e in tbox['entities']}

# ───────── 实例与边 ─────────
nodes = {}            # id -> node
record_seen = set()   # 已处理的记录 _id
edges = []
edge_seen = set()
gaps = []             # 覆盖缺口：截断、未找到、无法解析的引用


def own_name(entity, rec):
    # 关联记录和步骤没有全局唯一的名称（主键常是"序号"），用平台给出的显示标签，
    # 例如 "活动:授权信用卡 - 任务:识别欺诈风险"
    if T.get(entity, {}).get('isAssoc') or entity == '步骤':
        lab = rec.get('_label')
        if entity == '步骤' and rec.get('任务.任务名称'):
            lab = f"{rec['任务.任务名称']} / {rec.get('步骤.步骤名称') or lab}"
        return lab or rec.get('_id')
    k = key_of.get(entity)
    if k and rec.get(f'{entity}.{k}'):
        return rec[f'{entity}.{k}']
    return rec.get('_label') or rec.get('_id')


def node_id(entity, name):
    return f'{entity}:{name}'


def add_node(entity, name, rec=None, source='reference'):
    nid = node_id(entity, name)
    n = nodes.get(nid)
    if not n:
        n = nodes[nid] = {'id': nid, 'entity': entity, 'name': name, 'recordIds': [], 'source': source,
                          'isAssoc': bool(T.get(entity, {}).get('isAssoc')), 'nodeType': T.get(entity, {}).get('nodeType')}
    if rec is not None:
        if rec.get('_id') and rec['_id'] not in n['recordIds']:
            n['recordIds'].append(rec['_id'])
        n['source'] = 'record'
        for f in ('目的', '定义', '范围', '业务规则', '类型'):
            if rec.get(f) and not n.get(f):
                n[f] = rec[f][:400]
        # 步骤_实体 等关联记录上的 CRUD 标记：步骤对实体是 创建/读取/更新/删除
        flags = ''.join(k for k in ('C', 'R', 'U', 'D', 'I') if str(rec.get(k, '')).lower() == 'true')
        if any(k in rec for k in ('C', 'R', 'U', 'D')):
            n['crud'] = flags
        if rec.get('_id'):
            n.setdefault('_rid', rec['_id'])
    return n


def add_edge(p, c, kind, via=None, field=None, evidence='record'):
    k = (p, c, kind)
    if p == c or k in edge_seen:
        return
    edge_seen.add(k)
    edges.append({'provider': p, 'dependent': c, 'kind': kind, 'via': via, 'field': field, 'evidence': evidence})


def ingest(entity, rec):
    """记录 → 实例节点；记录里的外键字段 → 与直接上级实例的边"""
    if rec.get('_id') in record_seen:
        return node_id(entity, own_name(entity, rec))
    record_seen.add(rec.get('_id'))
    name = own_name(entity, rec)
    n = add_node(entity, name, rec)
    # 显示标签形如 "活动:X - 任务:Y"：记录缺少某个外键字段时，用它恢复关系
    label_refs = dict(re.findall(r'([^\s:-][^:]*?):(.+?)(?= - [^:]+:|$)', rec.get('_label') or ''))
    for p in providers.get(entity, []):
        k = key_of.get(p)
        has_field = bool(k and rec.get(f'{p}.{k}')) or (p == '步骤' and rec.get('步骤.步骤名称'))
        if has_field or p not in label_refs:
            continue
        val = label_refs[p].strip()
        if p == '步骤' and rec.get('任务.任务名称'):
            val = f"{rec['任务.任务名称']} / {val}"
        pn = add_node(p, val)
        add_edge(pn['id'], n['id'], 'FK', field=f'{p}.{k}', evidence='label')
        gaps.append({'type': 'MISSING_FK_FIELD', 'entity': entity, 'name': name, 'field': f'{p}.{k}'})
    for p in providers.get(entity, []):
        k = key_of.get(p)
        val = rec.get(f'{p}.{k}') if k else None
        if p == '步骤':
            val = rec.get('步骤.步骤名称') or val
            if val and rec.get('任务.任务名称'):
                val = f"{rec['任务.任务名称']} / {val}"  # 与步骤节点的命名一致
        if not val:
            continue
        pn = add_node(p, val)
        add_edge(pn['id'], n['id'], 'FK', field=f'{p}.{k}')
    return n['id']


def children(entity, name=None, rid=None, child=None):
    args = {'parentEntity': entity, 'limit': 100}
    if rid:
        args['parentId'] = rid
    else:
        args['parentName'] = name
    if child:
        args['childEntity'] = child
    d = tool('solvent__instance__list_children', **args)
    if not d.get('found'):
        gaps.append({'type': 'NOT_FOUND', 'entity': entity, 'name': name, 'detail': d.get('error') or d.get('message')})
        return None, []
    pid = add_node(entity, name)  # 用调用方的实例标识（步骤是"任务 / 步骤名"），不用平台返回的显示名
    pid['source'] = 'record'      # 平台找到了这条主记录
    if d.get('parentId') and d['parentId'] not in pid['recordIds']:
        pid['recordIds'].append(d['parentId'])
    out = []
    for gr in d.get('childGroups', []):
        ce = gr['childEntity']
        recs = gr.get('records', [])
        if (gr.get('totalRecords') or 0) > len(recs):
            gaps.append({'type': 'TRUNCATED', 'entity': entity, 'name': name, 'child': ce, 'total': gr['totalRecords'], 'got': len(recs)})
        for r in recs:
            out.append((ce, r))
    return d, out


EXPAND = {'公司', '业务领域', '价值流', '活动', '任务', '步骤', '实体'}
# 关联表记录：展开其中引用到的、需要继续向下抓取的实例
FOLLOW_REFS = {'活动_任务': ['任务'], '步骤_实体': ['实体', '任务', '步骤']}

t0 = time.time()
queue = [('公司', '银行4.0')]
# 有步骤的任务不一定挂在某个活动下：用平台的聚合统计补充为起点
for b in tool('solvent__data__count_by_field', entityName='步骤', groupByField='任务', topN=500).get('buckets', []):
    queue.append(('任务', b['value']))
expanded = set()
while queue:
    entity, name = queue.pop(0)
    if (entity, name) in expanded:
        continue
    expanded.add((entity, name))
    # 步骤没有全局唯一名称：按记录 _id 查询
    rid = nodes.get(node_id(entity, name), {}).get('_rid') if entity == '步骤' else None
    # 公司下只抓业务领域，避免把全库都拉下来
    _, recs = children(entity, name, rid=rid, child='业务领域' if entity == '公司' else None)
    for ce, r in recs:
        if entity == '实体' and ce != '属性':
            continue
        if ce == '属性':  # 属性只计数，不单独建节点
            nodes[node_id(entity, name)]['attributeCount'] = nodes[node_id(entity, name)].get('attributeCount', 0) + 1
            continue
        cid = ingest(ce, r)
        cname = nodes[cid]['name']
        # 返回的子实例不是外键下级、也不是关联表本身 → 经关联表相连（N:M），平台未返回中间记录
        if ce not in dependents.get(entity, ()) and not T.get(ce, {}).get('isAssoc'):
            via = assoc_table_between(entity, ce) or assoc_table_between(ce, entity)
            add_edge(node_id(entity, name), cid, 'ASSOC', via=via, evidence='list_children')
        if ce in EXPAND and (ce, cname) not in expanded:
            queue.append((ce, cname))
        for ref_entity in FOLLOW_REFS.get(ce, []):
            k = key_of.get(ref_entity)
            v = r.get(f'{ref_entity}.{k}') if k else None
            if v and ref_entity in EXPAND and (ref_entity, v) not in expanded:
                queue.append((ref_entity, v))
    if len(expanded) % 25 == 0:
        print(f'  已展开 {len(expanded)} 个实例，队列 {len(queue)}，节点 {len(nodes)}，{time.time() - t0:.0f}s', flush=True)

# ───────── 关联记录 → N:M 关系（与 TBox 一致：关联表实例作为节点，两端各一条 FK 边）─────────
# 已由 ingest 处理：关联表记录的两端外键都会生成边

# ───────── WFM：每个活动的流程图 ─────────
diagrams = []
for n in [x for x in nodes.values() if x['entity'] == '活动']:
    d = tool('solvent__model__inspect_diagram', keyword=n['name'], limit=10)
    hit = [c for c in d.get('candidates', []) if c.get('fileName', '').lower() == (n['name'] + '.wfm')]
    if not hit:
        gaps.append({'type': 'NO_WFM', 'entity': '活动', 'name': n['name']})
        continue
    c = hit[0]
    st = c.get('structure') or {}
    did = f"WFM:{c['fileName']}"
    tasks, roles, flows = [], set(), []
    for act in st.get('activities', []):
        for role in act.get('roles', []):
            for t in role.get('tasks', []):
                if t.get('type') == 'task' and t.get('name'):
                    tasks.append({'name': t['name'], 'role': role['name'], 'pool': act['name']})
                    roles.add(role['name'])
    for f in st.get('executionFlow', []):
        if f.get('from') and f.get('to'):
            flows.append({'from': f['from'], 'to': f['to']})
    diagrams.append({'id': did, 'diagramId': c['diagramId'], 'fileName': c['fileName'], 'activity': n['name'], 'tasks': tasks, 'roles': sorted(roles), 'flows': flows})
    dn = add_node('WFM', c['fileName'])
    dn.update({'isView': True, 'diagramId': c['diagramId']})
    add_edge(n['id'], dn['id'], 'VIEW', field='活动')  # 流程图描述该活动
    for t in tasks:
        tn_id = node_id('任务', t['name'])
        if tn_id not in nodes:
            gaps.append({'type': 'WFM_TASK_UNRESOLVED', 'diagram': c['fileName'], 'name': t['name']})
            add_node('任务', t['name'], source='wfm-only')
        add_edge(tn_id, dn['id'], 'VIEW', field=f"泳道 {t['role']}")
        rn = add_node('角色', t['role'], source='wfm-lane')
        add_edge(rn['id'], dn['id'], 'VIEW', field='泳道')
    for f in flows:
        a, b = node_id('任务', f['from']), node_id('任务', f['to'])
        if a in nodes and b in nodes:
            add_edge(a, b, 'FLOW', via=c['fileName'], evidence='wfm')

# ───────── 引用一致性：被引用但没有对应记录的实例 ─────────
for n in nodes.values():
    if n['source'] == 'reference' and n['entity'] in EXPAND:
        gaps.append({'type': 'DANGLING_REFERENCE', 'entity': n['entity'], 'name': n['name']})

# ───────── TBox 实例数（可选）─────────
counts = {}
if not WITH_COUNTS and os.path.exists(OUT):
    counts = json.load(open(OUT, encoding='utf-8')).get('tboxInstanceCounts', {})  # 复用上次的统计
if WITH_COUNTS:
    for e in tbox['entities']:
        if not e.get('hasDb'):
            continue
        d = tool('solvent__model__describe_node', nodeName=e['id'])
        c = (d.get('statistics') or {}).get('instanceCount')
        if c is not None:
            counts[e['id']] = c

doc = {
    'format': 'solvent-instance-graph/1',
    'group_name': 'SOLVENT Insight · 业务模型实例（ABox）',
    'source': {'library': LIBRARY, 'crawledAt': time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'via': 'MCP 只读 Tools',
               'toolCalls': dict(calls), 'tboxFile': TBOX_FILE},
    'entities': [{'id': n['id'], 'name': n['name'], 'type': n['entity'], **{k: v for k, v in n.items() if k not in ('id', 'name', 'entity')}} for n in nodes.values()],
    'edges': edges,
    'diagrams': diagrams,
    'gaps': gaps,
    'tboxInstanceCounts': counts,
}
os.makedirs(os.path.dirname(OUT) or '.', exist_ok=True)
json.dump(doc, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(f'完成：{len(nodes)} 个实例，{len(edges)} 条边，{len(diagrams)} 张 WFM，缺口 {len(gaps)}，调用 {sum(calls.values())} 次，{time.time() - t0:.0f}s → {OUT}')
print('实例类型', Counter(n['entity'] for n in nodes.values()).most_common())
print('边类型', Counter(e['kind'] for e in edges))
print('缺口', Counter(g['type'] for g in gaps))
