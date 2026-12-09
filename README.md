# 影响性分析

SOLVENT Insight 影响性分析原型。用 3D 图谱查看模型变更的传播范围、证据和路径，支持影响分析、依赖追溯和关联邻域。

## 本地启动

使用 Node.js 22 LTS（22.13 或更新的 22.x 版本）或 Node.js 24 LTS。3D 视图需要支持 WebGL 2 的浏览器。

在包含本 README 的 `vue-jointjs` 目录运行：

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

打开 [3D 影响性分析](http://127.0.0.1:5288/) 或 [旧版对比](http://127.0.0.1:5288/?legacy=1)。开发端口固定为 `5288`，端口被占用时启动会报错。首次安装依赖后，也可在上一级 `HelloWorld` 目录运行相同的 `npm run dev -- --host 127.0.0.1` 命令。

## 使用 3D 视图

默认加载 `public/data/` 中的 `BO_V1_1 · 本体模型（TBox）`，由浏览器完成分析。右上角可切换业务模型实例（ABox）或示例数据。

- 在顶部搜索实体并按 Enter，或点击图谱节点、影响力排行中的实体，开始分析。
- 在「受影响清单」中选择一个对象，查看它的传播链。可按「已证实」或「可达」筛选。
- 用鼠标拖拽旋转，滚轮缩放，按 `0` 适应窗口。可在侧栏切换布局和节点样式，按 `T` 切换演示与研读模式。

## 可选的模拟 API

要验证远程接口模式，保持前端运行，在另一个终端进入 `vue-jointjs` 后启动模拟服务：

```sh
npm run mock:impact
```

打开 [远程接口模式](http://127.0.0.1:5288/?provider=remote)。Vite 会将 `/api/impact` 转发到模拟服务的 `5289` 端口。如需改端口，启动前端和模拟服务时均设置相同的 `IMPACT_PORT`。

## 构建与检查

```sh
npm run build          # 构建静态文件到 dist/
npm run preview        # 预览构建产物
npm run lint           # 静态检查
npm run test:provider  # 对比本地与模拟 API 的分析结果
```
