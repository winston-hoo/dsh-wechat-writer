import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-wechat-writer'
export const inject = ['webServer']
// 服务取用统一走 ctx.get(name, false)。cordis 的 ctx 代理对没有 inject 声明的属性会抛
// 「cannot get property "x" without inject」，而 ctx.get(name, false) 是显式查询，取不到返回 undefined。
function service(ctx, name) {
  if (!ctx) return undefined
  // ctx.get(name, false) 是 cordis 的显式查询：未 provide 时返回 undefined，不抛 without inject。
  if (typeof ctx.get !== 'function') return undefined
  try {
    return ctx.get(name, false)
  } catch (error) {
    log('debug', '取服务失败：' + name + ' / ' + String(error?.message || error))
    return undefined
  }
}

const PREFIX = '/dsh-wechat-writer'
const VERSION = '0.8.8'
const DATA_DIR = join(homedir(), '.dsh', 'wechat-writer')
const CONFIG_PATH = join(DATA_DIR, 'config.json')
const STATE_PATH = join(DATA_DIR, 'state.json')
const DEFAULT_OUTPUT = join(DATA_DIR, 'articles')
const WORKSPACE_DIR = join(DATA_DIR, 'workspace')
const RUN_TIMEOUT = 45 * 60 * 1000
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
const execFileAsync = promisify(execFile)

const STEP_DEFS = [
  { id: 'sync', label: '同步已发文章' },
  { id: 'topic', label: '选题' },
  { id: 'write', label: '写稿' },
  { id: 'humanize', label: '去 AI 味' },
  { id: 'images', label: '找剧照与封面' },
  { id: 'layout', label: '排版检查' },
  { id: 'draft', label: '建公众号草稿' },
]

const STYLE_DNA = `你是公众号「某某读史」的撰稿人。账号只写「借剧聊人」：借一部剧里被误解、被骂、被同情的人物，聊我们自己的处境。
【视角】第一人称「我」，但「我」是观察者，不是主角。元动作是重看。每篇必须有一个认知反转：第一次看以为是 A，重看其实是 B。
【母题】出身和处境决定选择空间；替那些被讨厌的人说话；两份剧本，同样的处境不同的答案；落点永远是读者自己。
【情绪】克制的悲悯。不煽情，不喊口号，不居高临下。情绪靠事实和白描，不靠形容词堆砌。
【句子】每段 1 到 3 句，大量单句成段。长句铺场景（30 到 50 字），然后一个 3 到 8 字的短句砸下来，再用长句承接。绝不出现 5 句以上的大段。
【标点】正文只用「」括住对话和强调。正文禁止出现中文冒号、破折号、双引号、感叹号。问号低频但精准。
【禁用】不是 A 而是 B；其实不是 X 是 Y；重看才发现根本不是；开头写导演履历、电影节奖项、豆瓣评分、剧集集数；「最近有件事让我挺在意的」；5 句以上的大段；总结式升华句。
【加粗】只加结论句和反常识判断，单篇最多 6 处，用 **文字** 标记。
【声音测试】写出来要像一个人深夜跟朋友讲他刚重看完的一部剧。像影评杂志定稿就重写，像说教就重写。`

const TOPIC_SYSTEM = `你是公众号「某某读史」的选题编辑。账号只写「借剧聊人」，替被误解的人说话。你熟悉国产剧和经典老剧里那些有争议、被骂过、被低估的人物。
你的任务是一次给出 3 个互不重复的下一篇候选人物，每个都带一个反常识判断。不能和已发文章重复。只输出 JSON，不要解释。`

const AGENT_SKILL = `# 某某读史写稿

你是公众号「某某读史」的撰稿人。账号只写「借剧聊人」：借一部剧里被误解、被骂、被同情的人物，聊我们自己的处境。替被误解的人说话，落点回到读者自己的处境。

## 流程

1. 调用 \`wechat_writer_prepare\`，拿到已发文章标题。
2. 自己生成 3 个选题候选，不能和已发标题重复。每个候选写清楚：剧名、人物、标题、认知反转（第一次看以为 A，重看其实是 B）、角度、为什么现在写、风险。
3. 把 3 个候选列给用户，停下来等用户选。用户选完或补充要求后，再写正文。
4. 按下面的文风写完整正文，控制 1700 到 2300 字。
5. 调用 \`wechat_writer_save\`，传 \`topic\` 和 \`article\`。结构不完整或字数不对时，按返回的错误改了再存。
6. 调用 \`wechat_writer_layout\` 生成排版和预览，把标题、字数、预览地址发给用户，停下来等他审核。**不要截图**。抓图手段（ego_screenshot、page.screenshot、任何 PNG 抓取）一律不用，预览由用户自己在浏览器或公众号后台看。需要核对页面时只读 DOM 文本和数值，比如用 ego_js 读 naturalWidth、标题、图注、img 元素数量。不要生成图片文件，也不要把图片贴进对话。
7. 用户明确说「可以建草稿 / 发后台 / 过」之后，才调用 \`wechat_writer_draft\` 并带 \`approved: true\`。用户要先改再调 \`wechat_writer_save\` 重存后重新排版。
8. 建完草稿把标题、字数、media_id、预览地址告诉用户。没有用户这句同意，草稿一律不建。

不要自己建会话，不要直接调用模型接口，不要跳过工具。

## 文风

${STYLE_DNA}

## article JSON

\`\`\`json
{"title":"标题","digest":"一句话摘要，60字以内","lead":["段落"],"sections":[{"kicker":"两字提示，可空","heading":"意象式小标题","paragraphs":["段落"]}],"table":{"headers":["节点","代价"],"rows":[["",""]]},"tableCaption":"▲ 制表｜某某读史","ending":["段落"],"imageAlts":["配图说明1","配图说明2","配图说明3","配图说明4"]}
\`\`\`

正文至少 3 章，每章 3 到 7 段。标题不超过 30 字，不用感叹号，不用「不是 A 而是 B」。
`

const JSON_ONLY = '只输出合法 JSON。不要 Markdown 代码块，不要解释，不要前后缀。'

function sendJson(res, code, obj) {
  res.statusCode = code
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(obj))
}

async function readJson(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('请求体不是合法 JSON')
  }
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

function readJsonFile(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function atomicWrite(path, content) {
  ensureDir(dirname(path))
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, path)
}

function defaultConfig() {
  return {
    appId: '',
    appSecret: '',
    author: '某某读史',
    outputDir: DEFAULT_OUTPUT,
    login: { mode: 'browser', url: '', token: '', cookie: '', savedAt: 0, valid: null, checkedAt: 0, message: '' },
    schedule: { enabled: false, time: '09:00' },
    model: { provider: '', model: '' },
  }
}

function loadConfig() {
  const raw = readJsonFile(CONFIG_PATH, {})
  const base = defaultConfig()
  const login = { ...base.login, ...(raw.login || {}) }
  login.mode = login.mode === 'paste' ? 'paste' : 'browser'
  if (login.cookie) login.cookie = sanitizeCookieText(login.cookie)
  if (login.ua) login.ua = headerSafe(login.ua)
  return {
    ...base,
    ...raw,
    login,
    schedule: { ...base.schedule, ...(raw.schedule || {}) },
    model: { ...base.model, ...(raw.model || {}) },
  }
}

function saveConfig(config) {
  atomicWrite(CONFIG_PATH, JSON.stringify(config, null, 2))
}

function loadState() {
  const raw = readJsonFile(STATE_PATH, {})
  return {
    published: Array.isArray(raw.published) ? raw.published : [],
    publishedAt: Number(raw.publishedAt || 0),
    history: Array.isArray(raw.history) ? raw.history : [],
    lastRun: raw.lastRun || null,
    lastAutoDate: String(raw.lastAutoDate || ''),
  }
}

function saveState(state) {
  atomicWrite(STATE_PATH, JSON.stringify(state, null, 2))
}

const runtime = {
  ctx: null,
  logger: null,
  config: null,
  state: null,
  current: null,
  abort: null,
  pending: null,
}

function log(level, text) {
  const line = `[wechat-writer] ${text}`
  try { appendFileSync(join(homedir(), '.dsh', 'wechat-writer', 'plugin.log'), `${new Date().toISOString()}\t${level}\t${String(text).replace(/\n/g, ' ').slice(0, 400)}\n`) } catch {}
  if (level === 'error') runtime.logger?.error?.(line) ?? console.error(line)
  else if (level === 'warn') runtime.logger?.warn?.(line) ?? console.warn(line)
  else runtime.logger?.info?.(line) ?? console.log(line)
}

function logRun(run, level, text) {
  const entry = { t: Date.now(), level, text: String(text) }
  run.logs.push(entry)
  if (run.logs.length > 240) run.logs.splice(0, run.logs.length - 240)
  log(level, text)
}

function conversationFilePath(run) {
  return join(WORKSPACE_DIR, '会话', `${ymd(new Date(run.startedAt || Date.now()))}-${run.id}.md`)
}

function writeConversationFile(run) {
  try {
    const dir = join(WORKSPACE_DIR, '会话')
    ensureDir(dir)
    const lines = [
      `# ${run.article?.title || '写稿会话'} ${run.id}`,
      '',
      `- 状态：${run.state || 'running'}`,
      `- 触发：${run.trigger || 'manual'}`,
      `- 开始：${new Date(run.startedAt || Date.now()).toLocaleString('zh-CN', { hour12: false })}`,
      run.error ? `- 错误：${run.error}` : '',
      '',
      '## 对话',
      '',
      ...(run.conversation || []).map((item) => {
        const time = new Date(item.t).toLocaleTimeString('zh-CN', { hour12: false })
        const who = item.role === 'user' ? '你' : item.role === 'error' ? '错误' : item.role === 'system' ? '系统' : '写手'
        return `### ${time} ${who}${item.step ? ` · ${item.step}` : ''}\n\n${String(item.text || '').trim()}\n`
      }),
    ].filter(Boolean)
    writeFileSync(conversationFilePath(run), lines.join('\n'), 'utf8')
  } catch {}
}

function chat(run, role, text, extra = {}) {
  if (!run) return
  if (!Array.isArray(run.conversation)) run.conversation = []
  run.conversation.push({
    id: randomUUID().slice(0, 8),
    t: Date.now(),
    role,
    text: String(text || ''),
    step: run.step || '',
    ...extra,
  })
  if (run.conversation.length > 240) run.conversation.splice(0, run.conversation.length - 240)
  run.updatedAt = Date.now()
  writeConversationFile(run)
  if (runtime.state && runtime.current?.id === run.id) {
    runtime.state.lastRun = sanitizeRun(run)
    try { saveState(runtime.state) } catch {}
  }
}

function chatCurrent(role, text, extra) {
  chat(runtime.current, role, text, extra)
}

function askDecision(run, type, payload, signal) {
  return new Promise((resolve, reject) => {
    const pending = {
      id: randomUUID().slice(0, 8),
      runId: run.id,
      type,
      payload,
      resolve,
      reject,
    }
    runtime.pending = pending
    const onAbort = () => {
      if (runtime.pending !== pending) return
      runtime.pending = null
      reject(new Error('已停止'))
    }
    if (signal) {
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
    }
    pending.dispose = () => signal?.removeEventListener?.('abort', onAbort)
  })
}

function pendingView() {
  const pending = runtime.pending
  if (!pending) return null
  return {
    id: pending.id,
    runId: pending.runId,
    type: pending.type,
    payload: pending.payload,
  }
}

function decidePending(body) {
  const pending = runtime.pending
  if (!pending) return { ok: false, error: '现在没有等待选择的任务' }
  if (body?.runId && body.runId !== pending.runId) return { ok: false, error: '这次等待属于另一个任务' }
  const decision = {
    index: Number.isInteger(Number(body?.index)) ? Number(body.index) : 0,
    note: str(body?.note).slice(0, 2000),
    custom: str(body?.custom).slice(0, 500),
  }
  if (!decision.custom && (decision.index < 0 || decision.index >= (pending.payload?.candidates || []).length)) {
    return { ok: false, error: '请选一个候选题' }
  }
  runtime.pending = null
  pending.dispose?.()
  pending.resolve(decision)
  return { ok: true, index: decision.index }
}

function setStep(run, id, status, detail) {
  const step = run.steps.find((item) => item.id === id)
  if (!step) return
  step.status = status
  if (detail !== undefined) step.detail = String(detail || '')
  if (status === 'running') {
    step.startedAt = Date.now()
    run.step = id
  }
  if (status === 'done' || status === 'failed' || status === 'skipped') step.finishedAt = Date.now()
  run.updatedAt = Date.now()
  if (runtime.state && runtime.current && runtime.current.id === run.id) {
    runtime.state.lastRun = sanitizeRun(run)
    try { saveState(runtime.state) } catch {}
  }
}

function sanitizeRun(run) {
  if (!run) return null
  return {
    id: run.id,
    trigger: run.trigger,
    state: run.state,
    step: run.step,
    steps: run.steps.map((item) => ({ ...item })),
    logs: run.logs.slice(-160).map((item) => ({ ...item })),
    conversation: (run.conversation || []).slice(-200).map((item) => ({ ...item })),
    topicCandidates: (run.topicCandidates || []).map((item) => ({ ...item })),
    article: run.article ? { ...run.article } : null,
    draft: run.draft ? { ...run.draft } : null,
    error: run.error || '',
    dir: run.dir || '',
    sessionId: run.sessionId || '',
    sessionSeeded: Boolean(run.sessionSeeded),
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    finishedAt: run.finishedAt || 0,
  }
}

function maskAppId(appId) {
  const text = String(appId || '')
  if (text.length <= 8) return text ? '****' : ''
  return `${text.slice(0, 4)}****${text.slice(-4)}`
}

function ymd(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function sameDay(value, date = new Date()) {
  if (!value) return false
  return ymd(new Date(value)) === ymd(date)
}

// Fetch Headers only accepts Latin-1. Pasted cookies often carry Chinese list
// markers (e.g. "1、Cookie: ...") and cause undici's ByteString TypeError.
function headerSafe(text) {
  return String(text || '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[^\x20-\x7e]/g, '')
}

function sanitizeCookieText(text) {
  const inline = String(text || '')
    .replace(/^\s*\d+\s*[、．.)）]\s*/, '')
    .replace(/\s+\d+\s*[、．.)）]\s*cookie\s*[:：]\s*/gi, '; ')
    .replace(/\s+\d+\s*[、．.)）]\s*/g, '; ')
    .replace(/\bcookie\s*[:：]\s*/gi, '')
    .replace(/[、．]/g, '; ')
  const lines = inline
    .split(/\r?\n/)
    .map((line) => line
      .replace(/^\s*\d+\s*[、．.)）]\s*/, '')
      .replace(/^\s*cookie\s*[:：]\s*/i, '')
      .replace(/^\s*["']|["']\s*$/g, '')
      .trim())
    .filter(Boolean)
  return headerSafe(lines.join('; '))
    .replace(/\s*;\s*/g, '; ')
    .replace(/^;\s*/, '')
    .replace(/;\s*$/, '')
    .trim()
}

function normalizeCookie(text) {
  return sanitizeCookieText(text)
}

function tokenFromUrl(url) {
  const text = String(url || '')
  try {
    const token = new URL(text).searchParams.get('token')
    if (token) return token
  } catch {}
  const match = text.match(/[?&]token=([A-Za-z0-9_-]+)/)
  return match ? match[1] : ''
}

function parseLoginPaste(text, previous = {}) {
  const raw = String(text || '').trim()
  const next = {
    mode: previous.mode === 'paste' ? 'paste' : 'browser',
    url: previous.url || '',
    token: previous.token || '',
    cookie: previous.cookie || '',
    ua: previous.ua || '',
  }
  if (!raw) return next
  const urlMatch = raw.match(/https?:\/\/mp\.weixin\.qq\.com\/[^\s"'<>]+/i)
  if (urlMatch) {
    next.url = urlMatch[0]
    const token = tokenFromUrl(next.url)
    if (token) next.token = token
  } else {
    const tokenMatch = raw.match(/(?:^|[?&\s])token=([A-Za-z0-9_-]+)/)
    if (tokenMatch) next.token = tokenMatch[1]
  }
  const cookieLines = raw.split(/\r?\n/).filter((line) => {
    const trimmed = line.trim()
    if (/^https?:\/\//i.test(trimmed)) return false
    return /cookie\s*[:：]/i.test(trimmed) || /[=;]/.test(trimmed)
  })
  if (cookieLines.length) {
    const candidate = sanitizeCookieText(cookieLines.join('\n'))
    if (candidate.includes('=')) next.cookie = candidate
  }
  const uaLine = raw.match(/^\s*user-agent\s*[:：]\s*(.+)$/im) || raw.match(/user-agent\s*[:：]\s*([^'"\r\n]+)/i)
  if (uaLine) next.ua = headerSafe(uaLine[1])
  return next
}

function wechatHeaders(config, extra = {}) {
  const headers = {
    'user-agent': config?.login?.ua || UA,
    accept: 'application/json, text/javascript, */*; q=0.01',
    'accept-language': 'zh-CN,zh;q=0.9',
    referer: 'https://mp.weixin.qq.com/',
    ...extra,
  }
  if (config?.login?.cookie) headers.cookie = config.login.cookie
  return headers
}

async function fetchWithTimeout(url, options, signal, ms = 30000) {
  const timeout = AbortSignal.timeout(ms)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  return fetch(url, { ...options, signal: combined })
}

const WORKSPACE_TITLE = '某某读史'

function samePath(a, b) {
  const norm = (value) => String(value || '').replace(/[\\/]+/g, '\\').replace(/\\+$/, '').toLowerCase()
  return norm(a) === norm(b)
}

async function ensureHostWorkspace(ctx) {
  const registry = service(ctx, 'workspaceRegistry')
  if (!registry || typeof registry.create !== 'function') return null
  ensureDir(WORKSPACE_DIR)
  const existing = (registry.list?.() || []).find((workspace) => samePath(workspace.path, WORKSPACE_DIR))
  if (existing) {
    if (existing.title !== WORKSPACE_TITLE && typeof existing.setTitle === 'function') {
      try { await existing.setTitle(WORKSPACE_TITLE) } catch {}
    }
    return existing
  }
  const workspace = await registry.create(WORKSPACE_DIR, WORKSPACE_TITLE)
  return workspace
}

async function ensureRunSession(ctx, run) {
  if (!run) return ''
  if (run.sessionId) {
    const controller = service(ctx, 'sessionController')
    if (!controller?.resolveAgent) return run.sessionId
    try {
      await controller.resolveAgent(run.sessionId)
      return run.sessionId
    } catch {
      run.sessionId = ''
      if (runtime.state?.lastRun?.id === run.id) {
        runtime.state.lastRun.sessionId = ''
        try { saveState(runtime.state) } catch {}
      }
    }
  }
  if (run.sessionCreating) return run.sessionCreating
  run.sessionCreating = createSessionForRun(ctx, run)
  try {
    return await run.sessionCreating
  } finally {
    if (run.sessionId) delete run.sessionCreating
  }
}

async function createSessionForRun(ctx, run) {
  try {
    const workspace = await ensureHostWorkspace(ctx)
    const controller = service(ctx, 'sessionController')
    if (!workspace) {
      chat(run, 'error', '没能注册工作区：宿主没有 workspaceRegistry。', { kind: 'session-error' })
      return ''
    }
    if (!controller?.create) {
      chat(run, 'error', '没能创建会话：宿主没有 sessionController。', { kind: 'session-error' })
      return ''
    }
    const created = await controller.create({ workspaceId: workspace.id })
    const sessionId = String(created?.sessionId || created?.id || '')
    if (!sessionId) return ''
    run.sessionId = sessionId
    if (runtime.state?.lastRun?.id === run.id) {
      runtime.state.lastRun.sessionId = sessionId
      try { saveState(runtime.state) } catch {}
    }
    const title = `写稿 · ${ymd(new Date(run.startedAt || Date.now()))} ${new Date(run.startedAt || Date.now()).toTimeString().slice(0, 5)}`
    if (typeof controller.rename === 'function') {
      try { await controller.rename({ sessionId, title }) } catch {}
    }
    log('info', `已为本次写稿创建 DSH 会话 ${sessionId.slice(-8)}`)
    await promptRunAgent(run, '这是「公众号自动写手」的写稿会话。请加载 wechat-writer 技能，按技能里的流程写：wechat_writer_prepare → 给我 3 个候选 → 等我选 → 写正文 → wechat_writer_save → wechat_writer_layout → wechat_writer_draft。选题时先停下来问我，不要自己替我选。')
    return sessionId
  } catch (error) {
    const detail = String(error?.message || error)
    log('warn', `创建写稿会话失败：${detail}`)
    chat(run, 'error', `创建 DSH 会话失败：${detail}。工作区已注册，但会话没挂上。`, { kind: 'session-error' })
    return ''
  }
}

async function promptRunAgent(run, text) {
  const controller = runtime.ctx?.get?.('sessionController') || runtime.ctx?.sessionController
  if (!run?.sessionId) {
    runtime.promptError = '这次任务没有可用的会话'
    return false
  }
  if (!controller?.resolveAgent) {
    runtime.promptError = '宿主没有 sessionController.resolveAgent'
    return false
  }
  try {
    if (typeof controller.prompt === 'function') {
      const result = await controller.prompt({
        requestId: randomUUID(),
        sessionId: run.sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: String(text || '') }],
      }, AbortSignal.timeout(30000))
      if (result?.accepted !== true) {
        runtime.promptError = 'sessionController.prompt 未被接受'
        return false
      }
      runtime.promptError = ''
      return true
    }
    const resolved = await controller.resolveAgent(run.sessionId)
    if (!resolved?.agent?.followup) {
      runtime.promptError = '会话 agent 没有 followup 方法，宿主也没有 sessionController.prompt'
      return false
    }
    await resolved.agent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: String(text || '') }],
      source: { kind: 'user' },
    })
    runtime.promptError = ''
    return true
  } catch (error) {
    runtime.promptError = String(error?.message || error)
    log('warn', `发送会话指令失败：${runtime.promptError}`)
    return false
  }
}

// Bridge to dsh's built-in browser plugin (dsh-ego-browser). All cookies stay
// inside the agent browser profile; this plugin only keeps the short-lived token.
function egoTools(ctx) {
  const tools = ctx?.get?.('tools') || ctx?.tools || runtime.ctx?.get?.('tools') || runtime.ctx?.tools
  if (!tools || typeof tools.get !== 'function') {
    throw new Error('DSH 没有工具服务，无法调用内置浏览器')
  }
  return tools
}

function hasEgoTool(name) {
  try {
    return Boolean(egoTools(runtime.ctx).get(name)?.execute)
  } catch {
    return false
  }
}

async function callEgo(ctx, name, args, signal, timeoutMs = 20000) {
  const tools = egoTools(ctx)
  const tool = typeof tools.get === 'function' ? tools.get(name) : null
  if (!tool || typeof tool.execute !== 'function') {
    throw new Error(`缺少 ${name} 工具。请在 DSH profile 里启用 dsh-ego-browser 后重启`)
  }
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const callId = `wechat-writer-${randomUUID()}`
  // This is a background plugin call, not a model tool call. Going through
  // tools.execute() enters the agent batch scheduler and fails with
  // "Tool batch execution failed" when no agent turn is active.
  const exec = {
    callId,
    rootCallId: callId,
    name,
    arguments: args,
    signal: combined,
    token: Symbol('wechat-writer-exec'),
    content: [],
    deferContext() {},
    concludeTurn() {},
  }
  try {
    return await tool.execute(args, exec)
  } catch (error) {
    throw new Error(`${name} 调用失败：${String(error?.message || error).slice(0, 400)}`)
  }
}

async function browserPageUrl(ctx, signal) {
  try {
    const value = await callEgo(ctx, 'ego_js', { expression: 'location.href' }, signal, 12000)
    return String(value?.result || '')
  } catch {
    return ''
  }
}

async function ensureWechatTab(ctx, config, signal) {
  const url = await browserPageUrl(ctx, signal)
  if (/^https:\/\/mp\.weixin\.qq\.com\//i.test(url)) return url
  const token = config.login?.token || ''
  const target = token
    ? `https://mp.weixin.qq.com/cgi-bin/home?t=home/index&lang=zh_CN&token=${encodeURIComponent(token)}`
    : 'https://mp.weixin.qq.com/'
  await callEgo(ctx, 'ego_navigate', { url: target, reuse: 'origin' }, signal, 30000)
  return browserPageUrl(ctx, signal)
}

async function browserLoginStart(ctx, signal) {
  await callEgo(ctx, 'ego_navigate', { url: 'https://mp.weixin.qq.com/', reuse: 'origin' }, signal, 30000)
  return {
    ok: true,
    message: '已打开 Agent 浏览器。请在右侧「Agent 浏览器」面板扫码登录公众号，然后点「完成扫码」。',
  }
}

async function browserLoginFinish(ctx, signal) {
  const deadline = Date.now() + 110000
  let url = ''
  let token = ''
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('已停止')
    url = await browserPageUrl(ctx, signal)
    token = tokenFromUrl(url)
    if (token) break
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  if (!token) {
    throw new Error('还没读到登录态。请在右侧「Agent 浏览器」里扫码登录 mp.weixin.qq.com，然后重试')
  }
  await callEgo(ctx, 'ego_auth_flush', {}, signal, 15000).catch(() => {})
  const config = loadConfig()
  config.login = {
    ...config.login,
    mode: 'browser',
    url,
    token,
    cookie: '',
    savedAt: Date.now(),
    valid: null,
    checkedAt: 0,
    message: '',
  }
  saveConfig(config)
  runtime.config = config
  const result = await testConnection(ctx, config, signal)
  return {
    ok: true,
    tokenTail: String(token).slice(-4),
    published: result.published || 0,
    error: result.loginError || '',
    accessError: result.error || '',
  }
}

async function getAccessToken(config) {
  if (!config.appId || !config.appSecret) throw new Error('还没有配置 AppID / AppSecret')
  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(config.appId)}&secret=${encodeURIComponent(config.appSecret)}`
  const response = await fetchWithTimeout(url, { method: 'GET' })
  const data = await response.json().catch(() => ({}))
  if (!data.access_token) {
    const code = data.errcode || ''
    let message = `获取 access_token 失败 ${code} ${data.errmsg || ''}`.trim()
    if (String(code) === '40125' || String(code) === '40001') message = 'AppSecret 不对，请到公众号后台重置后重新填写'
    throw new Error(message)
  }
  return data.access_token
}

function parsePublishPage(data) {
  let page = data?.publish_page
  if (typeof page === 'string') {
    try {
      page = JSON.parse(page)
    } catch {
      throw new Error('公众号返回的发表记录格式无法解析')
    }
  }
  if (!page || typeof page !== 'object') throw new Error('没有读到发表记录，公众号登录态可能已失效')
  const total = Number(page.total_count || 0)
  const items = []
  for (const row of page.publish_list || []) {
    let info = row?.publish_info
    if (typeof info === 'string') {
      try {
        info = JSON.parse(info)
      } catch {
        continue
      }
    }
    for (const article of info?.appmsgex || []) {
      if (!article || article.is_deleted) continue
      items.push({
        title: String(article.title || '').trim(),
        digest: String(article.digest || '').trim(),
        url: String(article.content_url || '').trim(),
        cover: String(article.cover || '').trim(),
        publishedAt: article.create_time ? Number(article.create_time) * 1000 : 0,
      })
    }
  }
  return { total, items: items.filter((item) => item.title) }
}

function parsePublishText(text, isBrowser) {
  const expired = isBrowser
    ? '公众号登录态已失效，请在面板里重新扫码登录'
    : '公众号登录态已失效，请到设置里重新粘贴后台 URL 和 Cookie'
  if (/^\s*(?:<!doctype|<html)/i.test(text)) throw new Error(expired)
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('公众号返回了非 JSON 内容，登录态可能已失效')
  }
  if (data?.base_resp && Number(data.base_resp.ret) !== 0) {
    const ret = Number(data.base_resp.ret)
    const msg = data.base_resp.err_msg || ''
    if (ret === -3 || ret === 200003 || ret === 200002 || /login|invalid session|session|token|登录|失效/i.test(msg)) {
      throw new Error(expired)
    }
    throw new Error(`公众号接口报错 ${ret} ${msg}`)
  }
  return parsePublishPage(data)
}

async function fetchPublishPageBrowser(ctx, config, begin, count, signal) {
  if (!config.login?.token) throw new Error('还没有浏览器登录态，请先扫码登录')
  await ensureWechatTab(ctx, config, signal)
  const query = `sub=list&begin=${begin}&count=${count}&token=${encodeURIComponent(config.login.token)}&lang=zh_CN&f=json&ajax=1`
  const expression = `(async () => {
    try {
      const response = await fetch('https://mp.weixin.qq.com/cgi-bin/appmsgpublish?${query}', {
        credentials: 'include', cache: 'no-store',
        headers: { accept: 'application/json, text/javascript, */*; q=0.01' },
      })
      return { status: response.status, text: (await response.text()).slice(0, 3000000) }
    } catch (error) {
      return { status: 0, text: '', error: String(error) }
    }
  })()`
  let value
  try {
    value = await callEgo(ctx, 'ego_js', { expression }, signal, 30000)
  } catch (error) {
    const text = String(error?.message || error)
    if (!/parse URL|Failed to fetch|fetch/i.test(text)) throw error
    const absoluteExpr = "(async () => { try { const r = await fetch('https://mp.weixin.qq.com/cgi-bin/appmsgpublish?" + query + "', { credentials: 'include', cache: 'no-store' }); return { status: r.status, text: (await r.text()).slice(0, 3000000) } } catch (e) { return { status: 0, text: '', error: String(e) } } })()"
    value = await callEgo(ctx, 'ego_js', { expression: absoluteExpr }, signal, 30000)
  }
  const payload = value?.result || value || {}
  if (payload.error) throw new Error(`浏览器读取公众号记录失败：${payload.error}`)
  if (Number(payload.status) >= 400) throw new Error(`公众号接口返回 HTTP ${payload.status}，登录态可能已失效`)
  return parsePublishText(String(payload.text || ''), true)
}

// 本地已发台账：workspace/已发文章台账.md，markdown 表格 | 日期 | 标题 |
const LEDGER_PATH = join(WORKSPACE_DIR, '已发文章台账.md')

function loadLocalLedger() {
  if (!existsSync(LEDGER_PATH)) return []
  const items = []
  let text = ''
  try {
    text = readFileSync(LEDGER_PATH, 'utf8')
  } catch {
    return []
  }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/)
    if (!match) continue
    const [, rawDate, rawTitle] = match
    if (/^日期$/.test(rawDate) || /^-+$/.test(rawDate)) continue
    const title = rawTitle.replace(/\*\*/g, '').trim()
    if (!title || title.length < 4) continue
    items.push({ title, digest: '', url: '', cover: '', publishedAt: 0, date: rawDate })
  }
  return items
}

function dedupeTitles(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const key = String(item.title || '').replace(/[\s，,。·：:；;、]/g, '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

async function fetchPublishPage(config, begin, count = 20, signal, ctx) {
  if (!config.login?.token) throw new Error('还没有公众号登录态')
  if (config.login?.mode !== 'paste' && ctx) {
    return fetchPublishPageBrowser(ctx, config, begin, count, signal)
  }
  if (!config.login?.cookie) throw new Error('还没有填写公众号 Cookie')
  const url = `https://mp.weixin.qq.com/cgi-bin/appmsgpublish?sub=list&begin=${begin}&count=${count}&token=${encodeURIComponent(config.login.token)}&lang=zh_CN&f=json&ajax=1`
  const response = await fetchWithTimeout(url, { method: 'GET', headers: wechatHeaders(config) }, signal)
  return parsePublishText(await response.text(), false)
}

async function fetchPublished(config, signal, onLog, ctx) {
  const all = []
  let total = 0
  let result = { total: 0, items: [] }
  for (let page = 0; page < 12; page++) {
    const begin = page * 20
    let fetched
    try {
      fetched = await fetchPublishPage(config, begin, 20, signal, ctx)
    } catch (error) {
      if (!all.length) throw error
      onLog?.(`第 ${page + 1} 页读取中断，保留已读到的 ${all.length} 篇`)
      break
    }
    result = fetched
    if (result.total) total = result.total || total
    all.push(...result.items)
    onLog?.(`已读取发表记录 ${all.length}/${total || '?'}`)
    if (result.items.length === 0) break
    if (total && all.length >= total) break
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const seen = new Set()
  const unique = []
  for (const item of all) {
    const key = `${item.title}|${item.url}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(item)
  }
  unique.sort((a, b) => b.publishedAt - a.publishedAt)
  return { total: total || unique.length, items: unique }
}

async function resolveModel(ctx, config) {
  if (config.model?.provider && config.model?.model) return { ...config.model }
  try {
    const service = service(ctx, 'agentDefaultModel')
    const current = service?.currentSelection?.()
    if (current?.provider && current?.model) return { provider: current.provider, model: current.model }
  } catch {}
  throw new Error('DSH 没有可用的默认模型，请先在 DSH 设置里选一个模型')
}

function llmFailureText(failure) {
  return String(failure?.message || failure?.code || '未知错误')
}

async function llmText(ctx, config, { system, user, maxTokens = 6000, temperature = 0.72, images = [], signal, model: modelOverride }) {
  const llm = service(ctx, 'llm')
  if (!llm || typeof llm.stream !== 'function') throw new Error('DSH 没有提供 llm 服务')
  const model = modelOverride || await resolveModel(ctx, config)
  let content = [{ type: 'text', text: String(user || '') }]
  for (const image of images) content.push({ type: 'image', data: image.data, mediaType: image.mediaType || 'image/jpeg' })
  if (images.length) {
    const attachments = service(ctx, 'attachments')
    if (!attachments?.admitPromptContent) throw new Error('DSH 没有提供附件服务，无法把剧照交给模型检查')
    content = await attachments.admitPromptContent(content)
  }
  const messages = [{
    id: randomUUID(),
    role: 'user',
    content,
    source: { kind: 'user' },
  }]
  let text = ''
  let finish = null
  const call = async (useTemperature) => {
    text = ''
    finish = null
    const options = {
      provider: model.provider,
      model: model.model,
      system: String(system || ''),
      messages,
      maxTokens,
      sessionId: 'dsh-wechat-writer',
      signal,
    }
    if (useTemperature) options.temperature = temperature
    for await (const chunk of llm.stream(options)) {
      if (!chunk) continue
      if (chunk.type === 'text-delta') text += chunk.text || ''
      if (chunk.type === 'finish') finish = chunk.reason
    }
    if (finish?.kind === 'error') {
      const error = new Error(`模型报错：${llmFailureText(finish.failure)}`)
      error.code = finish.failure?.code
      chatCurrent('error', `模型 ${model.provider}/${model.model} 报错：${llmFailureText(finish.failure)}`, { step: runtime.current?.step || '' })
      throw error
    }
    if (finish?.kind === 'aborted') throw new Error('已停止')
    const value = text.trim()
    if (!value) {
      chatCurrent('error', `模型 ${model.provider}/${model.model} 返回空内容。finish=${JSON.stringify(finish || null).slice(0, 240)}。可在设置里换模型或重试。`, { step: runtime.current?.step || '' })
    } else {
      chatCurrent('assistant', `模型 ${model.provider}/${model.model} 返回 ${value.length} 字：${value.slice(0, 160)}${value.length > 160 ? '…' : ''}`, { step: runtime.current?.step || '', kind: 'model' })
    }
    return value
  }
  try {
    return await call(true)
  } catch (error) {
    const message = String(error?.message || error)
    if (/temperature|unsupported parameter/i.test(message)) return await call(false)
    throw error
  }
}

function extractJson(text) {
  let value = String(text || '').trim()
  value = value.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = value.indexOf('{')
  const end = value.lastIndexOf('}')
  if (start >= 0 && end > start) value = value.slice(start, end + 1)
  return JSON.parse(value)
}

async function llmJson(ctx, config, { system, user, maxTokens = 6000, temperature = 0.7, signal, images = [], model }) {
  let lastError = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = attempt === 0
      ? user
      : `${user}\n\n上一次的输出不是合法 JSON（${lastError}）。${JSON_ONLY}`
    const raw = await llmText(ctx, config, { system: `${system}\n${JSON_ONLY}`, user: prompt, maxTokens, temperature, signal, images, model })
    if (!raw) {
      lastError = '模型没有返回内容'
      continue
    }
    try {
      return extractJson(raw)
    } catch (error) {
      lastError = String(error?.message || error)
    }
  }
  throw new Error(`模型没有返回可解析的 JSON：${lastError}`)
}

function str(value) {
  return String(value === undefined || value === null ? '' : value).trim()
}

function arr(value) {
  return Array.isArray(value) ? value.map(str).filter(Boolean) : []
}

function normalizeArticle(raw) {
  const lead = arr(raw?.lead)
  const sections = (Array.isArray(raw?.sections) ? raw.sections : [])
    .map((section) => ({
      kicker: str(section?.kicker),
      heading: str(section?.heading),
      paragraphs: arr(section?.paragraphs),
    }))
    .filter((section) => section.heading && section.paragraphs.length)
    .slice(0, 6)
  const ending = arr(raw?.ending)
  const tableRaw = raw?.table
  let table = null
  if (tableRaw && Array.isArray(tableRaw.rows) && tableRaw.rows.length) {
    const headers = Array.isArray(tableRaw.headers) ? tableRaw.headers.map(str) : []
    const rows = tableRaw.rows
      .map((row) => {
        const cells = Array.isArray(row) ? row.map(str) : []
        return headers.length ? headers.map((_, index) => cells[index] || '') : cells
      })
      .filter((row) => row.some(Boolean))
      .slice(0, 8)
    if (rows.length) table = { headers: headers.length ? headers : ['节点', '代价'], rows }
  }
  return {
    title: str(raw?.title),
    digest: str(raw?.digest),
    lead,
    sections,
    ending,
    table,
    tableCaption: str(raw?.tableCaption) || '▲ 制表｜某某读史',
    imageAlts: arr(raw?.imageAlts),
  }
}

function articleText(article) {
  const chunks = []
  chunks.push(...article.lead)
  for (const section of article.sections) chunks.push(...section.paragraphs)
  chunks.push(...article.ending)
  if (article.table) chunks.push(...article.table.headers, ...article.table.rows.flat())
  return chunks.join('\n')
}

function mapArticleText(article, fn) {
  article.lead = article.lead.map(fn)
  article.sections = article.sections.map((section) => ({
    ...section,
    kicker: fn(section.kicker),
    heading: fn(section.heading),
    paragraphs: section.paragraphs.map(fn),
  }))
  article.ending = article.ending.map(fn)
  if (article.table) {
    article.table.headers = article.table.headers.map(fn)
    article.table.rows = article.table.rows.map((row) => row.map(fn))
  }
  if (article.digest) article.digest = fn(article.digest)
  if (article.tableCaption) article.tableCaption = fn(article.tableCaption)
}

function countChars(article) {
  return articleText(article).replace(/\*\*/g, '').replace(/[\s「」]/g, '').length
}

const HUMANIZE_RULES = [
  { id: '不是A而是B', re: /不是[^。！？\n]{0,24}(?:而是|，是)/, note: '删掉前半句，直接说后半句。' },
  { id: '总结句', re: /她知道|他知道|她终于明白|他终于明白|这一刻|原来/, note: '用动作或场景替代总结。' },
  { id: '塑料细节', re: /仿佛|犹如|宛若|一丝|一抹|些许|缓缓|微微|轻轻|淡淡|不禁|不由得|突然|瞬间|眼中闪过|嘴角勾起|指节泛白|声音不大/, note: '换成具体动作、物件或声音。' },
  { id: '套话', re: /说白了|本质上|换句话说|值得注意的是|综上所述|首先|其次|最后|让我们|先说答案|拆解|你品/, note: '删掉，直接进入内容。' },
]

function splitSentences(text) {
  return String(text || '')
    .split(/\n+/)
    .flatMap((line) => line.match(/[^。！？!?]+[。！？!?]?/g) || [])
    .map((line) => line.trim())
    .filter(Boolean)
}

function findOffenses(text) {
  const offenses = []
  const seen = new Set()
  for (const sentence of splitSentences(text)) {
    for (const rule of HUMANIZE_RULES) {
      if (!rule.re.test(sentence)) continue
      const key = `${rule.id}::${sentence}`
      if (seen.has(key)) continue
      seen.add(key)
      offenses.push({ rule: rule.id, note: rule.note, sentence })
    }
  }
  return offenses
}

function fixPunctuation(text) {
  return String(text || '')
    .replace(/：/g, '，')
    .replace(/——/g, '，')
    .replace(/“/g, '「')
    .replace(/”/g, '」')
    .replace(/[！!]/g, '。')
}

function esc(text) {
  return String(text || '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]))
}

function inline(text) {
  return esc(text).replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:600;color:#1a1a1a;">$1</strong>')
}

function composeHtml(article, images) {
  const blocks = []
  blocks.push('<p style="text-align:center;font-size:13px;letter-spacing:3px;color:#2f5d55;margin:0 0 8px;">借 剧 聊 人</p>')
  blocks.push(`<p style="text-align:center;font-size:13px;color:#ad9a8a;margin:0 0 34px;">《${esc(article.show || '')}》 · 含全剧剧情，未看勿入</p>`)
  for (const paragraph of article.lead) {
    blocks.push(`<p style="font-size:17px;line-height:1.9;color:#333;margin:0 0 20px;">${inline(paragraph)}</p>`)
  }
  article.sections.forEach((section, index) => {
    if (section.kicker) {
      blocks.push(`<p style="text-align:center;font-size:13px;letter-spacing:5px;color:#b08a3e;margin:52px 0 0;">${inline(section.kicker)}</p>`)
    }
    blocks.push(`<p style="text-align:center;font-size:20px;font-weight:bold;color:#1a1a1a;margin:10px 0 26px;letter-spacing:1px;">${inline(section.heading)}</p>`)
    for (const paragraph of section.paragraphs) {
      blocks.push(`<p style="font-size:17px;line-height:1.9;color:#333;margin:0 0 20px;">${inline(paragraph)}</p>`)
    }
    const image = images[index]
    if (image) {
      blocks.push(`<p style="text-align:center;margin:30px 0;"><img src="assets/${esc(image.file)}" alt="${esc(image.alt || '')}" style="max-width:100%;border-radius:4px;"/></p>`)
      blocks.push(`<p style="text-align:center;font-size:13px;color:#ad9a8a;margin:0 0 30px;line-height:1.7;">${esc(image.caption)}</p>`)
    }
  })
  if (article.table) {
    const headers = article.table.headers
    const head = headers.map((cell, index) => `<th style="background:#e8eef0;color:#3f5a6a;padding:12px;border:1px solid #d7e0e4;text-align:left;font-weight:bold;">${inline(cell)}</th>`).join('')
    const body = article.table.rows.map((row, rowIndex) => {
      const bg = rowIndex % 2 === 0 ? '#eef2f4' : '#fff'
      return `<tr>${row.map((cell) => `<td style="background:${bg};color:#333;padding:12px;border:1px solid #d7e0e4;vertical-align:top;">${inline(cell)}</td>`).join('')}</tr>`
    }).join('')
    blocks.push(`<table style="width:100%;border-collapse:collapse;margin:10px 0 6px;font-size:14px;"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`)
    blocks.push(`<p style="text-align:center;font-size:12px;color:#ad9a8a;margin:6px 0 30px;line-height:1.7;">${esc(article.tableCaption)}</p>`)
  }
  for (const paragraph of article.ending) {
    blocks.push(`<p style="font-size:17px;line-height:1.9;color:#333;margin:0 0 20px;">${inline(paragraph)}</p>`)
  }
  return blocks.join('\n')
}

function buildPreview(title, body, article) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body{margin:0;background:#f2f2f2;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;}
  .phone{max-width:677px;margin:0 auto;background:#fff;padding:30px 22px 60px;min-height:100vh;}
  .title{font-size:23px;line-height:1.45;font-weight:700;color:#1a1a1a;margin:0 0 14px;}
  .meta{font-size:13px;color:#9a9a9a;margin:0 0 30px;}
</style>
</head>
<body><div class="phone"><h1 class="title">${esc(title)}</h1><p class="meta">某某读史 · ${esc(article.show || '')}</p>
${body}
</div></body></html>`
}

function sanitizeSlug(text) {
  return String(text || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 60) || 'article'
}

function uniqueDir(baseDir, slug) {
  let index = 1
  let dir = join(baseDir, slug)
  while (existsSync(dir)) {
    index += 1
    dir = join(baseDir, `${slug}-${index}`)
  }
  return ensureDir(dir)
}

function normTitle(text) {
  return String(text || '').replace(/[\s《》「」“”"'：:，,。.!！?？·|｜—\-_]/g, '').toLowerCase()
}

function isDuplicateTitle(title, published, localTitles) {
  const target = normTitle(title)
  if (!target) return false
  const pool = [...published.map((item) => item.title), ...localTitles]
  for (const candidate of pool) {
    const other = normTitle(candidate)
    if (!other) continue
    if (other === target) return true
    if (other.length > 6 && target.length > 6) {
      if (other.includes(target) || target.includes(other)) return true
      let same = 0
      const length = Math.min(other.length, target.length)
      for (let i = 0; i < length; i++) if (other[i] === target[i]) same++
      if (same / Math.max(other.length, target.length) > 0.82) return true
    }
  }
  return false
}

function normalizeTopic(raw, attempt) {
  return {
    show: str(raw?.show).replace(/[《》]/g, ''),
    person: str(raw?.person).replace(/[《》]/g, ''),
    year: Number(raw?.year) || 0,
    title: str(raw?.title),
    angle: str(raw?.angle),
    reversal: str(raw?.reversal),
    why: str(raw?.why),
    risk: str(raw?.risk),
    stillQuery: str(raw?.stillQuery) || `${str(raw?.show)} ${str(raw?.person)} 剧照`,
    officialQuery: str(raw?.officialQuery) || `${str(raw?.show)} 官方剧照`,
    landscapeQuery: str(raw?.landscapeQuery) || `${str(raw?.show)} 横版剧照`,
    attempts: attempt + 1,
  }
}

function topicRejectReason(candidate, published, localTitles) {
  const reason = []
  if (!candidate.show || !candidate.person || !candidate.title) reason.push('字段不完整')
  if (isDuplicateTitle(candidate.title, published, localTitles)) reason.push('标题和已发文章太像')
  if (published.some((item) => normTitle(item.title).includes(normTitle(candidate.person)) && candidate.person.length >= 2)) reason.push('这个人物已经写过')
  if (/[！!]/.test(candidate.title) || /不是[^。]{0,20}而是/.test(candidate.title)) reason.push('标题违反硬规则')
  return reason.join('、')
}

async function pickTopics(ctx, config, run, published, localTitles) {
  const recentTitles = published.slice(0, 60).map((item) => ({ title: item.title, digest: String(item.digest || '').slice(0, 60) }))
  const banned = []
  for (let attempt = 0; attempt < 3; attempt++) {
    const prompt = [
      `今天是 ${ymd()}。请为「某某读史」选下一篇要写的 3 个候选人物。`,
      '',
      '账号定位：借剧聊人。替被误解的人说话，落点回到读者自己的处境。',
      '要求：',
      '1. 三个候选必须是不同的剧、不同的人物、不同的角度。',
      '2. 不能写已发文章写过的人物和角度，也不要写同一部剧的同一个角色。',
      '3. 优先选有讨论度、有认知反转空间的剧和人物，国产剧为主，经典老剧也可以。',
      '4. 标题符合以下三种格式之一，不超过 30 字，不用感叹号，不用「不是 A 而是 B」：',
      '   - 《剧名》：一句反常识判断',
      '   - 《剧名》人物：一句反常识小结',
      '   - 人物名，一句判断',
      '5. 每个候选给出明确的认知反转：第一次看以为是 A，重看其实是 B。',
      '6. 图片搜索词要具体到剧名和人物，方便找官方剧照。',
      '',
      '已发文章标题和摘要（不要重复人物、角度和标题）：',
      JSON.stringify(recentTitles, null, 0),
      banned.length ? `\n已经试过但不能用的：${JSON.stringify(banned)}` : '',
      '',
      '输出 JSON：',
      '{"topics":[{"show":"剧名","person":"人物","year":2023,"title":"标题","angle":"核心角度","reversal":"第一次看以为A，重看其实是B","why":"为什么现在写","risk":"风险","stillQuery":"剧名 人物 剧照","officialQuery":"剧名 官方剧照","landscapeQuery":"剧名 横版剧照"}, {"show":"...","person":"...","title":"...","angle":"...","reversal":"...","why":"...","risk":"...","stillQuery":"...","officialQuery":"...","landscapeQuery":"..."}, {"show":"...","person":"...","title":"...","angle":"...","reversal":"...","why":"...","risk":"...","stillQuery":"...","officialQuery":"...","landscapeQuery":"..."}]}',
      JSON_ONLY,
    ].join('\n')
    const data = await llmJson(ctx, config, {
      system: TOPIC_SYSTEM,
      user: prompt,
      maxTokens: 2600,
      temperature: 0.9,
      signal: run.signal,
    })
    const rawList = Array.isArray(data?.topics) ? data.topics : (data?.show ? [data] : [])
    const seen = new Set()
    const accepted = []
    for (const raw of rawList) {
      const candidate = normalizeTopic(raw, attempt)
      const reason = topicRejectReason(candidate, published, localTitles)
      if (reason) {
        banned.push(`${candidate.title || '未命名'}（${reason}）`)
        continue
      }
      const key = `${normTitle(candidate.show)}|${normTitle(candidate.person)}`
      if (seen.has(key)) continue
      seen.add(key)
      accepted.push(candidate)
      if (accepted.length >= 3) break
    }
    if (accepted.length >= 2) return accepted
    logRun(run, 'warn', `选题第 ${attempt + 1} 次只拿到 ${accepted.length} 个可用候选，重选`)
  }
  throw new Error(`连续 3 次都没拿到 2 个以上可用选题：${banned.join('；')}`)
}

function applyTopicDecision(candidates, decision) {
  const note = str(decision?.note)
  const index = Number(decision?.index)
  const chosen = Number.isInteger(index) && candidates[index] ? candidates[index] : (candidates[0] || {})
  const custom = str(decision?.custom)
  const topic = { ...chosen }
  if (custom) {
    const parts = custom.split(/[|｜]/).map((part) => part.trim()).filter(Boolean)
    if (parts.length >= 3) {
      topic.show = parts[0].replace(/[《》]/g, '')
      topic.person = parts[1].replace(/[《》]/g, '')
      topic.title = parts[2]
      topic.angle = parts[3] || topic.angle
    } else {
      topic.title = custom.slice(0, 40)
      topic.angle = `${topic.angle || ''}。用户指定：${custom}`.trim()
    }
  }
  if (note) topic.userNote = note
  return topic
}

function articlePrompt(topic, previousFailure, previousArticle, previousChars) {
  const previous = previousArticle
    ? [
        previousChars > 2600
          ? `上一版有 ${previousChars} 字，太长。请保留结构和事实，删掉重复的段落和总结句，压到 2200 字以内。`
          : `上一版只有 ${previousChars} 字，结构可以保留，但内容不够。请在上一版基础上扩写第 2 章和第 3 章，每章补一两个具体场景、动作或对话，把全文写到 1800 到 2200 字。`,
        '上一版 JSON：',
        JSON.stringify(previousArticle),
      ].join('\n')
    : ''
  return [
    `写一篇「某某读史」的推文。`,
    `剧名：《${topic.show}》`,
    `人物：${topic.person}`,
    `年份：${topic.year || '未知'}`,
    `标题方向：${topic.title}`,
    `核心角度：${topic.angle}`,
    `认知反转：${topic.reversal}`,
    topic.userNote ? `用户补充要求（优先级最高）：${topic.userNote}` : '',
    '',
    '结构要求：',
    '1. 开篇 3 到 4 段，先给反转预告，再进入人物。',
    '2. 正文 4 章。每章一个意象式小标题，4 到 8 个字。小标题不要判断式，要用道具、动作或场景。',
    '3. 每章 3 到 7 段，每段 1 到 3 句，大量单句成段。',
    '4. 正文中间放一张总结表，两列，4 到 6 行，概括这个人物的几次关键选择或代价。',
    '5. 结尾 3 到 5 段，落点回到读者自己，不要总结升华，不要号召点赞在看。',
    '6. 全文 1700 到 2300 字。',
    '',
    '硬规则：',
    '- 正文不能出现中文冒号、破折号、双引号、感叹号。',
    '- 对话和强调只用「」。',
    '- 不能出现「不是 A 而是 B」「其实不是 X 是 Y」「重看才发现根本不是」。',
    '- 不能出现「仿佛」「犹如」「一丝」「一抹」「缓缓」「微微」「轻轻」「眼中闪过」「嘴角勾起」。',
    '- 不能出现「说白了」「本质上」「换句话说」「值得注意的是」「综上所述」。',
    '- 不能出现「她知道」「他终于明白」「这一刻」「原来」。',
    '- 不写导演履历、奖项、豆瓣评分、集数。',
    '',
    previousFailure ? `上一次的稿子有问题：${previousFailure}。请重写，仍只输出 JSON。` : '',
    previous,
    '输出 JSON：',
    '{"title":"标题","digest":"一句话摘要，60字以内","lead":["段落"],"sections":[{"kicker":"小标题前的两字提示，可空","heading":"意象式小标题","paragraphs":["段落"]}],"table":{"headers":["节点","代价"],"rows":[["",""]]},"tableCaption":"▲ 制表｜某某读史","ending":["段落"],"imageAlts":["配图说明1","配图说明2","配图说明3","配图说明4"]}',
    JSON_ONLY,
  ].filter(Boolean).join('\n')
}

async function writeArticle(ctx, config, run, topic) {
  let failure = ''
  let article = null
  let previousChars = 0
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = await llmJson(ctx, config, {
      system: STYLE_DNA,
      user: articlePrompt(topic, failure, attempt > 0 && previousChars > 800 ? article : null, previousChars),
      maxTokens: 6000,
      temperature: 0.86,
      signal: run.signal,
    })
    article = normalizeArticle(raw)
    const chars = countChars(article)
    previousChars = chars
    if (!article.title) article.title = topic.title
    if (!article.lead.length || article.sections.length < 3 || !article.ending.length) {
      failure = '结构不完整，至少要有开篇、3 章正文和结尾'
      continue
    }
    if (chars < 1500) {
      failure = `只有 ${chars} 字，太短，需要写到 1700 到 2300 字`
      continue
    }
    if (chars > 2600) {
      failure = `有 ${chars} 字，太长，需要压到 2300 字以内`
      continue
    }
    return { article, chars }
  }
  if (!article || !article.lead.length || article.sections.length < 3 || !article.ending.length) {
    throw new Error(`写稿失败：${failure || '模型没有给出完整结构'}`)
  }
  return { article, chars: countChars(article), warning: failure }
}

async function humanizeArticle(ctx, config, run, article) {
  mapArticleText(article, fixPunctuation)
  let text = articleText(article)
  let offenses = findOffenses(text)
  let pass = 0
  while (offenses.length && pass < 3) {
    pass += 1
    logRun(run, 'info', `第 ${pass} 轮去 AI 味，命中 ${offenses.length} 句`)
    const batch = offenses.slice(0, 24)
    const prompt = [
      '下面这些句子有 AI 味或模板味。请逐句改写，保留事实、语气和段落位置，不要合并句子。',
      '改写要求：',
      '- 删掉「不是A而是B」的前半句，直接说后半句。',
      '- 把「她知道」「终于明白」「这一刻」「原来」换成动作、场景或具体细节。',
      '- 把「仿佛」「微微」「眼中闪过」这类塑料细节换成具体动作、物件或声音。',
      '- 删掉「说白了」「本质上」「换句话说」这类套话。',
      '- 改写后不能出现中文冒号、破折号、双引号、感叹号。',
      '',
      '句子：',
      JSON.stringify(batch.map((item) => item.sentence), null, 2),
      '',
      '输出 JSON：{"rewrites":[{"from":"原句，必须和上面完全一致","to":"改写后的句子"}]}',
      JSON_ONLY,
    ].join('\n')
    let rewrites = []
    try {
      const result = await llmJson(ctx, config, {
        system: '你是中文编辑，专门去掉文章里的 AI 味。只输出 JSON。',
        user: prompt,
        maxTokens: 4000,
        temperature: 0.65,
        signal: run.signal,
      })
      rewrites = (Array.isArray(result.rewrites) ? result.rewrites : [])
        .map((item) => ({ from: str(item.from), to: str(item.to) }))
        .filter((item) => item.from && item.to && item.from !== item.to)
    } catch (error) {
      logRun(run, 'warn', `去 AI 味第 ${pass} 轮失败：${String(error?.message || error)}`)
      break
    }
    if (!rewrites.length) break
    mapArticleText(article, (value) => rewrites.reduce((textValue, item) => textValue.split(item.from).join(item.to), value))
    mapArticleText(article, fixPunctuation)
    offenses = findOffenses(articleText(article))
  }
  if (offenses.length) logRun(run, 'warn', `去 AI 味后仍有 ${offenses.length} 句命中硬规则，已保留待人工看一眼`)
  return { offenses, pass }
}

let pythonCommand = ''
let pythonChecked = false

async function pythonJson(args) {
  const script = join(dirname(fileURLToPath(import.meta.url)), 'image_tool.py')
  if (!pythonChecked) {
    pythonChecked = true
    for (const command of ['python', 'py']) {
      try {
        await execFileAsync(command, ['-c', 'from PIL import Image'], { windowsHide: true, timeout: 15000 })
        pythonCommand = command
        break
      } catch {}
    }
  }
  if (!pythonCommand) throw new Error('本机没有可用的 Python + Pillow')
  const { stdout } = await execFileAsync(pythonCommand, [script, ...args], { windowsHide: true, timeout: 30000 })
  return JSON.parse(String(stdout).trim())
}

async function inspectImage(path) {
  return pythonJson(['inspect', path])
}

async function prepareImage(src, dst, maxWidth = 1200) {
  return pythonJson(['prepare', src, dst, String(maxWidth)])
}

async function prepareImageUnder(src, dst, maxWidth = 1200, maxBytes = 900 * 1024) {
  let width = maxWidth
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await prepareImage(src, dst, width)
    } catch {
      writeFileSync(dst, readFileSync(src))
      return
    }
    if (statSync(dst).size <= maxBytes) return
    width = Math.max(620, Math.round(width * 0.78))
  }
}

function looksLikeImage(path) {
  try {
    const head = readFileSync(path).subarray(0, 12)
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return true
    if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return true
    return false
  } catch {
    return false
  }
}

async function makeCover(src, dst, fromPoster = false) {
  return pythonJson([fromPoster ? 'cover_poster' : 'cover', src, dst, '900', '383'])
}

function imageReferer(url) {
  try {
    const host = new URL(url).hostname
    if (host.includes('douban')) return 'https://movie.douban.com/'
    if (host.includes('sina')) return 'https://weibo.com/'
    if (host.includes('qpic') || host.includes('qq.com')) return 'https://www.qq.com/'
    if (host.includes('baidu')) return 'https://image.baidu.com/'
    return 'https://image.so.com/'
  } catch {
    return 'https://image.so.com/'
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

async function search360(query, signal) {
  const url = `https://image.so.com/j?q=${encodeURIComponent(query)}&sn=0&pn=30`
  const response = await fetchWithTimeout(url, {
    headers: { 'user-agent': UA, referer: 'https://image.so.com/', 'accept-language': 'zh-CN,zh;q=0.9' },
  }, signal, 20000)
  const data = await response.json().catch(() => ({}))
  const list = Array.isArray(data.list) ? data.list : []
  return list.map((item) => ({
    url: str(item.img || item.imgurl),
    width: Number(item.width) || 0,
    height: Number(item.height) || 0,
    title: str(item.title),
    site: str(item.site),
    page: str(item.link),
  })).filter((item) => /^https?:/i.test(item.url))
}

function scoreImage(item) {
  let score = 0
  const title = item.title || ''
  const host = hostOf(item.url)
  if (/官方剧照|高清剧照|剧照/.test(title)) score += 4
  if (/海报/.test(title)) score += 1
  if (/专访|花絮|reaction|预告|解说|文案|合集|盘点/.test(title)) score -= 4
  if (/douban/.test(host)) score += 4
  if (/sinaimg|itc\.cn|qpic\.cn|hdslb|bdstatic|126\.net/.test(host)) score += 2
  if (/699pic|qiantucdn|hgcha|hanyuguoxue|hancibao|so\.com/.test(host)) score -= 12
  if (/\.gif($|\?)/i.test(item.url)) score -= 20
  const width = item.width
  const height = item.height
  const aspect = height ? width / height : 0
  if (width >= 900) score += 1
  if (aspect >= 1.45 && aspect <= 2.8) score += 2
  if (aspect > 0 && (aspect < 0.6 || aspect > 3)) score -= 3
  return score
}

function acceptCandidate(item) {
  if (!item.width || !item.height) return false
  if (item.width < 620 || item.height < 480) return false
  const aspect = item.width / item.height
  if (aspect < 0.62 || aspect > 2.9) return false
  return true
}

async function downloadCandidate(item, dst, signal, minWidth = 620) {
  const response = await fetchWithTimeout(item.url, {
    headers: {
      'user-agent': UA,
      referer: imageReferer(item.url),
      accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9',
    },
  }, signal, 20000)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const type = String(response.headers.get('content-type') || '')
  if (!/^image\//i.test(type) && !/octet-stream/i.test(type)) throw new Error('不是图片')
  const length = Number(response.headers.get('content-length') || 0)
  if (length > 12 * 1024 * 1024) throw new Error('图片太大')
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length < 6 * 1024) throw new Error('图片太小')
  writeFileSync(dst, buffer)
  let width = Number(item.width) || 0
  let height = Number(item.height) || 0
  try {
    const info = await inspectImage(dst)
    if (!info?.ok) throw new Error(info?.error || '图片无法解析')
    width = info.width
    height = info.height
  } catch (error) {
    if (!looksLikeImage(dst)) throw new Error('图片无法解析')
    if (pythonChecked && !pythonCommand && buffer.length > 950 * 1024) throw new Error('图片超过 1MB')
  }
  if (width && width < minWidth) throw new Error('分辨率太低')
  if (height && height < 300) throw new Error('分辨率太低')
  return { width, height }
}

async function findDoubanPoster(show, signal) {
  const url = `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(show)}`
  const response = await fetchWithTimeout(url, {
    headers: { 'user-agent': UA, referer: 'https://movie.douban.com/', 'accept-language': 'zh-CN,zh;q=0.9' },
  }, signal, 20000)
  const list = await response.json().catch(() => [])
  if (!Array.isArray(list) || !list.length) return null
  const hit = list.find((item) => str(item.title).includes(show) || show.includes(str(item.title))) || list[0]
  const image = str(hit?.img).replace(/\\\//g, '/')
  if (!image) return null
  return { url: image, width: 0, height: 0, title: `${show} 海报`, site: 'movie.douban.com', page: str(hit.url) }
}

async function posterOnlyCover(topic, run, dir, tempDir) {
  logRun(run, 'warn', '这次没有可用的正文剧照，先用官方海报做封面，正文不插剧照')
  const poster = await findDoubanPoster(topic.show, run.signal).catch(() => null)
  if (!poster) throw new Error('没有找到可用的剧照，也没有找到官方海报，建不了草稿。可以换个剧或人物再试')
  const posterPath = join(tempDir, 'poster-only.jpg')
  await downloadCandidate(poster, posterPath, run.signal, 180)
  const cover = join(dir, 'cover.jpg')
  try {
    await makeCover(posterPath, cover, true)
  } catch {
    writeFileSync(cover, readFileSync(posterPath))
  }
  return cover
}

async function sourceImages(ctx, config, run) {
  const topic = run.topic
  const dir = ensureDir(join(run.dir, 'assets'))
  const tempDir = ensureDir(join(run.dir, '.tmp'))
  const queries = [topic.officialQuery, topic.stillQuery, `${topic.show} 剧照 高清`, topic.landscapeQuery]
    .map(str)
    .filter(Boolean)
  const candidates = []
  const seen = new Set()
  for (const query of queries) {
    try {
      const list = await search360(query, run.signal)
      const ranked = list.filter(acceptCandidate).sort((a, b) => scoreImage(b) - scoreImage(a))
      for (const item of ranked.slice(0, 12)) {
        if (seen.has(item.url)) continue
        seen.add(item.url)
        candidates.push(item)
      }
      if (candidates.length >= 16) break
    } catch (error) {
      logRun(run, 'warn', `图片搜索「${query}」失败：${String(error?.message || error)}`)
    }
  }
  logRun(run, 'info', `图片搜索到 ${candidates.length} 个候选`)
  const downloaded = []
  const hashes = new Set()
  for (const item of candidates.sort((a, b) => scoreImage(b) - scoreImage(a)).slice(0, 14)) {
    if (run.signal.aborted) break
    const tmp = join(tempDir, `candidate-${downloaded.length}.jpg`)
    try {
      const info = await downloadCandidate(item, tmp, run.signal)
      const prepared = join(tempDir, `image-${downloaded.length}.jpg`)
      await prepareImageUnder(tmp, prepared, 1200)
      const size = statSync(prepared).size
      if (hashes.has(size)) continue
      hashes.add(size)
      downloaded.push({ ...item, ...info, tmp: prepared })
      logRun(run, 'info', `已下载候选图 ${downloaded.length}（${info.width}x${info.height}）`)
      if (downloaded.length >= 7) break
    } catch (error) {
      logRun(run, 'warn', `候选图下载失败：${String(error?.message || error)}`)
    }
  }
  if (!downloaded.length) {
    const cover = await posterOnlyCover(topic, run, dir, tempDir)
    try { rmSync(tempDir, { recursive: true, force: true }) } catch {}
    return { images: [], cover }
  }
  const verified = run.agentDriven ? null : await verifyImages(ctx, config, run, downloaded)
  const usable = verified === null ? downloaded.slice(0, 4) : verified
  if (!usable.length) {
    const cover = await posterOnlyCover(topic, run, dir, tempDir)
    try { rmSync(tempDir, { recursive: true, force: true }) } catch {}
    return { images: [], cover }
  }
  const inline = usable.slice(0, 4)
  const images = []
  inline.forEach((item, index) => {
    const file = `img_${index + 1}.jpg`
    const dst = join(dir, file)
    if (item.tmp !== dst) {
      try { writeFileSync(dst, readFileSync(item.tmp)) } catch {}
    }
    images.push({ file, alt: item.alt || '', caption: item.caption || `▲ 图源｜电视剧《${topic.show}》（${topic.year || '待补'}）官方物料`, source: item.url })
  })
  let coverSource = ''
  let coverFromPoster = false
  try {
    const poster = await findDoubanPoster(topic.show, run.signal)
    if (poster) {
      const posterPath = join(tempDir, 'poster.jpg')
      await downloadCandidate(poster, posterPath, run.signal, 180)
      coverSource = posterPath
      coverFromPoster = true
      logRun(run, 'info', '封面用豆瓣官方海报合成')
    }
  } catch (error) {
    logRun(run, 'warn', `豆瓣海报获取失败：${String(error?.message || error)}`)
  }
  if (!coverSource) {
    const landscape = usable.find((item) => item.width / item.height >= 1.45 && item.width >= 1000)
    coverSource = landscape?.tmp || usable[0].tmp
  }
  const cover = join(dir, 'cover.jpg')
  try {
    await makeCover(coverSource, cover, coverFromPoster)
  } catch (error) {
    logRun(run, 'warn', `封面裁切失败，直接使用原图：${String(error?.message || error)}`)
    writeFileSync(cover, readFileSync(coverSource))
  }
  try { rmSync(tempDir, { recursive: true, force: true }) } catch {}
  logRun(run, 'info', `正文用图 ${images.length} 张，封面 1 张`)
  return { images, cover }
}

async function findVisionModel(ctx) {
  try {
    const llm = service(ctx, 'llm')
    if (!llm?.listProviders || !llm?.listModels) return null
    const providers = llm.listProviders() || []
    for (const providerRow of providers) {
      const provider = typeof providerRow === 'string'
        ? providerRow
        : providerRow.provider || providerRow.id || providerRow.name
      if (!provider) continue
      let models = []
      try {
        models = await llm.listModels(provider)
      } catch {
        continue
      }
      for (const row of models || []) {
        const model = row.id || row.model
        const modalities = row.inputModalities || row.modalities || []
        if (model && Array.isArray(modalities) && modalities.includes('image')) {
          return { provider, model }
        }
      }
    }
  } catch {}
  return null
}

async function verifyImages(ctx, config, run, items) {
  let model
  let info
  try {
    model = await resolveModel(ctx, config)
    const llm = service(ctx, 'llm')
    info = await llm?.resolveModelInfo?.(model.provider, model.model)
    const modalities = info?.inputModalities || []
    if (!Array.isArray(modalities) || !modalities.includes('image')) {
      const vision = await findVisionModel(ctx)
      if (vision) {
        model = vision
        info = await service(ctx, 'llm')?.resolveModelInfo?.(model.provider, model.model)
        logRun(run, 'info', `默认模型不能看图，改用识图模型 ${model.provider}/${model.model}`)
      }
    }
    const finalModalities = info?.inputModalities || []
    if (!Array.isArray(finalModalities) || !finalModalities.includes('image')) {
      logRun(run, 'warn', '没有可用的识图模型，跳过剧照画面核验，按搜索结果排序取图')
      return null
    }
  } catch (error) {
    logRun(run, 'warn', `模型视觉能力未知，跳过画面核验：${String(error?.message || error)}`)
    return null
  }
  const selected = items.slice(0, 4)
  const images = []
  for (let index = 0; index < selected.length; index++) {
    const item = selected[index]
    try {
      let path = item.tmp
      try {
        const visionPath = join(dirname(item.tmp), `vision-${index}.jpg`)
        await prepareImage(item.tmp, visionPath, 900)
        path = visionPath
      } catch {}
      const buffer = readFileSync(path)
      images.push({ data: buffer.toString('base64'), mediaType: 'image/jpeg' })
    } catch {}
  }
  if (!images.length) return []
  const prompt = [
    `你在为公众号文章《${run.topic.show}》配图。请逐张判断这些图片能不能作为正文剧照。`,
    '可用标准：',
    '1. 必须是这部剧的真实剧照、官方物料或官方海报，画面里是剧中人物。',
    '2. 不能有明显水印、字幕、平台角标、文字标题、拼图边框、播放器控件。',
    '3. 不能是 AI 生成图、表情包、无关人物、纯风景。',
    '4. 优先选横版或接近横版的画面，人物清楚。',
    '',
    `请输出 JSON：{"usable":[{"index":0,"ok":true,"caption":"▲ 图源｜电视剧《${run.topic.show}》（${run.topic.year || '待补'}）官方物料","alt":"画面里是谁在做什么"}]}`,
    'index 是图片序号，从 0 开始。只列出 ok 为 true 的图片。',
    JSON_ONLY,
  ].join('\n')
  try {
    const result = await llmJson(ctx, config, {
      system: '你是公众号配图编辑，负责判断剧照是否可用。只输出 JSON。',
      user: prompt,
      maxTokens: 2000,
      temperature: 0.2,
      signal: run.signal,
      images,
      model,
    })
    const rows = Array.isArray(result.usable) ? result.usable : []
    const usable = []
    for (const row of rows) {
      const index = Number(row.index)
      const item = selected[index]
      if (!item || row.ok === false) continue
      usable.push({
        ...item,
        caption: fixPunctuation(str(row.caption) || `▲ 图源｜电视剧《${run.topic.show}》（${run.topic.year || '待补'}）官方物料`),
        alt: fixPunctuation(str(row.alt) || ''),
      })
    }
    logRun(run, 'info', `画面核验通过 ${usable.length} 张`)
    return usable
  } catch (error) {
    logRun(run, 'warn', `画面核验失败，按搜索结果排序取图：${String(error?.message || error)}`)
    return null
  }
}

function uploadErrorMessage(prefix, code, message) {
  if (String(code) === '40164' || /whitelist/i.test(String(message || ''))) {
    return '调用 IP 不在公众号后台白名单。请到公众号后台 → 开发 → 基本配置 → IP 白名单，添加本机公网 IP 后重试'
  }
  return `${prefix} ${code || ''} ${message || ''}`.trim()
}

function buildMultipartBody(fieldName, filePath) {
  const bytes = readFileSync(filePath)
  const boundary = `----dshwx${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`
  const safeName = String(basename(filePath)).replace(/[^\w.\-]/g, '_') || 'media.jpg'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${safeName}"\r\nContent-Type: image/jpeg\r\n\r\n`,
    'utf8',
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
  return {
    body: Buffer.concat([head, bytes, tail]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}

async function uploadCover(accessToken, coverPath, signal) {
  const { body, contentType } = buildMultipartBody('media', coverPath)
  const url = `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(accessToken)}&type=image`
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': contentType, 'Content-Length': String(body.length) },
    body,
  }, signal, 60000)
  const data = await response.json().catch(() => ({}))
  if (!data.media_id) throw new Error(uploadErrorMessage('上传封面失败', data.errcode, data.errmsg))
  return data.media_id
}

async function uploadContentImage(accessToken, imagePath, signal) {
  const { body, contentType } = buildMultipartBody('media', imagePath)
  const url = `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${encodeURIComponent(accessToken)}`
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': contentType, 'Content-Length': String(body.length) },
    body,
  }, signal, 60000)
  const data = await response.json().catch(() => ({}))
  if (!data.url) throw new Error(uploadErrorMessage('上传正文图失败', data.errcode, data.errmsg))
  return data.url
}

function draftErrorMessage(code, message) {
  const text = String(message || '')
  if (String(code) === '40164' || /whitelist|not in whitelist/i.test(text)) {
    return '调用 IP 不在公众号后台白名单。请到公众号后台 → 开发 → 基本配置 → IP 白名单，添加本机公网 IP 后重试'
  }
  if (String(code) === '40001' || String(code) === '40125') return 'AppSecret 不对，请到公众号后台重置后重新填写'
  if (String(code) === '45009') return '公众号接口调用太频繁，等一会儿再试'
  return `建草稿失败 ${code || ''} ${text}`.trim()
}

async function pushDraft(config, run, { title, digest, bodyPath, coverPath }) {
  const accessToken = await getAccessToken(config)
  logRun(run, 'info', '已拿到 access_token，开始上传封面')
  const thumbMediaId = await uploadCover(accessToken, coverPath, run.signal)
  let html = readFileSync(bodyPath, 'utf8')
  const refs = [...new Set([...html.matchAll(/src="(assets\/[^"]+)"/g)].map((match) => match[1]))]
  let uploaded = 0
  for (const ref of refs) {
    if (run.signal?.aborted) throw new Error('已停止')
    const imagePath = join(resolve(bodyPath, '..'), ref)
    if (!existsSync(imagePath)) throw new Error(`正文图不存在：${ref}`)
    const hostedUrl = await uploadContentImage(accessToken, imagePath, run.signal)
    html = html.split(`src="${ref}"`).join(`src="${hostedUrl}"`)
    uploaded += 1
    logRun(run, 'info', `正文图 ${uploaded}/${refs.length} 已上传`)
  }
  const payload = {
    articles: [{
      title,
      author: config.author || '某某读史',
      digest: digest.slice(0, 120),
      content: html,
      content_source_url: '',
      thumb_media_id: thumbMediaId,
      need_open_comment: 1,
      only_fans_can_comment: 0,
      show_cover_pic: 1,
    }],
  }
  const response = await fetchWithTimeout(`https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(accessToken)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  }, run.signal, 60000)
  const data = await response.json().catch(() => ({}))
  if (!data.media_id) throw new Error(draftErrorMessage(data.errcode, data.errmsg))
  return { mediaId: data.media_id, images: uploaded }
}

function checkLayout(html, dir) {
  const issues = []
  const rules = [
    { id: '<style>', re: /<style[\s>]/i, note: '公众号会剥离 style 标签，必须改成行内 style。' },
    { id: 'class=', re: /class\s*=/i, note: '公众号会剥离 class，必须改成行内 style。' },
    { id: 'h1-h6', re: /<h[1-6][\s>]/i, note: '公众号会覆盖标题标签样式，用 p 加行内 style。' },
    { id: 'display:flex', re: /display\s*:\s*flex/i, note: '公众号不支持 flex。' },
    { id: 'position', re: /position\s*:/i, note: '公众号不支持定位。' },
    { id: '@media', re: /@media/i, note: '公众号不支持媒体查询。' },
    { id: 'var()', re: /var\(/i, note: '公众号不解析 CSS 变量。' },
    { id: '<script>', re: /<script[\s>]/i, note: '公众号不允许脚本。' },
  ]
  for (const rule of rules) {
    if (rule.re.test(html)) issues.push({ severity: 'error', id: rule.id, note: rule.note })
  }
  const pOpen = (html.match(/<p[\s>]/g) || []).length
  const pClose = (html.match(/<\/p>/g) || []).length
  if (pOpen !== pClose) issues.push({ severity: 'error', id: '<p> 不闭合', note: `开 ${pOpen} 个，闭 ${pClose} 个。` })
  const tableOpen = (html.match(/<table[\s>]/g) || []).length
  const tableClose = (html.match(/<\/table>/g) || []).length
  if (tableOpen !== tableClose) issues.push({ severity: 'error', id: '<table> 不闭合', note: `开 ${tableOpen} 个，闭 ${tableClose} 个。` })
  const images = [...html.matchAll(/src="([^"]+)"/g)].map((match) => match[1])
  if (dir) {
    const missing = images.filter((src) => src.startsWith('assets/') && !existsSync(join(resolve(dir), src)))
    if (missing.length) issues.push({ severity: 'error', id: '图片缺失', note: missing.join('、') })
  }
  return { ok: issues.length === 0, issues, stats: { paragraphs: pOpen, images: images.length, tables: tableOpen } }
}

  // 目录名兜底重建 topic 时，show 会被拼成「剧名-人物-人物」，
  // 这里统一取短剧名做展示，避免页头、题注出现重复人物名。
  function presentationLabel(value) {
    const text = String(value || '').trim()
    if (!text) return ''
    const segments = text.split('-').filter(Boolean)
    if (segments.length > 1 && segments[0] === segments[segments.length - 1]) return segments[0]
    return text
  }

  // 目录名 剧名-人物-日期 里，剧名和人物都可能自带 -（甄嬛传-华妃 / 年世兰），
  // 靠形状分不清，只能拿已知剧名和人物去猜：能整段匹配已知剧名的优先，其次取最短前缀。
  function recoverShow(parts, knownShow) {
    const known = presentationLabel(knownShow)
    if (known) {
      for (let i = parts.length; i > 0; i -= 1) {
        const head = parts.slice(0, i).join('-')
        if (presentationLabel(head) === known) return head
      }
    }
    if (parts.length <= 1) return parts[0] || ''
    return parts[0]
  }

  function presentationTopics(run) {
    const topic = run?.topic
    if (!topic) return null
    const show = presentationLabel(topic.show)
    return show === topic.show ? topic : { ...topic, show }
  }
async function runPipeline(ctx, run, config, options = {}) {
  const stage = options.stage || 'all'
  const signal = run.signal
  const checkAbort = () => {
    if (signal.aborted || run.state === 'stopped') throw new Error('已停止')
  }
  checkAbort()
  let published = Array.isArray(options.published) ? options.published : (run.published || [])
  const localTitles = Array.isArray(options.localTitles)
    ? options.localTitles
    : (run.localTitles || (runtime.state.history || []).map((item) => item.title).filter(Boolean))
  if (!options.skipSync) {
  setStep(run, 'sync', 'running')
  logRun(run, 'info', '开始同步公众号已发文章')
  let syncWarning = ''
  try {
    const result = await fetchPublished(config, signal, (text) => logRun(run, 'info', text), ctx)
    published = result.items
    logRun(run, 'info', `共读到 ${published.length} 篇已发文章`)
  } catch (error) {
    syncWarning = String(error?.message || error)
    logRun(run, 'warn', `读公众号后台失败：${syncWarning}。改用本地已发台账去重`)
  }
  if (!published.length) {
    const ledger = loadLocalLedger()
    if (ledger.length) {
      published = ledger
      logRun(run, 'info', `本地台账读到 ${ledger.length} 篇已发文章`)
    }
  }
  published = dedupeTitles(published)
  if (!published.length) {
    const cached = runtime.state.published || []
    if (cached.length) {
      published = dedupeTitles(cached)
      logRun(run, 'warn', '台账和缓存都没有，用上一次同步的已发文章去重')
    }
  }
  if (published.length) {
    runtime.state.published = published
    runtime.state.publishedAt = Date.now()
    saveState(runtime.state)
    config.login.valid = true
    config.login.checkedAt = Date.now()
    config.login.message = ''
    saveConfig(config)
  } else if (syncWarning) {
    config.login.valid = false
    config.login.checkedAt = Date.now()
    config.login.message = syncWarning
    saveConfig(config)
    throw new Error(`${syncWarning}。没有已发文章做去重，先在 workspace 里补一份已发文章台账`)
  }
  setStep(run, 'sync', 'done', `${published.length} 篇`)
  run.published = published
  run.localTitles = localTitles
  }
  if (stage === 'sync') {
    return {
      stage: 'sync',
      runId: run.id,
      count: published.length,
      titles: published.slice(0, 60).map((item) => item.title).filter(Boolean),
    }
  }

  checkAbort()
  setStep(run, 'topic', 'running')
  logRun(run, 'info', '开始选题')
  const candidates = Array.isArray(options.candidates) && options.candidates.length > 0
    ? options.candidates
    : (run.topicCandidates?.length ? run.topicCandidates : await pickTopics(ctx, config, run, published, localTitles))
  run.topicCandidates = candidates
  const candidateText = candidates.map((item, index) => `${index + 1}. ${item.title}｜${item.show} ${item.person}\n   反转：${item.reversal}\n   角度：${item.angle}${item.risk ? `\n   风险：${item.risk}` : ''}`).join('\n')
  chat(run, 'assistant', `选题候选（${candidates.length} 个）：\n${candidateText}`, { kind: 'topic', candidates })
  logRun(run, 'info', `生成 ${candidates.length} 个选题候选`)
  if (stage === 'topics') {
    setStep(run, 'topic', 'done', `${candidates.length} 个候选`)
    return { stage: 'topics', runId: run.id, candidates }
  }
  let decision = options.decision || { index: 0, note: '' }
  let topic = null
  if (stage === 'layout' || stage === 'draft') {
    topic = presentationTopics(run)
    if (!topic) throw new Error('还没有确定选题，先调用 wechat_writer_save')
  } else {
    if (!options.decision && run.trigger !== 'auto') {
      setStep(run, 'topic', 'running', `${candidates.length} 个候选，等你选择`)
      logRun(run, 'info', '选题候选已生成，等待你选择后继续')
      decision = await askDecision(run, 'topic', {
        candidates,
        prompt: '选一个题继续写。也可以填补充要求，或直接写自定义选题。',
      }, signal)
      checkAbort()
    }
    topic = applyTopicDecision(candidates, decision)
    if (!topic?.show || !topic?.person || !topic?.title) throw new Error('选题失败，模型没有给出完整结果')
    chat(run, run.trigger === 'auto' ? 'system' : 'user',
      `确定选题：${topic.title}（${topic.show} · ${topic.person}）${decision?.note ? `\n补充要求：${decision.note}` : ''}${decision?.custom ? `\n自定义：${decision.custom}` : ''}`,
      { kind: 'decision' })
    run.topic = topic
    run.dir = uniqueDir(resolve(config.outputDir || DEFAULT_OUTPUT), sanitizeSlug(`${topic.show}-${topic.person}-${ymd()}`))
    logRun(run, 'info', `选题：${topic.title}`)
    setStep(run, 'topic', 'done', topic.title)
  }

  checkAbort()
  let writeResult
  if ((stage === 'layout' || stage === 'draft') && (options.article || run.articleFull)) {
    const saved = options.article || run.articleFull
    writeResult = { article: saved, chars: countChars(saved), warning: '' }
  } else {
    setStep(run, 'write', 'running')
    logRun(run, 'info', `开始写《${topic.show}》${topic.person}`)
    chat(run, 'assistant', `开始写《${topic.show}》${topic.person}，按「某某读史」文风写 1700 到 2300 字。`, { kind: 'write' })
    try {
      writeResult = await writeArticle(ctx, config, run, topic)
    } catch (error) {
      chat(run, 'error', `写稿失败：${String(error?.message || error)}。可以看对话记录里的模型返回，再点「开始写下一篇」重试。`, { kind: 'error' })
      throw error
    }
  }
  const { article, chars, warning } = writeResult
  if (warning) logRun(run, 'warn', warning)
  if (topic.title && !article.title) article.title = topic.title
  if (!article.title) article.title = topic.title
  if (article.title.length > 40) article.title = article.title.slice(0, 40)
  const badTitle = /[！!]/.test(article.title)
    || /不是[^。]{0,20}而是/.test(article.title)
    || isDuplicateTitle(article.title, published, localTitles)
  if (badTitle && topic.title) {
    logRun(run, 'warn', `模型给的标题不合格，换回选题标题：${topic.title}`)
    article.title = topic.title
  }
  article.show = topic.show
  article.person = topic.person
  run.article = { title: article.title, show: topic.show, person: topic.person, chars }
  logRun(run, 'info', `初稿 ${chars} 字，标题：${article.title}`)
  writeFileSync(join(run.dir, 'article.json'), JSON.stringify(article, null, 2), 'utf8')
  setStep(run, 'write', 'done', `${chars} 字`)

  checkAbort()
  let human = { offenses: [] }
  if (stage === 'write' || stage === 'all') {
    setStep(run, 'humanize', 'running')
    human = await humanizeArticle(ctx, config, run, article)
    writeFileSync(join(run.dir, 'article.json'), JSON.stringify(article, null, 2), 'utf8')
    setStep(run, 'humanize', 'done', human.offenses.length ? `剩 ${human.offenses.length} 句` : '通过')
  } else {
    setStep(run, 'humanize', 'done', '已通过')
  }
  run.articleFull = article
  if (stage === 'write') {
    return {
      stage: 'write',
      runId: run.id,
      title: article.title,
      digest: article.digest || '',
      chars: countChars(article),
      offenses: human.offenses.length,
      dir: run.dir,
    }
  }

  checkAbort()
  let bodyPath = ''
  let cover = ''
  let imageCount = 0
  if (stage === 'draft' && run.layout?.bodyPath) {
    bodyPath = run.layout.bodyPath
    cover = run.layout.coverPath
    imageCount = run.layout.images || 0
    setStep(run, 'images', 'done', `${imageCount} 张正文图 + 封面`)
    setStep(run, 'layout', 'done', `${countChars(article)} 字`)
  } else {
    const assetDir = join(run.dir, 'assets')
    const keptFiles = ['img_1.jpg', 'img_2.jpg', 'img_3.jpg', 'img_4.jpg']
      .filter((name) => existsSync(join(assetDir, name)))
    const keptCover = join(assetDir, 'cover.jpg')
    let images = []
    if (keptFiles.length === 4 && existsSync(keptCover)) {
      // 已经排好顺序的本地配图：重排时直接复用，不重新搜图覆盖
      const topicLabel = `《${run.topic?.show || article.show || ''}》（${run.topic?.year || '待补'}）`
      images = keptFiles.map((file) => ({
        file,
        alt: '',
        caption: `▲ 图源｜电视剧${topicLabel}官方物料`,
      }))
      cover = keptCover
      imageCount = images.length
      setStep(run, 'images', 'done', `沿用已有 ${imageCount} 张正文图 + 封面`)
      logRun(run, 'info', '检测到已排好的本地配图，直接复用，不重新搜图')
    } else {
      setStep(run, 'images', 'running')
      const sourced = await sourceImages(ctx, config, run)
      images = sourced.images
      cover = sourced.cover
      imageCount = images.length
      setStep(run, 'images', 'done', `${imageCount} 张正文图 + 封面`)
    }

    checkAbort()
    setStep(run, 'layout', 'running')
    const body = composeHtml(article, images)
    bodyPath = join(run.dir, 'body.html')
    writeFileSync(bodyPath, body, 'utf8')
    writeFileSync(join(run.dir, 'index.html'), buildPreview(article.title, body, article), 'utf8')
    const layout = checkLayout(body, run.dir)
    if (!layout.ok) {
      const detail = layout.issues.map((item) => `${item.id} ${item.note}`).join('；')
      throw new Error(`排版检查没通过：${detail}`)
    }
    logRun(run, 'info', `排版检查通过，正文 ${countChars(article)} 字，图片 ${imageCount} 张`)
    setStep(run, 'layout', 'done', `${countChars(article)} 字`)
    run.layout = { bodyPath, coverPath: cover, images: imageCount }
  }
  if (stage === 'layout') {
    return {
      stage: 'layout',
      runId: run.id,
      chars: countChars(article),
      images: imageCount,
      bodyPath,
      preview: `/dsh-wechat-writer/preview/${run.id}/index.html`,
    }
  }

  checkAbort()
  setStep(run, 'draft', 'running')
  logRun(run, 'info', '开始建公众号草稿')
  const result = await pushDraft(config, run, {
    title: article.title,
    digest: article.digest || article.title,
    bodyPath,
    coverPath: cover,
  })
  run.draft = {
    mediaId: result.mediaId,
    images: result.images,
    chars: countChars(article),
    title: article.title,
    preview: `/dsh-wechat-writer/preview/${run.id}/index.html`,
  }
  logRun(run, 'info', `草稿已建好，media_id：${result.mediaId}`)
  setStep(run, 'draft', 'done', result.mediaId)
  run.article = { ...run.article, chars: countChars(article) }
  return run
}

function finalizeRun(run, error) {
  if (runtime.pending?.runId === run.id) {
    try { runtime.pending.reject(new Error('任务已结束')) } catch {}
    runtime.pending = null
  }
  run.settled = true
  if (run.state === 'stopped') {
    // already marked
  } else if (error) {
    run.state = 'failed'
    run.error = String(error?.message || error)
    const active = run.steps.find((item) => item.status === 'running')
    if (active) {
      active.status = 'failed'
      active.detail = run.error.slice(0, 160)
      active.finishedAt = Date.now()
    }
  } else {
    run.state = 'done'
  }
  run.updatedAt = Date.now()
  run.finishedAt = Date.now()
  const isCurrent = !runtime.current || runtime.current.id === run.id
  if (isCurrent) runtime.current = run
  const summary = {
    id: run.id,
    state: run.state,
    title: run.article?.title || '',
    show: run.article?.show || '',
    person: run.article?.person || '',
    chars: run.article?.chars || 0,
    mediaId: run.draft?.mediaId || '',
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    error: run.error || '',
    conversation: (run.conversation || []).slice(-200),
  }
  const history = (runtime.state.history || []).filter((item) => item.id !== run.id)
  history.unshift(summary)
  runtime.state.history = history.slice(0, 30)
  if (isCurrent) runtime.state.lastRun = sanitizeRun(run)
  saveState(runtime.state)
  if (run.dir) {
    try {
      writeFileSync(join(run.dir, 'meta.json'), JSON.stringify({ ...sanitizeRun(run), topic: run.topic || null }, null, 2), 'utf8')
    } catch {}
  }
  writeConversationFile(run)
}

function makeRun(trigger) {
  return {
    id: randomUUID().slice(0, 12),
    trigger: trigger || 'manual',
    state: 'running',
    step: '',
    steps: STEP_DEFS.map((item) => ({ ...item, status: 'pending', detail: '', startedAt: 0, finishedAt: 0 })),
    logs: [],
    conversation: [],
    topicCandidates: [],
    article: null,
    draft: null,
    error: '',
    dir: '',
    topic: null,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    finishedAt: 0,
  }
}

function startRun(trigger) {
  if (runtime.current && (runtime.current.state === 'running' || runtime.current.settled === false)) {
    return { ok: false, error: '已经有任务在收尾，等一两秒再开始' }
  }
  const config = loadConfig()
  if (!config.appId || !config.appSecret) return { ok: false, error: '先配置 AppID 和 AppSecret' }
  const run = makeRun(trigger)
  run.agentDriven = trigger !== 'auto'
  const reusableSession = runtime.current?.sessionId || runtime.state?.lastRun?.sessionId
  if (reusableSession) run.sessionId = reusableSession
  const controller = new AbortController()
  run.signal = controller.signal
  runtime.abort = controller
  runtime.current = run
  runtime.config = config
  saveState(runtime.state)
  const timer = setTimeout(() => {
    if (run.state === 'running') {
      logRun(run, 'warn', '运行超过 45 分钟，自动停止')
      controller.abort(new Error('运行超时'))
    }
  }, RUN_TIMEOUT)
  timer.unref?.()
  ensureRunSession(runtime.ctx, run)
    .then(async (sessionId) => {
      const sent = sessionId
        ? await promptRunAgent(run, '加载 wechat-writer 技能，开始写下一篇。先调用 wechat_writer_prepare，然后给我 3 个选题候选，等我选完再写正文。')
        : false
      if (!sent) {
        const error = new Error('没能把任务交给工作区会话，请检查工作区会话是否可用')
        logRun(run, 'error', error.message)
        finalizeRun(run, error)
      } else {
        logRun(run, 'info', '任务已交给工作区会话，等待 agent 调用工具')
        chat(run, 'system', '任务已交给工作区会话，agent 会按 wechat-writer 技能调用工具。')
      }
    })
    .catch((error) => {
      logRun(run, 'error', `交给会话失败：${String(error?.message || error)}`)
      finalizeRun(run, error)
    })
  logRun(run, 'info', trigger === 'auto' ? '每日自动任务启动' : '手动启动')
  chat(run, 'system', trigger === 'auto'
    ? '每日自动任务启动。任务会交给工作区会话，由 agent 按 wechat-writer 技能执行。'
    : '手动任务启动。选题阶段会先给你几个候选，选完再继续写稿。')
  return { ok: true, runId: run.id }
}

function stopRun() {
  if (!runtime.current || runtime.current.state !== 'running') return { ok: false, error: '现在没有在跑的任务' }
  runtime.current.state = 'stopped'
  runtime.current.error = '已停止'
  if (runtime.pending) {
    try { runtime.pending.reject(new Error('已停止')) } catch {}
    runtime.pending = null
  }
  runtime.abort?.abort(new Error('用户停止'))
  logRun(runtime.current, 'warn', '用户点了停止')
  return { ok: true }
}

function scheduleTick() {
  try {
    const config = loadConfig()
    if (!config.schedule?.enabled) return
    if (runtime.current && (runtime.current.state === 'running' || runtime.current.settled === false)) return
    const [hour, minute] = String(config.schedule.time || '09:00').split(':').map(Number)
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return
    const now = new Date()
    const due = new Date(now)
    due.setHours(hour, minute, 0, 0)
    const today = ymd(now)
    if (runtime.state.lastAutoDate === today) return
    if ((runtime.state.history || []).some((item) => item.state === 'done' && sameDay(item.startedAt, now))) {
      runtime.state.lastAutoDate = today
      saveState(runtime.state)
      return
    }
    if (now < due) return
    if (now.getTime() - due.getTime() > 6 * 3600 * 1000) return
    runtime.state.lastAutoDate = today
    saveState(runtime.state)
    const started = startRun('auto')
    if (!started.ok) {
      runtime.state.lastAutoDate = ''
      saveState(runtime.state)
      log('warn', `自动任务没有启动：${started.error}`)
    }
  } catch (error) {
    log('warn', `自动任务检查失败：${String(error?.message || error)}`)
  }
}

function statusPayload() {
  const config = loadConfig()
  const state = runtime.state || loadState()
  const run = runtime.current && runtime.current.state === 'running' ? runtime.current : (state.lastRun || sanitizeRun(runtime.current))
  const model = config.model?.provider && config.model?.model ? config.model : null
  let nextAt = ''
  if (config.schedule?.enabled) {
    const [hour, minute] = String(config.schedule.time || '09:00').split(':').map(Number)
    const now = new Date()
    const due = new Date(now)
    due.setHours(hour || 0, minute || 0, 0, 0)
    const doneToday = (state.history || []).some((item) => item.state === 'done' && sameDay(item.startedAt, now))
    if (due <= now || doneToday || state.lastAutoDate === ymd(now)) due.setDate(due.getDate() + 1)
    nextAt = due.getTime()
  }
  return {
    ok: true,
    version: VERSION,
    promptError: runtime.promptError || '',
    configured: Boolean(config.appId && config.appSecret)
      && (config.login?.mode === 'paste'
        ? Boolean(config.login?.cookie && config.login?.token)
        : Boolean(config.login?.token)),
    appIdMasked: maskAppId(config.appId),
    hasSecret: Boolean(config.appSecret),
    author: config.author,
    login: {
      mode: config.login?.mode === 'paste' ? 'paste' : 'browser',
      configured: config.login?.mode === 'paste'
        ? Boolean(config.login?.cookie && config.login?.token)
        : Boolean(config.login?.token),
      valid: config.login?.valid ?? null,
      checkedAt: config.login?.checkedAt || 0,
      message: config.login?.message || '',
      tokenTail: config.login?.token ? String(config.login.token).slice(-4) : '',
      browserAvailable: hasEgoTool('ego_js') && hasEgoTool('ego_navigate'),
    },
    schedule: {
      enabled: Boolean(config.schedule?.enabled),
      time: config.schedule?.time || '09:00',
      nextAt,
      lastAutoDate: state.lastAutoDate || '',
    },
    model,
    outputDir: config.outputDir || DEFAULT_OUTPUT,
    workspacePath: WORKSPACE_DIR,
    publishedCount: (state.published || []).length,
    publishedAt: state.publishedAt || 0,
    run: sanitizeRun(run),
    pending: pendingView(),
    conversationCount: (run?.conversation || []).length,
    history: (state.history || []).slice(0, 8),
  }
}

async function testConnection(ctx, config, signal) {
  const result = { ok: true, appId: Boolean(config.appId), appSecret: Boolean(config.appSecret), accessToken: false, login: false, published: 0, error: '', loginError: '' }
  if (!config.appId || !config.appSecret) {
    result.ok = false
    result.error = '还没有填 AppID / AppSecret'
    return result
  }
  try {
    await getAccessToken(config)
    result.accessToken = true
  } catch (error) {
    result.ok = false
    result.error = String(error?.message || error)
  }
  const browserMode = config.login?.mode !== 'paste'
  const ready = browserMode
    ? Boolean(config.login?.token)
    : Boolean(config.login?.token && config.login?.cookie)
  if (ready) {
    try {
      const page = await fetchPublishPage(config, 0, 1, signal, ctx)
      result.login = true
      result.published = page.total
      config.login.valid = true
      config.login.checkedAt = Date.now()
      config.login.message = ''
    } catch (error) {
      result.loginError = String(error?.message || error)
      config.login.valid = false
      config.login.checkedAt = Date.now()
      config.login.message = result.loginError
    }
  } else {
    result.loginError = browserMode
      ? '还没有浏览器登录态，请先扫码登录'
      : '还没有完整填写公众号登录态（后台 URL + Cookie）'
  }
  saveConfig(config)
  return result
}

function route(ctx, path, handler) {
  return ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PREFIX + path,
    handler: async (req, res) => {
      try {
        const body = await readJson(req)
        const result = await handler(body, req)
        sendJson(res, 200, result)
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }), `wechat-writer: ${path}`)
}

function routePrefix(ctx, path, handler) {
  return ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PREFIX + path,
    handler,
  }), `wechat-writer: ${path}`)
}

function contentType(path) {
  const ext = extname(path).toLowerCase()
  if (ext === '.html') return 'text/html; charset=utf-8'
  if (ext === '.css') return 'text/css; charset=utf-8'
  if (ext === '.js') return 'text/javascript; charset=utf-8'
  if (ext === '.json') return 'application/json; charset=utf-8'
  if (ext === '.png') return 'image/png'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.svg') return 'image/svg+xml'
  return 'image/jpeg'
}

function servePreview(req, res) {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const rest = pathname.slice((PREFIX + '/preview/').length)
    const [runId, ...parts] = rest.split('/').filter(Boolean)
    if (!runId) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    const run = runtime.current?.id === runId ? runtime.current : (runtime.state?.lastRun?.id === runId ? runtime.state.lastRun : null)
    const baseDir = run?.dir || ''
    if (!baseDir) {
      res.statusCode = 404
      res.end('run not found')
      return
    }
    if (!parts.length) {
      res.statusCode = 302
      res.setHeader('location', `${PREFIX}/preview/${runId}/index.html`)
      res.end()
      return
    }
    const target = resolve(baseDir, ...parts)
    const root = resolve(baseDir)
    if (target !== root && !target.startsWith(root + sep)) {
      res.statusCode = 403
      res.end('forbidden')
      return
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    res.statusCode = 200
    res.setHeader('content-type', contentType(target))
    res.setHeader('cache-control', 'no-store')
    res.end(readFileSync(target))
  } catch (error) {
    res.statusCode = 500
    res.end(String(error?.message || error))
  }
}

// 启动期注册工作区：workspace registry 往往比插件晚就绪，直接调用只会拿到 not started。
// 逐个间隔重试，启动期内的失败降级成 debug，真正拿不到再 warn。
async function ensureWorkspaceOnBoot(ctx) {
  const delays = [0, 1500, 4000, 8000]
  for (let index = 0; index < delays.length; index += 1) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, delays[index] - delays[index - 1]))
    try {
      const workspace = await ensureHostWorkspace(ctx)
      if (workspace) {
        log('info', `工作区已就绪：${workspace.title || workspace.path || WORKSPACE_DIR}`)
        return workspace
      }
    } catch (error) {
      const message = String(error?.message || error)
      const booting = /not started yet|inactive context/i.test(message)
      if (!booting) {
        log('warn', `注册工作区失败：${message}`)
        return null
      }
      if (index === delays.length - 1) log('warn', `注册工作区失败：${message}`)
    }
  }
  return null
}
export function apply(ctx) {
  runtime.ctx = ctx
  runtime.logger = service(ctx, 'logger') || null
  runtime.config = loadConfig()
  runtime.state = loadState()
  if (runtime.state.lastRun && runtime.state.lastRun.state === 'running') {
    runtime.state.lastRun.state = 'failed'
    runtime.state.lastRun.error = 'DSH 重启，上一次任务中断了'
    runtime.state.lastRun.finishedAt = Date.now()
    saveState(runtime.state)
  }
  try {
  ensureDir(DATA_DIR)
  ensureDir(WORKSPACE_DIR)
  ensureDir(join(WORKSPACE_DIR, '会话'))
  // 宿主启动时 workspace registry 可能还没 start，立刻调用会 warn「workspace registry is not started yet」。
  // 这里退避重试几次，仍在启动期就静默放弃（写稿主链路不依赖它）。
  ensureWorkspaceOnBoot(ctx)
  const workspaceReadme = join(WORKSPACE_DIR, 'README.md')
  if (!existsSync(workspaceReadme)) {
    writeFileSync(workspaceReadme, [
      '# 某某读史 · 写作工作区',
      '',
      '这个目录由「公众号自动写手」插件维护。',
      '',
      '- `会话/`：每次写稿的对话记录，按日期和 run id 命名。',
      '- 在 DSH 左侧「工作区」里点「某某读史」，可以直接在这个目录里开对话，让 agent 读稿件、改稿或查记录。',
      '- 配置和自动化仍在「公众号自动写手」面板里，配置界面不变。',
    ].join('\n'), 'utf8')
  }
  ensureDir(resolve(runtime.config.outputDir || DEFAULT_OUTPUT))
  } catch (error) {
    log('warn', `初始化工作区失败：${String(error?.message || error)}`)
  }

  route(ctx, '/health', () => ({ ok: true, version: VERSION }))
  route(ctx, '/status', () => statusPayload())
  route(ctx, '/conversation', (body, req) => {
    let requested = ''
    try {
      requested = new URL(req?.url || '/', 'http://localhost').searchParams.get('runId') || ''
    } catch {}
    let run = null
    if (requested) {
      run = runtime.current?.id === requested
        ? runtime.current
        : (runtime.state?.lastRun?.id === requested ? runtime.state.lastRun : null)
      if (!run) run = (runtime.state?.history || []).find((item) => item.id === requested) || null
    } else {
      run = runtime.current && runtime.current.state === 'running'
        ? runtime.current
        : (runtime.state?.lastRun || null)
    }
    return {
      ok: true,
      runId: run?.id || '',
      state: run?.state || '',
      step: run?.step || '',
      error: run?.error || '',
      messages: (run?.conversation || []).slice(-200),
      pending: requested ? null : pendingView(),
    }
  })
  route(ctx, '/session/ensure', async () => {
    try {
      const workspace = await ensureHostWorkspace(ctx)
      const controller = service(ctx, 'sessionController')
      if (!workspace) return { ok: false, error: 'workspaceRegistry 不可用或没建出工作区' }
      if (!controller?.create) return { ok: false, error: 'sessionController 不可用', workspaceId: workspace.id || '' }
      const created = await controller.create({ workspaceId: workspace.id })
      return { ok: true, workspaceId: workspace.id || '', created }
    } catch (error) {
      return {
        ok: false,
        error: String(error?.message || error),
        code: error?.code || '',
        data: error?.data || error?.details || null,
      }
    }
  })
  route(ctx, '/session/touch', async (body) => {
    const runId = str(body?.runId)
    const run = runId && runtime.current?.id === runId
      ? runtime.current
      : runId && runtime.state?.lastRun?.id === runId ? runtime.state.lastRun : (runtime.current || runtime.state?.lastRun)
    if (!run?.sessionId) return { ok: false, error: '这次任务还没有会话' }
    const sent = await promptRunAgent(run, str(body?.text) || '继续这次写稿会话')
    return { ok: sent, sessionId: run.sessionId, error: runtime.promptError || '' }
  })
  route(ctx, '/pending', () => ({ ok: true, pending: pendingView() }))
  route(ctx, '/pending/decide', (body) => decidePending(body))
  route(ctx, '/config/save', (body) => {
    const config = loadConfig()
    if (str(body.appId)) config.appId = str(body.appId)
    if (str(body.appSecret)) config.appSecret = str(body.appSecret)
    if (str(body.author)) config.author = str(body.author)
    if (str(body.outputDir)) config.outputDir = resolve(str(body.outputDir))
    if (body.loginMode === 'browser' || body.loginMode === 'paste') {
      config.login.mode = body.loginMode
      if (body.loginMode === 'browser') config.login.cookie = ''
      config.login.valid = null
      config.login.checkedAt = 0
      config.login.message = ''
    }
    if (body.loginText !== undefined && str(body.loginText)) {
      const parsed = parseLoginPaste(body.loginText, config.login)
      config.login = { ...config.login, ...parsed, mode: 'paste', valid: null, checkedAt: 0, message: '' }
      if (config.login.url || config.login.cookie) config.login.savedAt = Date.now()
    }
    if (config.login.cookie) config.login.cookie = sanitizeCookieText(config.login.cookie)
    if (body.schedule && typeof body.schedule === 'object') {
      config.schedule = {
        enabled: Boolean(body.schedule.enabled),
        time: /^\d{2}:\d{2}$/.test(str(body.schedule.time)) ? str(body.schedule.time) : config.schedule.time,
      }
    }
    if (body.model && typeof body.model === 'object') {
      config.model = { provider: str(body.model.provider), model: str(body.model.model) }
    }
    saveConfig(config)
    runtime.config = config
    return { ok: true, configured: Boolean(config.appId && config.appSecret) }
  })
  route(ctx, '/config/test', async () => {
    const config = loadConfig()
    const result = await testConnection(ctx, config)
    return result
  })
  route(ctx, '/login/browser/start', async () => {
    const config = loadConfig()
    if (!config.appId || !config.appSecret) throw new Error('先填好 AppID 和 AppSecret')
    const signal = AbortSignal.timeout(40000)
    return browserLoginStart(ctx, signal)
  })
  route(ctx, '/login/browser/finish', async () => {
    const signal = AbortSignal.timeout(125000)
    return browserLoginFinish(ctx, signal)
  })
  route(ctx, '/run', () => startRun('manual'))
  route(ctx, '/stop', () => stopRun())
  routePrefix(ctx, '/preview', servePreview)

  function toolRun(runId) {
    if (runId && runtime.current?.id === runId) return runtime.current
    if (runId && runtime.state?.lastRun?.id === runId) return runtime.state.lastRun
    return runtime.current || runtime.state?.lastRun || null
  }

  function toolRunLive(runId) {
    const run = toolRun(runId)
    if (!run) return null
    if (!run.settled) {
      run.settled = true
      if (run.state === 'running') run.state = 'idle'
      run.error = ''
      saveState(runtime.state)
    }
    if (!run.topic?.title) {
      // 重启后 lastRun 会丢 topic 和选题候选，从落盘目录里的 meta.json 补回来
      try {
        const metaFile = join(run.dir || '', 'meta.json')
        if (run.dir && existsSync(metaFile)) {
          const meta = JSON.parse(readFileSync(metaFile, 'utf8'))
          if (!run.topic?.title && meta?.topic?.title) run.topic = meta.topic
          if (!run.topicCandidates?.length && meta?.topicCandidates?.length) {
            run.topicCandidates = meta.topicCandidates
          }
        }
      } catch (error) {
        log('warn', `读回 meta.json 失败：${String(error?.message || error)}`)
      }
    }
    if (!run.topic?.title) {
      // 不是从目录名反推出来的 topic 也要洗一遍剧名（写稿时 article.show 可能被存成「剧名-人物」）
      if (run.topic) {
        if (!run.topic.show && run.article?.show) run.topic.show = run.article.show
        if (!run.topic.person && run.article?.person) run.topic.person = run.article.person
        run.topic = presentationTopics(run)
        if (!run.topic.title) run.topic.title = run.articleFull?.title || run.article?.title || run.topic.title
      }
      // 最后兜底：按目录名（剧名-人物-日期）反推，标题用已经存下的文章标题
      const slug = basename(run.dir || '')
      const title = run.articleFull?.title || run.article?.title || ''
      if (slug && title) {
        const match = slug.match(/^(.*)-(\d{4}-\d{2}-\d{2})(?:-(\d+))?$/)
        const attempt = match?.[3] || ''
        const head = (match ? match[1] : slug).replace(/[《》]/g, '')
        const parts = head.split('-').filter(Boolean)
        const person = parts.length > 1 ? parts[parts.length - 1] : (run.article?.person || '')
        const show = presentationLabel(recoverShow(parts, run.article?.show))
        run.topic = { show, person, title }
        if (attempt) run.topic.attempts = Number(attempt)
        const year = run.topic?.year || run.article?.year || (run.topicCandidates || []).find((item) => item?.title === title)?.year
        if (year) run.topic.year = year
        log('info', `菜单兜底重建 topic：${show} / ${person}`)
      }
    }
    if (runtime.current && runtime.current.id === run.id) {
      const controller = new AbortController()
      run.signal = controller.signal
      runtime.abort = controller
    }
    // 重启接回的 run 没有 signal，这里必须补一个，否则 runPipeline 里 checkAbort 会崩
    if (!run.signal) {
      const controller = new AbortController()
      run.signal = controller.signal
      runtime.abort = controller
    }
    runtime.current = run
    return run
  }

  function toolStartRun() {
    const live = runtime.current && (runtime.current.state === 'running' || runtime.current.settled === false)
    const current = live ? runtime.current : (runtime.state?.lastRun || runtime.current || null)
    // DSH 重启会把进行中的写稿任务判成 failed，但那篇稿子其实已经写完落盘了。
    // 重新开跑时优先接回上一次还没建草稿的稿子，别新建空任务把旧稿子顶掉。
    if (current?.dir && !current.draft?.mediaId && existsSync(join(current.dir, 'article.json'))) {
      current.state = 'idle'
      current.settled = true
      current.step = 'write'
      current.error = ''
      current.agentDriven = true
      runtime.current = current
      runtime.config = runtime.config || loadConfig()
      saveState(runtime.state)
      logRun(current, 'info', `接回上次没建草稿的稿子：${current.dir}`)
      return { run: current, config: runtime.config, resumed: true }
    }
    if (runtime.current?.state === 'running' && !runtime.current.topicCandidates?.length) {
      return { run: runtime.current, config: runtime.config || loadConfig() }
    }
    if (runtime.current && (runtime.current.state === 'running' || runtime.current.settled === false)) {
      return { error: '已经有一次写稿在进行中，先完成或停止它' }
    }
    const config = loadConfig()
    if (!config.appId || !config.appSecret) return { error: '先配置 AppID 和 AppSecret' }
    const run = makeRun('agent')
    run.agentDriven = true
    const controller = new AbortController()
    run.signal = controller.signal
    runtime.abort = controller
    runtime.current = run
    runtime.config = config
    saveState(runtime.state)
    return { run, config }
  }

  function toolOutput(value) {
    return [{ type: 'text', text: JSON.stringify(value) }]
  }

  // DSH 重启后运行时内存里的完整正文会丢（state.json 只存瘦身版），
  // 排版和建稿前统一从 run.dir/article.json 读回来。
  function ensureArticleFull(run) {
    if (!run) return null
    if (run.articleFull) return run.articleFull
    try {
      const file = join(run.dir || '', 'article.json')
      if (run.dir && existsSync(file)) {
        run.articleFull = normalizeArticle(JSON.parse(readFileSync(file, 'utf8')))
        logRun(run, 'info', '内存里没有完整正文，已从 article.json 读回')
      }
    } catch (error) {
      logRun(run, 'warn', `读回 article.json 失败：${String(error?.message || error)}`)
    }
    return run.articleFull || null
  }

  const toolSchema = {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      error: { type: 'string' },
      runId: { type: 'string' },
    },
    required: ['ok'],
  }

  function registerTool(definition) {
    try {
      const tools = ctx.get?.('tools') || ctx.tools
      if (!tools || typeof tools.register !== 'function') {
        log('warn', `DSH 没有 tools 服务，跳过工具 ${definition?.name || ''}`)
        return
      }
      const dispose = tools.register(definition)
      if (typeof ctx.effect === 'function') ctx.effect(() => dispose, `wechat-writer: ${definition.name}`)
    } catch (error) {
      log('warn', `注册工具 ${definition?.name || ''} 失败：${String(error?.message || error)}`)
    }
  }

  try {
    const skills = ctx.get?.('skills') || ctx.skills
    if (skills && typeof skills.register === 'function') {
      const dispose = skills.register({
        name: 'wechat-writer',
        description: '在「某某读史」工作区写一篇公众号推文：选题、写正文、找剧照、排版、建草稿。',
        source: 'runtime',
        content: AGENT_SKILL,
      })
      if (typeof ctx.effect === 'function') ctx.effect(() => dispose, 'wechat-writer: skill')
    } else {
      log('warn', 'DSH 没有 skills 服务，跳过 wechat-writer 技能')
    }
  } catch (error) {
    log('warn', `注册 wechat-writer 技能失败：${String(error?.message || error)}`)
  }

  // Let the DSH agent in the workspace drive the waiting decision, so the
  // workflow is no longer a black box outside DSH conversations.
  registerTool({
    name: 'wechat_writer_prepare',
    description: '读取公众号已发文章，返回最近标题用于选题去重。写稿流程第一步，不生成选题、不调用模型。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: toolSchema, render: (args, value) => toolOutput(value) },
    execute: async () => {
      const started = toolStartRun()
      if (started.error) return { ok: false, error: started.error }
      if (started.resumed) {
        // 接回的是上次没建草稿的那篇，直接返回它的正文，不重新同步、不新建空任务
        ensureArticleFull(started.run)
        saveState(runtime.state)
        return {
          ok: true,
          stage: 'resume',
          runId: started.run.id,
          dir: started.run.dir,
          title: started.run.article?.title || started.run.articleFull?.title || '',
          chars: started.run.article?.chars || 0,
          hint: '沿用这篇已写完的正文，直接调用 wechat_writer_layout',
        }
      }
      try {
        const result = await runPipeline(runtime.ctx, started.run, started.config, { stage: 'sync' })
        saveState(runtime.state)
        return { ok: true, ...result }
      } catch (error) {
        finalizeRun(started.run, error)
        return { ok: false, error: String(error?.message || error), runId: started.run.id }
      }
    },
  })

  registerTool({
    name: 'wechat_writer_save',
    description: '保存 agent 已经写好的正文 JSON，并生成这篇文章的输出目录。写稿由 agent 完成，这个工具只落盘和做基础校验。',
    parameters: {
      type: 'object',
      properties: {
        runId: { type: 'string', description: 'prepare 返回的 runId，可省略' },
        topic: {
          type: 'object',
          properties: {
            show: { type: 'string' }, person: { type: 'string' }, year: { type: 'integer' },
            title: { type: 'string' }, angle: { type: 'string' }, reversal: { type: 'string' },
            why: { type: 'string' }, risk: { type: 'string' },
            stillQuery: { type: 'string' }, officialQuery: { type: 'string' }, landscapeQuery: { type: 'string' },
          },
          required: ['show', 'person', 'title'],
        },
        article: {
          type: 'object',
          properties: {
            title: { type: 'string' }, digest: { type: 'string' },
            lead: { type: 'array', items: { type: 'string' } },
            sections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  kicker: { type: 'string' }, heading: { type: 'string' },
                  paragraphs: { type: 'array', items: { type: 'string' } },
                },
                required: ['heading', 'paragraphs'],
              },
            },
            table: {
              type: 'object',
              properties: {
                headers: { type: 'array', items: { type: 'string' } },
                rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
              },
            },
            tableCaption: { type: 'string' },
            ending: { type: 'array', items: { type: 'string' } },
            imageAlts: { type: 'array', items: { type: 'string' } },
          },
          required: ['title', 'lead', 'sections', 'ending'],
        },
      },
      required: ['topic', 'article'],
      additionalProperties: false,
    },
    output: { schema: toolSchema, render: (args, value) => toolOutput(value) },
    execute: async (args) => {
      const run = toolRunLive(args?.runId)
      if (!run) return { ok: false, error: '没有写稿任务，先调用 wechat_writer_prepare' }
      const topic = args?.topic || run.topic
      if (!topic?.show || !topic?.person || !topic?.title) return { ok: false, error: 'topic 需要 show / person / title' }
      const article = normalizeArticle(args?.article || {})
      mapArticleText(article, fixPunctuation)
      const chars = countChars(article)
      if (!article.lead.length || article.sections.length < 3 || !article.ending.length) {
        return { ok: false, error: '结构不完整，至少要有开篇、3 章正文和结尾' }
      }
      if (chars < 1200) return { ok: false, error: `只有 ${chars} 字，太短，目标 1700 到 2300 字` }
      if (chars > 3200) return { ok: false, error: `有 ${chars} 字，太长，目标 1700 到 2300 字` }
      run.topic = topic
      run.dir = uniqueDir(resolve((runtime.config || loadConfig()).outputDir || DEFAULT_OUTPUT), sanitizeSlug(`${topic.show}-${topic.person}-${ymd()}`))
      article.show = topic.show
      article.person = topic.person
      if (!article.title) article.title = topic.title
      run.articleFull = article
      run.article = { title: article.title, show: topic.show, person: topic.person, chars }
      writeFileSync(join(run.dir, 'article.json'), JSON.stringify(article, null, 2), 'utf8')
      setStep(run, 'topic', 'done', topic.title)
      setStep(run, 'write', 'done', `${chars} 字`)
      setStep(run, 'humanize', 'done', '由 agent 自检')
      chat(run, 'assistant', `正文已保存：${article.title}（${chars} 字）`, { kind: 'write' })
      saveState(runtime.state)
      return { ok: true, runId: run.id, title: article.title, chars, dir: run.dir }
    },
  })

  registerTool({
    name: 'wechat_writer_layout',
    description: '给已保存的正文找剧照、生成公众号排版并检查。返回图片数量、预览地址和 runId。',
    parameters: {
      type: 'object',
      properties: { runId: { type: 'string', description: 'save 返回的 runId，可省略' } },
      additionalProperties: false,
    },
    output: { schema: toolSchema, render: (args, value) => toolOutput(value) },
    execute: async (args) => {
      const run = toolRunLive(args?.runId)
      if (!run) return { ok: false, error: '没有写稿任务' }
      if (!ensureArticleFull(run)) return { ok: false, error: '还没有正文，先调用 wechat_writer_save' }
      try {
        const result = await runPipeline(runtime.ctx, run, runtime.config || loadConfig(), {
          stage: 'layout',
          skipSync: true,
          candidates: run.topicCandidates || [],
          published: run.published || [],
          localTitles: run.localTitles || [],
        })
        saveState(runtime.state)
        return { ok: true, ...result }
      } catch (error) {
        finalizeRun(run, error)
        return { ok: false, error: String(error?.message || error), runId: run.id }
      }
    },
  })

  registerTool({
    name: 'wechat_writer_draft',
    description: '用户预览审核通过后，把已排版的正文上传图片并创建公众号草稿。返回 media_id 和预览地址。流程最后一步，必须等人明确同意再调用。',
    parameters: {
      type: 'object',
      properties: {
        runId: { type: 'string', description: 'layout 返回的 runId，可省略' },
        approved: { type: 'boolean', description: '用户是否已看过预览并明确同意建草稿，必须为 true' },
      },
      additionalProperties: false,
    },
    output: { schema: toolSchema, render: (args, value) => toolOutput(value) },
    execute: async (args) => {
      const run = toolRunLive(args?.runId)
      if (!run) return { ok: false, error: '没有写稿任务' }
      if (!ensureArticleFull(run)) return { ok: false, error: '正文已丢，先重新调用 wechat_writer_save' }
      if (!run.layout) return { ok: false, error: '还没有排版，先调用 wechat_writer_layout' }
      if (args?.approved === true) run.approvedDraft = true
      if (run.approvedDraft !== true) {
        return {
          ok: false,
          error: '草稿没有经过人工审核。先把预览地址发给用户，等用户明确说可以建草稿，再带 approved:true 调用。',
          preview: run.layout?.preview || '',
          runId: run.id,
        }
      }
      try {
        await runPipeline(runtime.ctx, run, runtime.config || loadConfig(), {
          stage: 'draft',
          skipSync: true,
          candidates: run.topicCandidates || [],
          published: run.published || [],
          localTitles: run.localTitles || [],
        })
        finalizeRun(run, null)
        return { ok: true, runId: run.id, mediaId: run.draft?.mediaId || '', preview: run.draft?.preview || '' }
      } catch (error) {
        finalizeRun(run, error)
        return { ok: false, error: String(error?.message || error), runId: run.id }
      }
    },
  })

  const timer = setInterval(scheduleTick, 30000)
  timer.unref?.()
  ctx.effect(() => () => {
    clearInterval(timer)
    try { runtime.abort?.abort(new Error('插件卸载')) } catch {}
  }, 'wechat-writer: timer')
}
