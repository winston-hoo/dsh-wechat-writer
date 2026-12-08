# dsh-wechat-writer

DSH 左侧栏「公众号自动写手」插件。配置一次 AppID / AppSecret，并用 DSH 内置浏览器扫码登录公众号（推荐），之后自动完成：

1. 读公众号已发文章，避免人物和角度重复
2. 选题，给出一个反常识判断
3. 按「[BRAND]」文风写 1700 到 2300 字
4. 自动去 AI 味，命中硬规则就重写
5. 找官方剧照和封面，检查公众号排版
6. 把排版预览交给你审核，**你点头之后**才上传图片，调用 `draft/add` 建草稿

只建草稿，不群发。草稿进公众号草稿箱，发之前你自己看一眼。

`wechat_writer_draft` 带一道人工审核门禁：不传 `approved: true` 直接拒绝，只回预览地址。所以「排版好」不等于「进后台」，中间一定要有人看过预览。

## 安装

本插件按新版 DSH `bundle-client` 合同编写，左侧栏入口走：

- `sidebar.panellist` 注册入口图标
- `main` 注册主面板页面

在 profile 的 `package.json` 里加：

```json
"dependencies": {
  "dsh-wechat-writer": "link:/path/to/dsh-wechat-writer"
},
"dsh": {
  "profile": {
    "bundles": ["...", "dsh-wechat-writer"]
  }
}
```

然后重启 DeepSeek Harness。Node 侧变更需要重启，浏览器侧会随页面刷新加载。

## 第一次配置

左侧栏打开「公众号自动写手」：

1. 填 **AppID / AppSecret**（公众号后台 → 开发 → 基本配置），点「保存并开始自动化」。
2. 登录方式选 **浏览器扫码（推荐）**，点「① 打开浏览器扫码登录」→「② 完成扫码」。
   - 依赖 profile 里已启用 `dsh-ego-browser`。面板会提示是否可用。
   - 点「① 打开浏览器扫码登录」会调用 ego-browser 的弹窗路由，直接弹出一个独立 Chrome 窗口，不必在侧边栏找观察窗；窗口被关掉可点「只弹出独立窗口」重开。
   - 扫码登录后 Cookie 留在 Agent 浏览器 profile，插件配置里只存短时 token。
   - 读已发文章走浏览器上下文的页内 `fetch`，UA / IP / 指纹与真实浏览器一致。
3. 勾选「每天自动写一篇」，到点自动跑。

登录态过期后，面板会提示；点「重新扫码登录」两步即可。

**手动粘贴 Cookie** 仍可用（兼容旧流程）：粘贴后台完整 URL + Cookie。编号「1、」「2、」和非 Latin-1 字符会自动剥掉，避免 `Cannot convert argument to a ByteString`（历史报错根因就是粘贴文本里的中文顿号进入 Fetch Header）。

AppID / AppSecret 保存在本机 `~/.dsh/wechat-writer/config.json`。浏览器模式下 Cookie 不写入该文件，只随 Agent 浏览器 profile 落盘。

## 两种登录方式的风险对比

| 方式 | 主要风险 | 结论 |
| --- | --- | --- |
| 手动粘贴 Cookie | Cookie 明文长期落盘；复制易污染（本次 ByteString 报错）；Node fetch 的 UA / IP / 指纹与浏览器不一致，易触发公众号风控；过期需手工重贴 | 兜底 |
| 浏览器扫码 + 页内 fetch | 依赖 `dsh-ego-browser` 插件（供应链）；Cookie 仍在浏览器 profile 落盘；首次/过期需人在场扫码 | **推荐，综合风险更低** |

插件不会把 Cookie 写回日志或对话；ego 工具只回传接口响应正文。

## 工作区（交互把控）

配置界面保持原样。插件会在 DSH 左侧「工作区」里注册一个目录：

`~/.dsh/wechat-writer/workspace`，显示名「[BRAND]」。

- 插件注册一个 DSH 技能 `wechat-writer`，选题、写稿、排版、建草稿都在工作区会话里由 agent 驱动。
- 工具只做确定性动作：
  `wechat_writer_prepare`（读已发标题）→ `wechat_writer_save`（保存 agent 写好的正文）→ `wechat_writer_layout`（找图排版）→ `wechat_writer_draft`（建草稿，必须传 `approved: true`）。
- 排版完 agent 会把预览发给你并停下等你。你说「可以建草稿」，它才带着 `approved: true` 调 `wechat_writer_draft`；要改就先重存再重排。
- 选题和正文由 agent 自己完成，插件不再直接调模型，也不直接写会话日志。
- 你可以在会话里直接说「选第 2 个」「不要写太狠」，agent 按你的要求继续。
- 面板只负责配置、进度和预览；「开始写下一篇」会把任务交给工作区会话。

不再额外注册「写作工作区」面板，避免侧栏出现重复入口。

## 自动运行

- 面板上「开始写下一篇」：把任务交给工作区会话，agent 按 `wechat-writer` 技能执行。
- 勾选「每天自动写一篇」并设时间：DSH 开着时，到点向工作区会话投任务。
- 跑的过程会显示七个步骤和日志；可以随时停止。
- 跑完在面板上能预览正文，也能直接跳公众号草稿箱。
- 选题阶段插件会直接把候选列出来等你选，不再自己替你挑，也不会在后台重复生成。

## 从 0.8.6 到 0.8.7 修了什么

- 选题候选项为空时，不再把「候选（0 个）」写进会话日志，也不再重复跑一遍选题
- `wechat_writer_draft` 增加人工审核门禁（`approved` 参数 + `run.approvedDraft` 状态位），未审核直接拒绝
- 技能流程同步改成「排版 → 等你审核 → 建草稿」

## 依赖

- 图片裁切用本机 `python` + Pillow（已验证 3.12 + Pillow 12）。没有 Python 时会跳过裁切，直接用原图当封面。
- 公众号接口需要把本机公网 IP 加到公众号后台的 IP 白名单，否则建草稿会报 `40164`。

## 合同

- `package.json#name` = `cordis.patch.yml` insert id/name = client ModuleLoader id = `dsh-wechat-writer`
- 不声明任何 `@deepseek-ai/*` 依赖，DSH profile 已提供
- React 由平台提供，client bundle 不打包 React
