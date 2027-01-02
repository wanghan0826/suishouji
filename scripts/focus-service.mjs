import {createHash} from 'node:crypto';
import {readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {gzipSync} from 'node:zlib';

const headers = {
  'Cache-Control':'private, no-cache, must-revalidate',
  'X-Content-Type-Options':'nosniff',
  'Cross-Origin-Resource-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; sandbox"
};
const check = ok => { if (!ok) throw Error('Invalid graphics workbook'); };
const text = v => typeof v==='string' && v.trim().length && v.length<=2000 && !/[<>\0]/.test(v);
const strings = (v,n) => Array.isArray(v) && v.length===n && v.every(text);

// Never serve the uploaded HTML or evaluate any script from it. The exporter
// stores its data and photographs in two independent, inert JSON blocks.
function block(html,id,max) {
  const marker = '<script id='+id+' type=application/json>';
  const at = html.indexOf(marker);
  const start = at+marker.length;
  const end = html.indexOf('</script>',start);
  check(at>=0 && at===html.lastIndexOf(marker) && end>start && end-start<=max);
  return JSON.parse(html.slice(start,end));
}

function jpeg(encoded) {
  check(typeof encoded==='string' && encoded.length<=1024*1024);
  const img = Buffer.from(encoded,'base64');
  check(img.length>=4 && img.toString('base64')===encoded && img.readUIntBE(0,3)===0xffd8ff &&
    img.readUInt16BE(img.length-2)===0xffd9);
  return img;
}

async function prepare(file,size,digest,parse) {
  const bytes = await readFile(file);
  check(bytes.length===size && createHash('sha256').update(bytes).digest('hex')===digest);
  const {bank,images} = parse(bytes.toString('utf8'));
  const json = Buffer.from(JSON.stringify(bank));
  return {json,compressed:gzipSync(json),images};
}

function parseFocus(html) {
  const {Q,T,pages} = block(html,'data',256*1024);
  const photos = block(html,'photos',12*1024*1024);
  check(Array.isArray(T) && T.length===5 && T.every(t=>strings(t,5)));
  check(Array.isArray(Q) && Q.length===25);
  const used = new Set();
  const questions = Q.map((row,i)=>{
    const {n,cat,kind,pts,title,q,look,tip,steps,pages,more=[],keys,options,correct} = row;
    // The first ten alternate the two single-choice slots in each topic.
    // Five explanations, five calculations and five retests follow in order.
    check(n===i+1 && cat===(i<10 ? Math.floor(i/2) : i%5) && kind===(i<10 ? i%2 : Math.floor(i/5)));
    check(pts===[2,2,6,10,0][kind] && strings(steps,[2,2,3,5,2][kind]));
    check([title,q,look,tip].every(text));
    check(Array.isArray(pages) && pages.length && pages.every(p=>Number.isInteger(p) && p>=1 && p<=20));
    check(Array.isArray(more) && more.every(p=>Number.isInteger(p) && p>0 && p<=999));
    const refs = [...pages.map(String),...more.map(p=>'x'+p)];
    check(strings(keys,refs.length) && new Set(keys).size===keys.length && keys.every((k,j)=>k===refs[j]));
    for (const key of keys) used.add(key);
    const question = {n,cat,kind,pts,title,q,look,tip,steps,pages,keys};
    if (more.length) question.more=more;
    if (kind<2) {
      check(strings(options,4) && new Set(options).size===4 && Number.isInteger(correct) && correct>=0 && correct<4);
      Object.assign(question,{options,correct});
    }
    return question;
  });
  check(used.size===27 && Object.keys(pages).length===27 && Object.keys(photos).length===27);
  check([...used].filter(k=>!k.startsWith('x')).length===20);
  const references = {};
  const images = new Map();
  for (const key of used) {
    const {title,name,full,book} = pages[key];
    check([title,name,full].every(text) && Number.isInteger(book) && book>0 && book<=999);
    check(!key.startsWith('x') || key==='x'+book);
    references[key]={title,name,full,book};
    images.set(key,jpeg(photos[key]));
  }
  return {bank:{Q:questions,T,pages:references},images};
}

function parseShort(html) {
  const {items,groups} = block(html,'bank',256*1024);
  const photos = block(html,'images',12*1024*1024);
  check(strings(groups,4) && Array.isArray(items) && items.length===20);
  check(photos && !Array.isArray(photos) && Object.keys(photos).length===67);
  // The source uses slide labels as keys. Expose small opaque numbers in URLs,
  // reusing a single image for all questions that reference the same slide.
  const ids = new Map(), images = new Map();
  const questions = items.map(({n,title,q,a,note,ref,refs},i)=>{
    check(n===i+1 && [title,q,note,ref].every(text) && strings(a,3));
    check(Array.isArray(refs) && refs.length>=1 && refs.length<=10 && new Set(refs).size===refs.length);
    const keys = refs.map(label=>{
      check(text(label) && /^(?:总复习|0[2-8](?:_[1-3])? ·) [1-9]\d{0,2}$/.test(label) && Object.hasOwn(photos,label));
      if (!ids.has(label)) {
        const key=String(ids.size+1);
        ids.set(label,key);
        images.set(key,jpeg(photos[label]));
      }
      return ids.get(label);
    });
    return {n,title,q,a,note,ref,refs,keys};
  });
  check(images.size===67);
  return {bank:{items:questions,groups},images};
}

export function createFocusService(options) {
  return createWorkbookService(options,{
    kind:'focus',name:'五专题练习',filename:'计算机图形学-做题找重点.html',parse:parseFocus,
    pageKey:/^(?:[1-9]|1\d|20|x[1-9]\d{0,2})$/
  });
}

export function createShortService(options) {
  return createWorkbookService(options,{
    kind:'short',name:'简答题练习',filename:'计算机图形学-20道简答题自测.html',parse:parseShort,
    pageKey:/^(?:[1-9]|[1-5]\d|6[0-7])$/
  });
}

function createWorkbookService({db,dir,attachments},{kind,name,filename,parse,pageKey}) {
  const route='/api/quizzes/graphics/'+kind;
  const pin = attachments.find(a=>a[kind]===true && a.course==='graphics' && a.category==='exercises' &&
    a.filename===filename && a.ext==='html' && /^[0-9a-f]{64}$/.test(a.sha256));
  const lookup = db.prepare(
    'SELECT r.id,r.storage,r.size FROM review_materials r JOIN site_users u ON u.id=r.user_id '+
    "WHERE u.username='sj_review' AND u.disabled=0 AND r.hidden=0 AND r.status='approved' AND r.ext='html' "+
    'AND r.course=? AND r.category=? AND r.filename=? AND r.digest=?'
  );
  const visible = () => pin && lookup.get(pin.course,pin.category,pin.filename,pin.sha256);
  let cache;
  return async function workbook(req,res,url) {
    if (url.pathname!==route && !url.pathname.startsWith(route+'/')) return false;
    const error=(status,message)=>{
      res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
        ...(status===405 ? {Allow:'GET, HEAD'} : {})});
      res.end(req.method==='HEAD' ? undefined : JSON.stringify({error:message}));
      return true;
    };
    if (!['GET','HEAD'].includes(req.method)) return error(405,'仅支持读取题库');
    const suffix=url.pathname.slice(route.length);
    const key=suffix.slice('/images/'.length);
    if (suffix && (!suffix.startsWith('/images/') || !pageKey.test(key))) return error(404,'未找到题库资源');
    const row=visible();
    if (!row) {cache=undefined;return error(404,name+'暂未开放');}
    let record;
    try {
      check(typeof row.storage==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(row.storage));
      check(Number.isSafeInteger(row.size) && row.size>0 && row.size<=16*1024*1024);
      const file=path.join(dir,row.storage);
      const info=await stat(file);
      check(info.isFile() && info.size===row.size);
      const version=[row.id,row.storage,row.size,info.ino,info.mtimeMs,info.ctimeMs].join(':');
      if (cache?.version!==version) cache={version,loading:prepare(file,row.size,pin.sha256,parse)};
      record=cache;
      const content=await record.loading;
      // Recheck after I/O and before any conditional response, including HEAD.
      const current=visible();
      if (current?.id!==row.id || current.storage!==row.storage || current.size!==row.size) {
        if (cache===record) cache=undefined;
        return error(404,name+'已下架');
      }
      const gzip=!key && String(req.headers['accept-encoding']||'').split(',').some(v=>v.trim()==='gzip');
      const data=key ? content.images.get(key) : gzip ? content.compressed : content.json;
      if (!data) return error(404,'未找到该课件页');
      const etag='"'+kind+'-v1-'+pin.sha256+'-'+(key||(gzip?'gzip':'json'))+'"';
      const extra={...headers,ETag:etag,Vary:'Accept-Encoding'};
      if (req.headers['if-none-match']===etag) {
        res.writeHead(304,extra);res.end();return true;
      }
      res.writeHead(200,{...extra,'Content-Type':key?'image/jpeg':'application/json; charset=utf-8',
        ...(gzip?{'Content-Encoding':'gzip'}:{}),'Content-Length':data.length});
      res.end(req.method==='HEAD'?undefined:data);
      return true;
    } catch {
      if (cache===record) cache=undefined;
      return error(503,'暂时无法加载'+name+'，请稍后重试');
    }
  };
}
