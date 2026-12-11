export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const searchUrl = place => `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(place)}&source=web_search_source_normal`;
export const AI_URL = 'https://www.doubao.com/chat/';

export async function navigateSearchTab(place: string, savedTabId: number | null, hostTabId: number | null) {
  let reusable = false;
  if (savedTabId !== null && savedTabId !== hostTabId) {
    try {
      const tab = await chrome.tabs.get(savedTabId);
      const url = new URL(tab.url);
      reusable = url.protocol === 'https:' && url.hostname === 'www.xiaohongshu.com';
    } catch {
      // Closed tabs and tabs without a readable URL cannot be reused.
    }
  }
  const options = {url: searchUrl(place), active: true};
  return reusable ? chrome.tabs.update(savedTabId, options) : chrome.tabs.create(options);
}

export async function readUtf8File(file: Blob): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    if (!text.includes('\0')) return text;
  } catch {
    // Invalid UTF-8 must not silently become a different location.
  }
  throw new Error('文件编码有误，请另存为 UTF-8 格式后重新导入，或直接使用 XLSX。');
}

export function jobFailureStatus(phase: string) {
  return phase === 'sending' || phase === 'reply' ? 'uncertain' : 'failed';
}

export function parseCSV(text) {
  const rows=[];let row=[],field='',quoted=false;
  text=text.replace(/^\uFEFF/,'');
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';i++;}else if(c==='"')quoted=false;else field+=c;}
    else if(c==='"'&&!field)quoted=true;
    else if(c===','){row.push(field);field='';}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field='';}
    else field+=c;
  }
  if(quoted)throw Error('CSV 引号未闭合');
  if(field||row.length){row.push(field);rows.push(row);}
  return rows;
}
export function placesFromRows(rows: unknown[][]): string[] {
  const clean=rows.filter(r=>r.some(x=>String(x??'').trim()));
  if(!clean.length)return [];
  const headers=clean[0].map(v=>String(v??'').trim().toLowerCase());
  const col=headers.findIndex(h=>['地点','地点名称','目的地','地址','place','location','name','address'].includes(h));
  const data=col<0?clean:clean.slice(1);
  return [...new Set(data.map(r=>String(r[col<0?0:col]??'').trim()).filter(Boolean))];
}
export const makeJobs = places => places.map(place=>({id:crypto.randomUUID(),place,status:'pending',phase:'',sources:[],results:[],error:'',token:'',aiUrl:'',aiTab:null}));
export const statuses = {pending:'待处理',running:'处理中',done:'已完成',failed:'待修复',uncertain:'需核对发送状态',review:'需核对上传',historical:'历史暂存结果'};
export function csvCell(v) {
  let s=String(v??''); if(/^[\s\uFEFF]*[=+\-@\t\r]/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
export function exportCSV(jobs) {
  const rows=[['地点','任务状态','图片编号','核验结果','可信程度','视觉依据','小红书笔记链接','图片来源链接','豆包会话','错误']];
  for(const j of jobs){const n=Math.max(j.sources.length,j.results.length,1);for(let i=0;i<n;i++){const s=j.sources[i]||{},r=j.results.find(x=>x.index===i+1)||{};rows.push([j.place,statuses[j.status],n===1&&!j.sources.length?'':i+1,r.result,r.confidence,r.reason,s.noteUrl,s.url,j.aiUrl,j.error]);}}
  return '\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n');
}
