import { mkdir, readFile, writeFile, unlink, statfs, open } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { MAX_REVIEW_BYTES, validateReviewFile } from './review-files.mjs';
import { PART_SIZE, partRange, createReviewParts } from './review-parts.mjs';
import { createQuizService } from './quiz-service.mjs';
import { createFocusService, createShortService } from './focus-service.mjs';
import { sendPreview } from './review-preview.mjs';

// Reviewed, byte-pinned attachments. Never enable HTML or binary PPT in the
// generic validator. Each entry applies only to its own course and category.
const reviewedAttachments = [
  {course:'graphics',category:'exercises',filename:'计算机图形学-20道简答题自测.html',ext:'html',quiz:false,short:true,
   sha256:'82cba889b8f5c6e97fbf928103db06c7252ab66e77e927b4e934917614f28e13',
   paperFilename:'计算机图形学-20道简答题与参考答案.pdf',paperDigest:'fd4de776c5c48a0b0a5c0d0145c43f999bd640e0329a1c799a3a02311e9aeb01'},
  {course:'graphics',category:'exercises',filename:'计算机图形学-做题找重点.html',ext:'html',quiz:false,focus:true,
   sha256:'67d447165e0165f04f0b9edbb5d23d3b35bbd2962162dcfa84a77858d37fbae1',
   paperFilename:'计算机图形学-五专题诊断卷与解析.pdf',paperDigest:'3845c5227548f44a265500477a8eb3e07600a95aec8750f9d6e55640c8beadba'},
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
const builtins = Object.keys(reviewCourses);
const quizCourses = new Set(['security','database','graphics']);
const categories = ['notes','slides','exercises','other'];
const pageSize = 12;
const fail = (status, message) => Object.assign(new Error(message), {status});
const baseHeaders = {'Cache-Control':'no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff'};
const visible = "r.status='approved' AND r.hidden=0 AND u.disabled=0";
const from = ' FROM review_materials r JOIN site_users u ON u.id=r.user_id LEFT JOIN review_courses c ON c.id=r.course ';
const selectItem = 'SELECT r.*,u.username author,c.name custom_name'+from;

function migrate(db) {
  // Only grandfather rows that predate moderation. Never republish submissions on restart.
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS review_materials ('+
      'id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES site_users(id),'+
      'course TEXT NOT NULL, category TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,'+
      'filename TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, storage TEXT NOT NULL UNIQUE,'+
      'digest TEXT NOT NULL, created_at INTEGER NOT NULL, downloads INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,'+
      'UNIQUE(course,user_id,digest));'+
      'CREATE INDEX IF NOT EXISTS review_course ON review_materials(course,hidden,id);'+
      'CREATE INDEX IF NOT EXISTS review_user_time ON review_materials(user_id,created_at);'+
      'CREATE TABLE IF NOT EXISTS review_courses(id TEXT PRIMARY KEY,name TEXT NOT NULL);');
    if (!db.prepare('PRAGMA table_info(review_materials)').all().some(col=>col.name==='status')) {
      db.exec("ALTER TABLE review_materials ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected'));"+
        "ALTER TABLE review_materials ADD COLUMN reason TEXT NOT NULL DEFAULT '';"+
        "ALTER TABLE review_materials ADD COLUMN reviewed_at INTEGER;"+
        "ALTER TABLE review_materials ADD COLUMN is_note INTEGER NOT NULL DEFAULT 0;"+
        "UPDATE review_materials SET status='approved';");
    }
    db.exec('CREATE INDEX IF NOT EXISTS review_queue ON review_materials(status,hidden,id);COMMIT');
  } catch(err) {db.exec('ROLLBACK');throw err;}
}

function publicCourse(db,id) {
  if (Object.hasOwn(reviewCourses,id)) return reviewCourses[id];
  if (!/^c-[a-f0-9]{16}$/.test(id)) return null;
  return db.prepare('SELECT c.name'+from+'WHERE r.course=? AND '+visible+' LIMIT 1').get(id)?.name || null;
}

function catalog(db) {
  const rows=db.prepare('SELECT r.course id,c.name,count(*) n'+from+
    'WHERE '+visible+' GROUP BY r.course ORDER BY max(r.id) DESC').all();
  const byId=new Map(rows.map(row=>[row.id,row.n]));
  return [...builtins.map(id=>({id,name:reviewCourses[id],count:byId.get(id)||0,hasQuiz:quizCourses.has(id)})),
    ...rows.filter(row=>row.name).map(row=>({id:row.id,name:row.name,count:row.n,hasQuiz:false}))];
}

function courseChoice(db,value,rawName) {
  if (value!=='new') {
    if (!publicCourse(db,value)) throw fail(400,'请选择有效的课程，或填写新课程名称');
    return {course:value,courseName:''};
  }
  const name=clean(rawName,30,'课程名称',true).normalize('NFKC').replace(/ +/g,' ');
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ()+#&·./_-]{1,29}$/u.test(name)) {
    throw fail(400,'课程名需为 2–30 字，以文字或数字开头，请勿填写网址或特殊符号');
  }
  const key=name.replaceAll(' ','').toLowerCase();
  const builtin=builtins.find(id=>reviewCourses[id]===key);
  if (builtin) return {course:builtin,courseName:''};
  // The same subject can be proposed simultaneously, even before the first approval.
  const courseName=key==='高数'?'高等数学':name;
  const normalized=key==='高数'?courseName:key;
  const course='c-'+createHash('sha256').update(normalized).digest('hex').slice(0,16);
  return {course,courseName};
}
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
async function uploadData(req,limit,db,part) {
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
    if (++n>8) throw fail(400,'一次请上传一份资料');
  }
  let form;
  try { form = await new Response(body,{headers:{'Content-Type':type}}).formData(); }
  catch { throw fail(400,'表单不完整，请重新选择文件'); }
  const allowed=new Set(['course','courseName','category','title','description','file','body','resubmit']);
  for (const key of form.keys()) if (!allowed.delete(key)) throw fail(400,'请检查表单字段');
  const file = form.get('file');
  const resubmit = form.get('resubmit') ?? '';
  if (typeof resubmit!=='string' || (resubmit && !/^[1-9]\d{0,14}$/.test(resubmit))) throw fail(400,'重投稿件无效');
  const course = courseChoice(db,form.get('course'),form.get('courseName'));
  const category = checkChoice(form.get('category'), categories, '分类');
  const title = clean(form.get('title'), 80, '资料标题', true);
  const description = clean(form.get('description') ?? '', 300, '资料说明');
  const data = {...course,category,title,description,resubmit:Number(resubmit),isNote:false};
  if (file!==null) {
    if (typeof file==='string' || !file.name || form.has('body')) throw fail(400,'请选择一份文件或填写笔记');
    if (file.size > limit) throw tooBig();
    if (file.name.length>240) throw fail(400,'文件名过长，请缩短后上传');
    return {...data,bytes:Buffer.from(await file.arrayBuffer()),filename:file.name};
  }
  if (part) throw fail(400,'文件分段不能为空');
  if (!form.has('body') && resubmit) return data;
  const value=form.get('body');
  if (typeof value!=='string' || value.length>60000) throw fail(400,'请选择文件或填写笔记，最多 20000 字');
  const text=value.replace(/\r\n?/g,'\n').trim();
  if (!text || [...text].length>20000 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text.replace(/[\t\n]/g,''))) {
    throw fail(400,'请检查笔记内容，最多 20000 字');
  }
  const base=[...title.normalize('NFKC').replace(/[<>:"/\\|?*.\p{C}\p{Zl}\p{Zp}]/gu,'_')].slice(0,52).join('');
  return {...data,isNote:true,filename:'笔记-'+base+'.txt',bytes:Buffer.from(text)};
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

function practicePath(pin) {
  if (!pin) return '';
  const section=pin.short?'short':pin.focus?'focus':pin.quiz?'quiz':'';
  return section ? '/review/'+pin.course+'/'+section : '';
}

function item(row, user, workbookVisible) {
  const published = row.status==='approved' && !row.hidden && row.author==='sj_review';
  const pin = published && reviewedAttachments.find(a=>a.course===row.course && a.category===row.category &&
    a.ext===row.ext && a.filename===row.filename && a.sha256===row.digest);
  const quizPath = practicePath(pin);
  // A PDF can be approved separately. Link it only while its exact interactive
  // companion is also public. Pending and archived submissions have no link.
  const companion = published && row.ext==='pdf' && reviewedAttachments.find(a=>a.course===row.course &&
    a.category===row.category && a.paperFilename===row.filename && a.paperDigest===row.digest);
  const companionPath = companion && workbookVisible?.get(companion.course,companion.category,companion.filename,companion.sha256)
    ? practicePath(companion) : '';
  const own=row.user_id===user?.id;
  return {id:row.id, course:row.course, courseName:row.custom_name||reviewCourses[row.course],
    title:row.title, description:row.description, onlineQuiz:Boolean(quizPath), quizPath, isNote:Boolean(row.is_note),
    ...(companionPath ? {companionPath} : {}),
    status:row.hidden?'archived':row.status, reason:own && row.status==='rejected'?row.reason:'',
    category:row.category, filename:row.filename, ext:row.ext, size:row.size,
    author:row.author, createdAt:row.created_at, downloads:row.downloads, canDelete:own};
}

function listing(db, url, user, workbookVisible) {
  const p = url.searchParams;
  const course = p.get('course') || 'all';
  const category = p.get('category')||'';
  const q = clean(p.get('q')||'',80,'关键词').toLowerCase();
  const page = Number(p.get('page')??1);
  if (!Number.isSafeInteger(page) || page<1 || page>100000) throw fail(400,'页码无效');
  const args = [];
  let where = ' WHERE '+visible;
  if (p.get('mine')==='1') {
    if (!user) throw fail(401,'请先登录');
    where = ' WHERE r.user_id=?'; args.push(user.id);
  }
  if (course!=='all') {
    if (!publicCourse(db,course)) throw fail(400,'请选择有效的课程');
    where += ' AND r.course=?'; args.push(course);
  }
  if (q) {
    const matching=builtins.filter(id=>reviewCourses[id].includes(q));
    where += " AND (instr(lower(r.title||' '||r.description||' '||r.filename||' '||u.username||' '||coalesce(c.name,'')),?)>0";
    args.push(q);
    if (q==='高数') where+=" OR c.name='高等数学'";
    if (matching.length) {
      where+=' OR r.course IN ('+matching.map(()=>'?').join(',')+')';
      args.push(...matching);
    }
    where+=')';
  }
  if (category) { where+=' AND r.category=?'; args.push(checkChoice(category,categories,'分类')); }
  const order = p.get('sort')==='downloads' ? 'r.downloads DESC, r.id DESC' : 'r.id DESC';
  const total = db.prepare('SELECT count(*) n'+from+where).get(...args).n;
  const rows = db.prepare(selectItem+where+' ORDER BY '+order+' LIMIT ? OFFSET ?').all(...args,pageSize,(page-1)*pageSize);
  return {items:rows.map(r=>item(r,user,workbookVisible)),total,page,pageSize};
}

export async function readReviewText(dir,row) {
  if (row.ext!=='txt' || row.size>128*1024) throw fail(400,'仅支持预览 128 KB 以内的 TXT 笔记');
  return readFile(path.join(dir,row.storage),'utf8').catch(()=>{throw fail(404,'暂时找不到文件');});
}

export async function sendReviewFile(req,res,dir,row,onFinish) {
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
    if (onFinish) res.once('finish',onFinish);
    stream.pipe(res);
  } catch (err) {await file.close();throw err;}
}

export async function createReviews({db,users,dataDir,limited}) {
  const dir = path.join(dataDir,'review-files');
  await mkdir(dir,{recursive:true,mode:0o700});
  migrate(db);
  const pending = new Set();
  const receivePart=await createReviewParts(dir);
  const quiz=createQuizService({db,dir,attachments:reviewedAttachments});
  const focus=createFocusService({db,dir,attachments:reviewedAttachments});
  const short=createShortService({db,dir,attachments:reviewedAttachments});
  const previewRecord=db.prepare(selectItem+'WHERE r.id=? AND '+visible);
  const workbookVisible=db.prepare('SELECT 1'+from+'WHERE '+visible+
    " AND u.username='sj_review' AND r.ext='html' AND r.course=? AND r.category=? AND r.filename=? AND r.digest=?");
  async function upload(req, user) {
    if (pending.size>=2 || pending.has(user.id)) throw fail(429,'当前正在上传资料，请稍后重试');
    const part=partRange(req);
    if (!part?.start && (limited('review:'+user.id, 20, 600000) || limited('review-ip:'+users.ip(req), 90, 600000))) throw fail(429,'上传次数过多，请稍后重试');
    if (part && limited('review-parts:'+user.id, 180, 60000)) throw fail(429,'上传操作过于频繁，请稍后重试');
    pending.add(user.id);
    try {
      const data = await uploadData(req,part ? PART_SIZE : MAX_REVIEW_BYTES,db,part);
      if (part) {
        users.requireUser(req);
        const result = await receivePart(user.id,part,data);
        if (result.received) return result;
        data.bytes=result.bytes;
      }
      let prior=null;
      if (data.resubmit) {
        prior=db.prepare("SELECT * FROM review_materials WHERE id=? AND user_id=? AND status='rejected' AND hidden=0")
          .get(data.resubmit,user.id);
        if (!prior) throw fail(409,'仅可修改自己被退回的资料，请刷新列表');
        if (!data.bytes) {
          data.bytes=await readFile(path.join(dir,prior.storage)).catch(()=>{throw fail(404,'请重新选择文件');});
          data.filename=prior.filename;
          data.isNote=Boolean(prior.is_note);
        }
      }
      const {course,category,title,description,bytes} = data;
      const digest = createHash('sha256').update(bytes).digest('hex');
      const {filename,ext} = checkedFormat(user,data,digest);
      if (db.prepare('SELECT 1 FROM review_materials WHERE course=? AND user_id=? AND digest=? AND id!=?').get(course,user.id,digest,data.resubmit)) {
        throw fail(409,'你已提交过这份资料，可到「我的投稿」查看进度');
      }
      const usage = db.prepare('SELECT count(*) n,coalesce(sum(size),0) bytes FROM review_materials WHERE user_id=? AND created_at>? AND id!=?').get(user.id,Date.now()-86400000,data.resubmit);
      if (usage.n>=40 || usage.bytes+bytes.length>500*1024*1024) throw fail(429,'近 24 小时已达上限，每人最多 40 份、共 500 MB');
      const disk = await statfs(dir);
      if (disk.bavail*disk.bsize < bytes.length+1024**3) throw fail(507,'资料库剩余空间不足，请联系站主');
      const storage = randomUUID();
      const dest = path.join(dir,storage);
      let result;
      try {
        await writeFile(dest,bytes,{flag:'wx',mode:0o600});
        users.requireUser(req);
        db.exec('BEGIN IMMEDIATE');
        try {
          // A revision gets a fresh id so an old review tab cannot approve changed bytes.
          if (prior && !db.prepare("DELETE FROM review_materials WHERE id=? AND user_id=? AND status='rejected' AND hidden=0")
            .run(prior.id,user.id).changes) throw fail(409,'资料状态已更新，请刷新列表');
          if (data.courseName) db.prepare('INSERT INTO review_courses(id,name) VALUES(?,?) ON CONFLICT(id) DO NOTHING').run(course,data.courseName);
          const added=db.prepare("INSERT INTO review_materials(user_id,course,category,title,description,filename,ext,size,storage,digest,created_at,is_note,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'pending')")
            .run(user.id,course,category,title,description,filename,ext,bytes.length,storage,digest,Date.now(),Number(data.isNote));
          result=item(db.prepare(selectItem+'WHERE r.id=?').get(added.lastInsertRowid),user);
          db.exec('COMMIT');
        } catch (err) {db.exec('ROLLBACK');throw err;}
      } catch (err) {
        if (err.code!=='EEXIST') await unlink(dest).catch(()=>{});
        throw err;
      }
      if (prior) await unlink(path.join(dir,prior.storage)).catch(()=>console.warn('Could not remove replaced review',prior.id));
      return result;
    } finally { pending.delete(user.id); }
  }
  return {
    courseName(id) {return publicCourse(db,id);},
    hasQuiz(id) {return quizCourses.has(id);},
    async handle(req,res,url) {
      if (url.pathname.startsWith('/api/quizzes/')) {
        if (await focus(req,res,url) || await short(req,res,url)) return true;
        return quiz(req,res,url);
      }
      const base = '/api/reviews';
      if (url.pathname!==base && !url.pathname.startsWith(base+'/')) return false;
      const reply = (status,data) => {
        res.writeHead(status,{...baseHeaders,'Content-Type':'application/json; charset=utf-8'});
        res.end(JSON.stringify(data));
        return true;
      };
      try {
        if (url.pathname===base+'/courses' && req.method==='GET') return reply(200,{courses:catalog(db)});
        if (url.pathname===base) {
          if (req.method==='GET') return reply(200,listing(db,url,users.currentUser(req),workbookVisible));
          if (req.method==='POST') {
            const result=await upload(req,users.requireUser(req));
            return result.received ? reply(202,result) : reply(201,{item:result});
          }
          throw fail(405,'请求方式无效');
        }
        const match = /^\/api\/reviews\/([1-9]\d{0,14})(\/download|\/text|\/info|\/preview)?$/.exec(url.pathname);
        if (!match) throw fail(404,'资料地址无效');
        const id = Number(match[1]);
        if (match[2]==='/info' || match[2]==='/preview') {
          if (!['GET','HEAD'].includes(req.method)) throw fail(405,'预览仅支持读取');
          const row=previewRecord.get(id);
          if (!row) throw fail(404,'这份资料未公开、已下架或不存在');
          const meta=item(row,undefined,workbookVisible);
          if (match[2]==='/info') return reply(200,{item:meta});
          await sendPreview(req,res,dir,row,reviewedAttachments,meta);
          return true;
        }
        if (match[2]==='/text' && req.method==='GET') {
          const user=users.currentUser(req);
          const row=db.prepare('SELECT r.*'+from+'WHERE r.id=? AND ('+visible+' OR (r.user_id=? AND r.hidden=0 AND u.disabled=0))').get(id,user?.id??-1);
          if (!row) throw fail(404,'这份资料已下架或不存在');
          return reply(200,{text:await readReviewText(dir,row)});
        }
        if (match[2]==='/download' && ['GET','HEAD'].includes(req.method)) {
          const row=db.prepare('SELECT r.*'+from+'WHERE r.id=? AND '+visible).get(id);
          if (!row) throw fail(404,'这份资料已下架或不存在');
          await sendReviewFile(req,res,dir,row,()=>{
            try {db.prepare('UPDATE review_materials SET downloads=downloads+1 WHERE id=?').run(id);}
            catch {console.warn('Failed to update review download count',id);}
          });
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
    }
  };
}
