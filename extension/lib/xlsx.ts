import { SaxesParser, type SaxesTagNS } from 'saxes';

type XmlElement = {
  tag: SaxesTagNS;
  children: XmlElement[];
  text: string;
};

function parseXml(source: string): Pick<XmlElement, 'children'> {
  const document = { children: [] as XmlElement[] };
  const stack: XmlElement[] = [];
  const parser = new SaxesParser({ xmlns: true });
  parser.on('error', () => { throw Error('损坏的 XML'); });
  parser.on('doctype', () => { throw Error('工作表 XML 不支持文档类型声明'); });
  parser.on('opentag', tag => {
    const element: XmlElement = { tag, children: [], text: '' };
    (stack.at(-1) ?? document).children.push(element);
    stack.push(element);
  });
  parser.on('closetag', () => { stack.pop(); });
  const appendText = (text: string) => {
    const element = stack.at(-1);
    if (element) element.text += text;
  };
  parser.on('text', appendText);
  parser.on('cdata', appendText);
  parser.write(source).close();
  return document;
}

function findElements(parent: Pick<XmlElement, 'children'>, name: string): XmlElement[] {
  const matches: XmlElement[] = [];
  const pending = [...parent.children].reverse();
  while (pending.length) {
    const element = pending.pop();
    if (element.tag.local === name) matches.push(element);
    for (let index = element.children.length - 1; index >= 0; index--) {
      pending.push(element.children[index]);
    }
  }
  return matches;
}

function cellText(element: XmlElement): string {
  return element.children.map(child => {
    if (child.tag.local === 't') return child.text;
    if (child.tag.local === 'r') return child.children
      .filter(part => part.tag.local === 't').map(part => part.text).join('');
    return '';
  }).join('');
}

// Minimal local OOXML reader. First worksheet only.
export async function readXlsx(file: Blob) {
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
    return parseXml(decoder.decode(out));
  }
  const book = await xml('xl/workbook.xml');
  const rels = await xml('xl/_rels/workbook.xml.rels');
  const sheet = findElements(book, 'sheet')[0];
  if (!sheet) return [];
  const relationshipNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const attributes = sheet.tag.attributes;
  const relationshipId = Object.values(attributes).find(attribute =>
    attribute.uri === relationshipNamespace && attribute.local === 'id')?.value
    || attributes['r:id']?.value;
  const relationship = findElements(rels, 'Relationship').find(element =>
    element.tag.attributes.Id?.value === relationshipId)?.tag.attributes;
  if (!relationshipId || !relationship?.Target?.value || relationship.TargetMode?.value === 'External') {
    throw Error('找不到第一个工作表');
  }
  const path = new URL(relationship.Target.value, 'https://local.invalid/xl/workbook.xml').pathname.slice(1);
  if (!path.startsWith('xl/')) throw Error('工作表路径不合法');

  const shared = await xml('xl/sharedStrings.xml', true);
  const strings = shared ? findElements(shared, 'si').map(cellText) : [];
  const workbookSheet = await xml(path);
  const rows: string[][] = [];
  for (const element of findElements(workbookSheet, 'row')) {
    const row: string[] = [];
    for (const cell of findElements(element, 'c')) {
      const reference = cell.tag.attributes.r?.value;
      const letters = reference?.match(/^[A-Z]+/)?.[0] ?? 'A';
      let column = 0;
      for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
      if (column > 16384) continue;
      const type = cell.tag.attributes.t?.value;
      const value = findElements(cell, 'v')[0]?.text ?? '';
      const inline = findElements(cell, 'is')[0];
      row[column - 1] = type === 's' ? strings[Number(value)] ?? ''
        : type === 'inlineStr' && inline ? cellText(inline) : value;
    }
    rows.push(row);
    if (rows.length > 10000) throw Error('工作表超过10000行');
  }
  return rows;
}
