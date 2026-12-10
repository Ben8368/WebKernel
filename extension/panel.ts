import {
  sleep, navigateSearchTab, AI_URL, parseCSV, readUtf8File,
  placesFromRows, makeJobs, statuses, exportCSV, jobFailureStatus,
} from './lib/workflow-data';
import {assertCoreReady,getCorePrompt,parseCoreReply} from './lib/core-client';
import {getBuildMetadata} from './lib/build-metadata';
import {formatReleaseTime} from './lib/release-time.mjs';
import {readXlsx} from './lib/xlsx';
import {readSearch} from './adapters/xhs';
import {doubaoPage} from './adapters/doubao';
const $=(id:string):any=>document.getElementById(id);
const defaults={card:'section.note-item, div.note-item',cover:'a.cover img, img.cover, a[href*="/explore/"] img, a[href*="/search_result/"] img',editor:'textarea.semi-input-textarea, textarea, [contenteditable="true"][role="textbox"], [contenteditable="true"][data-placeholder]',send:'[data-testid="chat_input_send_button"], [data-testid="send_button"], button[aria-label="发送"], button[title="发送"], [role="button"][aria-label="发送"], button[aria-label="Send"]',composer:'',attachments:'',reply:'[data-testid*="assistant"], [data-message-role="assistant"], [data-role="assistant"], [class*="markdown"]',delay:8,timeout:240};
const fields={card:'小红书笔记卡片',cover:'小红书卡片封面',editor:'豆包输入框',send:'豆包发送按钮',composer:'豆包输入区容器（可选）',attachments:'豆包单张附件预览（可选）',reply:'豆包回复区域',delay:'地点间隔（秒，至少 8）',timeout:'回复超时（秒，60–600）'};
type Job = ReturnType<typeof makeJobs>[number];
let jobs: Job[] = [];
let config={...defaults},running=false,stop=false,searchTab=null;
const hostTabId = document.documentElement.dataset.hostTabId;
const overlayHostTabId = hostTabId === undefined ? null : Number(hostTabId);
const unsavedResults = new Map<string, Map<string, Job>>();
let applyingChanges = false;
const setStatus=message=>{$('status').textContent=message;};
function setEngineStatus(state, message, detail='') {
  const badge = $('engine-badge');
  badge.dataset.state = state;
  badge.textContent = message;
  badge.title = detail || message;
}
async function ensureEngineReady() {
  setEngineStatus('checking', '引擎检查中', '正在检查 core 授权和核心算法');
  try {
    await assertCoreReady();
    setEngineStatus('ready', '引擎就绪', 'core 已授权，核心算法检查通过');
  } catch (error) {
    setEngineStatus('damaged', '引擎损坏', error.message || String(error));
    throw error;
  }
}
const storageKey='locationChecker_v1';
class StorageWriteError extends Error {}

async function persist() {
  try {
    await chrome.storage.local.set({[storageKey]: {jobs, config, searchTab}});
  } catch (error) {
    const message = /quota/i.test(String(error))
      ? '扩展存储已满。请先导出结果，再清空本机记录以腾出空间。'
      : '无法保存本机记录。请先导出结果，再重试。';
    throw new StorageWriteError(message, {cause: error});
  }
}

async function completeJob(job: Job, results) {
  Object.assign(job, {results, status: 'done', error: '', phase: ''});
  const attempts = unsavedResults.get(job.id) ?? new Map<string, Job>();
  try {
    await persist();
    attempts.delete(job.token);
    if (!attempts.size) unsavedResults.delete(job.id);
  } catch (error) {
    attempts.set(job.token, {...job});
    unsavedResults.set(job.id, attempts);
    throw error;
  }
}

function jobsForExport() {
  const exported = new Map(jobs.map(job => [job.id, job]));
  const historical: Job[] = [];
  for (const [id, attempts] of unsavedResults) {
    const current = exported.get(id);
    for (const [token, snapshot] of attempts) {
      if (current?.token !== token) {
        historical.push({...snapshot, status: 'historical'});
      } else if (current.status !== 'done') {
        exported.set(id, snapshot);
      }
    }
  }
  return [...exported.values(), ...historical];
}
function restoreState(saved) {
  jobs = Array.isArray(saved?.jobs) ? saved.jobs : [];
  config = {...defaults, ...saved?.config};
  searchTab = saved?.searchTab ?? null;
}
async function load(){restoreState((await chrome.storage.local.get(storageKey))[storageKey]);}
function interrupted() {
  const interruptedJobs = jobs.filter(job => job.status === 'running');
  for (const job of interruptedJobs) {
    job.status = jobFailureStatus(job.phase);
    job.error = '上次运行中断，请核对后恢复。';
  }
  return Boolean(interruptedJobs.length);
}
function elem(tag:string,text?:string,cls?:string):any{const e:any=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function safeLink(text,url){try{const u=new URL(url);if(u.protocol!=='https:'||!/(^|\.)(xiaohongshu\.com|xhscdn\.com|doubao\.com)$/.test(u.hostname))return null;const a=document.createElement('a');a.textContent=text;a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a;}catch{return null;}}
const phaseLabels = {sending: '发送给豆包', reply: '等待豆包回复'};

function render() {
  const done = jobs.filter(job => job.status === 'done').length;
  const failed = jobs.filter(job => ['failed', 'uncertain'].includes(job.status)).length;
  const pending = jobs.filter(job => job.status === 'pending').length;
  const busy = running;
  $('progress').max = jobs.length || 1;
  $('progress').value = done;
  $('stats').textContent = `总计 ${jobs.length} · 完成 ${done} · 待修复/核对 ${failed} · 待处理 ${pending}`;
  for (const id of ['file', 'places', 'add', 'start', 'clear', 'retry', 'save', 'defaults', 'login', 'consent']) {
    $(id).disabled = busy;
  }
  $('pause').disabled = !running;
  $('export').disabled = !jobs.length && !unsavedResults.size;
  $('jobs-empty').hidden = Boolean(jobs.length);
  for (const input of $('settings').querySelectorAll('input')) input.disabled = busy;

  const list = $('jobs');
  const opened = new Set([...list.querySelectorAll('details[open]')].map(details => details.dataset.job));
  const fragment = document.createDocumentFragment();
  for (const job of jobs) {
    const article = elem('article', undefined, 'job');
    const heading = elem('div', undefined, 'jobhead');
    heading.append(elem('strong', job.place), elem('span', statuses[job.status] || job.status, 'tag ' + job.status));
    article.append(heading);
    if (job.phase && job.status === 'running') article.append(elem('p', phaseLabels[job.phase] || job.phase, 'hint'));
    if (job.error) article.append(elem('p', job.error, 'hint job-error'));
    const attempts = unsavedResults.get(job.id);
    const unsaved = attempts?.get(job.token);
    if (unsaved && job.status !== 'done') {
      article.append(elem('p', '本次结果暂存在面板，关闭前请先导出。', 'hint job-error'));
    }
    if (attempts && attempts.size > (unsaved ? 1 : 0)) {
      article.append(elem('p', '历史核验结果暂存在面板，关闭前请先导出。', 'hint job-error'));
    }
    const conversation = safeLink('打开豆包会话', job.aiUrl);
    if (conversation) article.append(conversation);

    if (job.sources.length) {
      const details = elem('details', undefined, 'job-results');
      details.dataset.job = job.id;
      details.open = opened.has(job.id);
      details.append(elem('summary', `图片及核验结果（${job.sources.length}）`));
      for (const [index, source] of job.sources.entries()) {
        const results = job.status !== 'done' && unsaved ? unsaved.results : job.results;
        const result = results.find(item => item.index === index + 1);
        const label = result ? `${result.result} · ${result.confidence}` : '待核验';
        const box = elem('div', undefined, 'result');
        box.append(elem('strong', `${index + 1}. ${label}`));
        if (result) box.append(elem('p', result.reason));
        const links = elem('div', undefined, 'result-links');
        for (const link of [safeLink('原笔记', source.noteUrl), safeLink('图片', source.url)]) {
          if (link) links.append(link);
        }
        if (links.childElementCount) box.append(links);
        details.append(box);
      }
      article.append(details);
    }

    if (job.status === 'uncertain') {
      const actions = elem('div', undefined, 'actions');
      const read = elem('button', '读取已有豆包回复');
      read.disabled = busy;
      read.onclick = () => guard(() => recover(job.id));
      const retry = elem('button', '确认未发送 / 重新核验', 'danger');
      retry.disabled = busy;
      retry.onclick = () => guard(async () => {
        const current = jobs.find(item => item.id === job.id && item.status === 'uncertain');
        if (!current || !await confirmAction('请先检查原豆包会话。重新核验可能重复发送，确定继续？')) return;
        Object.assign(current, {status: 'pending', phase: '', sources: [], results: [], token: '', error: '', aiUrl: '', aiTab: null});
        await persist();
      });
      actions.append(read, retry);
      article.append(actions);
    }
    fragment.append(article);
  }
  list.replaceChildren(fragment);
}
function renderSettings(){const box=$('settings');box.replaceChildren();for(const [k,name] of Object.entries(fields)){const l=elem('label',name),i=elem('input');i.id='cfg_'+k;l.htmlFor=i.id;i.value=config[k];i.type=['delay','timeout'].includes(k)?'number':'text';box.append(l,i);}}
async function guard(fn, reportError = setStatus) {
  if (running || applyingChanges) return;
  applyingChanges = true;
  try {
    await navigator.locks.request('location-checker-run', {ifAvailable: true}, async lock => {
      if (!lock) throw Error('另一个浮窗正在执行任务，请稍后再试。');
      await load();
      try {
        if (interrupted()) await persist();
        await fn();
      } catch (error) {
        if (error instanceof StorageWriteError) {
          try {
            await load();
            interrupted();
          } catch {
            // Keep the in-memory snapshot available for export if reads fail too.
          }
        }
        throw error;
      }
    });
  } catch (error) {
    reportError(error.message || String(error));
  } finally {
    applyingChanges = false;
    render();
  }
}

let cancelConfirmation;
function confirmAction(message) {
  const dialog = $('confirmation');
  $('confirmation-message').textContent = message;
  return new Promise(resolve => {
    const listeners = new AbortController();
    function finish(accepted) {
      listeners.abort();
      cancelConfirmation = null;
      dialog.close();
      resolve(accepted);
    }
    cancelConfirmation = () => finish(false);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      finish(false);
    }, {signal: listeners.signal});
    dialog.addEventListener('submit', event => {
      event.preventDefault();
      finish(event.submitter?.value === 'accept');
    }, {signal: listeners.signal});
    dialog.showModal();
  });
}
async function addPlaces(places){const existing=new Set(jobs.map(j=>j.place));const fresh=places.filter(p=>!existing.has(p));if(fresh.some(p=>p.length>300))throw Error('地点名称不能超过300字');if(jobs.length+fresh.length>500)throw Error('队列最多500个地点，请分批');jobs.push(...makeJobs(fresh));await persist();render();setStatus(`新增 ${fresh.length} 个地点（自动去重）`);}
$('add').onclick=()=>guard(async()=>{await addPlaces([...new Set($('places').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))]);$('places').value='';});
$('file').onchange = async () => {
  const input = $('file');
  const file = input.files[0];
  if (!file) return;
  await guard(async () => {
    if (file.size > 20 * 1024 * 1024) throw Error('文件超过20 MB');
    const extension = file.name.split('.').pop().toLowerCase();
    let places;
    if (extension === 'xlsx') places = placesFromRows(await readXlsx(file));
    else if (extension === 'csv') places = placesFromRows(parseCSV(await readUtf8File(file)));
    else if (extension === 'txt') places = (await readUtf8File(file)).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    else throw Error('请使用 XLSX、UTF-8 CSV 或 TXT');
    await addPlaces([...new Set(places)]);
  });
  input.value = '';
};
$('login').onclick=()=>guard(async()=>{await chrome.tabs.create({url:'https://www.xiaohongshu.com/explore',active:true});await chrome.tabs.create({url:AI_URL,active:true});setStatus('请在两个平台完成登录，然后返回打开浮窗的网页开始核验。');});
function setSettingsStatus(message) {
  $('settings-status').hidden = false;
  $('settings-status').textContent = message;
}

$('save').onclick=()=>guard(async()=>{const cfg={...config};for(const k of Object.keys(fields)){const v=$('cfg_'+k).value.trim();if(['delay','timeout'].includes(k)){const n=Number(v),min=k==='delay'?8:60,max=k==='delay'?300:600;if(!Number.isInteger(n)||n<min||n>max)throw Error(`${fields[k]} 超出范围`);cfg[k]=n;}else{if(!v&&!['composer','attachments'].includes(k))throw Error(fields[k]+' 不能为空');if(v)document.querySelector(v);cfg[k]=v;}}config=cfg;await persist();setSettingsStatus('设置已保存');},setSettingsStatus);
$('defaults').onclick=()=>guard(async()=>{config={...defaults};await persist();renderSettings();setSettingsStatus('已恢复默认设置');},setSettingsStatus);
$('clear').onclick=()=>guard(async()=>{if(!await confirmAction('清空本机全部任务记录？豆包网页会话不会被删除。'))return;jobs=[];await persist();unsavedResults.clear();setStatus('记录已清空');});
$('retry').onclick=()=>guard(async()=>{let count=0;for(const j of jobs)if(j.status==='failed'){Object.assign(j,{status:'pending',phase:'',error:'',sources:[],results:[],token:'',aiUrl:'',aiTab:null});count++;}await persist();setStatus(`已重置 ${count} 个任务；发送状态不明的任务不会自动重试。`);});
$('export').onclick=()=>{const blob=new Blob([exportCSV(jobsForExport())],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=elem('a');a.href=url;a.download=`地点核验_${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);};
$('pause').onclick=()=>{stop=true;setStatus('正在暂停；已经发出的豆包请求无法撤回。');};
function checkStop(){if(stop)throw Error('用户暂停');}
async function waitFor(fn:()=>Promise<any>,ms:number,description:string):Promise<any>{const end=Date.now()+ms;let last='';while(Date.now()<end){checkStop();const value:any=await fn();if(value?.error)throw Error(value.error);if(value?.ok)return value.value;last=value?.reason||last;await sleep(1000);}throw Error(description+'超时'+(last?'：'+last:''));}
async function inject(tabId, func, args, world: 'MAIN' | 'ISOLATED'): Promise<any> {
  const [execution] = await chrome.scripting.executeScript({target: {tabId}, world, func, args});
  if (!execution || execution.result === undefined) throw Error('网页未返回数据，请检查标签页是否仍打开');
  return execution.result;
}
async function waitTab(tabId,host){return waitFor(async()=>{const t=await chrome.tabs.get(tabId);if(t.status!=='complete'||!t.url)return {};let u;try{u=new URL(t.url);}catch{return {};};if(u.hostname!==host)return {error:'网页跳转到其他站点，请检查登录状态'};return {ok:true,value:t};},45000,'网页加载');}
async function phase(j,p){j.phase=p;setStatus(`${j.place} · ${phaseLabels[p]||p}`);await persist();render();checkStop();}
async function openSearch(place) {
  const tab = await navigateSearchTab(place, searchTab, overlayHostTabId);
  searchTab = tab.id;
  await persist();
  await waitTab(tab.id, 'www.xiaohongshu.com');
  return tab.id;
}
async function downloadImage(s,i){checkStop();const u=new URL(s.url);if(u.protocol!=='https:'||!/(^|\.)(xhscdn\.com|xiaohongshu\.com)$/.test(u.hostname))throw Error('图片地址不在许可域名');const r=await fetch(u.href,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error(`第${i+1}张图片无法读取 (HTTP ${r.status})，不尝试绕过限制`);if(Number(r.headers.get('content-length'))>8*1024*1024)throw Error('图片超过8 MB');const reader=r.body.getReader(),chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8*1024*1024){await reader.cancel();throw Error('图片超过8 MB');}chunks.push(value);}let blob=new Blob(chunks,{type:(r.headers.get('content-type')||'').split(';')[0]});if(!['image/jpeg','image/png','image/webp','image/avif'].includes(blob.type))throw Error('图片格式不受支持：'+blob.type);const bitmap=await createImageBitmap(blob);try{if(bitmap.width<120||bitmap.height<120)throw Error('图片尺寸不足');if(blob.size>2*1024*1024||blob.type==='image/avif'){const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.86));if(!blob||blob.size>3*1024*1024)throw Error('图片压缩后仍过大');}}finally{bitmap.close();}const base64=await new Promise((resolve,reject)=>{const fr=new FileReader();fr.onload=()=>resolve(String(fr.result).split(',')[1]);fr.onerror=reject;fr.readAsDataURL(blob);});return {name:`image_${i+1}.${({ 'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})[blob.type]||'jpg'}`,type:blob.type,base64};}
const ai=(tab,action,payload={})=>inject(tab,doubaoPage,[action,config,payload],'MAIN');
async function readReply(j,tab,timeout){let prior='',stable=0,parsedText='';return waitFor(async()=>{const r=await ai(tab,'reply',{token:j.token});if(r.error)return r;if(r.url&&r.url!==j.aiUrl){j.aiUrl=r.url;await persist();}const raw=r.text||'';if(r.composerText?.includes(j.token)||!raw.includes(`END_${j.token}`)){stable=0;return {reason:'尚未获得符合格式的5张图片回复'};}stable=raw===prior?stable+1:1;prior=raw;if(stable<3||parsedText===raw)return {reason:'等待回复稳定'};parsedText=raw;const data=await parseCoreReply(raw,j.token);return data?{ok:true,value:data}:{reason:'尚未获得符合格式的5张图片回复'};},timeout,'豆包回复');}
async function runJob(j) {
  j.status = 'running';
  j.error = '';
  j.sources = [];
  j.results = [];
  j.token = 'LC' + crypto.randomUUID().replaceAll('-', '').slice(0, 20);

  await phase(j, '检查版本与核心仓库');
  await ensureEngineReady();
  await phase(j, '搜索小红书');
  const tab = await openSearch(j.place);
  let last = '', stable = 0;
  const images = await waitFor(async () => {
    const r = await inject(tab, readSearch, [j.place, config.card, config.cover], 'ISOLATED');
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
  await ensureEngineReady();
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
  const results = await readReply(j, aiTab.id, config.timeout * 1000);
  await completeJob(j, results);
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
$('start').onclick = () => guard(async () => {
  if (!$('consent').checked) throw Error('请确认图片使用及提交授权');
  const pending = jobs.filter(job => job.status === 'pending');
  if (!pending.length) throw Error('没有待处理地点');
  running = true;
  stop = false;
  render();
  try {
    for (const [index, job] of pending.entries()) {
      if (stop) break;
      try {
        await runJob(job);
      } catch (error) {
        if (error instanceof StorageWriteError) throw error;
        job.status = jobFailureStatus(job.phase);
        job.error = error.message || String(error);
        await persist();
        render();
        setStatus(`已暂停：${job.place}\n${job.error}`);
        return;
      }
      if (index + 1 < pending.length) {
        setStatus(`当前地点已完成，下一个地点将在 ${config.delay} 秒后开始`);
        for (let i = 0; i < config.delay && !stop; i++) await sleep(1000);
      }
    }
    if (jobs.every(job => job.status === 'done')) setStatus('全部地点已核验完成');
    else if (stop) setStatus('已暂停；可继续待处理任务。');
  } finally {
    running = false;
    stop = false;
    render();
  }
});

async function recover(id) {
  const job = jobs.find(item => item.id === id && item.status === 'uncertain');
  if (!job) return;
  await ensureEngineReady();
  running = true;
  stop = false;
  render();
  try {
    let tab;
    try {
      tab = await chrome.tabs.get(job.aiTab);
      if (!tab.url?.startsWith('https://www.doubao.com/chat')) tab = null;
    } catch {
      // A closed conversation tab can be reopened if its address was saved.
    }
    if (!tab) {
      if (!job.aiUrl || new URL(job.aiUrl).pathname.replace(/\/$/, '') === '/chat') {
        throw Error('原会话标签已关闭且无专属会话地址，请人工核对');
      }
      tab = await chrome.tabs.create({url: job.aiUrl, active: true});
    }
    await waitTab(tab.id, 'www.doubao.com');
    setStatus('只读取已有回复，不发送新消息');
    const results = await readReply(job, tab.id, Math.min(60000, config.timeout * 1000));
    await completeJob(job, results);
    setStatus('已恢复回复');
  } catch (error) {
    if (error instanceof StorageWriteError) throw error;
    job.error = error.message || String(error);
    await persist();
    setStatus('未能恢复：' + job.error);
  } finally {
    running = false;
    stop = false;
    render();
  }
}
const tabs = [...document.querySelectorAll<HTMLButtonElement>('.tab')];
function selectTab(active, {focus = false} = {}) {
  for (const tab of tabs) {
    const selected = tab === active;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !selected;
  }
  document.querySelector('main').scrollTop = 0;
  if (focus) active.focus();
}
for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => {
    if (tab.getAttribute('aria-selected') !== 'true') selectTab(tab);
  });
  tab.addEventListener('keydown', event => {
    const targets = {
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    selectTab(tabs[targets[event.key]], {focus: true});
  });
}

const themeKey = 'locationChecker_theme';
const systemTheme = matchMedia('(prefers-color-scheme: light)');
const pageOrigin = window.parent !== window ? location.ancestorOrigins[0] : null;
let pageTheme = new URLSearchParams(location.hash.slice(1)).get('theme');

function notifyOverlay(type, data = {}) {
  if (pageOrigin) window.parent.postMessage({type, ...data}, pageOrigin);
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const label = theme === 'light' ? '切换深色主题' : '切换浅色主题';
  $('theme-toggle').title = label;
  $('theme-toggle').setAttribute('aria-label', label);
  if (!document.body.hidden) notifyOverlay('location-checker:overlay-theme', {theme});
}
function syncTheme() {
  applyTheme(localStorage.getItem(themeKey) || (pageOrigin ? pageTheme : (systemTheme.matches ? 'light' : 'dark')));
}
syncTheme();
systemTheme.addEventListener('change', syncTheme);
window.addEventListener('storage', event => {
  if (event.key === themeKey || event.key === null) syncTheme();
});
$('theme-toggle').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  localStorage.setItem(themeKey, theme);
  applyTheme(theme);
};
$('preferences-open').onclick = () => {
  $('settings-status').hidden = true;
  $('preferences').showModal();
};
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
    notifyOverlay('location-checker:dismiss-overlay');
  }
});
window.addEventListener('message', event => {
  if (event.source !== window.parent || event.origin !== pageOrigin) return;
  if (event.data?.type === 'location-checker:hide-overlay') {
    cancelConfirmation?.();
    if ($('preferences').open) $('preferences').close();
  }
  if (event.data?.type === 'location-checker:show-overlay' && ['light', 'dark'].includes(event.data.theme)) {
    pageTheme = event.data.theme;
    syncTheme();
  }
});

const version = chrome.runtime.getManifest().version;
$('build-version').textContent = version;
$('status').textContent = `v${version}`;
$('status').title = `扩展版本 ${version}`;
getBuildMetadata().then(meta => {
  $('build-type').textContent = meta.signature ? '签名发布版' : '未签名开发版';
  for (const [id, timestamp] of [['build-release', meta.releasedAt], ['build-expiry', meta.expiresAt]]) {
    const time = formatReleaseTime(timestamp);
    if (!time) continue;
    $(id).textContent = time;
    $(id).hidden = false;
    $(id + '-label').hidden = false;
  }
}).catch(error => {
  $('build-type').textContent = error.message;
});

// The extension origin shares this lock across floating windows.
try {
  await navigator.locks.request('location-checker-run', {ifAvailable: true}, async lock => {
    await load();
    if (lock && interrupted()) await persist();
    if (!lock) setStatus('另一个浮窗正在处理任务。');
  });
} catch (error) {
  setStatus(error.message || String(error));
}
renderSettings();
render();
document.body.hidden = false;
ensureEngineReady().catch(() => {});
notifyOverlay('location-checker:overlay-theme', {theme: document.documentElement.dataset.theme});

chrome.storage.onChanged.addListener((changes, area) => {
  const saved = changes[storageKey];
  if (area !== 'local' || !saved || running || applyingChanges) return;
  restoreState(saved.newValue);
  render();
  if (!$('preferences').open) renderSettings();
});
