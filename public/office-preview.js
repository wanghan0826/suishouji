// Read Office parts locally. No document markup, hyperlinks or formulae are executed.
(() => {
  'use strict';
  const MB = 1024 * 1024;
  const decode = new TextDecoder('utf-8', {fatal:true});
  const check = ok => { if (!ok) throw Error('文件结构或大小超出预览范围，请下载原件查看。'); };
  const element = (tag, name, text) => {
    const el = document.createElement(tag);
    if (name) el.className = 'ofv-' + name;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const all = (e, tag) => e ? Array.from(e.getElementsByTagNameNS('*', tag)) : [];
  const first = (e, tag) => e?.getElementsByTagNameNS('*', tag)[0];
  const rid = (e, key='id') => Array.from(e.attributes).find(a => a.localName===key && a.prefix)?.value;
  const warning = s => element('p','note',s);
  const gap = () => new Promise(resolve => setTimeout(resolve,0));
  const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // The server already validates the package at upload. Independently bound the
  // part directory and bytes streamed by the browser, including malformed ZIPs.
  function officePackage(bytes) {
    const dv = view(bytes);
    const u16 = i => dv.getUint16(i,true), u32 = i => dv.getUint32(i,true);
    let e = bytes.length - 22;
    const min = Math.max(0, e-65535);
    while (e>=min && u32(e)!==0x06054b50) e--;
    check(e>=min && e+22+u16(e+20)===bytes.length && !u32(e+4));
    const total=u16(e+10), central=u32(e+16), files=new Map();
    check(total && total<=8192 && central+u32(e+12)===e);
    let pos=central, expanded=0;
    for (let i=0;i<total;i++) {
      check(pos+46<=e && u32(pos)===0x02014b50);
      const compression=u16(pos+10), packed=u32(pos+20), size=u32(pos+24);
      const length=u16(pos+28), local=u32(pos+42);
      check((compression===0 || compression===8) && !(u16(pos+8)&1) && length<=1024 && length);
      const name=decode.decode(bytes.subarray(pos+46,pos+46+length));
      check(!files.has(name) && !/(^\/|[\\:\x00-\x1f]|(?:^|\/)\.\.?(?:\/|$))/.test(name));
      check(local+30<=central && u32(local)===0x04034b50);
      const start=local+30+u16(local+26)+u16(local+28);
      check(start+packed<=central && (expanded+=size)<=300*MB);
      files.set(name,{compression,packed,size,start});
      pos+=46+length+u16(pos+30)+u16(pos+32);
    }
    check(pos===e);
    async function read(name,max,signal) {
      signal.throwIfAborted();
      const entry=files.get(name);
      check(entry && entry.size>0 && entry.size<=max);
      const {compression,start,packed,size}=entry;
      const input=bytes.subarray(start,start+packed);
      if (!compression) { check(packed===size); return input; }
      const reader=new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const output=new Uint8Array(size);
      let n=0;
      try {
        for (;;) {
          const part=await reader.read();
          signal.throwIfAborted();
          if(part.done) break;
          check(n+part.value.byteLength<=size);
          output.set(part.value,n);
          n+=part.value.byteLength;
        }
      } finally { await reader.cancel().catch(()=>{}); }
      check(n===size);
      return output;
    }
    async function xml(name,signal,max=12*MB) {
      const raw=decode.decode(await read(name,max,signal));
      check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|\x00|www\.w3\.org\/1999\/xhtml/i.test(raw));
      let count=0;
      for(let i=raw.indexOf('<');i>=0;i=raw.indexOf('<',i+1)) check(++count<=350000);
      const doc=new DOMParser().parseFromString(raw,'application/xml');
      check(!first(doc,'parsererror'));
      // Bound the work of nested run, table and paragraph walks as well.
      const levels=new WeakMap();
      for(const el of doc.getElementsByTagName('*')) {
        const level=(levels.get(el.parentElement)||0)+1;
        check(level<=96);
        levels.set(el,level);
      }
      return doc;
    }
    async function relationships(name,signal) {
      const dir=name.slice(0,name.lastIndexOf('/')+1);
      const path=dir+'_rels/'+name.slice(dir.length)+'.rels';
      const result=new Map();
      if(!files.has(path)) return result;
      const doc=await xml(path,signal,2*MB);
      for(const rel of all(doc,'Relationship')) {
        const mode=rel.getAttribute('TargetMode');
        const target=rel.getAttribute('Target')||'';
        if((mode && mode!=='Internal') || !target || /[\\:#?]|^\/\//.test(target)) continue;
        const parts=target.startsWith('/')?[]:dir.split('/').filter(Boolean);
        for (const p of target.split('/')) {
          if(p==='..') parts.pop();
          else if(p && p!=='.') parts.push(p);
        }
        const key=parts.join('/');
        if(files.has(key)) result.set(rel.getAttribute('Id'),key);
      }
      return result;
    }
    return {read,xml,relationships,has:name=>files.has(name)};
  }

  // Only render identified raster formats. Check dimensions before asking the
  // image decoder to allocate a bitmap. Unsupported vector formats are omitted.
  function raster(data) {
    const v=view(data);
    if(data.length<24) return;
    if(v.getUint32(0)===0x89504e47 && v.getUint32(4)===0x0d0a1a0a && v.getUint32(12)===0x49484452)
      return ['image/png',v.getUint32(16),v.getUint32(20)];
    if(v.getUint16(0)===0xffd8) {
      let i=2;
      while (i+9<data.length && data[i]===255) {
        while (data[i]===255) i++;
        const k=data[i++], n=v.getUint16(i);
        if (k===218 || n<2) break;
        if(k>=192 && k<=207 && ![196,200,204].includes(k)) return ['image/jpeg',v.getUint16(i+5),v.getUint16(i+3)];
        i+=n;
      }
    }
    if(v.getUint32(0)===0x52494646 && v.getUint32(8)===0x57454250 && data.length>=30) {
      if(v.getUint32(12)===0x56503858 && !(data[20]&2))
        return ['image/webp',1+(v.getUint32(24,true)&0xffffff),1+(v.getUint32(26,true)>>>8)];
      if(v.getUint32(12)===0x56503820) return ['image/webp',v.getUint16(26,true)&16383,v.getUint16(28,true)&16383];
    }
  }
  function pictureReader(pkg,rels,signal) {
    let pixels=0,total=0,num=0;
    const urls=[];
    signal.addEventListener('abort',()=>urls.forEach(url=>URL.revokeObjectURL(url)),{once:true});
    return async blip=>{
      const path=rels.get(rid(blip,'embed'));
      if(!path) return null;
      const alt='文档配图 '+(++num);
      if(num>80 || total>32*MB || pixels>48e6) return null;
      try {
        const data=await pkg.read(path,8*MB,signal);
        total+=data.length;
        const [mime,w,h]=raster(data)||[];
        if(!mime || !w || !h || w*h>20e6 || (pixels+=w*h)>54e6) return null;
        const url=URL.createObjectURL(new Blob([data],{type:mime}));
        urls.push(url);
        const el=element('img','picture');
        el.loading='lazy';
        el.alt=alt;
        el.width=w;
        el.height=h;
        el.onerror=()=>el.replaceWith(warning('这张图片未能显示，请下载原件查看。'));
        el.src=url;
        return el;
      } catch(error) {
        signal.throwIfAborted();
        return null;
      }
    };
  }

  // A single active slide/sheet bounds the document nodes, decoded media and
  // async work. Switching pages also releases all previous object URLs.
  async function pager(root,labels,unit,render,signal) {
    check(labels.length);
    const nav=element('div','controls'), select=element('select','select');
    select.setAttribute('aria-label','跳转到'+unit);
    labels.forEach((label,i)=>select.add(new Option(label,String(i))));
    const prev=element('button','button','上一'+unit), next=element('button','button','下一'+unit);
    prev.type=next.type='button';
    nav.append(prev,select,next);
    const body=element('div','page');
    body.setAttribute('aria-live','polite');
    root.append(nav,body);
    let active;
    signal.addEventListener('abort',()=>active?.abort(),{once:true});
    async function show(index) {
      if(signal.aborted || index<0 || index>=labels.length) return;
      active?.abort();
      active=new AbortController();
      const current=active.signal;
      prev.disabled=index===0;
      next.disabled=index===labels.length-1;
      select.selectedIndex=index;
      body.replaceChildren(warning('正在读取…'));
      const content=document.createDocumentFragment();
      try {
        await render(index,content,current);
        if(!current.aborted) body.replaceChildren(content);
      } catch (e) {
        if(!current.aborted) body.replaceChildren(warning('这部分内容无法预览，请下载原件查看。'));
      }
    }
    prev.onclick=()=>show(select.selectedIndex-1);
    next.onclick=()=>show(select.selectedIndex+1);
    select.onchange=()=>show(select.selectedIndex);
    await show(0);
  }

  function tableBox(table) {
    const box=element('div','scroll');
    box.tabIndex=0;
    box.append(table);
    return box;
  }
  // Flatten selected OOXML text runs to text nodes, never original XML.
  function paragraph(p) {
    let value='';
    for(const n of p.getElementsByTagName('*')) {
      switch(n.localName) {
        case 't': value+=n.textContent; break;
        case 'tab': value+='\t'; break;
        case 'br': case 'cr': value+='\n'; break;
      }
      check(value.length<=500000);
    }
    return value.trim();
  }
  async function readPages(pkg,path,doc,body,signal) {
    const rels=await pkg.relationships(path,signal);
    const picture=pictureReader(pkg,rels,signal);
    const nodes=doc.getElementsByTagName('*');
    let missing=false, truncated=false, lines=0, chars=0, cells=0, images=0;
    const seen=new WeakSet();
    for(let i=0;i<nodes.length;i++) {
      const node=nodes[i];
      if(seen.has(node)) continue;
      if(lines>=4000 || chars>=1e6 || cells>=18000) { truncated=true;break; }
      if(node.localName==='tbl') {
        const table=element('table','table');
        for(const child of node.getElementsByTagName('*')) if(child.localName!=='blip') seen.add(child);
        for(const row of node.children) {
          if(row.localName!=='tr') continue;
          const tr=table.insertRow();
          for(const c of row.children) {
            if(c.localName!=='tc') continue;
            if(++cells>18000 || tr.cells.length>=120 || chars>=1e6) {truncated=true;break;}
            const value=all(c,'p').map(paragraph).join('\n');
            check(value.length<=500000);
            chars+=value.length;
            tr.insertCell().textContent=value;
          }
          if(truncated) break;
        }
        if(table.rows.length) body.append(tableBox(table));
      } else if(node.localName==='p') {
        const value=paragraph(node);
        if(!value) continue;
        const style=first(node,'pStyle');
        const heading=style && /^(?:title|heading\d?|标题\d?)$/i.test(style.getAttribute('w:val'));
        const isTitle=heading || (path.startsWith('ppt/') && !lines && value.length<=90);
        body.append(element(isTitle?'h3':'p',isTitle?'heading':'text',value));
        chars+=value.length;
        if(++lines%250===0){await gap();signal.throwIfAborted();}
      } else if(node.localName==='blip') {
        if(++images>80){missing=true;continue;}
        const img=await picture(node);
        if(img) body.append(img);
        else missing=true;
      }
    }
    if(!body.childNodes.length) body.append(warning('本页未提取到可预览的正文，请下载原件查看。'));
    if(missing) body.append(warning('部分配图格式或大小超出预览范围，请下载原件查看。'));
    if(truncated) body.append(warning('已显示部分内容，完整内容请下载原件查看。'));
  }
  async function slides(pkg,root,signal) {
    const name='ppt/presentation.xml';
    const doc=await pkg.xml(name,signal);
    const rels=await pkg.relationships(name,signal);
    const pages=all(doc,'sldId').map(n=>rels.get(rid(n)));
    root.append(warning('按幻灯片顺序显示正文与配图。图形、公式和动画请以原件为准。'));
    if(pages.length>1000) root.append(warning('仅预览前 1000 页。'));
    await pager(root,pages.slice(0,1000).map((_,i)=>'第 '+(i+1)+' 页 / 共 '+pages.length+' 页'),'页',async(i,body,stop)=>{
      const path=pages[i];
      const slide=await pkg.xml(path,stop,5*MB);
      await readPages(pkg,path,slide,body,stop);
    },signal);
  }

  function columnName(i) {
    let text='';
    for(let n=i+1;n>0;n=Math.floor((n-1)/26)) text=String.fromCharCode(65+((n-1)%26))+text;
    return text;
  }
  function columnIndex(ref,backup) {
    const letters=/^[A-Z]{1,3}/.exec(ref)?.[0];
    if(!letters) return backup;
    return Array.from(letters).reduce((v,c)=>26*v+c.charCodeAt(0)-64,0)-1;
  }
  function cellValue(cell,shared) {
    const t=cell.getAttribute('t'), v=first(cell,'v')?.textContent;
    if(t==='inlineStr') return all(cell,'t').map(e=>e.textContent).join('');
    if(!v) return first(cell,'f') ? '='+first(cell,'f').textContent : '';
    if(t==='s') return shared[Number(v)] || '';
    if(t==='b') return v==='1'?'TRUE':'FALSE';
    return v;
  }
  async function workbook(pkg,root,signal) {
    const path='xl/workbook.xml', doc=await pkg.xml(path,signal);
    const rels=await pkg.relationships(path,signal);
    const sheets=all(doc,'sheet').filter(s=>!['hidden','veryHidden'].includes(s.getAttribute('state')));
    const shared=[];
    if(pkg.has('xl/sharedStrings.xml')) {
      const ss=await pkg.xml('xl/sharedStrings.xml',signal);
      for(const item of all(ss,'si')) {
        check(shared.length<80000);
        shared.push(all(item,'t').map(e=>e.textContent).join(''));
      }
    }
    root.append(warning('表格按原始数据预览，日期可能显示为数字。公式优先显示已保存的结果。'));
    if(sheets.length>100) root.append(warning('仅预览前 100 张可见工作表。'));
    await pager(root,sheets.slice(0,100).map((sheet,i)=>(i+1)+' / '+sheets.length+'　'+(sheet.getAttribute('name')||'工作表').slice(0,80)),'张',async(i,body,stop)=>{
      const sheet=await pkg.xml(rels.get(rid(sheets[i])),stop);
      const matrix=[];
      let width=0, clipped=false, chars=0;
      const rows=all(first(sheet,'sheetData'),'row');
      for (const row of rows) {
        if(matrix.length>=1000 || chars>1e6) {clipped=true;break;}
        const data=[];
        let index=0;
        for(const c of row.children) {
          if(c.localName!=='c') continue;
          const col=columnIndex(c.getAttribute('r')||'',index);
          index=col+1;
          if(col>=100) {clipped=true;continue;}
          const val=cellValue(c,shared);
          if(!val) continue;
          if(val.length>8000) clipped=true;
          data[col]=val.length>8000?val.slice(0,8000)+'…':val;
          chars+=data[col].length;
          if(chars>1e6) break;
        }
        width=Math.max(width,data.length);
        matrix.push([row.getAttribute('r')?.slice(0,8)||String(matrix.length+1), data]);
      }
      if(width) {
        const table=element('table','table');
        const header=table.createTHead().insertRow();
        header.append(element('th','','行'));
        for(let j=0;j<width;j++) header.append(element('th','',columnName(j)));
        const tbody=table.createTBody();
        for(const [number,cells] of matrix) {
          if((tbody.rows.length+1)*width>20000) {clipped=true; break;}
          const tr=tbody.insertRow();
          tr.append(element('th','',number));
          for(let col=0;col<width;col++) tr.insertCell().textContent=cells[col]||'';
          if(tbody.rows.length%100===0){await gap();stop.throwIfAborted();}
        }
        body.append(tableBox(table));
      } else body.append(warning('此表在预览范围内没有可显示的数据。'));
      if(clipped) body.append(warning('仅显示部分单元格。完整表格请下载原件查看。'));
    },signal);
  }

  // The library contains one pinned legacy, regular-FAT PowerPoint file. Only
  // read the PowerPoint Document stream and text atoms within slide containers.
  async function legacyPpt(bytes,root,signal) {
    const dv=view(bytes), u32=i=>dv.getUint32(i,true);
    check(bytes.length>=512 && dv.getUint32(0)===0xd0cf11e0 && dv.getUint32(4)===0xa1b11ae1);
    const block=2**dv.getUint16(30,true), count=u32(44);
    check((block===512 || block===4096) && count<=109);
    const sector=i=>{
      check((i+2)*block<=bytes.length);
      return bytes.subarray((i+1)*block,(i+2)*block);
    };
    const fat=new Uint8Array(block*count);
    for(let i=0;i<count;i++) fat.set(sector(u32(76+i*4)),i*block);
    const fatView=view(fat);
    function stream(i,max) {
      const visited=new Set();
      const chunks=[];
      while(i!==0xfffffffe) {
        check(!visited.has(i) && chunks.length*block<max);
        visited.add(i);
        chunks.push(sector(i));
        i=fatView.getUint32(i*4,true);
      }
      const value=new Uint8Array(chunks.length*block);
      chunks.forEach((chunk,k)=>value.set(chunk,k*block));
      return value;
    }
    const utf16=new TextDecoder('utf-16le'), latin=new TextDecoder('windows-1252');
    const dir=stream(u32(48),MB);
    let source;
    for(let i=0;i+128<=dir.length;i+=128) {
      if(utf16.decode(dir.subarray(i,i+64)).split('\0')[0]!=='PowerPoint Document') continue;
      const size=view(dir).getUint32(i+120,true);
      check(size>=4096 && size<=16*MB);
      source=stream(view(dir).getUint32(i+116,true),16*MB).subarray(0,size);
      break;
    }
    check(source);
    const data=view(source), pages=[];
    let records=0, chars=0;
    function atoms(pos,end,lines,depth) {
      check(depth<=32);
      while(pos+8<=end) {
        check(++records<=150000);
        const container=(source[pos]&15)===15;
        const kind=data.getUint16(pos+2,true);
        const a=pos+8,b=a+data.getUint32(pos+4,true);
        check(b<=end);
        if(kind===1006 && !depth) {
          check(pages.length<1000);
          const text=[];
          atoms(a,b,text,1);
          pages.push(text);
        } else if(lines && container) atoms(a,b,lines,depth+1);
        else if(lines && (kind===4000 || kind===4008)) {
          const value=(kind===4000?utf16:latin).decode(source.subarray(a,b)).replace(/[\r\v]/g,'\n').trim();
          check((chars+=value.length)<=2e6 && lines.length<2000);
          if(value) lines.push(value);
        }
        pos=b;
      }
    }
    atoms(0,source.length,null,0);
    check(pages.some(p=>p.length));
    root.append(warning('旧版 PPT 仅预览幻灯片文字，图表和版式请查看原件。'));
    await pager(root,pages.map((_,i)=>'第 '+(i+1)+' 页 / 共 '+pages.length+' 页'),'页',(i,body)=>{
      if(!pages[i].length) body.append(warning('本页没有可提取的文字。'));
      pages[i].forEach((text,j)=>body.append(element(j?'p':'h3',j?'text':'heading',text)));
    },signal);
  }

  window.renderOfficePreview=async function(container,arrayBuffer,ext,signal=new AbortController().signal) {
    signal.throwIfAborted();
    const bytes=new Uint8Array(arrayBuffer);
    check(bytes.length && bytes.length<=50*MB);
    const root=element('div','reader');
    if(ext==='ppt') await legacyPpt(bytes,root,signal);
    else {
      const pkg=officePackage(bytes);
      if(ext==='pptx') await slides(pkg,root,signal);
      else if(ext==='xlsx') await workbook(pkg,root,signal);
      else if(ext==='docx') {
        const path='word/document.xml';
        const doc=await pkg.xml(path,signal);
        root.append(warning('预览正文、表格与配图。分页、公式和样式请以原件为准。'));
        const body=element('article','page');
        await readPages(pkg,path,doc,body,signal);
        root.append(body);
      } else throw Error('请下载原件查看。');
    }
    signal.throwIfAborted();
    container.replaceChildren(root);
  };
})();
