// Injected into the ordinary search-results page. No private API or anti-bot bypass.
export function readSearch(place, cardSelector, coverSelector) {
  if(location.hostname!=='www.xiaohongshu.com'||!location.pathname.startsWith('/search_result'))return {error:'小红书未进入搜索结果页，请检查登录或跳转'};
  if(new URL(location.href).searchParams.get('keyword')!==place)return {error:'小红书页面搜索词已改变'};
  const visible=e=>!!(e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&getComputedStyle(e).visibility!=='hidden');
  const dialogs=[...document.querySelectorAll<HTMLElement>('[role="dialog"], [class*="login-container"], [class*="captcha"], [id*="captcha"]')].filter(visible);
  if(dialogs.some(e=>/登录|验证码|安全验证|人机验证|captcha/i.test(e.innerText+' '+e.className)))return {error:'小红书要求登录或安全验证，请手动处理'};
  if(/访问受限|操作过于频繁|请求过于频繁|请完成安全验证/.test(document.body.innerText.slice(0,1200)))return {error:'小红书限制访问，停止批处理'};
  const cards=[...document.querySelectorAll<HTMLElement>(cardSelector)].filter(visible);
  const seen=new Set(),images=[];let waiting=false;
  for(const card of cards){
    if(images.length===5)break;
    const link=card.querySelector<HTMLAnchorElement>('a.cover[href], a[href*="/explore/"], a[href*="/search_result/"], a[href*="/discovery/item/"]');
    if(!link||/^(广告|赞助)$/.test(card.querySelector<HTMLElement>('[class*="ad-tag"]')?.innerText?.trim()||'')||card.querySelector('video, [class*="video-icon"], [class*="play-icon"]'))continue;
    const note=new URL(link.href);if(note.hostname!=='www.xiaohongshu.com'||note.pathname==='/search_result')continue;
    if(seen.has(note.pathname))continue;seen.add(note.pathname);
    const img=card.querySelector<HTMLImageElement>(coverSelector);
    if(!img||!img.complete||img.naturalWidth<120||img.naturalHeight<120){waiting=true;break;}
    let url;try{url=new URL(img.currentSrc||img.src);}catch{waiting=true;break;}
    if(url.protocol!=='https:'||!/(^|\.)(xhscdn\.com|xiaohongshu\.com)$/.test(url.hostname))return {error:'搜索封面来自未授权的图片域名，已停止'};
    if(images.some(x=>x.url===url.href))continue;
    images.push({url:url.href,noteUrl:note.href,title:(card.querySelector<HTMLElement>('[class*="title"]')?.innerText||'').slice(0,200)});
  }
  return {images,waiting,cards:cards.length};
}
