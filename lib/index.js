/**
 * dsh-wallpaper-bg — portable Wallpaper Engine background bundle for DSH Web.
 *
 * Features:
 *   - plays a video wallpaper behind the chat UI (Range streaming);
 *   - scans Wallpaper Engine workshop folders (auto-detects Steam on Windows,
 *     configurable everywhere else) and lists video wallpapers;
 *   - injects a picker button above the settings trigger: click a thumbnail to
 *     switch instantly, choice persists across restarts;
 *   - makes app surfaces transparent with a readability scrim; modal dialogs
 *     stay opaque.
 *
 * Configuration (all optional) — <DSH_HOME|~/.dsh>/wallpaper-bg/config.json:
 *   { "id": "ws-123456", "workshop": "D:/.../workshop/content/431960", "icon": "C:/.../my.png" }
 *   - id:       remembered wallpaper (written by the picker);
 *   - workshop: workshop folder override when auto-detection fails;
 *   - icon:     image file for the picker button face (square looks best);
 *               omitted → neutral gradient + 🎨.
 */
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { stat, readdir, readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'

export const name = 'dsh-wallpaper-bg'
export const inject = ['webServer']

const VIDEO_RE = /\.(mp4|webm|m4v|mov|mkv|avi|wmv)$/i
const COVER_RE = /\.(jpg|jpeg|png|gif|webp)$/i
const ID_RE = /^ws-\d+$/

const MIME = {
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.wmv': 'video/x-ms-wmv',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
}

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const CONFIG_PATH = join(HOME, 'wallpaper-bg', 'config.json')

let cache = null // { items, byId }

// ---------- config ----------

async function readConfig() {
  const cfg = { id: null, workshop: null, icon: null, video: null }
  try {
    const raw = JSON.parse(await readFile(CONFIG_PATH, 'utf8'))
    if (typeof raw.id === 'string') cfg.id = raw.id
    if (typeof raw.workshop === 'string') cfg.workshop = raw.workshop
    if (typeof raw.icon === 'string') cfg.icon = raw.icon
    if (typeof raw.video === 'string') cfg.video = raw.video
  } catch { /* missing or broken → defaults */ }
  return cfg
}

async function writeConfig(patch) {
  const cfg = await readConfig()
  const next = { ...cfg, ...patch }
  try { await mkdir(join(HOME, 'wallpaper-bg'), { recursive: true }) } catch { /* exists */ }
  try { await writeFile(CONFIG_PATH + '.prev', await readFile(CONFIG_PATH)) } catch { /* first write */ }
  await writeFile(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8')
  return next
}

// ---------- Steam workshop auto-detection (Windows) ----------

function steamWorkshopDirs() {
  const found = []
  if (process.platform !== 'win32') return found
  let steamPath = null
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const m = /REG_SZ\s+(.+)$/m.exec(out)
    if (m) steamPath = m[1].trim()
  } catch { /* no registry entry */ }
  const libs = []
  if (steamPath !== null) {
    libs.push(steamPath)
    try {
      const vdf = readFileSync(join(steamPath, 'steamapps', 'libraryfolders.vdf'), 'utf8')
      const re = /"path"\s+"([^"]+)"/g
      let lm
      while ((lm = re.exec(vdf)) !== null) libs.push(lm[1].replace(/\\\\/g, '\\'))
    } catch { /* no vdf */ }
  }
  for (const lib of libs) {
    const ws = join(lib, 'steamapps', 'workshop', 'content', '431960')
    if (existsSync(ws)) found.push(ws)
  }
  return found
}

// ---------- scan ----------

async function scanWallpapers(roots) {
  const items = []
  const byId = new Map()
  const seen = new Set()
  for (const root of roots) {
    let dirs = []
    try { dirs = await readdir(root) } catch { continue }
    for (const name of dirs) {
      if (seen.has(name)) continue
      seen.add(name)
      const dir = join(root, name)
      let files = []
      try { files = await readdir(dir) } catch { continue }
      const id = 'ws-' + name
      const cover = files.some((f) => COVER_RE.test(f))
      const videos = files.filter((f) => VIDEO_RE.test(f))
      if (videos.length > 0) {
        let best = videos[0]
        let bestSize = -1
        for (const v of videos) {
          try {
            const s = (await stat(join(dir, v))).size
            if (s > bestSize) { bestSize = s; best = v }
          } catch { /* skip */ }
        }
        const item = { id, title: best.replace(VIDEO_RE, ''), type: 'video', cover, dir, file: best }
        items.push(item)
        byId.set(id, item)
        continue
      }
      let type = null
      if (files.includes('scene.pkg')) type = 'scene'
      else if (files.includes('project.json')) {
        try {
          const pj = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8'))
          if (pj.type === 'scene' || pj.type === 'web') type = pj.type
        } catch { /* skip */ }
      }
      if (type !== null) {
        const item = { id, title: '场景壁纸 · ' + name, type, cover, dir, file: null }
        items.push(item)
        byId.set(id, item)
      }
    }
  }
  cache = { items, byId }
  return cache
}

async function getRoots() {
  const cfg = await readConfig()
  const roots = []
  if (cfg.workshop !== null && existsSync(cfg.workshop)) roots.push(cfg.workshop)
  for (const r of steamWorkshopDirs()) roots.push(r)
  return roots
}

async function getCache() {
  if (cache === null) {
    const roots = await getRoots()
    await scanWallpapers(roots)
  }
  return cache
}

/** The wallpaper for /wallpaper-bg: remembered choice → first video → configured single file → none. */
async function resolveCurrent() {
  const cfg = await readConfig()
  const c = await getCache()
  if (cfg.id !== null && ID_RE.test(cfg.id)) {
    const item = c.byId.get(cfg.id)
    if (item !== undefined && item.type === 'video') return item
  }
  const first = c.items.find((i) => i.type === 'video')
  if (first !== undefined) return first
  if (cfg.video !== null && existsSync(cfg.video)) {
    return { id: 'custom', title: '自定义视频', type: 'video', cover: false, dir: null, file: cfg.video }
  }
  return null
}

// ---------- http helpers ----------

function parseRange(header, size) {
  if (typeof header !== 'string') return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (m === null) return null
  let start
  let end
  if (m[1] === '' && m[2] !== '') {
    const suffix = parseInt(m[2], 10)
    if (Number.isNaN(suffix) || suffix <= 0) return null
    start = Math.max(0, size - suffix)
    end = size - 1
  } else if (m[1] !== '') {
    start = parseInt(m[1], 10)
    end = m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1)
  } else {
    return null
  }
  if (start >= 0 && start <= end && start < size) return { start, end }
  return null
}

function pipeFile(req, res, filePath, range) {
  const stream = createReadStream(filePath, range ?? undefined)
  stream.on('error', () => { try { res.destroy() } catch { /* closed */ } })
  req.on('close', () => stream.destroy())
  stream.pipe(res)
}

async function serveVideo(req, res, filePath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain' })
    res.end('method not allowed')
    return
  }
  try {
    const info = await stat(filePath)
    const size = info.size
    const type = MIME[extname(filePath).toLowerCase()] ?? 'video/mp4'
    const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' }
    const range = parseRange(req.headers.range, size)
    if (range !== null) {
      res.writeHead(206, {
        ...base,
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
        'Content-Length': String(range.end - range.start + 1),
      })
      if (req.method === 'HEAD') { res.end(); return }
      pipeFile(req, res, filePath, range)
      return
    }
    res.writeHead(200, { ...base, 'Content-Length': String(size) })
    if (req.method === 'HEAD') { res.end(); return }
    pipeFile(req, res, filePath, null)
  } catch (error) {
    if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('wallpaper video unavailable')
  }
}

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try { resolve(chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) } catch (error) { reject(error) }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(body)
}

// ---------- page injection ----------

function buttonFaceCss(hasIcon) {
  if (hasIcon) {
    return '#wp-switch-btn span{position:absolute;inset:0;border-radius:50%;background-image:url(/wallpaper-btn-icon);background-size:cover;background-position:center;display:block;border:2px solid rgba(255,255,255,.28);transition:transform .18s ease}'
  }
  return '#wp-switch-btn span{position:absolute;inset:0;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:20px;background:linear-gradient(135deg,#4a6cf7,#8b5cf6);border:2px solid rgba(255,255,255,.28);transition:transform .18s ease}' +
    '#wp-switch-btn span::after{content:"🎨"}'
}

function buildInjection(hasIcon) {
  return (
    '<video data-dyn-wallpaper-bg autoplay muted loop playsinline aria-hidden="true" src="/wallpaper-bg"' +
    ' style="position:fixed;top:0;left:0;width:100vw;height:100vh;object-fit:cover;z-index:-1;pointer-events:none;background:#151517"></video>' +
    '<div data-dyn-wallpaper-scrim style="position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:-1;pointer-events:none"></div>' +
    '<style data-dyn-wallpaper>' +
    'body{--dsw-alias-bg-base:transparent!important;--dsw-alias-bg-layer-1:transparent!important;--dsw-alias-bg-layer-2:transparent!important;--dsw-alias-bg-layer-3:transparent!important;--dsw-specific-sidebar-fill:transparent!important;text-shadow:0 1px 2px rgba(255,255,255,.55)}' +
    'body[data-ds-dark-theme]{text-shadow:0 1px 3px rgba(0,0,0,.55),0 0 10px rgba(0,0,0,.28)}' +
    'div[data-dyn-wallpaper-scrim]{background:linear-gradient(90deg,rgba(255,255,255,.55) 0px,rgba(255,255,255,.42) 200px,rgba(255,255,255,.22) 340px,rgba(255,255,255,.06) 460px,transparent 560px),radial-gradient(130% 110% at 55% 42%,rgba(255,255,255,.42) 0%,rgba(255,255,255,.22) 50%,rgba(255,255,255,.04) 100%)}' +
    'body[data-ds-dark-theme] div[data-dyn-wallpaper-scrim]{background:linear-gradient(90deg,rgba(8,10,13,.62) 0px,rgba(8,10,13,.5) 200px,rgba(8,10,13,.28) 340px,rgba(8,10,13,.08) 460px,transparent 560px),radial-gradient(130% 110% at 55% 42%,rgba(8,10,13,.52) 0%,rgba(8,10,13,.3) 50%,rgba(8,10,13,.08) 100%)}' +
    'div[role=dialog][aria-modal=true]{background:rgba(255,255,255,.92)!important}' +
    'body[data-ds-dark-theme] div[role=dialog][aria-modal=true]{background:rgba(44,44,46,.92)!important}' +
    '#wp-switch-btn{width:38px;height:38px;border-radius:50%;border:none;cursor:pointer;background:transparent;padding:0;flex:none;display:block;margin:6px 0;position:relative;transition:transform .18s ease,filter .18s ease;filter:drop-shadow(0 2px 8px rgba(0,0,0,.45));animation:wp-pop .4s ease}' +
    buttonFaceCss(hasIcon) +
    '#wp-switch-btn:hover{transform:scale(1.12) rotate(-6deg)}' +
    '#wp-switch-btn:hover span{transform:scale(1.05)}' +
    '#wp-switch-btn:active{transform:scale(.88)}' +
    '@keyframes wp-pop{0%{transform:scale(0)}65%{transform:scale(1.12)}100%{transform:scale(1)}}' +
    '@keyframes wp-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}' +
    '#wp-panel{position:fixed;z-index:995;width:430px;max-width:calc(100vw - 24px);max-height:62vh;display:flex;flex-direction:column;border-radius:16px;background:rgba(26,27,31,.97);border:1px solid rgba(255,255,255,.15);box-shadow:0 16px 48px rgba(0,0,0,.55);overflow:hidden;font-size:13px;color:#e8e8ea;animation:wp-pop .18s ease}' +
    '#wp-panel .wp-head{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.1)}' +
    '#wp-panel .wp-head span{font-weight:600;font-size:14px;flex:1}' +
    '#wp-panel .wp-dice{font-size:12px;color:#9fd0ff;background:rgba(255,255,255,.08);border:none;border-radius:999px;padding:4px 12px;cursor:pointer;transition:background .15s ease,transform .15s ease}' +
    '#wp-panel .wp-dice:hover{background:rgba(255,255,255,.16)}' +
    '#wp-panel .wp-dice:active{transform:scale(.94)}' +
    '#wp-panel .wp-close{width:26px;height:26px;border:none;border-radius:50%;background:rgba(255,255,255,.08);color:#ccc;cursor:pointer;font-size:13px;line-height:1;transition:background .15s ease}' +
    '#wp-panel .wp-close:hover{background:rgba(255,255,255,.18)}' +
    '#wp-panel .wp-body{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:14px;overflow-y:auto;min-height:120px;max-height:52vh}' +
    '.wp-card{position:relative;display:flex;flex-direction:column;gap:6px;border:none;background:rgba(255,255,255,.05);border-radius:12px;padding:8px;cursor:pointer;color:#e8e8ea;transition:background .15s ease,transform .15s ease;font-family:inherit}' +
    '.wp-card:hover{background:rgba(255,255,255,.12);transform:translateY(-2px)}' +
    '.wp-card:active{transform:scale(.96)}' +
    '.wp-thumb{position:relative;display:block;aspect-ratio:16/10;border-radius:8px;overflow:hidden;background:linear-gradient(135deg,#3a3d46,#23252c)}' +
    '.wp-thumb img{width:100%;height:100%;object-fit:cover;display:block}' +
    '.wp-thumb.wp-noimg::after{content:"🎬";position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:22px}' +
    '.wp-tag{position:absolute;top:4px;right:4px;font-size:11px;border-radius:6px;padding:2px 7px;background:rgba(63,110,228,.92);color:#fff;pointer-events:none}' +
    '.wp-card.wp-current .wp-tag{background:rgba(46,160,67,.92)}' +
    '.wp-card.wp-scene{filter:grayscale(.6);opacity:.62}' +
    '.wp-card.wp-scene .wp-tag{background:rgba(120,120,130,.9)}' +
    '.wp-label{font-size:12px;line-height:16px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.wp-card.wp-shake{animation:wp-shake .28s ease}' +
    '</style>' +
    '<script data-dyn-wallpaper>' +
    '(function(){' +
    'var v=document.querySelector("video[data-dyn-wallpaper-bg]");' +
    'var p=function(){if(!v)return;var r=v.play();if(r&&r.catch)r.catch(function(){})};p();' +
    'document.addEventListener("pointerdown",p,{once:true});document.addEventListener("keydown",p,{once:true});' +
    'var btn=document.createElement("button");btn.type="button";btn.id="wp-switch-btn";btn.title="换壁纸";btn.setAttribute("aria-label","换壁纸");' +
    'var face=document.createElement("span");btn.appendChild(face);' +
    'var panel=null;var currentId=null;' +
    'function closePanel(){if(panel){panel.remove();panel=null}}' +
    'function markCurrent(id){currentId=id;var cells=document.querySelectorAll("#wp-panel .wp-card");for(var i=0;i<cells.length;i++){if(cells[i].getAttribute("data-id")===id){cells[i].classList.add("wp-current")}else{cells[i].classList.remove("wp-current")}}}' +
    'function setWallpaper(id){' +
    '  fetch("/wallpaper-set",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:id})})' +
    '  .then(function(r){return r.json()}).then(function(d){if(!d.ok)return;if(v){v.src="/wallpaper-video/"+id+"?t="+Date.now();v.play().catch(function(){})}markCurrent(id)}).catch(function(){})' +
    '}' +
    'function buildPanel(){' +
    '  panel=document.createElement("div");panel.id="wp-panel";' +
    '  var head=document.createElement("div");head.className="wp-head";' +
    '  var title=document.createElement("span");title.textContent="聊天背景";' +
    '  var dice=document.createElement("button");dice.type="button";dice.className="wp-dice";dice.textContent="随机换一张";' +
    '  var close=document.createElement("button");close.type="button";close.className="wp-close";close.textContent="✕";close.addEventListener("click",closePanel);' +
    '  head.appendChild(title);head.appendChild(dice);head.appendChild(close);' +
    '  var body=document.createElement("div");body.className="wp-body";' +
    '  panel.appendChild(head);panel.appendChild(body);document.body.appendChild(panel);' +
    '  var r=btn.getBoundingClientRect();' +
    '  panel.style.left=Math.min(r.right+10,window.innerWidth-442)+"px";' +
    '  panel.style.bottom=Math.max(window.innerHeight-r.top+8,12)+"px";' +
    '  fetch("/wallpaper-list").then(function(res){return res.json()}).then(function(d){' +
    '    body.textContent="";currentId=d.currentId;var items=d.items||[];' +
    '    if(items.length===0){body.textContent="没有找到可用壁纸";return}' +
    '    for(var i=0;i<items.length;i++)renderCard(body,items[i])' +
    '  }).catch(function(){body.textContent="壁纸列表加载失败"})' +
    '}' +
    'function renderCard(body,item){' +
    '  var card=document.createElement("button");card.type="button";card.className="wp-card";' +
    '  card.setAttribute("data-id",item.id);card.setAttribute("data-type",item.type);' +
    '  if(item.id===currentId)card.classList.add("wp-current");' +
    '  if(item.type!=="video")card.classList.add("wp-scene");' +
    '  var thumb=document.createElement("span");thumb.className="wp-thumb";' +
    '  if(item.cover){var img=document.createElement("img");img.src="/wallpaper-cover/"+item.id;img.alt="";img.addEventListener("error",function(){img.style.display="none";thumb.classList.add("wp-noimg")});thumb.appendChild(img)}else{thumb.classList.add("wp-noimg")}' +
    '  var tag=document.createElement("span");tag.className="wp-tag";' +
    '  if(item.type!=="video"){tag.textContent="场景型·不支持"}else if(item.id===currentId){tag.textContent="使用中"}' +
    '  var label=document.createElement("span");label.className="wp-label";label.textContent=item.title;' +
    '  card.appendChild(thumb);if(tag.textContent)card.appendChild(tag);card.appendChild(label);' +
    '  card.addEventListener("click",function(){if(item.type!=="video"){card.classList.add("wp-shake");setTimeout(function(){card.classList.remove("wp-shake")},300);return}setWallpaper(item.id)});' +
    '  body.appendChild(card)' +
    '}' +
    'btn.addEventListener("click",function(){if(panel){closePanel()}else{buildPanel()}});' +
    'document.addEventListener("keydown",function(e){if(e.key==="Escape")closePanel()});' +
    'var tries=0;var iv=setInterval(function(){' +
    '  var trig=document.querySelector("button[aria-haspopup=dialog][aria-expanded]");' +
    '  if(trig&&trig.parentNode){trig.parentNode.insertBefore(btn,trig);clearInterval(iv);return}' +
    '  if(++tries>150){btn.style.position="fixed";btn.style.left="10px";btn.style.bottom="120px";btn.style.zIndex="990";document.body.appendChild(btn);clearInterval(iv)}' +
    '},400);' +
    '})();' +
    '</script>'
  )
}

// ---------- plugin ----------

export function apply(ctx, config = {}) {
  const webServer = ctx.webServer
  const hasIcon = typeof config.icon === 'string' && config.icon.length > 0 && existsSync(config.icon)
  const injection = buildInjection(hasIcon)

  // /wallpaper-bg — the currently selected wallpaper.
  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/wallpaper-bg',
    handler: async (req, res) => {
      const item = await resolveCurrent()
      if (item === null) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('no wallpaper available'); return }
      await serveVideo(req, res, item.file !== null && item.dir !== null ? join(item.dir, item.file) : item.file)
    },
  }), 'wallpaper-bg: current video')

  // /wallpaper-list — wallpapers + current id.
  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/wallpaper-list',
    handler: async (req, res) => {
      if (req.method !== 'GET') { sendJson(res, 405, { ok: false }); return }
      cache = null // re-scan so newly subscribed wallpapers appear
      const c = await getCache()
      const current = await resolveCurrent()
      sendJson(res, 200, {
        ok: true,
        currentId: current === null ? null : current.id,
        items: c.items.map((i) => ({ id: i.id, title: i.title, type: i.type, cover: i.cover })),
      })
    },
  }), 'wallpaper-bg: list')

  // /wallpaper-current — the remembered id.
  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/wallpaper-current',
    handler: async (req, res) => {
      const current = await resolveCurrent()
      sendJson(res, 200, { id: current === null ? null : current.id })
    },
  }), 'wallpaper-bg: current id')

  // /wallpaper-set — POST {id} remembers the choice.
  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/wallpaper-set',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { ok: false }); return }
      try {
        const body = await readJsonBody(req, 64 * 1024)
        const id = typeof body.id === 'string' ? body.id : ''
        const c = await getCache()
        const item = c.byId.get(id)
        if (item === undefined || item.type !== 'video') { sendJson(res, 400, { ok: false, error: 'unknown wallpaper' }); return }
        await writeConfig({ id })
        sendJson(res, 200, { ok: true, id })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: String(error) })
      }
    },
  }), 'wallpaper-bg: set')

  // /wallpaper-video/<id> — stream one whitelisted video.
  ctx.effect(() => webServer.register({
    kind: 'prefix',
    path: '/wallpaper-video',
    handler: async (req, res) => {
      const pathname = decodeURIComponent((req.url ?? '').split('?')[0])
      const id = pathname.replace(/^\/+/, '').slice('wallpaper-video'.length).replace(/^\/+|\/+$/g, '')
      if (!ID_RE.test(id)) { res.writeHead(404); res.end(); return }
      const c = await getCache()
      const item = c.byId.get(id)
      if (item === undefined || item.type !== 'video') { res.writeHead(404); res.end(); return }
      await serveVideo(req, res, join(item.dir, item.file))
    },
  }), 'wallpaper-bg: video by id')

  // /wallpaper-cover/<id> — preview image.
  ctx.effect(() => webServer.register({
    kind: 'prefix',
    path: '/wallpaper-cover',
    handler: async (req, res) => {
      const pathname = decodeURIComponent((req.url ?? '').split('?')[0])
      const id = pathname.replace(/^\/+/, '').slice('wallpaper-cover'.length).replace(/^\/+|\/+$/g, '')
      if (!ID_RE.test(id)) { res.writeHead(404); res.end(); return }
      const c = await getCache()
      const item = c.byId.get(id)
      if (item === undefined || item.cover !== true) { res.writeHead(404); res.end(); return }
      try {
        const files = await readdir(item.dir)
        const cover = files.find((f) => COVER_RE.test(f))
        if (cover === undefined) { res.writeHead(404); res.end(); return }
        const filePath = join(item.dir, cover)
        const info = await stat(filePath)
        res.writeHead(200, {
          'Content-Type': MIME[extname(cover).toLowerCase()] ?? 'image/png',
          'Content-Length': String(info.size),
          'Cache-Control': 'public, max-age=3600',
        })
        if (req.method === 'HEAD') { res.end(); return }
        pipeFile(req, res, filePath, null)
      } catch (error) {
        res.writeHead(404)
        res.end()
      }
    },
  }), 'wallpaper-bg: covers')

  // /wallpaper-btn-icon — optional custom button face.
  ctx.effect(() => webServer.register({
    kind: 'exact',
    path: '/wallpaper-btn-icon',
    handler: async (req, res) => {
      if (!hasIcon) { res.writeHead(404); res.end(); return }
      try {
        const info = await stat(config.icon)
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': String(info.size),
          'Cache-Control': 'public, max-age=3600',
        })
        if (req.method === 'HEAD') { res.end(); return }
        pipeFile(req, res, config.icon, null)
      } catch (error) {
        res.writeHead(404)
        res.end()
      }
    },
  }), 'wallpaper-bg: button icon')

  // Inject background + scrim + picker into every index.html.
  ctx.effect(() => webServer.tapIndex((html) => {
    if (typeof html !== 'string' || html.indexOf('data-dyn-wallpaper-bg') >= 0) return html
    const idx = html.lastIndexOf('</body>')
    if (idx >= 0) return html.slice(0, idx) + injection + html.slice(idx)
    return html + injection
  }), 'wallpaper-bg: index injection')
}
