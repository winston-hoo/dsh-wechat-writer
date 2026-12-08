# dsh-wechat-writer · plan

## 需求

不是手工工作台，而是自动化工作流：用户只配置一次 AppID / AppSecret，并用 dsh 内置浏览器扫码登录公众号；插件按「[BRAND]」现有流程自动写下一篇并建草稿。手动粘贴 Cookie 仅作兜底。

## 形态

- `bundle-client`
- Node half：`lib/index.js`，`/dsh-wechat-writer/*` 路由 + DSH 技能/工具注册 + 每日定时
- Client half：`lib/client.js`，左侧栏「公众号自动写手」（配置/进度/预览，UI 不变）；另在 DSH 左侧「工作区」注册 `~/.dsh/wechat-writer/workspace`（显示名「[BRAND]」），会话记录写在 `workspace/会话/`
- `lib/image_tool.py`：本机 Python/Pillow 裁封面、转 JPG

## 自动流水线

1. 同步已发文章：`login.mode=browser` 时经 `ctx.tools.execute` 调 ego 工具，在浏览器页内 `fetch('/cgi-bin/appmsgpublish')`；`paste` 模式走 Node fetch + Cookie
2. 选题由工作区会话里的 agent 完成，插件只提供已发标题；用户在会话里选候选并补充要求
3. 写稿由 agent 完成（文风 DNA 在技能里，1700–2300 字，4 章 + 总结表）
4. 去 AI 味由 agent 按技能规则自检
5. 找剧照与封面（360 图片搜索 + 可选的模型看图核验 + 豆瓣海报兜底）
6. 排版检查（行内样式、扁平结构、图片、表格）
7. 建草稿（封面永久素材 + 正文图 uploadimg + draft/add）

## 配置

`~/.dsh/wechat-writer/config.json`：

- `appId` / `appSecret`
- `login.mode`（`browser` 默认 / `paste`）、`login.url` / `login.token` / `login.cookie`（browser 模式不写入 Cookie）
- `schedule.enabled` / `schedule.time`
- `outputDir` / `author` / `model`

文章产物在 `~/.dsh/wechat-writer/articles/<剧名-人物-日期>/`：
`article.json`、`body.html`、`index.html`、`assets/`、`meta.json`。

## 验证

- `node --check lib/index.js`
- `node --check lib/client.js`
- `python lib/image_tool.py inspect <jpg>`
- 安装后重启 DSH，左侧栏出现「公众号自动写手」
- 配置 → 测试连接 → 手动跑一篇 → 公众号草稿箱出现草稿

## 不做

- 不群发，只建草稿
- 不生成 AI 图，只用搜索到的真实剧照和官方海报
