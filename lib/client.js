window.__ModuleLoader__.load({ id: "dsh-wechat-writer", factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    var React = require('react')
    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect
    var PANEL_ID = 'wechat-writer'

    function basePath() {
      try {
        var base = document.querySelector('base[href]')
        if (!base) return ''
        var path = new URL(base.getAttribute('href') || './', document.baseURI).pathname.replace(/\/+$/, '')
        return path === '/' ? '' : path
      } catch (error) {
        return ''
      }
    }

    function api(path) {
      return basePath() + '/dsh-wechat-writer' + path
    }

    function rootApi(path) {
      return basePath() + path
    }

    async function popoutBrowser() {
      try {
        var response = await fetch(rootApi('/api/ego/open-window'), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ url: 'https://mp.weixin.qq.com/' }),
        })
        var data = await response.json().catch(function () { return { ok: false } })
        return response.ok && data.ok
          ? { ok: true, message: '已弹出独立浏览器窗口，直接在窗口里扫码即可。' }
          : { ok: false, error: data.error || 'HTTP ' + response.status }
      } catch (error) {
        return { ok: false, error: String(error && error.message ? error.message : error) }
      }
    }

    async function get(path) {
      var response = await fetch(api(path), { cache: 'no-store' })
      var data = await response.json().catch(function () { return { ok: false, error: '接口返回不是 JSON' } })
      if (!response.ok && data && !data.error) data.error = 'HTTP ' + response.status
      return data
    }

    async function post(path, body) {
      var response = await fetch(api(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      })
      var data = await response.json().catch(function () { return { ok: false, error: '接口返回不是 JSON' } })
      if (!response.ok && data && !data.error) data.error = 'HTTP ' + response.status
      return data
    }

    var COLORS = {
      ink: 'var(--dsw-alias-label-primary, #1f2328)',
      sub: 'var(--dsw-alias-label-secondary, #6b7280)',
      line: 'var(--dsw-alias-border-secondary, #e5e7eb)',
      bg: 'var(--dsw-alias-bg-primary, #ffffff)',
      soft: 'var(--dsw-alias-bg-secondary, #f6f7f9)',
      brand: '#2f5d55',
      brandSoft: '#eef3f1',
      amber: '#b08a3e',
      amberSoft: '#fbf6ea',
      danger: '#b42318',
      dangerSoft: '#fef3f2',
    }

    var S = {
      page: { maxWidth: 940, margin: '0 auto', padding: '26px 28px 120px', height: '100%', overflowY: 'auto', boxSizing: 'border-box', color: COLORS.ink, fontFamily: 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' },
      title: { fontSize: 22, fontWeight: 700, margin: '0 0 4px' },
      sub: { fontSize: 13, lineHeight: 1.7, color: COLORS.sub, margin: '0 0 20px' },
      card: { border: '1px solid ' + COLORS.line, borderRadius: 12, padding: 18, marginBottom: 14, background: COLORS.bg },
      hero: { border: '1px solid ' + COLORS.line, borderRadius: 14, padding: 22, marginBottom: 16, background: COLORS.bg },
      label: { display: 'block', fontSize: 12, color: COLORS.sub, margin: '0 0 6px' },
      input: { width: '100%', boxSizing: 'border-box', padding: '9px 11px', border: '1px solid ' + COLORS.line, borderRadius: 7, fontSize: 13, background: COLORS.bg, color: COLORS.ink },
      textarea: { width: '100%', boxSizing: 'border-box', minHeight: 108, padding: '9px 11px', border: '1px solid ' + COLORS.line, borderRadius: 7, fontSize: 12, lineHeight: 1.7, background: COLORS.bg, color: COLORS.ink, resize: 'vertical', fontFamily: 'ui-monospace, Consolas, monospace' },
      row: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' },
      btn: { padding: '10px 18px', borderRadius: 8, border: '1px solid ' + COLORS.brand, background: COLORS.brand, color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 600 },
      ghost: { padding: '8px 14px', borderRadius: 8, border: '1px solid ' + COLORS.line, background: 'transparent', color: COLORS.ink, cursor: 'pointer', fontSize: 13 },
      link: { padding: 0, border: 'none', background: 'transparent', color: COLORS.brand, cursor: 'pointer', fontSize: 13, textDecoration: 'underline' },
      hint: { fontSize: 12, lineHeight: 1.7, color: COLORS.sub },
      pre: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: COLORS.soft, padding: 12, borderRadius: 8, fontSize: 11.5, lineHeight: 1.65, maxHeight: 260, overflow: 'auto', margin: 0, fontFamily: 'ui-monospace, Consolas, monospace' },
      chip: function (tone) {
        var map = {
          green: { color: COLORS.brand, background: COLORS.brandSoft },
          amber: { color: '#8a6114', background: COLORS.amberSoft },
          red: { color: COLORS.danger, background: COLORS.dangerSoft },
          gray: { color: COLORS.sub, background: COLORS.soft },
        }
        var style = map[tone] || map.gray
        return { display: 'inline-block', padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600, color: style.color, background: style.background }
      },
      step: function (status) {
        var color = status === 'done' ? COLORS.brand : status === 'running' ? COLORS.amber : status === 'failed' ? COLORS.danger : '#c4c8cf'
        return {
          display: 'flex', alignItems: 'flex-start', gap: 10, padding: '9px 10px', borderRadius: 8,
          background: status === 'running' ? COLORS.amberSoft : status === 'failed' ? COLORS.dangerSoft : 'transparent',
        }
      },
      dot: function (status) {
        var color = status === 'done' ? COLORS.brand : status === 'running' ? COLORS.amber : status === 'failed' ? COLORS.danger : '#c4c8cf'
        return {
          width: 9, height: 9, marginTop: 5, borderRadius: '50%', flex: 'none',
          background: status === 'pending' ? 'transparent' : color,
          border: '1.5px solid ' + color,
          boxSizing: 'border-box',
        }
      },
    }

    function Icon(props) {
      var size = (props && props.size) || 16
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H17l3 3v13.5A2.5 2.5 0 0 1 17.5 22h-11A2.5 2.5 0 0 1 4 19.5v-14Z' }),
        h('path', { d: 'M8 8.5h7M8 12.5h8M8 16.5h5' }),
      )
    }

    function formatTime(value) {
      if (!value) return '—'
      try {
        var date = new Date(value)
        var pad = function (n) { return String(n).padStart(2, '0') }
        return (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
      } catch (error) {
        return '—'
      }
    }

    function stepLabel(run) {
      if (!run || !run.steps) return ''
      var current = null
      for (var i = 0; i < run.steps.length; i++) {
        if (run.steps[i].id === run.step) current = run.steps[i]
      }
      return current ? current.label : ''
    }

    function runTone(run) {
      if (!run) return 'gray'
      if (run.state === 'running') return 'amber'
      if (run.state === 'done') return 'green'
      if (run.state === 'failed') return 'red'
      return 'gray'
    }

    function runTitle(run) {
      if (!run) return '待机'
      if (run.state === 'running') return '正在' + (stepLabel(run) || '工作')
      if (run.state === 'done') return '草稿已建好'
      if (run.state === 'failed') return '这次没写成'
      if (run.state === 'stopped') return '已停止'
      return '待机'
    }

    // Single source of truth for login-entry visibility. Re-evaluated from the
    // latest status on every poll; no cached first-render decision.
    function loginUi(status) {
      var login = (status && status.login) || {}
      var mode = login.mode === 'paste' ? 'paste' : 'browser'
      var available = login.browserAvailable !== false
      return {
        mode: mode,
        configured: Boolean(login.configured),
        valid: login.valid,
        message: login.message || '',
        tokenTail: login.tokenTail || '',
        browserAvailable: available,
        canScan: mode === 'browser' && available,
        canPaste: mode === 'paste',
        text: mode === 'browser'
          ? (login.configured ? (login.valid === false ? '扫码登录已失效，重新扫码即可' : '浏览器登录态已连接' + (login.tokenTail ? ' · token …' + login.tokenTail : '')) : '还没扫码登录')
          : (login.configured ? (login.valid === false ? '手动登录态已失效' : '手动登录态已连接') : '还没填手动登录态'),
      }
    }

    async function submitDecision(payload) {
      return post('/pending/decide', payload)
    }

    function candidateText(item) {
      return (item.title || '未命名') + '｜' + (item.show || '') + ' ' + (item.person || '')
    }

    function roleLabel(role) {
      if (role === 'user') return '你'
      if (role === 'error') return '错误'
      if (role === 'system') return '系统'
      return '写手'
    }

    function roleTone(role) {
      if (role === 'user') return 'green'
      if (role === 'error') return 'red'
      if (role === 'system') return 'gray'
      return 'amber'
    }

    function DecisionForm(props) {
      var pending = props.pending
      var compact = Boolean(props.compact)
      var onDone = props.onDone
      var candidates = (pending && pending.payload && pending.payload.candidates) || []
      var indexState = useState(0)
      var index = indexState[0]
      var setIndex = indexState[1]
      var noteState = useState('')
      var note = noteState[0]
      var setNote = noteState[1]
      var customState = useState('')
      var custom = customState[0]
      var setCustom = customState[1]
      var busyState = useState(false)
      var busy = busyState[0]
      var setBusy = busyState[1]
      var noticeState = useState('')
      var notice = noticeState[0]
      var setNotice = noticeState[1]

      async function decide(overrideIndex) {
        if (busy) return
        var chosenIndex = typeof overrideIndex === 'number' ? overrideIndex : index
        setBusy(true)
        setNotice('')
        try {
          var result = await submitDecision({ runId: pending.runId, index: chosenIndex, note: note, custom: custom })
          if (!result.ok) setNotice(result.error || '提交失败')
          else {
            setNotice('')
            onDone && onDone()
          }
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { style: { ...S.card, borderColor: '#cfe3dc', background: COLORS.brandSoft, marginBottom: compact ? 10 : 14 } },
        h('div', { style: { ...S.row, justifyContent: 'space-between', marginBottom: 8 } },
          h('div', { style: { fontSize: 13, fontWeight: 700 } }, '选题待你确认'),
          h('span', { style: S.chip('amber') }, busy ? '提交中…' : '已选 ' + (index + 1) + ' / ' + candidates.length),
        ),
        h('div', { style: S.hint }, (pending.payload && pending.payload.prompt) || '选一个候选继续写稿，也可以补充要求。'),
        candidates.map(function (item, i) {
          var chosen = index === i
          return h('div', {
            key: i,
            onClick: function () { if (!busy) setIndex(i) },
            style: { display: 'block', padding: '9px 10px', marginTop: 8, borderRadius: 8, border: '1px solid ' + (chosen ? COLORS.brand : COLORS.line), background: chosen ? COLORS.bg : 'transparent', cursor: 'pointer' },
          },
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'flex-start' } },
              h('input', { type: 'radio', name: 'ww-topic-' + pending.id, checked: chosen, onChange: function () { setIndex(i) }, style: { marginTop: 3 } }),
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontSize: 13, fontWeight: 600 } }, candidateText(item)),
                h('div', { style: { ...S.hint, marginTop: 3 } }, '反转：' + (item.reversal || '—')),
                h('div', { style: { ...S.hint, marginTop: 2 } }, '角度：' + (item.angle || '—')),
                item.risk ? h('div', { style: { ...S.hint, marginTop: 2 } }, '风险：' + item.risk) : null,
                h('button', {
                  type: 'button',
                  style: { ...S.ghost, marginTop: 6, padding: '5px 10px', fontSize: 12 },
                  disabled: busy,
                  onClick: function (event) { event.stopPropagation(); decide(i) },
                }, busy ? '提交中…' : '选这个继续'),
              ),
            ),
          )
        }),
        h('label', { style: { display: 'block', marginTop: 10 } },
          h('span', { style: S.label }, '补充写作要求（可留空，会写进下一步提示词）'),
          h('textarea', { style: { ...S.textarea, minHeight: 64 }, value: note, placeholder: '例如：这一篇不要写太狠，落点放在普通人的处境', onChange: function (e) { setNote(e.target.value) } }),
        ),
        h('label', { style: { display: 'block', marginTop: 8 } },
          h('span', { style: S.label }, '自定义选题（可留空；支持「剧名｜人物｜标题｜角度」）'),
          h('input', { style: S.input, value: custom, placeholder: '直接写标题也可以', onChange: function (e) { setCustom(e.target.value) } }),
        ),
        h('div', { style: { position: 'sticky', bottom: 0, marginTop: 10, padding: '10px 0 4px', background: COLORS.brandSoft } },
          h('button', { type: 'button', style: { ...S.btn, width: '100%' }, disabled: busy, onClick: busy ? undefined : function () { decide() } }, busy ? '提交中…' : '选定第 ' + (index + 1) + ' 个并继续写稿'),
          notice ? h('div', { style: { ...S.hint, marginTop: 8, color: COLORS.danger } }, notice) : null,
        ),
      )
    }

    function Setup(props) {
      var status = props.status
      var onDone = props.onDone
      var appIdState = useState('')
      var appId = appIdState[0]
      var setAppId = appIdState[1]
      var secretState = useState('')
      var secret = secretState[0]
      var setSecret = secretState[1]
      var loginState = useState('')
      var loginText = loginState[0]
      var setLoginText = loginState[1]
      var ui = loginUi(status)
      var modeState = useState(ui.mode)
      var loginMode = modeState[0]
      var setLoginMode = modeState[1]
      var dailyState = useState(true)
      var daily = dailyState[0]
      var setDaily = dailyState[1]
      var timeState = useState('09:00')
      var scheduleTime = timeState[0]
      var setScheduleTime = timeState[1]
      var startState = useState(true)
      var startNow = startState[0]
      var setStartNow = startState[1]
      var busyState = useState('')
      var busy = busyState[0]
      var setBusy = busyState[1]
      var noticeState = useState('')
      var notice = noticeState[0]
      var setNotice = noticeState[1]
      var detailState = useState(false)
      var showDetail = detailState[0]
      var setShowDetail = detailState[1]

      async function browserStart() {
        setBusy('browser')
        setNotice('')
        try {
          var popped = await popoutBrowser()
          var opened = await post('/login/browser/start', {})
          setNotice((popped.ok ? popped.message : '独立窗口弹出失败（' + (popped.error || '未知原因') + '），请在右侧 Agent 浏览器面板扫码。') + (opened.ok ? '' : ' 后端错误：' + (opened.error || '未知错误')))
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      async function browserFinish() {
        setBusy('browser')
        setNotice('正在等扫码，最多 110 秒。扫完后不用再点。')
        try {
          var result = await post('/login/browser/finish', {})
          if (result.ok) {
            setNotice('扫码成功。已读到 ' + result.published + ' 篇已发文章' + (result.error ? '；提醒：' + result.error : ''))
            if (startNow && !result.error && !result.accessError) {
              var started = await post('/run', {})
              if (!started.ok) setNotice('扫码成功，但启动写稿失败：' + (started.error || '未知错误'))
            }
            onDone()
          } else {
            setNotice(result.error || '还没读到登录态')
          }
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      async function save() {
        if (!appId.trim() || !secret.trim()) {
          setNotice('先把 AppID 和 AppSecret 填上。')
          return
        }
        if (loginMode === 'paste' && !loginText.trim()) {
          setNotice('把公众号后台的完整 URL 和 Cookie 一起粘进来。')
          return
        }
        setBusy('save')
        setNotice('')
        try {
          var saved = await post('/config/save', {
            appId: appId.trim(),
            appSecret: secret.trim(),
            loginMode: loginMode,
            loginText: loginMode === 'paste' ? loginText : '',
            schedule: { enabled: daily, time: scheduleTime },
          })
          if (!saved.ok) {
            setNotice(saved.error || '保存失败')
            return
          }
          var tested = await post('/config/test', {})
          var parts = []
          parts.push(tested.accessToken ? 'AppID / AppSecret 通过' : 'AppID / AppSecret 没过：' + (tested.error || '未知错误'))
          parts.push(tested.login ? '登录态有效，读到 ' + tested.published + ' 篇已发文章' : loginMode === 'browser' ? '还没扫码登录，点上面的「打开浏览器扫码登录」' : '登录态没过：' + (tested.loginError || '未知错误'))
          setNotice(parts.join('；'))
          if (startNow && tested.accessToken && tested.login) {
            var started = await post('/run', {})
            if (!started.ok) setNotice(parts.join('；') + '；启动失败：' + (started.error || '未知错误'))
          }
          onDone()
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      return h('div', null,
        h('div', { style: S.hero },
          h('div', { style: S.title }, '公众号自动写手'),
          h('div', { style: S.sub }, '配置一次，之后自动选题、写稿、去 AI 味、找剧照、排版、建公众号草稿。你不用再一步步点。'),
          h('div', { style: S.row, marginBottom: 16 },
            h('span', { style: S.chip('green') }, '一次配置'),
            h('span', { style: S.chip('gray') }, '每天自动写'),
            h('span', { style: S.chip('gray') }, '只建草稿，不群发'),
          ),
          h('label', { style: { display: 'block', marginBottom: 12 } },
            h('span', { style: S.label }, 'AppID'),
            h('input', { style: S.input, value: appId, placeholder: 'wx…', onChange: function (e) { setAppId(e.target.value) } }),
          ),
          h('label', { style: { display: 'block', marginBottom: 12 } },
            h('span', { style: S.label }, 'AppSecret'),
            h('input', { type: 'password', style: S.input, value: secret, placeholder: '公众号后台 → 开发 → 基本配置', onChange: function (e) { setSecret(e.target.value) } }),
          ),
          h('span', { style: S.label }, '公众号登录方式'),
          h('div', { style: { ...S.row, marginBottom: 12 } },
            h('button', { type: 'button', style: loginMode === 'browser' ? S.btn : S.ghost, onClick: function () { setLoginMode('browser') } }, '浏览器扫码（推荐）'),
            h('button', { type: 'button', style: loginMode === 'paste' ? S.btn : S.ghost, onClick: function () { setLoginMode('paste') } }, '手动粘贴 Cookie'),
          ),
          loginMode === 'browser' ? h('div', { style: { ...S.hint, background: COLORS.soft, borderRadius: 8, padding: 12, marginBottom: 14 } },
            '用 DSH 内置的 Agent 浏览器打开公众号后台，你扫一次码。Cookie 留在浏览器里，不写进本插件配置文件；自动写稿时用浏览器上下文读取已发文章，风控更低。',
            h('br'),
            !ui.browserAvailable ? h('span', { style: { color: COLORS.danger } }, '当前 profile 没装 dsh-ego-browser。请安装后重启 DSH，或改选「手动粘贴 Cookie」。') : null,
            h('div', { style: { ...S.row, marginTop: 10 } },
              h('button', { type: 'button', style: S.ghost, disabled: busy === 'browser', onClick: busy === 'browser' ? undefined : browserStart }, busy === 'browser' ? '等待中…' : '① 打开浏览器扫码登录'),
              h('button', { type: 'button', style: S.btn, disabled: busy === 'browser' || !ui.canScan, onClick: busy === 'browser' || !ui.canScan ? undefined : browserFinish }, busy === 'browser' ? '等待中…' : '② 完成扫码'),
            ),
          ) : h('div', null,
            h('label', { style: { display: 'block', marginBottom: 6 } },
              h('span', { style: S.label }, '公众号登录态（完整 URL + Cookie）'),
              h('textarea', { style: S.textarea, value: loginText, placeholder: '把下面两样一起粘进来：\n1. 公众号后台地址栏的完整 URL（里面带 token=…）\n2. 同一个请求的 Cookie（F12 → Network → 任意 cgi-bin 请求 → Request Headers → Cookie）', onChange: function (e) { setLoginText(e.target.value) } }),
            ),
            h('div', { style: { margin: '4px 0 14px' } },
              h('button', { type: 'button', style: S.link, onClick: function () { setShowDetail(!showDetail) } }, showDetail ? '收起获取方法' : '怎么拿登录态？'),
            ),
            showDetail ? h('div', { style: { ...S.hint, background: COLORS.soft, borderRadius: 8, padding: 12, marginBottom: 14 } },
              '1. 电脑浏览器登录 mp.weixin.qq.com。',
              h('br'),
              '2. 打开首页或任意一篇已发文章，地址栏里会有 token= 一串数字，复制整个 URL。',
              h('br'),
              '3. F12 打开开发者工具 → Network → 点任意一个 cgi-bin 请求 → 复制 Request Headers 里的 Cookie。',
              h('br'),
              '4. 把 URL 和 Cookie 一起粘到上面。编号「1、」「2、」会自动剥掉。登录态过期后重新粘一次。',
            ) : null,
          ),
          h('div', { style: { ...S.hint, marginBottom: 14 } }, '建草稿前，记得把本机公网 IP 加到公众号后台 → 开发 → 基本配置 → IP 白名单，否则会报 40164。'),
          h('div', { style: S.row, marginBottom: 12 },
            h('label', { style: { ...S.row, fontSize: 13, color: COLORS.ink, cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: daily, onChange: function (e) { setDaily(e.target.checked) } }),
              '每天自动写一篇',
            ),
            daily ? h('input', { type: 'time', value: scheduleTime, style: { ...S.input, width: 120 }, onChange: function (e) { setScheduleTime(e.target.value) } }) : null,
            h('label', { style: { ...S.row, fontSize: 13, color: COLORS.ink, cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: startNow, onChange: function (e) { setStartNow(e.target.checked) } }),
              '保存后立刻写一篇',
            ),
          ),
          h('button', { type: 'button', style: S.btn, disabled: busy === 'save', onClick: busy === 'save' ? undefined : save }, busy === 'save' ? '保存并测试中…' : '保存并开始自动化'),
          notice ? h('div', { style: { ...S.hint, marginTop: 12, color: notice.indexOf('没过') >= 0 || notice.indexOf('失败') >= 0 ? COLORS.danger : COLORS.brand } }, notice) : null,
        ),
        h('div', { style: S.card },
          h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 8 } }, '它会自动做什么'),
          h('div', { style: S.hint },
            '① 读公众号已发文章，避免人物和角度重复',
            h('br'),
            '② 选题，给出一个反常识判断',
            h('br'),
            '③ 按「[BRAND]」文风写 1700 到 2300 字',
            h('br'),
            '④ 自动去 AI 味，命中硬规则就重写',
            h('br'),
            '⑤ 找官方剧照和封面，检查排版',
            h('br'),
            '⑥ 上传图片，建公众号草稿',
          ),
        ),
      )
    }

    function Dashboard(props) {
      var status = props.status
      var onReload = props.onReload
      var run = status.run
      var running = Boolean(run && run.state === 'running')
      var ui = loginUi(status)
      var busyState = useState('')
      var busy = busyState[0]
      var setBusy = busyState[1]
      var noticeState = useState('')
      var notice = noticeState[0]
      var setNotice = noticeState[1]
      var showLogsState = useState(false)
      var showLogs = showLogsState[0]
      var setShowLogs = showLogsState[1]
      var showConfigState = useState(false)
      var showConfig = showConfigState[0]
      var setShowConfig = showConfigState[1]
      var appIdState = useState('')
      var appId = appIdState[0]
      var setAppId = appIdState[1]
      var secretState = useState('')
      var secret = secretState[0]
      var setSecret = secretState[1]
      var loginState = useState('')
      var loginText = loginState[0]
      var setLoginText = loginState[1]
      var scheduleTimeState = useState(status.schedule ? status.schedule.time : '09:00')
      var scheduleTime = scheduleTimeState[0]
      var setScheduleTime = scheduleTimeState[1]

      var steps = (run && run.steps) || []
      var done = 0
      for (var i = 0; i < steps.length; i++) if (steps[i].status === 'done') done++
      var progress = steps.length ? Math.round(done / steps.length * 100) : 0
      var logs = (run && run.logs) || []
      var shownLogs = showLogs ? logs : logs.slice(-6)
      var canPreview = Boolean(run && run.dir && (run.draft || steps.some(function (item) { return item.id === 'layout' && item.status === 'done' })))

      useEffect(function () {
        if (status.schedule) setScheduleTime(status.schedule.time || '09:00')
      }, [status.schedule && status.schedule.time])

      async function browserStart() {
        setBusy('browser')
        setNotice('')
        try {
          var popped = await popoutBrowser()
          var opened = await post('/login/browser/start', {})
          setNotice((popped.ok ? popped.message : '独立窗口弹出失败（' + (popped.error || '未知原因') + '），请在右侧 Agent 浏览器面板扫码。') + (opened.ok ? '' : ' 后端错误：' + (opened.error || '未知错误')))
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      async function popoutOnly() {
        setNotice('')
        var popped = await popoutBrowser()
        setNotice(popped.ok ? popped.message : '弹出独立窗口失败：' + (popped.error || '未知原因'))
      }

      async function browserFinish() {
        setBusy('browser')
        setNotice('正在等扫码，最多 110 秒。')
        try {
          var result = await post('/login/browser/finish', {})
          setNotice(result.ok ? '扫码成功，已读到 ' + result.published + ' 篇已发文章' : result.error || '还没读到登录态')
          onReload()
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      async function switchMode(mode) {
        setNotice('')
        try {
          var result = await post('/config/save', { loginMode: mode })
          if (!result.ok) setNotice(result.error || '切换失败')
          onReload()
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        }
      }

      async function start() {
        setBusy('run')
        setNotice('')
        try {
          var result = await post('/run', {})
          if (!result.ok) setNotice(result.error || '启动失败')
          onReload()
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      async function stop() {
        setBusy('stop')
        try {
          var result = await post('/stop', {})
          if (!result.ok) setNotice(result.error || '停止失败')
          onReload()
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      async function saveSchedule(enabled, time) {
        setNotice('')
        try {
          var result = await post('/config/save', { schedule: { enabled: enabled, time: time } })
          if (!result.ok) setNotice(result.error || '保存失败')
          onReload()
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        }
      }

      async function saveConfig() {
        if (!appId.trim() && !secret.trim() && !loginText.trim()) {
          setNotice('留空表示不修改，至少填一项。')
          return
        }
        setBusy('config')
        try {
          var saved = await post('/config/save', {
            appId: appId.trim(),
            appSecret: secret.trim(),
            loginText: loginText,
          })
          if (!saved.ok) {
            setNotice(saved.error || '保存失败')
            return
          }
          var tested = await post('/config/test', {})
          var parts = []
          parts.push(tested.accessToken ? 'AppID / AppSecret 通过' : 'AppID / AppSecret 没过：' + (tested.error || '未知错误'))
          parts.push(tested.login ? '登录态有效，读到 ' + tested.published + ' 篇已发文章' : '登录态没过：' + (tested.loginError || '未知错误'))
          setNotice(parts.join('；'))
          setAppId('')
          setSecret('')
          setLoginText('')
          onReload()
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      async function saveLoginText() {
        if (!loginText.trim()) {
          setNotice('先粘贴公众号后台 URL 和 Cookie。')
          return
        }
        setBusy('login')
        setNotice('')
        try {
          var saved = await post('/config/save', { loginText: loginText })
          if (!saved.ok) {
            setNotice(saved.error || '保存失败')
            return
          }
          var tested = await post('/config/test', {})
          setNotice(tested.login ? '登录态有效，读到 ' + tested.published + ' 篇已发文章' : '登录态没过：' + (tested.loginError || '未知错误'))
          setLoginText('')
          onReload()
        } catch (error) {
          setNotice(String(error && error.message ? error.message : error))
        } finally {
          setBusy('')
        }
      }

      function openPreview() {
        if (!run) return
        window.open(api('/preview/' + run.id + '/index.html'), '_blank', 'noopener')
      }

      return h('div', null,
        h('div', { style: S.hero },
          h('div', { style: { ...S.row, justifyContent: 'space-between', marginBottom: 8 } },
            h('div', { style: { fontSize: 20, fontWeight: 700 } }, runTitle(run)),
            h('span', { style: S.chip(runTone(run)) }, running ? '自动运行中' : run && run.state === 'done' ? '已完成' : run && run.state === 'failed' ? '失败' : '待机'),
          ),
          h('div', { style: S.sub, margin: '0 0 14px' },
            running
              ? '当前步骤：' + (stepLabel(run) || '准备中') + (run.article ? ' · 已写 ' + run.article.chars + ' 字' : '')
              : run && run.state === 'done'
                ? '《' + (run.article ? run.article.show : '') + '》' + (run.article ? run.article.person : '') + ' · ' + formatTime(run.finishedAt)
                : run && run.state === 'failed'
                  ? run.error
                  : '配置好了，点下面按钮就开始。之后每天到点会自己跑。',
          ),
          h('div', { style: { height: 6, background: COLORS.soft, borderRadius: 999, overflow: 'hidden', marginBottom: 16 } },
            h('div', { style: { height: '100%', width: progress + '%', background: running ? COLORS.amber : COLORS.brand, transition: 'width .4s ease' } }),
          ),
          h('div', { style: S.row },
            h('button', { type: 'button', style: { ...S.btn, opacity: running || busy === 'run' ? 0.55 : 1 }, disabled: running || busy === 'run', onClick: running || busy === 'run' ? undefined : start },
              running ? '正在写…' : busy === 'run' ? '启动中…' : '开始写下一篇'),
            running ? h('button', { type: 'button', style: S.ghost, onClick: stop }, busy === 'stop' ? '停止中…' : '停止') : null,
            canPreview ? h('button', { type: 'button', style: S.ghost, onClick: openPreview }, '预览正文') : null,
            run && run.state === 'done' ? h('a', { href: 'https://mp.weixin.qq.com/', target: '_blank', rel: 'noopener', style: { ...S.ghost, textDecoration: 'none', display: 'inline-block' } }, '打开公众号草稿箱') : null,
          ),
          notice ? h('div', { style: { ...S.hint, marginTop: 10, color: notice.indexOf('失败') >= 0 || notice.indexOf('没过') >= 0 ? COLORS.danger : COLORS.brand } }, notice) : null,
        ),

        status.pending && status.pending.type === 'topic'
          ? h(DecisionForm, { pending: status.pending, onDone: onReload })
          : null,

        h('div', { style: S.card },
          h('div', { style: { ...S.row, justifyContent: 'space-between', marginBottom: 8 } },
            h('div', { style: { fontSize: 13, fontWeight: 700 } }, '公众号登录'),
            h('span', { style: S.chip(ui.valid === false ? 'red' : ui.configured ? 'green' : 'amber') }, ui.valid === false ? '需重新登录' : ui.configured ? '已连接' : '未连接'),
          ),
          h('div', { style: S.hint },
            ui.text,
            ui.mode === 'browser' ? ' · Cookie 留在 Agent 浏览器，不写进插件配置' : ' · 手动模式',
          ),
          ui.canScan ? h('div', { style: { ...S.row, marginTop: 10 } },
            h('button', { type: 'button', style: S.ghost, disabled: busy === 'browser', onClick: busy === 'browser' ? undefined : browserStart }, busy === 'browser' ? '等待中…' : '① 打开浏览器扫码登录'),
            h('button', { type: 'button', style: S.btn, disabled: busy === 'browser', onClick: busy === 'browser' ? undefined : browserFinish }, busy === 'browser' ? '等待中…' : '② 完成扫码'),
            h('button', { type: 'button', style: S.link, onClick: popoutOnly }, '只弹出独立窗口'),
          ) : null,
          ui.mode === 'browser' && !ui.browserAvailable ? h('div', { style: { ...S.hint, marginTop: 8, color: COLORS.danger } }, '当前 profile 没装 dsh-ego-browser，无法扫码。请安装后重启 DSH，或改用手动登录。') : null,
          ui.canPaste ? h('div', { style: { marginTop: 10 } },
            h('textarea', { style: S.textarea, value: loginText, placeholder: '粘贴公众号后台完整 URL + Cookie', onChange: function (e) { setLoginText(e.target.value) } }),
            h('button', { type: 'button', style: { ...S.btn, marginTop: 8 }, disabled: busy === 'login', onClick: busy === 'login' ? undefined : saveLoginText }, busy === 'login' ? '保存中…' : '保存登录态'),
          ) : null,
        ),

        run && run.state === 'done' && run.draft ? h('div', { style: { ...S.card, borderColor: '#cfe3dc', background: COLORS.brandSoft } },
          h('div', { style: { fontSize: 13, fontWeight: 700, color: COLORS.brand, marginBottom: 6 } }, run.draft.title || run.article.title),
          h('div', { style: S.hint },
            '正文字数 ' + run.draft.chars + ' · 正文图 ' + run.draft.images + ' 张 · media_id ' + run.draft.mediaId,
            h('br'),
            run.draft.images === 0 ? '这次没找到正文剧照，只建了封面。去后台补几张图再发。' : '草稿已进公众号草稿箱，去后台看一眼，确认图片和排版再发。',
            run.draft.chars < 1600 ? h('span', null, h('br'), '这次字数偏少，发之前可以补一两段。') : null,
            run.dir ? h('span', null, h('br'), '本机目录 ' + run.dir) : null,
          ),
        ) : null,

        h('div', { style: S.card },
          h('div', { style: { fontSize: 13, fontWeight: 700, marginBottom: 10 } }, '运行进度'),
          steps.length ? steps.map(function (step) {
            return h('div', { key: step.id, style: S.step(step.status) },
              h('span', { style: S.dot(step.status) }),
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 10 } },
                  h('span', { style: { fontSize: 13, fontWeight: step.status === 'running' ? 600 : 400 } }, step.label),
                  h('span', { style: { fontSize: 11, color: COLORS.sub, flex: 'none' } }, step.status === 'done' ? '完成' : step.status === 'running' ? '进行中' : step.status === 'failed' ? '失败' : step.status === 'skipped' ? '跳过' : '等待'),
                ),
                step.detail ? h('div', { style: { fontSize: 11.5, color: COLORS.sub, marginTop: 3, wordBreak: 'break-word' } }, step.detail) : null,
              ),
            )
          }) : h('div', { style: S.hint }, '还没有跑过。点上面的「开始写下一篇」。'),
        ),

        logs.length ? h('div', { style: S.card },
          h('div', { style: { ...S.row, justifyContent: 'space-between', marginBottom: 10 } },
            h('div', { style: { fontSize: 13, fontWeight: 700 } }, '运行日志'),
            h('button', { type: 'button', style: S.link, onClick: function () { setShowLogs(!showLogs) } }, showLogs ? '收起' : '展开全部'),
          ),
          h('pre', { style: S.pre }, shownLogs.map(function (item) {
            var time = new Date(item.t)
            return (item.level === 'error' ? '[错误] ' : item.level === 'warn' ? '[提醒] ' : '') + time.toLocaleTimeString('zh-CN', { hour12: false }) + ' ' + item.text
          }).join('\n')),
        ) : null,

        h('div', { style: S.card },
          h('div', { style: { fontSize: 13, fontWeight: 700, marginBottom: 10 } }, '自动运行'),
          h('div', { style: S.row, marginBottom: 8 },
            h('label', { style: { ...S.row, fontSize: 13, cursor: 'pointer' } },
              h('input', {
                type: 'checkbox',
                checked: Boolean(status.schedule && status.schedule.enabled),
                onChange: function (e) { saveSchedule(e.target.checked, status.schedule ? status.schedule.time : scheduleTime) },
              }),
              '每天自动写一篇',
            ),
            h('input', {
              type: 'time',
              value: scheduleTime,
              style: { ...S.input, width: 120 },
              onChange: function (e) { setScheduleTime(e.target.value) },
              onBlur: function () { saveSchedule(Boolean(status.schedule && status.schedule.enabled), scheduleTime) },
            }),
          ),
          h('div', { style: S.hint },
            status.schedule && status.schedule.enabled
              ? '下一次：' + formatTime(status.schedule.nextAt) + '。到点 DSH 开着就会自己跑。'
              : '现在是手动模式。勾上左边的框就会每天到点自动跑。',
          ),
        ),

        h('div', { style: S.card },
          h('div', { style: { ...S.row, justifyContent: 'space-between' } },
            h('div', { style: { fontSize: 13, fontWeight: 700 } }, '连接与设置'),
            h('button', { type: 'button', style: S.link, onClick: function () { setShowConfig(!showConfig) } }, showConfig ? '收起' : '修改'),
          ),
          h('div', { style: { ...S.hint, marginTop: 8 } },
            'AppID ' + (status.appIdMasked || '未配置'),
            ' · ',
            (ui.mode === 'browser' ? '浏览器扫码' : '手动粘贴'),
            ' · ',
            status.login && status.login.configured
              ? (status.login.valid === false ? '登录态已失效' : status.login.valid === true ? '登录态有效' : '登录态待测试')
              : '登录态未配置',
            ' · ',
            '已缓存 ' + (status.publishedCount || 0) + ' 篇已发文章',
          ),
          ui.canScan
            ? h('div', { style: { ...S.row, marginTop: 10 } },
              h('button', { type: 'button', style: S.ghost, disabled: busy === 'browser', onClick: busy === 'browser' ? undefined : browserStart }, busy === 'browser' ? '等待中…' : '① 打开浏览器扫码登录'),
              h('button', { type: 'button', style: S.btn, disabled: busy === 'browser', onClick: busy === 'browser' ? undefined : browserFinish }, busy === 'browser' ? '等待中…' : '② 完成扫码'),
            )
            : null,
          showConfig ? h('div', { style: { marginTop: 14, borderTop: '1px solid ' + COLORS.line, paddingTop: 14 } },
            h('label', { style: { display: 'block', marginBottom: 10 } },
              h('span', { style: S.label }, 'AppID（留空不改）'),
              h('input', { style: S.input, value: appId, placeholder: status.appIdMasked || 'wx…', onChange: function (e) { setAppId(e.target.value) } }),
            ),
            h('label', { style: { display: 'block', marginBottom: 10 } },
              h('span', { style: S.label }, 'AppSecret（留空不改）'),
              h('input', { type: 'password', style: S.input, value: secret, placeholder: status.hasSecret ? '已保存，留空不改' : '公众号后台 → 开发 → 基本配置', onChange: function (e) { setSecret(e.target.value) } }),
            ),
            h('div', { style: { marginBottom: 10 } },
              h('span', { style: S.label }, '登录方式'),
              h('div', { style: S.row },
                h('button', { type: 'button', style: ui.mode === 'browser' ? S.btn : S.ghost, onClick: function () { switchMode('browser') } }, '浏览器扫码'),
                h('button', { type: 'button', style: ui.mode === 'paste' ? S.btn : S.ghost, onClick: function () { switchMode('paste') } }, '手动粘贴'),
              ),
            ),
            ui.canPaste
              ? h('label', { style: { display: 'block', marginBottom: 10 } },
                h('span', { style: S.label }, '公众号登录态（留空不改）'),
                h('textarea', { style: S.textarea, value: loginText, placeholder: '重新粘贴后台完整 URL + Cookie，登录态过期时用', onChange: function (e) { setLoginText(e.target.value) } }),
              )
              : h('div', { style: { ...S.hint, marginBottom: 10 } }, 'Cookie 保存在 Agent 浏览器 profile，本插件只存短时 token。切到浏览器模式会清空本地 Cookie。'),
            h('button', { type: 'button', style: S.btn, onClick: saveConfig }, busy === 'config' ? '保存中…' : '保存并测试'),
          ) : null,
        ),

        status.history && status.history.length ? h('div', { style: S.card },
          h('div', { style: { fontSize: 13, fontWeight: 700, marginBottom: 10 } }, '最近跑过的'),
          status.history.map(function (item) {
            return h('div', { key: item.id, style: { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '7px 0', borderTop: '1px solid ' + COLORS.line } },
              h('div', { style: { minWidth: 0 } },
                h('div', { style: { fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, item.title || '（没写成）'),
                h('div', { style: { fontSize: 11.5, color: COLORS.sub, marginTop: 2 } }, item.state === 'done' ? '草稿已建 · ' + item.chars + ' 字' : item.state === 'failed' ? (item.error || '失败') : '已停止'),
              ),
              h('div', { style: { fontSize: 11.5, color: COLORS.sub, flex: 'none' } }, formatTime(item.finishedAt)),
            )
          }),
        ) : null,
      )
    }

    function ChatPage() {
      var dataState = useState(null)
      var data = dataState[0]
      var setData = dataState[1]
      var selectedState = useState('')
      var selected = selectedState[0]
      var setSelected = selectedState[1]
      var historyState = useState([])
      var history = historyState[0]
      var setHistory = historyState[1]
      var errorState = useState('')
      var error = errorState[0]
      var setError = errorState[1]

      async function load() {
        try {
          var status = await get('/status')
          if (status.ok) setHistory(status.history || [])
          var path = selected ? '/conversation?runId=' + encodeURIComponent(selected) : '/conversation'
          var result = await get(path)
          if (result.ok) {
            setData(result)
            setError('')
          } else {
            setError(result.error || '读取会话失败')
          }
        } catch (fetchError) {
          setError(String(fetchError && fetchError.message ? fetchError.message : fetchError))
        }
      }

      useEffect(function () {
        load()
        var timer = setInterval(load, 2000)
        return function () { clearInterval(timer) }
      }, [selected])

      var messages = (data && data.messages) || []
      return h('div', { style: S.page },
        h('div', { style: { ...S.row, justifyContent: 'space-between', marginBottom: 14 } },
          h('div', null,
            h('div', { style: S.title }, '写作工作区'),
            h('div', { style: { ...S.sub, margin: 0 } }, '会话、对话流程和模型返回都在这里。选题时可直接在这里回复把控。'),
          ),
          data && data.pending ? h('span', { style: S.chip('amber') }, '等你回复') : h('span', { style: S.chip('gray') }, data && data.state ? data.state : '待机'),
        ),
        error ? h('div', { style: { ...S.hint, color: COLORS.danger, marginBottom: 12 } }, error) : null,
        h('div', { style: S.card },
          h('div', { style: { fontSize: 13, fontWeight: 700, marginBottom: 8 } }, '会话'),
          h('div', { style: S.row },
            h('button', { type: 'button', style: !selected ? S.btn : S.ghost, onClick: function () { setSelected('') } }, '当前任务'),
            history.map(function (item) {
              return h('button', {
                key: item.id,
                type: 'button',
                style: selected === item.id ? S.btn : S.ghost,
                onClick: function () { setSelected(item.id) },
              }, (item.title || '未写成') + ' · ' + formatTime(item.startedAt))
            }),
          ),
        ),
        data && data.pending && data.pending.type === 'topic'
          ? h(DecisionForm, { pending: data.pending, compact: true, onDone: load })
          : null,
        h('div', { style: S.card },
          h('div', { style: { fontSize: 13, fontWeight: 700, marginBottom: 10 } }, '对话流程'),
          messages.length ? messages.map(function (item, i) {
            return h('div', { key: item.id || (item.t + '-' + i), style: { padding: '9px 0', borderTop: i ? '1px solid ' + COLORS.line : 'none' } },
              h('div', { style: { ...S.row, justifyContent: 'space-between', marginBottom: 5 } },
                h('span', { style: S.chip(roleTone(item.role)) }, roleLabel(item.role) + (item.step ? ' · ' + item.step : '')),
                h('span', { style: { fontSize: 11, color: COLORS.sub } }, new Date(item.t).toLocaleTimeString('zh-CN', { hour12: false })),
              ),
              h('pre', { style: { ...S.pre, maxHeight: 360 } }, item.text),
            )
          }) : h('div', { style: S.hint }, '这个会话还没有流程记录。点「开始写下一篇」后，这里会逐步显示选题候选、模型返回和失败原因。'),
        ),
      )
    }

    function Page() {
      var statusState = useState(null)
      var status = statusState[0]
      var setStatus = statusState[1]
      var errorState = useState('')
      var error = errorState[0]
      var setError = errorState[1]

      async function load() {
        try {
          var data = await get('/status')
          if (data.ok) {
            setStatus(data)
            setError('')
          } else {
            setError(data.error || '读取状态失败')
          }
        } catch (fetchError) {
          setError(String(fetchError && fetchError.message ? fetchError.message : fetchError))
        }
      }

      useEffect(function () {
        load()
        var timer = setInterval(load, 3000)
        return function () { clearInterval(timer) }
      }, [])

      if (!status) {
        return h('div', { style: S.page },
          h('div', { style: S.title }, '公众号自动写手'),
          h('div', { style: S.hint }, error || '正在读取状态…'),
        )
      }

      return h('div', { style: S.page },
        h('div', { style: { ...S.row, justifyContent: 'space-between', marginBottom: 14 } },
          h('div', null,
            h('div', { style: S.title }, '公众号自动写手'),
            h('div', { style: { ...S.sub, margin: 0 } }, status.author || '[BRAND]'),
          ),
          h('span', { style: S.chip(status.configured ? 'green' : 'amber') }, status.configured ? '已配置' : '待配置'),
        ),
        error ? h('div', { style: { ...S.hint, color: COLORS.danger, marginBottom: 12 } }, error) : null,
        status.configured
          ? h(Dashboard, { status: status, onReload: load })
          : h(Setup, { status: status, onDone: load }),
      )
    }

    function ensureWorkspace(ctx, attempt) {
      var tries = attempt || 0
      var workspaces = ctx.get('workspaces') || ctx.workspaces
      if (!workspaces || typeof workspaces.create !== 'function') {
        if (tries < 12) setTimeout(function () { ensureWorkspace(ctx, tries + 1) }, 1000)
        return
      }
      get('/status').then(function (status) {
        if (!status || !status.ok || !status.workspacePath) {
          if (tries < 12) setTimeout(function () { ensureWorkspace(ctx, tries + 1) }, 1500)
          return
        }
        var snapshot = workspaces.list && workspaces.list.getSnapshot ? workspaces.list.getSnapshot() : null
        var existing = snapshot && snapshot.items
          ? snapshot.items.find(function (item) { return item.path === status.workspacePath })
          : null
        // create() is idempotent and refreshes the client workspace snapshot,
        // including sessionIds written by the host plugin.
        workspaces.create({ path: status.workspacePath }).then(function (workspace) {
          if (workspace && workspace.title !== '[BRAND]') {
            return workspaces.rename(workspace.workspaceId, '[BRAND]')
          }
        }).catch(function () {})
      }).catch(function () {})
    }

    function apply(ctx) {
      var slots = ctx.get('slots')
      if (slots) {
        slots.inject('main', function () {
          return slots.register({ name: 'main', key: PANEL_ID }, Page)
        })
        slots.inject('sidebar.panellist', function () {
          return slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 25, label: function () { return '公众号自动写手' } }, Icon)
        })
      }
      if (typeof ctx.inject === 'function') {
        try {
          ctx.inject(['workspaces'], function () { ensureWorkspace(ctx, 0) })
        } catch (error) {
          ensureWorkspace(ctx, 0)
        }
      } else {
        ensureWorkspace(ctx, 0)
      }
    }

    exports.apply = apply
    exports.inject = ['slots']
    exports.Page = Page
    exports.Icon = Icon
    return module.exports
  },
})
