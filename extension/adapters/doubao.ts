// The entire function is serialized by chrome.scripting.executeScript.
export async function doubaoPage(action:string, config:any, payload:any={}) {
  if(location.hostname!=='www.doubao.com'||!location.pathname.startsWith('/chat'))return {error:'豆包未进入聊天页面'};
  if(payload.expectedPath&&location.pathname!==payload.expectedPath)return {error:'豆包会话已切换'};
  const visible=e=>!!(e&&e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&getComputedStyle(e).visibility!=='hidden');
  const all=(root,sel)=>[...root.querySelectorAll(sel)];
  const first=(root,sel)=>all(root,sel).find(visible);
  const text=e=>e?.innerText||e?.textContent||'';
  const label=e=>[e?.getAttribute('aria-label'),e?.title,e?.getAttribute('data-testid'),text(e)].filter(Boolean).join(' ');
  const dialogs=all(document,'[role="dialog"], [class*="captcha"], [id*="captcha"]').filter(visible);
  if(dialogs.some(e=>/登录|验证码|安全验证|人机验证|captcha/i.test(text(e)+' '+e.className)))return {error:'豆包要求登录或安全验证，请手动处理'};
  if(all(document,'button,[role="button"]').some(e=>visible(e)&&/^(登录|立即登录)$/.test(text(e).trim())))return {error:'请先登录豆包'};
  const body=document.body.innerText;
  if(/操作过于频繁|请求过于频繁|今日使用次数已达上限|请完成安全验证/.test(body.slice(-1800)))return {error:'豆包限流或安全验证，已停止'};
  if(action==='reply'){
    const regions=all(document,config.reply).filter(visible);
    // Prefer individual assistant bubbles; full-page fallback is only parsed with strict token + five records.
    const result=regions.map(text).filter(t=>t.includes(payload.token));
    return {text:(result.length?result.join('\n'):body).slice(-150000),url:location.href,composerText:first(document,config.editor)?.value||text(first(document,config.editor))};
  }
  const editor=first(document,config.editor);if(!editor)return {ready:false,reason:'未找到豆包输入框'};
  const sendCandidates=all(document,config.send).filter(visible);
  const send=sendCandidates.find(e=>!e.closest('nav,aside'));
  let root=config.composer?editor.closest(config.composer):null;
  if(!root){let p=editor.parentElement;for(let i=0;p&&i<9;i++,p=p.parentElement){if(send&&p.contains(send)){root=p;break;}}}
  if(!root)return {ready:false,reason:'未识别到豆包聊天输入区和发送按钮'};
  const count=()=>{
    if(config.attachments)return all(root,config.attachments).filter(visible).length;
    // Prefer explicit remove controls in the composer. Otherwise count image previews, not icons.
    const removes=all(root,'button,[role="button"]').filter(e=>visible(e)&&/删除附件|移除附件|移除图片|删除图片|remove attachment|remove image/i.test(label(e)));
    if(removes.length)return removes.length;
    return all(root,'img').filter(e=>visible(e)&&e.getBoundingClientRect().width>=35&&e.getBoundingClientRect().height>=35&&e.complete&&e.naturalWidth>0).length;
  };
  const current=()=>editor.value??text(editor);
  const enabled=()=>!!send&&!send.disabled&&send.getAttribute('aria-disabled')!=='true'&&!/disabled/.test(String(send.className));
  const busy=()=>all(root,'[role="progressbar"], [aria-busy="true"], [class*="uploading"], [class*="upload-loading"]').some(visible)||/上传中|正在上传|上传失败/.test(text(root));
  if(action==='inspect')return {ready:true,count:count(),draft:current(),enabled:enabled(),busy:busy(),url:location.href};
  if(action==='upload'){
    if(current().trim()||count())return {error:'豆包输入区已有草稿或附件，不能覆盖'};
    const findInput=()=>{const candidates=all(document,'input[type="file"]').filter(e=>!e.disabled&&(!e.accept||/image|\*/i.test(e.accept)));return candidates.find(e=>e.multiple&&root.contains(e))||candidates.find(e=>e.multiple);};
    let input=findInput();
    if(!input){const attach=all(root,'button,[role="button"]').find(e=>visible(e)&&/上传附件|添加附件|上传图片|添加图片|attach file|upload image/i.test(label(e)));if(attach){attach.click();await new Promise(r=>setTimeout(r,500));input=findInput();}}
    if(payload.expectedPath&&(location.pathname!==payload.expectedPath||current().trim()||count()))return {error:'豆包会话或草稿已变更，未上传'};
    if(!input)return {error:'未发现支持多图的上传控件；请检查豆包当前网页版本（可先展开附件菜单）'};
    const transfer=new DataTransfer();
    for(const item of payload.files){const decoded=atob(item.base64),bytes=new Uint8Array(decoded.length);for(let i=0;i<decoded.length;i++)bytes[i]=decoded.charCodeAt(i);transfer.items.add(new File([bytes],item.name,{type:item.type}));}
    input.files=transfer.files;
    input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
    return {triggered:true};
  }
  if(action==='fill'){
    if(count()!==5||busy()||current().trim())return {error:'附件不是5张、仍在上传或存在草稿，未写入提示词'};
    editor.focus();
    if(editor instanceof HTMLTextAreaElement||editor instanceof HTMLInputElement){Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor),'value').set.call(editor,payload.prompt);editor.dispatchEvent(new Event('input',{bubbles:true}));}
    else{editor.textContent=payload.prompt;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:payload.prompt}));}
    return {filled:current().includes(payload.token)};
  }
  if(action==='send'){
    if(count()!==5||busy()||!enabled()||!current().includes(payload.token))return {error:'发送前检查未通过，未点击发送'};
    if(payload.prompt&&current().trim()!==payload.prompt.trim())return {error:'豆包草稿与核验提示词不一致，未点击发送'};
    if(!send||!root.contains(send))return {error:'发送按钮未确认'};
    send.click();return {clicked:true};
  }
  return {error:'未知豆包操作'};
}
