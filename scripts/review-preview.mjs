import { open,readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { MAX_REVIEW_BYTES } from './review-files.mjs';

const types=new Map([
  ['pdf','application/pdf'],['jpg','image/jpeg'],['jpeg','image/jpeg'],['png','image/png'],['webp','image/webp'],
  ...['txt','sql','md'].map(k=>[k,'text/plain; charset=utf-8']),
  ...['ppt','pptx','docx','xlsx'].map(k=>[k,'application/octet-stream'])
]);
const missing=()=>Object.assign(new Error('暂时无法预览这份资料'),{status:404});
const common={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; sandbox; frame-ancestors 'self'",
  'Cross-Origin-Resource-Policy':'same-origin','Content-Disposition':'inline'};

function partial(input,size) {
  if(!input)return [0,size-1];
  const parts=/^bytes=(\d{0,12})-(\d{0,12})$/.exec(input);
  if(!parts||(!parts[1]&&!parts[2]))return null;
  const start=parts[1]?Number(parts[1]):Math.max(0,size-Number(parts[2]));
  const end=parts[1]&&parts[2]?Math.min(Number(parts[2]),size-1):size-1;
  return start<=end?[start,end]:null;
}

// Callers re-check course publication and author visibility for every read, including ranges.
// Previews are never counted as downloads. Only the dedicated viewer interprets Office data.
export async function sendPreview(req,res,dir,row,attachments,meta) {
  if(!row.storage||path.basename(row.storage)!==row.storage||row.size<1||row.size>MAX_REVIEW_BYTES)throw missing();
  const source=path.join(dir,row.storage);
  if(row.ext==='html'){
    // Interactive question banks have their own read-only data service. Only the fixed
    // 12-hour handout can be previewed as an inert, script-free document.
    const pin=attachments.find(a=>a.course===row.course&&a.category===row.category&&
      a.filename===row.filename&&a.sha256===row.digest&&a.filename==='计算机图形学-12小时学习与模拟.html');
    if(meta.onlineQuiz||!pin||row.author!=='sj_review'||row.size>512*1024)throw missing();
    const bytes=await readFile(source).catch(()=>{throw missing();});
    if(createHash('sha256').update(bytes).digest('hex')!==pin.sha256)throw missing();
    const clean=bytes.toString('utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
    res.writeHead(200,{...common,'Content-Type':'text/plain; charset=utf-8','Content-Length':Buffer.byteLength(clean)});
    return res.end(req.method==='HEAD'?undefined:clean);
  }
  const type=types.get(row.ext);
  if(!type)throw missing();
  const range=partial(req.headers.range,row.size);
  if(!range){
    res.writeHead(416,{...common,'Content-Range':'bytes */'+row.size});
    return res.end();
  }
  const [start,end]=range;
  const handle=await open(source,'r').catch(()=>{throw missing();});
  try {
    const actual=await handle.stat();
    if(!actual.isFile()||actual.size!==row.size)throw missing();
    const headers={...common,'Content-Type':type,'Accept-Ranges':'bytes','Content-Length':end-start+1};
    if(req.headers.range)headers['Content-Range']='bytes '+start+'-'+end+'/'+row.size;
    res.writeHead(req.headers.range?206:200,headers);
    if(req.method==='HEAD'){await handle.close();return res.end();}
    const stream=handle.createReadStream({start,end});
    res.once('close',()=>stream.destroy());
    stream.once('error',()=>res.destroy());
    stream.pipe(res);
  }catch(err){await handle.close();throw err;}
}
