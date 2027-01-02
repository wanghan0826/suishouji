import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createFocusService,createShortService} from '../scripts/focus-service.mjs';

const root='/api/quizzes/graphics/focus';
const filename='计算机图形学-做题找重点.html';
const shortName='计算机图形学-20道简答题自测.html';
const shortRoot='/api/quizzes/graphics/short';
const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q==';

function sample() {
  const T=[],Q=[],pages={},photos={};
  for (let i=0;i<5;i++) T.push(['专题'+i,'问题','看图','小结','提示']);
  for (let i=0;i<25;i++) {
    const kind=i<10?i%2:Math.floor(i/5);
    const p=i%20+1;
    const q={n:i+1,kind,cat:i<10?Math.floor(i/2):i%5,pts:[2,2,6,10,0][kind],
      q:'问题 '+i,title:'标题',tip:'提示',look:'看图',pages:[p],keys:[String(p)],
      steps:Array([2,2,3,5,2][kind]).fill('步骤')};
    if (i<10) Object.assign(q,{options:['甲','乙','丙','丁'],correct:i%4});
    if (i<7) {q.more=[80+i];q.keys.push('x'+(80+i));}
    for (const k of q.keys) {
      pages[k]={title:'图',name:'精读',full:'课件',book:Number(k.replace('x',''))};
      photos[k]=jpeg;
    }
    Q.push(q);
  }
  return {data:{Q,T,pages},photos};
}

function shortSample() {
  const images=Object.fromEntries(Array.from({length:67},(_,i)=>['总复习 '+(i+1),jpeg]));
  const labels=Object.keys(images);
  const items=Array.from({length:20},(_,i)=>({
    n:i+1,title:'绘制管线',q:'问题 '+i,a:['第一点','第二点','第三点'],note:'提醒',ref:'课件',
    refs:i===19?labels.slice(i*3):labels.slice(i*3,i*3+3)
  }));
  items[1].refs.push(labels[0]);
  return {bank:{groups:['一','二','三','四'],items},images};
}

async function fixture(t) {
  const dir=await mkdtemp(path.join(path.resolve(tmpdir()),'sj-focus-'));
  const file=path.join(dir,'workbook');
  const db=new DatabaseSync(':memory:');
  t.after(async()=>{
    db.close();
    assert.equal(path.dirname(dir),path.resolve(tmpdir()));
    assert.ok(path.basename(dir).startsWith('sj-focus-'));
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  db.exec("CREATE TABLE site_users(id INTEGER PRIMARY KEY,username TEXT,disabled INTEGER DEFAULT 0);"+
    "INSERT INTO site_users(id,username) VALUES (1,'sj_review'),(2,'other');"+
    "CREATE TABLE review_materials(id INTEGER PRIMARY KEY,user_id INTEGER DEFAULT 1,hidden INTEGER DEFAULT 0,"+
    "status TEXT DEFAULT 'approved',course TEXT,category TEXT,filename TEXT,ext TEXT,digest TEXT,storage TEXT,size INTEGER)");
  const insert=db.prepare('INSERT INTO review_materials(course,category,filename,ext,digest,storage,size) VALUES(?,?,?,?,?,?,?)');
  return async (blocks=sample(),name=filename,enabled=true)=>{
    const short=Boolean(blocks.bank);
    const source=Object.entries(blocks).map(([id,value])=>
      '<script id='+id+' type=application/json>'+JSON.stringify(value)+'</script>').join('')+
      '<script>throw Error("offline-only")</script>';
    await writeFile(file,source);
    const pin={course:'graphics',category:'exercises',filename:name,ext:'html',quiz:false,[short?'short':'focus']:enabled,
      sha256:createHash('sha256').update(source).digest('hex')};
    db.exec('DELETE FROM review_materials');
    insert.run(pin.course,pin.category,pin.filename,pin.ext,pin.sha256,'workbook',Buffer.byteLength(source));
    const serve=(short?createShortService:createFocusService)({db,dir,attachments:[pin]});
    async function call(pathname=root,headers={},method='GET') {
      const result={};
      const handled=await serve({headers,method},{
        writeHead(status,values) {Object.assign(result,{status,headers:values});},
        end(body) {result.body=body;}
      },{pathname});
      return handled ? result : false;
    }
    return {call,db,file,source,data:blocks.data};
  };
}

test('the 20 short answers expose only bank data and reuse 67 separately gated slide images',async t=>{
  const prepare=await fixture(t);
  const blocks=shortSample();
  const {call,db}=await prepare(blocks,shortName);
  const res=await call(shortRoot);
  assert.equal(res.status,200);
  assert.doesNotMatch(res.body.toString(),/offline-only|<script|\/9j\/|workbook/);
  const {items,groups}=JSON.parse(res.body);
  assert.deepEqual(groups,blocks.bank.groups);
  assert.equal(items.length,20);
  const keys=new Set();
  for (const [i,{keys:ids,...row}] of items.entries()) {
    assert.deepEqual(row,blocks.bank.items[i]);
    assert.deepEqual(ids,row.refs.map(label=>label.split(' ')[1]));
    for (const key of ids) keys.add(key);
  }
  assert.equal(keys.size,67);
  for (const key of keys) {
    const image=await call(shortRoot+'/images/'+key);
    assert.equal(image.status,200);
    assert.equal(image.headers['Content-Type'],'image/jpeg');
    assert.deepEqual(image.body,Buffer.from(jpeg,'base64'));
  }
  for (const key of ['0','68','x1','01','2.jpg']) assert.equal((await call(shortRoot+'/images/'+key)).status,404);
  assert.equal(await call(root),false);
  assert.equal(await call('/api/quizzes/graphics'),false);
  for (const path of [shortRoot,shortRoot+'/images/1']) {
    const etag=(await call(path)).headers.ETag;
    assert.equal((await call(path,{'if-none-match':etag})).status,304);
    db.exec("UPDATE review_materials SET status='pending'");
    assert.equal((await call(path,{'if-none-match':etag})).status,404);
    assert.equal((await call(path,{},'HEAD')).status,404);
    db.exec("UPDATE review_materials SET status='approved'");
  }
});

test('short answer data rejects a mismatched pin, malformed items, and missing or invalid images',async t=>{
  const prepare=await fixture(t);
  const {call,file,source}=await prepare(shortSample(),shortName);
  await writeFile(file,source.replace('问题','其他'));
  assert.equal((await call(shortRoot)).status,503);
  assert.equal((await (await prepare(shortSample(),filename)).call(shortRoot)).status,404);
  for (const invalidate of [
    x=>x.bank.items.pop(),x=>x.bank.items[0].n++,x=>x.bank.groups.pop(),x=>x.bank.items[2].a.pop(),
    x=>x.bank.items[0].refs.pop(),x=>x.bank.items[0].refs.push('总复习 1'),x=>x.bank.items[0].q='<script>',
    x=>delete x.images['总复习 1'],x=>x.images['总复习 67']='bad'
  ]) {
    const invalid=shortSample();
    invalidate(invalid);
    const other=await prepare(invalid,shortName);
    assert.equal((await other.call(shortRoot)).status,503,String(invalidate));
  }
});

test('graphics focus keeps the exact 25 questions and serves 27 separate images',async t=>{
  const prepare=await fixture(t);
  const {call,data}=await prepare();
  const res=await call();
  assert.equal(res.status,200);
  assert.deepEqual(JSON.parse(res.body),data);
  assert.doesNotMatch(res.body.toString(),/offline-only|<script|\/9j\/|workbook/);
  assert.equal(res.headers['X-Content-Type-Options'],'nosniff');
  const zipped=await call(root,{'accept-encoding':'br, gzip','if-none-match':res.headers.ETag});
  assert.equal(zipped.status,200);
  assert.equal(zipped.headers['Content-Encoding'],'gzip');
  assert.deepEqual(gunzipSync(zipped.body),res.body);
  const validators=new Set([res.headers.ETag,zipped.headers.ETag]);
  for (const key of Object.keys(data.pages)) {
    const url=root+'/images/'+key;
    const img=await call(url);
    assert.equal(img.status,200);
    assert.equal(img.headers['Content-Type'],'image/jpeg');
    assert.deepEqual(img.body,Buffer.from(jpeg,'base64'));
    validators.add(img.headers.ETag);
    const head=await call(url,{},'HEAD');
    assert.equal(head.status,200);
    assert.equal(head.body,undefined);
    assert.equal(head.headers['Content-Length'],img.body.length);
    assert.equal((await call(url,{'if-none-match':img.headers.ETag})).status,304);
  }
  assert.equal(validators.size,29);
  assert.equal((await call(root+'/images/21')).status,404);
  assert.equal((await call(root+'/images/x999')).status,404);
  assert.equal((await call(root+'/images/1.jpg')).status,404);
  assert.equal((await call(root,{},'POST')).status,405);
  for (const url of ['/api/quizzes/graphics','/api/quizzes/graphics/images/p-1-1',root+'-other']) {
    assert.equal(await call(url),false);
  }
});

test('an inactive or unapproved focus attachment cannot reuse cached questions or images',async t=>{
  const prepare=await fixture(t);
  const {call,db}=await prepare();
  for (const change of [
    "UPDATE review_materials SET status='pending'",
    "UPDATE review_materials SET status='rejected'",
    'UPDATE review_materials SET hidden=1',
    'UPDATE site_users SET disabled=1 WHERE id=1',
    'UPDATE review_materials SET user_id=2',
    "UPDATE review_materials SET course='security'",
    "UPDATE review_materials SET category='notes'",
    "UPDATE review_materials SET filename='other.html'",
    "UPDATE review_materials SET digest='other'",
    'DELETE FROM review_materials'
  ]) {
    for (const url of [root,root+'/images/x80']) {
      const etag=(await call(url)).headers.ETag;
      assert.ok(etag);
      db.exec('SAVEPOINT change');
      db.exec(change);
      const denied=await call(url,{'if-none-match':etag});
      assert.equal(denied.status,404,change);
      assert.equal(denied.headers['Cache-Control'],'no-store');
      assert.equal((await call(url,{},'HEAD')).status,404);
      db.exec('ROLLBACK TO change; RELEASE change');
    }
  }
  const other=await prepare(sample(),'other.html');
  assert.equal((await other.call()).status,404);
  const offline=await prepare(sample(),filename,false);
  assert.equal((await offline.call()).status,404);
});

test('a mismatched digest or malformed graphics workbook fails closed and can recover',async t=>{
  const prepare=await fixture(t);
  const {call,file,source}=await prepare();
  await writeFile(file,source.replace('问题','其他'));
  const failed=await call();
  assert.equal(failed.status,503);
  assert.equal(failed.headers['Cache-Control'],'no-store');
  assert.doesNotMatch(failed.body,/其他|workbook/);
  await writeFile(file,source);
  assert.equal((await call()).status,200);
  for (const invalidate of [
    x=>x.data.Q.pop(),x=>x.data.Q[0].n++,x=>x.data.Q[1].correct=4,x=>x.data.Q[12].steps.pop(),
    x=>x.data.Q[0].keys=['x99'],x=>x.data.T.pop(),x=>delete x.data.pages['1'],
    x=>delete x.photos.x80,x=>x.photos['1']='not a JPEG',x=>x.photos['1']='A'.repeat(1024*1024+1)
  ]) {
    const invalid=sample();
    invalidate(invalid);
    const other=await prepare(invalid);
    assert.equal((await other.call()).status,503,String(invalidate));
  }
});
