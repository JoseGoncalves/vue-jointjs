"""临时脚本：生成 WFM 泳道看板的简化演示版式（只为看视觉效果）。

输入：数据集里已解析好的 diagrams（每张 WFM 的任务、泳道角色、执行顺序），不读原始 .WFM 文件。
版式规则（简化）：
  - 一个角色一条泳道，泳道顺序按该角色第一次出现的流程位置；
  - 任务的列 = 在执行顺序上的最长路径深度（拓扑层）；同列同泳道的任务按实际高度上下排开，泳道随之加高，保证任务框零交叠；
  - 自动补"开始/结束"事件；一个任务有多个后继时插入一个分支点。
    快照里的顺序流只有起点和终点，没有网关类型，所以分支点标为 sub="inferred"（前端不画排他 ×），
    整张版式标 auto=true，前端显示"自动版式"，避免读者把排版当成业务规则。
坐标单位与 WFM 的 constraints 相同（像素，左上为原点），前端再整体缩放。

用法：python3 scripts/export_wfm_layouts.py
输出：public/data/wfm_layouts.json，键为场景中的节点 id（如 "WFM:建立信用卡合约.WFM"）。
"""
import json
import os
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, '..', 'public', 'data')
COL_W, LANE_H, TASK_W, TASK_H, EVT, LABEL_W = 150, 70, 112, 44, 26, 90
STACK_GAP, LANE_PAD = 10, 13  # 同格任务间距、泳道上下留白


def layout(d):
    tasks = [t['name'] for t in d['tasks']]
    role_of = {t['name']: t.get('role') or '未指定角色' for t in d['tasks']}
    succ, pred = defaultdict(list), defaultdict(list)
    for f in d.get('flows', []):
        if f['from'] in role_of and f['to'] in role_of and f['to'] not in succ[f['from']]:
            succ[f['from']].append(f['to'])
            pred[f['to']].append(f['from'])
    # 拓扑层（忽略回边）
    depth, visiting = {}, set()

    def dep(n):
        if n in depth:
            return depth[n]
        if n in visiting:
            return 0
        visiting.add(n)
        depth[n] = 1 + max((dep(p) for p in pred[n]), default=0)
        visiting.discard(n)
        return depth[n]

    for t in tasks:
        dep(t)
    # 有多个后继的任务后面放网关，后继整体右移一列
    gw_after = [t for t in tasks if len(succ[t]) > 1]
    shift = {}
    for t in tasks:
        shift[t] = sum(1 for g in gw_after if depth[g] < depth[t])
    col = {t: depth[t] + shift[t] for t in tasks}

    lane_order = []
    for t in sorted(tasks, key=lambda t: col[t]):
        if role_of[t] not in lane_order:
            lane_order.append(role_of[t])
    for r in d.get('roles', []):
        if r not in lane_order:
            lane_order.append(r)
    lane_idx = {r: i for i, r in enumerate(lane_order)}

    vertices, vid = [], {}
    known = d.get('_taskIds', set())
    cells = defaultdict(list)  # (列, 泳道) → 顶点序号；y 在全部顶点就位后统一计算

    def add(name, kind, sub, c, lane, w, h):
        x = LABEL_W + (c - 0.5) * COL_W - w / 2
        v = {'id': len(vertices), 'name': name, 'kind': kind, 'sub': sub, 'lane': lane, 'x': x, 'y': 0, 'w': w, 'h': h}
        cells[(c, lane)].append(v['id'])
        # 关联业务任务的稳定 ID（场景节点 id），找不到时为 None，前端不靠名称猜
        if kind == 'task':
            tid = '任务:' + name
            v['taskId'] = tid if tid in known else None
        vertices.append(v)
        return len(vertices) - 1

    for t in sorted(tasks, key=lambda t: (col[t], lane_idx[role_of[t]])):
        vid[t] = add(t, 'task', None, col[t], lane_idx[role_of[t]], TASK_W, TASK_H)
    links = []
    for g in gw_after:
        gid = add('', 'gateway', 'inferred', col[g] + 1, lane_idx[role_of[g]], 30, 30)
        links.append({'from': vid[g], 'to': gid, 'kind': 'sequence'})
        for s in succ[g]:
            links.append({'from': gid, 'to': vid[s], 'kind': 'sequence'})
    for t in tasks:
        if len(succ[t]) == 1:
            s = succ[t][0]
            same = role_of[t] == role_of[s]
            links.append({'from': vid[t], 'to': vid[s], 'kind': 'sequence' if same else 'handoff'})
    starts = [t for t in tasks if not pred[t]] or tasks[:1]
    ends = [t for t in tasks if not succ[t]] or tasks[-1:]
    max_col = max(col.values(), default=1)
    for t in starts:
        e = add('开始', 'event', 'start', 0.25, lane_idx[role_of[t]], EVT, EVT)
        links.append({'from': e, 'to': vid[t], 'kind': 'sequence'})
    for t in ends:
        e = add('结束', 'event', 'end', max_col + 0.9, lane_idx[role_of[t]], EVT, EVT)
        links.append({'from': vid[t], 'to': e, 'kind': 'sequence'})

    # 泳道高度 = 该泳道里最高的一格（同格顶点按实际高度叠放）
    def stack_h(ids):
        return sum(vertices[i]['h'] for i in ids) + STACK_GAP * (len(ids) - 1)

    lane_h = [LANE_H] * len(lane_order)
    for (c, lane), ids in cells.items():
        lane_h[lane] = max(lane_h[lane], stack_h(ids) + 2 * LANE_PAD)
    lane_y = [sum(lane_h[:i]) for i in range(len(lane_order))]
    for (c, lane), ids in cells.items():
        y = lane_y[lane] + (lane_h[lane] - stack_h(ids)) / 2
        for i in ids:
            vertices[i]['y'] = y
            y += vertices[i]['h'] + STACK_GAP

    width = LABEL_W + (max_col + 1.4) * COL_W
    lanes = [{'name': r, 'x': 0, 'y': lane_y[i], 'w': width, 'h': lane_h[i]} for i, r in enumerate(lane_order)]
    return {'activity': d['activity'], 'pool': (d['tasks'][0].get('pool') if d['tasks'] else '') or '',
            'auto': True,
            'bounds': {'x': 0, 'y': 0, 'w': width, 'h': sum(lane_h)},
            'lanes': lanes, 'vertices': vertices, 'links': links}


def main():
    out = {}
    for f in ('solvent_instances.json', 'solvent_bo_v1_1_instances.json'):
        p = os.path.join(DATA, f)
        if not os.path.exists(p):
            continue
        raw = json.load(open(p, encoding='utf-8'))
        task_ids = {e['id'] for e in raw.get('entities', []) if e.get('type') == '任务'}
        for d in raw.get('diagrams', []):
            d['_taskIds'] = task_ids
            if d['id'] in out or not d.get('tasks'):
                continue
            out[d['id']] = layout(d)
            L = out[d['id']]
            print(f"{d['activity']}: {len(L['lanes'])} 泳道, {len(L['vertices'])} 节点, {len(L['links'])} 连线")
    dst = os.path.join(DATA, 'wfm_layouts.json')
    json.dump({'format': 'wfm-demo-layouts/1', 'layouts': out}, open(dst, 'w', encoding='utf-8'), ensure_ascii=False)
    print(f'共 {len(out)} 张 → {os.path.normpath(dst)}')
    # 自检：同一张图内任务矩形两两不相交
    bad = {}
    for k, L in out.items():
        ts = [v for v in L['vertices'] if v['kind'] == 'task']
        n = sum(1 for i, a in enumerate(ts) for b in ts[i + 1:]
                if a['x'] < b['x'] + b['w'] and b['x'] < a['x'] + a['w'] and a['y'] < b['y'] + b['h'] and b['y'] < a['y'] + a['h'])
        if n:
            bad[k] = n
    ids = [v.get('taskId') for L in out.values() for v in L['vertices'] if v['kind'] == 'task']
    print('任务矩形交叠：', bad or '无')
    print(f'任务关联到稳定 ID：{sum(1 for i in ids if i)}/{len(ids)}')


if __name__ == '__main__':
    main()
