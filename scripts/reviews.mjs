import { mkdir, writeFile, unlink, statfs, open } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { MAX_REVIEW_BYTES, validateReviewFile } from './review-files.mjs';
import { PART_SIZE, partRange, createReviewParts } from './review-parts.mjs';
import { createQuizService } from './quiz-service.mjs';

// Reviewed, byte-pinned attachments. Never enable HTML or binary PPT in the
// generic validator. Each entry applies only to its own course and category.
const reviewedAttachments = [
  {course:'graphics',category:'exercises',filename:'计算机图形学-分章练习120题.html',ext:'html',quiz:true,
   sha256:'dcce8edb921eed86c74dc769933cb49ec3e4484ca1f0c6112f38428fa8dfd1df'},
  {course:'graphics',category:'exercises',filename:'计算机图形学-12小时学习与模拟.html',ext:'html',quiz:false,
   sha256:'3c6f553e46fa61915a5e8f99fd3188d5c51c804790a5694522f34baa3045e797'},
  {course:'security',category:'exercises',filename:'计算机安全导论-离线刷题.html',ext:'html',quiz:true,
   sha256:'990dada2a0805933c098011a32904d4891a2748e78c57ef493ddbef52b4174f8'},
  {course:'database',category:'exercises',filename:'数据库系统-离线刷题.html',ext:'html',quiz:true,
   sha256:'88df1acbaf22a46c1237635d5c916d616a31829ba72acc7c2f36e7702d7a9a12'},
  {course:'database',category:'slides',filename:'5 mysql executable objects.ppt',ext:'ppt',
   sha256:'a04f8640479e54b3beafe638e47daeb43722aba5c1a695ef69a2a6ba0229d617'}
];

export const reviewCourses = Object.freeze({security:'计算机安全导论',database:'数据库系统',cognition:'脑与认知科学',graphics:'计算机图形学'});
const courses = Object.keys(reviewCourses);
const categories = ['notes','slides','exercises','other'];
const pageSize = 12;
const fail = (status, message) => Object.assign(new Error(message), {status});
const baseHeaders = {'Cache-Control':'no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff'};
function checkChoice(value, choices, name) {
  if (!choices.includes(value)) throw fail(400, '请选择有效的'+name);
  return value;
}
function clean(value, max, name, required = false) {
  if (typeof value !== 'string' || value.length > max*2+8) throw fail(400, name+'格式不正确或过长');
  const text = value.trim().replace(/\r\n?/g,'\n');
  if ((required && !text) || [...text].length > max || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(required ? text : text.replace(/\n/g,''))) {
    throw fail(400, '请检查'+name+'，最多 '+max+' 字');
  }
  return text;
}
async function uploadData(req,limit) {
  const type = req.headers['content-type'] || '';
  const boundary = /^multipart\/form-data;\s*boundary=(?:"([-\w'+.,/:=?() ]{1,70})"|([-\w'+.,/:=?()]{1,70}))\s*$/i.exec(type);
  if (!boundary) throw fail(415,'请通过上传表单提交文件');
  const max = limit + 32768;
  const tooBig = () => fail(413,'每份资料不能超过 50 MB');
  if (Number(req.headers['content-length']) > max) throw tooBig();
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size += chunk.length;
    if (size > max) { req.resume(); throw tooBig(); }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks, size);
  chunks.length = 0;
  // Bound the number of multipart fields before asking the runtime to decode them.
  const separator = Buffer.from('--'+(boundary[1] || boundary[2]));
  for (let n=0, start=0; (start=body.indexOf(separator,start)) >= 0; start+=separator.length) {
    if (++n>6) throw fail(400,'一次请上传一份资料');
  }
  let form;
  try { form = await new Response(body,{headers:{'Content-Type':type}}).formData(); }
  catch { throw fail(400,'表单不完整，请重新选择文件'); }
  const file = form.get('file');
  if (!file || typeof file==='string' || !file.name || form.getAll('file').length !== 1) throw fail(400,'请选择一份文件');
  if (file.size > limit) throw tooBig();
  if (file.name.length>240) throw fail(400,'文件名过长，请缩短后上传');
  const course = checkChoice(form.get('course'), courses, '课程');
  const category = checkChoice(form.get('category'), categories, '分类');
  const title = clean(form.get('title'), 80, '资料标题', true);
  const description = clean(form.get('description') ?? '', 300, '资料说明');
  const bytes = Buffer.from(await file.arrayBuffer());
  return {course,category,title,description,bytes,filename:file.name};
}
function checkedFormat(user,data,digest) {
  if (user.username==='sj_review') {
    const approved=reviewedAttachments.find(x=>x.course===data.course && x.category===data.category
      && x.filename===data.filename && x.sha256===digest);
    if (approved) return {filename:approved.filename,ext:approved.ext};
  }
  try { return validateReviewFile(data.filename, data.bytes); }
  catch (err) { throw fail(400, err.message); }
}

const visible = 'r.hidden=0 AND u.disabled=0';
const from = ' FROM review_materials r JOIN site_users u ON u.id=r.user_id ';
function item(row, user) {
  const onlineQuiz = row.author==='sj_review' && reviewedAttachments.some(a=>a.quiz &&
    a.course===row.course && a.category===row.category && a.filename===row.filename && a.sha256===row.digest);
  return {id:row.id, course:row.course, title:row.title, description:row.description, onlineQuiz,
    category:row.category, filename:row.filename, ext:row.ext, size:row.size,
    author:row.author, createdAt:row.created_at, downloads:row.downloads, canDelete:row.user_id===user?.id};
}
function listing(db, url, user) {
  const p = url.searchParams;
  const course = checkChoice(p.get('course'), courses, '课程');
  const category = p.get('category')||'';
  const q = clean(p.get('q')||'',80,'关键词').toLowerCase();
  const page = Number(p.get('page')??1);
  if (!Number.isSafeInteger(page) || page<1 || page>100000) throw fail(400,'页码无效');
  const args = [course];
  let where = ' WHERE '+visible+' AND r.course=?';
  if (p.get('mine')==='1') {
    if (!user) throw fail(401,'请先登录');
    where += ' AND r.user_id=?'; args.push(user.id);
  }
  if (q) {
    where += " AND instr(lower(r.title||' '||r.description||' '||r.filename||' '||u.username),?)>0";
    args.push(q);
  }
  if (category) { where+=' AND r.category=?'; args.push(checkChoice(category,categories,'分类')); }
  const order = p.get('sort')==='downloads' ? 'r.downloads DESC, r.id DESC' : 'r.id DESC';
  const total = db.prepare('SELECT count(*) n'+from+where).get(...args).n;
  const rows = db.prepare('SELECT r.*,u.username author'+from+where+' ORDER BY '+order+' LIMIT ? OFFSET ?').all(...args,pageSize,(page-1)*pageSize);
  return {items:rows.map(r=>item(r,user)),total,page,pageSize};
}

export async function createReviews({db,users,dataDir,limited}) {
  const dir = path.join(dataDir,'review-files');
  await mkdir(dir,{recursive:true,mode:0o700});
  db.exec('CREATE TABLE IF NOT EXISTS review_materials ('+
    'id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES site_users(id),'+
    'course TEXT NOT NULL, category TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,'+
    'filename TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, storage TEXT NOT NULL UNIQUE,'+
    'digest TEXT NOT NULL, created_at INTEGER NOT NULL, downloads INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,'+
    'UNIQUE(course,user_id,digest));'+
    'CREATE INDEX IF NOT EXISTS review_course ON review_materials(course,hidden,id);'+
    'CREATE INDEX IF NOT EXISTS review_user_time ON review_materials(user_id,created_at);');
  const pending = new Set();
  const receivePart=await createReviewParts(dir);
  const quiz=createQuizService({db,dir,attachments:reviewedAttachments});
  async function upload(req, user) {
    if (pending.size>=2 || pending.has(user.id)) throw fail(429,'当前正在上传资料，请稍后重试');
    const part=partRange(req);
    if (!part?.start && (limited('review:'+user.id, 20, 600000) || limited('review-ip:'+users.ip(req), 90, 600000))) throw fail(429,'上传次数过多，请稍后重试');
    if (part && limited('review-parts:'+user.id, 180, 60000)) throw fail(429,'上传操作过于频繁，请稍后重试');
    pending.add(user.id);
    try {
      const data = await uploadData(req,part ? PART_SIZE : MAX_REVIEW_BYTES);
      if (part) {
        users.requireUser(req);
        const result = await receivePart(user.id,part,data);
        if (result.received) return result;
        data.bytes=result.bytes;
      }
      const {course,category,title,description,bytes} = data;
      const digest = createHash('sha256').update(bytes).digest('hex');
      const {filename,ext} = checkedFormat(user,data,digest);
      if (db.prepare('SELECT 1 FROM review_materials WHERE course=? AND user_id=? AND digest=?').get(course,user.id,digest)) {
        throw fail(409,'你已经在本课程上传过这份文件');
      }
      const usage = db.prepare('SELECT count(*) n,coalesce(sum(size),0) bytes FROM review_materials WHERE user_id=? AND created_at>?').get(user.id, Date.now()-86400000);
      if (usage.n>=40 || usage.bytes+bytes.length>500*1024*1024) throw fail(429,'近 24 小时已达上限，每人最多 40 份、共 500 MB');
      const disk = await statfs(dir);
      if (disk.bavail*disk.bsize < bytes.length+1024**3) throw fail(507,'资料库剩余空间不足，请联系站主');
      const storage = randomUUID();
      const dest = path.join(dir,storage);
      try {
        await writeFile(dest,bytes,{flag:'wx',mode:0o600});
        users.requireUser(req);
        const result = db.prepare('INSERT INTO review_materials(user_id,course,category,title,description,filename,ext,size,storage,digest,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
          .run(user.id,course,category,title,description,filename,ext,bytes.length,storage,digest,Date.now());
        return item(db.prepare('SELECT r.*,u.username author'+from+'WHERE r.id=?').get(result.lastInsertRowid),user);
      } catch (err) {
        if (err.code!=='EEXIST') await unlink(dest).catch(()=>{});
        throw err;
      }
    } finally { pending.delete(user.id); }
  }
  async function download(req,res,id) {
    const row = db.prepare('SELECT r.*'+from+'WHERE r.id=? AND '+visible).get(id);
    if (!row) throw fail(404,'这份资料已下架或不存在');
    const file = await open(path.join(dir,row.storage),'r').catch(()=>{throw fail(404,'暂时找不到文件');});
    const name = encodeURIComponent(row.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
    try {
      res.writeHead(200,{...baseHeaders,'Content-Type':'application/octet-stream','Content-Length':row.size,
        'Content-Disposition':'attachment; filename="review-'+row.id+'.'+row.ext+'"; filename*=UTF-8\'\''+name,
        'Content-Security-Policy':"default-src 'none'; sandbox",'Cross-Origin-Resource-Policy':'same-origin'});
      if (req.method==='HEAD') {await file.close();res.end();return;}
      const stream = file.createReadStream();
      res.once('close',()=>stream.destroy());
      stream.once('error',()=>res.destroy());
      res.once('finish',()=>{
        try { db.prepare('UPDATE review_materials SET downloads=downloads+1 WHERE id=?').run(id); }
        catch { console.warn('Failed to update review download count',id); }
      });
      stream.pipe(res);
    } catch (err) {await file.close();throw err;}
  }
  return {async handle(req,res,url) {
    if (url.pathname.startsWith('/api/quizzes/')) return quiz(req,res,url);
    const base = '/api/reviews';
    if (url.pathname!==base && !url.pathname.startsWith(base+'/')) return false;
    const reply = (status,data) => {
      res.writeHead(status,{...baseHeaders,'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify(data));
      return true;
    };
    try {
      if (url.pathname===base) {
        if (req.method==='GET') return reply(200,listing(db,url,users.currentUser(req)));
        if (req.method==='POST') {
          const result=await upload(req,users.requireUser(req));
          return result.received ? reply(202,result) : reply(201,{item:result});
        }
        throw fail(405,'请求方式无效');
      }
      const match = /^\/api\/reviews\/([1-9]\d{0,14})(\/download)?$/.exec(url.pathname);
      if (!match) throw fail(404,'资料地址无效');
      const id = Number(match[1]);
      if (match[2] && ['GET','HEAD'].includes(req.method)) {
        await download(req,res,id);
        return true;
      }
      if (!match[2] && req.method==='DELETE') {
        const user = users.requireUser(req);
        const row = db.prepare('SELECT user_id,storage FROM review_materials WHERE id=?').get(id);
        if (!row) throw fail(404,'资料不存在');
        if (row.user_id!==user.id) throw fail(403,'只能撤回自己上传的资料');
        await unlink(path.join(dir,row.storage)).catch(e=>{if(e.code!=='ENOENT')throw e;});
        db.prepare('DELETE FROM review_materials WHERE id=? AND user_id=?').run(id,user.id);
        return reply(200,{ok:true});
      }
      throw fail(405,'请求方式无效');
    } catch (err) {
      if (res.headersSent) {res.destroy();return true;}
      return reply(err.status||500,{error:err.status?err.message:'暂时无法处理资料，请稍后再试'});
    }
  }};
}
