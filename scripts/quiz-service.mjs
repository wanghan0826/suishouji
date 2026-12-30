import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {parseQuiz} from './quiz-data.mjs';

const headers = {
  'Cache-Control':'private, no-cache, must-revalidate',
  'X-Content-Type-Options':'nosniff',
  'Cross-Origin-Resource-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; sandbox"
};

// Only extract JSON and image bytes from reviewed workbooks. Their scripts
// are never executed, returned to the page or served as site assets.
export function createQuizService({db,dir,attachments}) {
  const accepted = new Map(attachments.filter(a=>a.ext==='html' && a.quiz===true).map(a=>[a.course,a]));
  const lookup = db.prepare(
    "SELECT r.id,r.storage,r.size FROM review_materials r JOIN site_users u ON r.user_id=u.id "+
    "WHERE u.username='sj_review' AND u.disabled=0 AND r.hidden=0 AND r.status='approved' AND r.ext='html' "+
    "AND r.course=? AND r.category=? AND r.filename=? AND r.digest=?"
  );
  const cache=new Map();
  async function prepare(course,row,pin) {
    if (path.basename(row.storage)!==row.storage || row.size>50*1024*1024) throw Error('invalid workbook');
    const data=await readFile(path.join(dir,row.storage));
    if (data.length!==row.size || createHash('sha256').update(data).digest('hex')!==pin.sha256) throw Error('workbook mismatch');
    const {items,images}=parseQuiz(course,data.toString('utf8'));
    const json=Buffer.from(JSON.stringify({course,items}));
    return {json,compressed:gzipSync(json),images};
  }
  function available(course,pin) {
    return pin && lookup.get(course,pin.category,pin.filename,pin.sha256);
  }
  return async function quiz(req,res,url) {
    if (!url.pathname.startsWith('/api/quizzes/')) return false;
    const error=(status,message)=>{
      res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      res.end(JSON.stringify({error:message}));
      return true;
    };
    if (!['GET','HEAD'].includes(req.method)) return error(405,'仅支持读取题库');
    const match=/^\/api\/quizzes\/(security|database|graphics)(?:\/images\/([pf]-\d{1,3}-\d{1,3}))?$/.exec(url.pathname);
    if (!match) return error(404,'未找到题库资源');
    const [,course,key]=match;
    const pin=accepted.get(course);
    // Re-check visibility even for cached assets and conditional requests.
    const row=available(course,pin);
    if (!row) {cache.delete(course);return error(404,'题库暂未开放，请返回课程资料页查看');}
    let record=cache.get(course);
    if (record?.id!==row.id || record.storage!==row.storage) {
      record={id:row.id,storage:row.storage,loading:prepare(course,row,pin)};
      cache.set(course,record);
    }
    try {
      const content=await record.loading;
      if (available(course,pin)?.id!==row.id) return error(404,'题库已下架');
      const img=key ? content.images.get(key) : null;
      if (key && !img) return error(404,'无法找到该课件页');
      const zip=!key && String(req.headers['accept-encoding']||'').split(',').some(v=>v.trim()==='gzip');
      const data=img ? img.bytes : zip ? content.compressed : content.json;
      const etag='"'+pin.sha256.slice(0,24)+'-v1-'+(key|| (zip?'gzip':'json'))+'"';
      const extra={...headers,ETag:etag,Vary:'Accept-Encoding'};
      if (req.headers['if-none-match']===etag) {
        res.writeHead(304,extra);res.end();return true;
      }
      res.writeHead(200,{...extra,'Content-Type':img?img.mime:'application/json; charset=utf-8',
        ...(zip?{'Content-Encoding':'gzip'}:{}),'Content-Length':data.length});
      res.end(req.method==='HEAD'?undefined:data);
      return true;
    } catch {
      if (cache.get(course)===record) cache.delete(course);
      return error(503,'暂时无法加载题库，请稍后重试');
    }
  };
}
