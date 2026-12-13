// 公开提单页 / 查询页的静态 HTML（不依赖前端构建产物，才能在没登录的情况下直接打开）。
// 从 domain.js 搬出来：那边有 2000 行上限，而这三张页面和「领域数据形状」没关系。
// 注意：页面里的 fetch 地址是相对路径（/studio-api/intake/...），部署在子路径下会失效。

/* 公开提单/查询页是独立 HTML，不经过面板的构建链：样式只能是这一份内联 CSS。
   以前三页各自硬编码浅色，系统开深色时还是白底（与面板的深色主题割裂）。
   现在统一走 CSS 变量 + prefers-color-scheme: dark，两套对比度都按 WCAG AA 取色。 */
const PAGE_STYLE = 'body{font-family:system-ui,sans-serif;margin:0;background:var(--bg);color:var(--fg)}'
  + 'main{max-width:640px;margin:40px auto;padding:24px;background:var(--card);border:1px solid var(--border);border-radius:12px}'
  + 'h1{font-size:18px;margin:0 0 8px}p.hint{color:var(--muted);font-size:13px;margin:0 0 16px}'
  + 'label{display:block;font-size:12px;color:var(--muted2);margin:12px 0 8px}'
  + 'input,textarea,select{width:100%;box-sizing:border-box;height:36px;padding:4px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px;background:var(--card);color:var(--fg)}'
  + 'textarea{height:140px;padding:8px 12px;resize:vertical}'
  + 'button{margin-top:16px;height:36px;padding:0 16px;border:0;border-radius:8px;background:var(--btn-bg);color:var(--btn-fg);font-size:13px;cursor:pointer}'
  + '#msg{margin-top:12px;font-size:13px;color:var(--ok)}#msg[data-bad=\"1\"]{color:var(--bad)}'
  + '#out{margin-top:16px;font-size:13px;line-height:1.7}#out b{font-size:16px}#out[data-bad=\"1\"]{color:var(--bad)}'
  + '.row{padding:12px 0;border-top:1px solid var(--border);font-size:13px;line-height:1.6}.row b{font-size:13px}'
  + '.tag{display:inline-block;padding:0 8px;border:1px solid var(--border);border-radius:999px;font-size:11px;color:var(--muted2);margin-left:8px}'
  + '.kv{color:var(--muted);font-size:12px}'
  + ':root{--bg:#fafafa;--fg:#18181b;--card:#fff;--border:#e4e4e7;--muted:#71717a;--muted2:#52525b;--btn-bg:#18181b;--btn-fg:#fafafa;--bad:#b91c1c;--ok:#0f766e;color-scheme:light dark}'
  + '@media (prefers-color-scheme:dark){:root{--bg:#18181b;--fg:#fafafa;--card:#27272a;--border:#3f3f46;--muted:#a1a1aa;--muted2:#d4d4d8;--btn-bg:#fafafa;--btn-fg:#18181b;--bad:#fca5a5;--ok:#5eead4}}'
export const MINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>My Requirements</title>
<style>${PAGE_STYLE}</style></head>
<body><main><h1>My Requirements</h1><p class="hint">Enter the contact you left when submitting; you can only see your own requests.</p>
<input id="contact" placeholder="Phone number or Feishu"><button id="go">Search</button><div id="msg"></div><div id="list"></div></main>
<script>const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));document.getElementById('go').onclick=async()=>{const msg=document.getElementById('msg');const list=document.getElementById('list');msg.textContent='';list.innerHTML='Searching…';try{const r=await fetch(location.pathname.replace(/\/intake\/mine$/,'')+'/intake/mine/query',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({contact:document.getElementById('contact').value})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Search failed');if(j.rows.length===0){list.innerHTML='<p class="kv">No records found. Make sure the contact matches what you entered when submitting.</p>';return}list.innerHTML=j.rows.map(v=>'<div class="row"><b>'+esc(v.code)+'</b><span class="tag">'+esc(v.statusLabel)+'</span><br>'+esc(v.title)+'<br><span class="kv">Open questions: '+esc(v.openQuestions)+' · Cards: '+esc(v.cards)+' (done '+esc(v.doneCards)+') · Last updated: '+esc(new Date(v.updatedAt||Date.now()).toLocaleString())+'</span></div>').join('')}catch(e){msg.textContent=e.message;list.innerHTML=''}}</script></body></html>`

export const STATUS_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Requirement Status</title>
<style>${PAGE_STYLE}</style></head>
<body><main style="max-width:560px"><h1>Check Requirement Status</h1><p class="hint">Use the requirement code you received on submission, plus the last 4 digits of your contact.</p>
<label>Requirement code</label><input id="code" placeholder="REQ-2026-001">
<label>Last 4 digits of contact</label><input id="contact" maxlength="8" placeholder="0000">
<button id="go">Search</button><div id="out"></div></main>
<script>const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));document.getElementById('go').onclick=async()=>{const out=document.getElementById('out');out.textContent='Searching…';try{const r=await fetch(location.pathname.replace(/\/intake\/status$/,'')+'/intake/query',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:document.getElementById('code').value,contact:document.getElementById('contact').value})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Search failed');out.removeAttribute('data-bad');out.innerHTML='<b>'+esc(j.code)+'</b><br>'+esc(j.title)+'<br><span class="kv">Status: '+esc(j.statusLabel)+(j.reviewStatus==='pending'?' (in review)':j.reviewStatus==='changes_requested'?' (changes requested)':'')+'<br>Open questions: '+esc(j.openQuestions)+'<br>Cards: '+esc(j.cards)+' (done '+esc(j.doneCards)+')<br>Last updated: '+esc(new Date(j.updatedAt||Date.now()).toLocaleString())+'</span>'}catch(e){out.setAttribute('data-bad','1');out.textContent=e.message}}</script></body></html>`

export const INTAKE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Submit a Requirement</title>
<style>${PAGE_STYLE}</style></head>
<body><main><h1>Submit a Requirement</h1><p class="hint">Describe the background and the expected outcome; Product will follow up to clarify. A REQ code is generated after submission.</p>
<label>Requirement title</label><input id="title" maxlength="200" placeholder="Describe the problem to solve in one sentence">
<label>Requirement description</label><textarea id="description" placeholder="How it is done today, what you want it to become, any hard constraints (time / compliance / systems)"></textarea>
<div style="display:flex;gap:12px"><div style="flex:1"><label>Your name</label><input id="requester" placeholder="Jane Doe"></div><div style="flex:1"><label>Department</label><input id="dept" placeholder="Finance"></div></div>
<label>Contact</label><input id="contact" placeholder="Phone or Feishu">
<label>Urgency</label><select id="priority"><option value="normal">Normal</option><option value="urgent">Urgent</option><option value="relaxed">Not urgent</option></select>
<button id="send">Submit</button><div id="msg"></div></main>
<script>document.getElementById('send').onclick=async()=>{const msg=document.getElementById('msg');const body={title:document.getElementById('title').value,description:document.getElementById('description').value,requester:document.getElementById('requester').value,dept:document.getElementById('dept').value,contact:document.getElementById('contact').value,priority:document.getElementById('priority').value};try{const r=await fetch(location.pathname.replace(/\/intake$/,'')+'/intake/requirement',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw new Error(j.error||'Submission failed');msg.removeAttribute('data-bad');msg.textContent='Submitted. Requirement code '+j.code+'. Product will follow up shortly.'}catch(e){msg.setAttribute('data-bad','1');msg.textContent=e.message}}</script></body></html>`
