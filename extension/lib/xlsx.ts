// Minimal local OOXML reader, no external dependency. First worksheet only.
export async function readXlsx(file) {
  if(file.size>20*1024*1024)throw Error('Excel 文件超过20 MB');
  const bytes=new Uint8Array(await file.arrayBuffer()),dv=new DataView(bytes.buffer);
  const u16=i=>dv.getUint16(i,true),u32=i=>dv.getUint32(i,true);
  let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){if(u32(i)===0x06054b50){end=i;break;}}
  if(end<0)throw Error('无法识别 XLSX ZIP 格式');
  const decoder=new TextDecoder(), entries=new Map();let p=u32(end+16),n=u16(end+10);
  if(n>2000)throw Error('Excel 文件结构过大');
  for(let i=0;i<n;i++){
    if(u32(p)!==0x02014b50)throw Error('损坏的 Excel 目录');
    const nl=u16(p+28),xl=u16(p+30),cl=u16(p+32),name=decoder.decode(bytes.slice(p+46,p+46+nl));
    entries.set(name,{method:u16(p+10),size:u32(p+20),raw:u32(p+24),pos:u32(p+42),flags:u16(p+8)});p+=46+nl+xl+cl;
  }
  async function xml(name,optional=false){const e=entries.get(name);if(!e){if(optional)return null;throw Error('缺少 '+name);}
    if(e.flags&1||e.raw>30*1024*1024||e.size>20*1024*1024)throw Error('不支持加密或超大工作表');
    if(u32(e.pos)!==0x04034b50)throw Error('损坏的 Excel 文件项');
    const start=e.pos+30+u16(e.pos+26)+u16(e.pos+28);let out=bytes.slice(start,start+e.size);
    if(e.method===8){const reader=new Blob([out]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();let chunks=[],total=0;while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>30*1024*1024){await reader.cancel();throw Error('解压数据过大');}chunks.push(value);}out=new Uint8Array(await new Blob(chunks).arrayBuffer());}else if(e.method!==0)throw Error('不支持的 Excel 压缩方式');
    const doc=new DOMParser().parseFromString(decoder.decode(out),'application/xml');if(doc.querySelector('parsererror'))throw Error('损坏的 XML');return doc;
  }
  const tags=(node:Document|Element,name:string):Element[]=>Array.from(node.getElementsByTagNameNS('*',name));
  const book=await xml('xl/workbook.xml'),rels=await xml('xl/_rels/workbook.xml.rels'),sheet=tags(book,'sheet')[0];
  if(!sheet)return [];
  const rid=sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')||sheet.getAttribute('r:id');
  const rel=tags(rels,'Relationship').find(r=>r.getAttribute('Id')===rid);if(!rel||rel.getAttribute('TargetMode')==='External')throw Error('找不到第一个工作表');
  const path=new URL(rel.getAttribute('Target'),'https://local.invalid/xl/workbook.xml').pathname.slice(1);if(!path.startsWith('xl/'))throw Error('工作表路径不合法');
  const shared=await xml('xl/sharedStrings.xml',true),strings=shared?tags(shared,'si').map(si=>tags(si,'t').map(t=>t.textContent).join('')):[];
  const doc=await xml(path),rows=[];
  for(const r of tags(doc,'row')){const row=[];for(const c of tags(r,'c')){const letters=(c.getAttribute('r')||'A').match(/^[A-Z]+/)?.[0]||'A';let col=0;for(const l of letters)col=col*26+l.charCodeAt(0)-64;if(col>16384)continue;
    const t=c.getAttribute('t'),v=tags(c,'v')[0]?.textContent??'';row[col-1]=t==='s'?(strings[Number(v)]??''):t==='inlineStr'?tags(c,'t').map(t=>t.textContent).join(''):v;}
    rows.push(row);if(rows.length>10000)throw Error('工作表超过10000行');}
  return rows;
}
