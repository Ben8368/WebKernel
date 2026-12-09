import {sleep,searchUrl,AI_URL,parseCSV,placesFromRows,makeJobs,statuses,exportCSV} from './lib/workflow-data.js';
import {assertCoreReady,getCorePrompt,parseCoreReply} from './lib/core-client.js';
import {getBuildMetadata} from './lib/build-metadata.js';
import {readXlsx} from './lib/xlsx.js';
import {readSearch} from './adapters/xhs.js';
import {doubaoPage} from './adapters/doubao.js';
const $=id=>document.getElementById(id);
const defaults={card:'section.note-item, div.note-item',cover:'a.cover img, img.cover, a[href*="/explore/"] img, a[href*="/search_result/"] img',editor:'textarea.semi-input-textarea, textarea, [contenteditable="true"][role="textbox"], [contenteditable="true"][data-placeholder]',send:'[data-testid="chat_input_send_button"], [data-testid="send_button"], button[aria-label="发送"], button[title="发送"], [role="button"][aria-label="发送"], button[aria-label="Send"]',composer:'',attachments:'',reply:'[data-testid*="assistant"], [data-message-role="assistant"], [data-role="assistant"], [class*="markdown"]',delay:8,timeout:240};
const fields={card:'小红书笔记卡片',cover:'小红书卡片封面',editor:'豆包输入框',send:'豆包发送按钮',composer:'豆包输入区容器（可选）',attachments:'豆包单张附件预览（可选）',reply:'豆包回复区域',delay:'地点间隔（秒，至少 8）',timeout:'回复超时（秒，60–600）'};
let jobs=[],config={...defaults},running=false,stop=false,searchTab=null,foreignRun=false;
let status='就绪';
const setStatus=s=>{$('status').textContent=status=s;};
const storageKey='locationChecker_v1';
async function persist(){await chrome.storage.local.set({[storageKey]:{jobs,config,searchTab}});}
async function load(){const obj=(await chrome.storage.local.get(storageKey))[storageKey];if(obj){jobs=Array.isArray(obj.jobs)?obj.jobs:[];config={...defaults,...obj.config};searchTab=obj.searchTab??null;}}
function interrupted(){for(const j of jobs)if(j.status==='running'){j.status=['sending','reply'].includes(j.phase)?'uncertain':'failed';j.error='上次运行中断，请核对后恢复。';}}
function elem(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function safeLink(text,url){try{const u=new URL(url);if(u.protocol!=='https:'||!/(^|\.)(xiaohongshu\.com|xhscdn\.com|doubao\.com)$/.test(u.hostname))return null;const a=elem('a',text);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a;}catch{return null;}}
function render(){const done=jobs.filter(j=>j.status==='done').length,failed=jobs.filter(j=>['failed','uncertain'].includes(j.status)).length;$('progress').max=jobs.length||1;$('progress').value=done;$('stats').textContent=`总计 ${jobs.length} · 完成 ${done} · 待修复/核对 ${failed} · 待处理 ${jobs.filter(j=>j.status==='pending').length}`;
  for(const id of ['file','places','add','start','clear','retry','save','defaults','login','consent'])$(id).disabled=running||foreignRun;
  $('pause').disabled=!running;$('export').disabled=!jobs.length;
  for(const e of $('settings').querySelectorAll('input'))e.disabled=running||foreignRun;
  const fragment=document.createDocumentFragment();for(const j of jobs){const article=elem('article'),head=elem('div',undefined,'jobhead');head.append(elem('strong',j.place),elem('span',statuses[j.status]||j.status,'tag '+j.status));article.append(head);
    if(j.phase&&j.status==='running')article.append(elem('div',j.phase,'hint'));if(j.error)article.append(elem('p',j.error,'hint failed'));
    if(j.aiUrl){const a=safeLink('打开豆包会话',j.aiUrl);if(a)article.append(a);}
    if(j.sources.length){const d=elem('details'),sum=elem('summary',`图片及核验结果 (${j.sources.length})`);d.append(sum);for(const [i,s] of j.sources.entries()){const r=j.results.find(x=>x.index===i+1),box=elem('div',undefined,'result');box.append(elem('strong',`${i+1}. ${r?r.result+' · '+r.confidence:'待核验'}`));if(r)box.append(elem('p',r.reason));const a=safeLink('原笔记',s.noteUrl),b=safeLink('图片',s.url);if(a)box.append(a);if(b)box.append(document.createTextNode('　'),b);d.append(box);}article.append(d);}
    if(j.status==='uncertain'){const b=elem('button','读取已有豆包回复','secondary');b.disabled=running||foreignRun;b.onclick=()=>guard(()=>recover(j.id));article.append(b);const c=elem('button','确认未发送 / 重新核验','danger');c.disabled=running||foreignRun;c.onclick=()=>guard(async()=>{if(!confirm('请先检查原豆包会话。重新核验可能重复发送，确定继续？'))return;const x=jobs.find(y=>y.id===j.id);Object.assign(x,{status:'pending',phase:'',sources:[],results:[],token:'',error:'',aiUrl:'',aiTab:null});await persist();render();});article.append(c);}
    fragment.append(article);} $('jobs').replaceChildren(fragment);
}
function renderSettings(){const box=$('settings');box.replaceChildren();for(const [k,name] of Object.entries(fields)){const l=elem('label',name),i=elem('input');i.id='cfg_'+k;l.htmlFor=i.id;i.value=config[k];i.type=['delay','timeout'].includes(k)?'number':'text';box.append(l,i);}}
async function guard(fn){if(running||foreignRun)return;try{await navigator.locks.request('location-checker-run',{ifAvailable:true},async lock=>{if(!lock)throw Error('另一个侧栏正在运行，请勿同时操作');await load();interrupted();await fn();});}catch(e){setStatus(e.message||String(e));}finally{render();}}
async function addPlaces(places){const existing=new Set(jobs.map(j=>j.place));const fresh=places.filter(p=>!existing.has(p));if(fresh.some(p=>p.length>300))throw Error('地点名称不能超过300字');if(jobs.length+fresh.length>500)throw Error('队列最多500个地点，请分批');jobs.push(...makeJobs(fresh));await persist();render();setStatus(`新增 ${fresh.length} 个地点（自动去重）`);}
$('add').onclick=()=>guard(async()=>{await addPlaces([...new Set($('places').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))]);$('places').value='';});
$('file').onchange=async()=>{const f=$('file').files[0];if(!f)return;await guard(async()=>{if(f.size>20*1024*1024)throw Error('文件超过20 MB');const ext=f.name.split('.').pop().toLowerCase();let list;if(ext==='xlsx')list=placesFromRows(await readXlsx(f));else if(ext==='csv')list=placesFromRows(parseCSV(await f.text()));else if(ext==='txt')list=(await f.text()).replace(/^\uFEFF/,'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);else throw Error('请使用 XLSX、UTF-8 CSV 或 TXT');await addPlaces([...new Set(list)]);});$('file').value='';};
$('login').onclick=()=>guard(async()=>{await chrome.tabs.create({url:'https://www.xiaohongshu.com/explore',active:true});await chrome.tabs.create({url:AI_URL,active:true});setStatus('请在两个平台完成登录，然后返回侧栏开始。');});
$('save').onclick=()=>guard(async()=>{const cfg={...config};for(const k of Object.keys(fields)){const v=$('cfg_'+k).value.trim();if(['delay','timeout'].includes(k)){const n=Number(v),min=k==='delay'?8:60,max=k==='delay'?300:600;if(!Number.isInteger(n)||n<min||n>max)throw Error(`${fields[k]} 超出范围`);cfg[k]=n;}else{if(!v&&!['composer','attachments'].includes(k))throw Error(fields[k]+' 不能为空');if(v)document.querySelector(v);cfg[k]=v;}}config=cfg;await persist();setStatus('设置已保存');});
$('defaults').onclick=()=>guard(async()=>{config={...defaults};await persist();renderSettings();setStatus('已恢复默认设置');});
$('clear').onclick=()=>guard(async()=>{if(!confirm('清空本机全部任务记录？豆包网页会话不会被删除。'))return;jobs=[];await persist();setStatus('记录已清空');});
$('retry').onclick=()=>guard(async()=>{let count=0;for(const j of jobs)if(j.status==='failed'){Object.assign(j,{status:'pending',phase:'',error:'',sources:[],results:[],token:'',aiUrl:'',aiTab:null});count++;}await persist();setStatus(`已重置 ${count} 个任务；发送状态不明的任务不会自动重试。`);});
$('export').onclick=()=>{const blob=new Blob([exportCSV(jobs)],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=elem('a');a.href=url;a.download=`地点核验_${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);};
$('pause').onclick=()=>{stop=true;setStatus('正在暂停；已经发出的豆包请求无法撤回。');};
function checkStop(){if(stop)throw Error('用户暂停');}
async function waitFor(fn,ms,description){const end=Date.now()+ms;let last='';while(Date.now()<end){checkStop();const value=await fn();if(value?.error)throw Error(value.error);if(value?.ok)return value.value;last=value?.reason||last;await sleep(1000);}throw Error(description+'超时'+(last?'：'+last:''));}
async function inject(tabId,func,args){const [r]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func,args});if(!r||r.result===undefined)throw Error('网页未返回数据，请检查标签页是否仍打开');return r.result;}
async function waitTab(tabId,host){return waitFor(async()=>{const t=await chrome.tabs.get(tabId);if(t.status!=='complete'||!t.url)return {};let u;try{u=new URL(t.url);}catch{return {};};if(u.hostname!==host)return {error:'网页跳转到其他站点，请检查登录状态'};return {ok:true,value:t};},45000,'网页加载');}
async function phase(j,p){j.phase=p;setStatus(`${j.place} · ${p}`);await persist();render();checkStop();}
async function openSearch(place){let t;if(searchTab!==null){try{t=await chrome.tabs.get(searchTab);if(new URL(t.url).hostname!=='www.xiaohongshu.com')t=null;}catch{t=null;}}if(!t)t=await chrome.tabs.create({url:searchUrl(place),active:true});else t=await chrome.tabs.update(t.id,{url:searchUrl(place),active:true});searchTab=t.id;await persist();await waitTab(t.id,'www.xiaohongshu.com');return t.id;}
async function downloadImage(s,i){checkStop();const u=new URL(s.url);if(u.protocol!=='https:'||!/(^|\.)(xhscdn\.com|xiaohongshu\.com)$/.test(u.hostname))throw Error('图片地址不在许可域名');const r=await fetch(u.href,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error(`第${i+1}张图片无法读取 (HTTP ${r.status})，不尝试绕过限制`);if(Number(r.headers.get('content-length'))>8*1024*1024)throw Error('图片超过8 MB');const reader=r.body.getReader(),chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8*1024*1024){await reader.cancel();throw Error('图片超过8 MB');}chunks.push(value);}let blob=new Blob(chunks,{type:(r.headers.get('content-type')||'').split(';')[0]});if(!['image/jpeg','image/png','image/webp','image/avif'].includes(blob.type))throw Error('图片格式不受支持：'+blob.type);const bitmap=await createImageBitmap(blob);try{if(bitmap.width<120||bitmap.height<120)throw Error('图片尺寸不足');if(blob.size>2*1024*1024||blob.type==='image/avif'){const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.86));if(!blob||blob.size>3*1024*1024)throw Error('图片压缩后仍过大');}}finally{bitmap.close();}const base64=await new Promise((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(String(fr.result).split(',')[1]);fr.onerror=reject;fr.readAsDataURL(blob);});return {name:`image_${i+1}.${({ 'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})[blob.type]||'jpg'}`,type:blob.type,base64};}
const ai=(tab,action,payload={})=>inject(tab,doubaoPage,[action,config,payload]);
async function readReply(j,tab,timeout){let prior='',stable=0,parsedText='';return waitFor(async()=>{const r=await ai(tab,'reply',{token:j.token});if(r.error)return r;if(r.url&&r.url!==j.aiUrl){j.aiUrl=r.url;await persist();}const raw=r.text||'';if(r.composerText?.includes(j.token)||!raw.includes(`END_${j.token}`)){stable=0;return {reason:'尚未获得符合格式的5张图片回复'};}stable=raw===prior?stable+1:1;prior=raw;if(stable<3||parsedText===raw)return {reason:'等待回复稳定'};parsedText=raw;const data=await parseCoreReply(raw,j.token);return data?{ok:true,value:data}:{reason:'尚未获得符合格式的5张图片回复'};},timeout,'豆包回复');}
async function runJob(j) {
  j.status = 'running';
  j.error = '';
  j.sources = [];
  j.results = [];
  j.token = 'LC' + crypto.randomUUID().replaceAll('-', '').slice(0, 20);

  await phase(j, '检查版本与核心仓库');
  await assertCoreReady();
  await phase(j, '搜索小红书');
  const tab = await openSearch(j.place);
  let last = '', stable = 0;
  const images = await waitFor(async () => {
    const r = await inject(tab, readSearch, [j.place, config.card, config.cover]);
    if (r.error) return r;
    if (r.images?.length !== 5) {
      stable = 0;
      return { reason: `识别到 ${r.images?.length || 0}/5 张有效封面，卡片 ${r.cards || 0}` };
    }
    const key = r.images.map(x => x.url).join('|');
    stable = key === last ? stable + 1 : 1;
    last = key;
    return stable >= 3 ? { ok: true, value: r.images } : {};
  }, 45000, '小红书图片搜索');

  j.sources = images;
  await phase(j, '读取5张图片');
  const files = [];
  for (const [i, source] of images.entries()) files.push(await downloadImage(source, i));

  await phase(j, '打开豆包新聊天');
  const aiTab = await chrome.tabs.create({ url: AI_URL, active: true });
  j.aiTab = aiTab.id;
  j.aiUrl = AI_URL;
  await persist();
  await waitTab(aiTab.id, 'www.doubao.com');
  await waitFor(async () => {
    const x = await ai(aiTab.id, 'inspect');
    if (x.error) return x;
    if (!x.ready) return { reason: x.reason };
    if (x.count || x.draft?.trim()) return { error: '豆包新聊天不为空，停止以保护现有草稿' };
    return { ok: true };
  }, 35000, '豆包输入区');

  await phase(j, '获取核心核验提示词');
  const prompt = await getCorePrompt(j.place, j.token);
  await phase(j, '上传5张图片');
  const uploaded = await ai(aiTab.id, 'upload', { files });
  if (uploaded.error) throw Error(uploaded.error);
  let ready = 0;
  await waitFor(async () => {
    const x = await ai(aiTab.id, 'inspect');
    if (x.error) return x;
    if (x.count > 5) return { error: '豆包检测到超过5张附件，未发送' };
    ready = x.count === 5 && !x.busy ? ready + 1 : 0;
    return ready >= 3 ? { ok: true } : { reason: `附件预览 ${x.count ?? 0}/5` };
  }, 90000, '上传确认');

  await phase(j, '填写核验提示词');
  const filled = await ai(aiTab.id, 'fill', { prompt, token: j.token });
  if (filled.error || !filled.filled) throw Error(filled.error || '提示词未成功写入');
  await waitFor(async () => {
    const x = await ai(aiTab.id, 'inspect');
    if (x.error) return x;
    return x.enabled && x.count === 5 && !x.busy && x.draft?.includes(j.token)
      ? { ok: true }
      : { reason: '等待发送按钮及5张附件就绪' };
  }, 20000, '发送准备');

  await phase(j, '检查发送授权');
  await assertCoreReady();
  // Persist the transition before clicking so recovery can distinguish a possible send.
  await phase(j, 'sending');
  const sent = await ai(aiTab.id, 'send', { token: j.token });
  if (sent.error) {
    j.phase = '发送前检查失败';
    await persist();
    throw Error(sent.error);
  }
  if (!sent.clicked) throw Error('发送状态不明确');

  await phase(j, 'reply');
  j.results = await readReply(j, aiTab.id, config.timeout * 1000);
  j.status = 'done';
  j.error = '';
  j.phase = '';
  await persist();
  render();
  setStatus(`${j.place} · 已完成`);

  // Keep the conversation accessible from history when closing its tab.
  if (j.aiUrl && new URL(j.aiUrl).pathname.replace(/\/$/, '') !== '/chat') {
    try {
      await chrome.tabs.remove(aiTab.id);
      j.aiTab = null;
      await persist();
    } catch {}
  }
}
$("start").onclick=()=>guard(async()=>{if(!$('consent').checked)throw Error('请确认图片使用及提交授权');if(!jobs.some(j=>j.status==='pending'))throw Error('没有待处理地点');running=true;stop=false;render();try{for(const j of jobs.filter(j=>j.status==='pending')){if(stop)break;try{await runJob(j);}catch(e){j.status=['sending','reply'].includes(j.phase)?'uncertain':'failed';j.error=e.message||String(e);await persist();render();setStatus(`已暂停：${j.place}\n${j.error}`);break;}if(jobs.some(x=>x.status==='pending')){setStatus(`当前地点已完成，下一个地点将在 ${config.delay} 秒后开始`);for(let i=0;i<config.delay&&!stop;i++)await sleep(1000);}}if(!jobs.some(j=>j.status==='pending')&&jobs.every(j=>j.status==='done'))setStatus('全部地点已核验完成');else if(stop)setStatus('已暂停；可继续待处理任务。');}finally{running=false;stop=false;render();}});
async function recover(id){const j=jobs.find(x=>x.id===id);if(!j||j.status!=='uncertain')return;await assertCoreReady();running=true;stop=false;render();try{let tab;try{tab=await chrome.tabs.get(j.aiTab);if(!tab.url.startsWith('https://www.doubao.com/chat'))tab=null;}catch{}if(!tab){if(!j.aiUrl||new URL(j.aiUrl).pathname.replace(/\/$/,'')==='/chat')throw Error('原会话标签已关闭且无专属会话地址，请人工核对');tab=await chrome.tabs.create({url:j.aiUrl,active:true});}await waitTab(tab.id,'www.doubao.com');setStatus('只读取已有回复，不发送新消息');j.results=await readReply(j,tab.id,Math.min(60000,config.timeout*1000));j.status='done';j.error='';j.phase='';await persist();setStatus('已恢复回复');}catch(e){j.error=e.message;await persist();setStatus('未能恢复：'+e.message);}finally{running=false;stop=false;render();}}
// A lock prevents duplicate automation if multiple browser windows have a sidebar open.
await navigator.locks.request('location-checker-run',{ifAvailable:true},async lock=>{await load();if(lock){interrupted();await persist();}else{foreignRun=true;setStatus('其他侧栏正在执行任务。完成后请重新打开本侧栏。');}});renderSettings();render();getBuildMetadata().then(meta=>{if(meta.expiresAt)setStatus(`本构建有效至 ${meta.expiresAt} (UTC)`);}).catch(e=>setStatus(e.message));
