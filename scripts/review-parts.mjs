import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, readdir, stat, statfs, unlink, writeFile} from 'node:fs/promises';
import {MAX_REVIEW_BYTES} from './review-files.mjs';

export const PART_SIZE = 768 * 1024;
const ttl = 10 * 60 * 1000;
const fail = (status,message) => Object.assign(new Error(message),{status});

// Part boundaries are inclusive. Only the final part may be shorter than PART_SIZE.
export function partRange(req) {
  const id=req.headers['x-review-id'];
  const range=req.headers['content-range'];
  if (id===undefined && range===undefined) return null;
  const match=/^bytes (\d{1,10})-(\d{1,10})\/(\d{1,10})$/.exec(range||'');
  if (!match || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id||'')) {
    throw fail(400,'文件分段标识或范围无效');
  }
  const [start,end,total]=match.slice(1).map(Number);
  if (total>MAX_REVIEW_BYTES) throw fail(413,'每份资料不能超过 50 MB');
  if (total<=PART_SIZE || start>=total || start%PART_SIZE || end!==Math.min(start+PART_SIZE,total)-1) {
    throw fail(400,'文件分段长度或起点有误');
  }
  return {id,start,end,total};
}

// One bounded, sequential transfer per signed-in author. Only complete files enter
// the normal format, duplicate, quota and publication checks in reviews.mjs.
export async function createReviewParts(dir) {
  const staging=path.join(dir,'.parts');
  const active=new Map();
  await mkdir(staging,{recursive:true,mode:0o700});
  const forget=async entry=>{
    await unlink(entry.dest).catch(err=>{if(err.code!=='ENOENT') console.warn('Review staging cleanup deferred');});
  };
  // Interrupted uploads are never served. Reclaim stale parts left by a restart.
  async function sweep() {
    const cutoff=Date.now()-ttl;
    for (const [id,entry] of active) {
      if (!entry.busy && entry.updated<cutoff) {
        active.delete(id);
        await forget(entry);
      }
    }
    const protectedPaths=new Set([...active.values()].map(x=>x.dest));
    for (const name of await readdir(staging)) {
      if (!/^[a-f0-9-]{36}\.part$/.test(name)) continue;
      const dest=path.join(staging,name);
      if (protectedPaths.has(dest)) continue;
      const info=await stat(dest).catch(()=>null);
      if (info?.isFile() && info.mtimeMs<cutoff) await forget({dest});
    }
  }
  await sweep();
  setInterval(()=>sweep().catch(()=>console.warn('Review staging cleanup deferred')),ttl).unref();

  return async function receive(userId,part,data) {
    const {id,start,end,total}=part;
    const {course,category,title,description,filename,bytes}=data;
    if (bytes.length!==end-start+1) throw fail(400,'文件分段不完整，请重新上传');
    const key=JSON.stringify([id,total,course,data.courseName,data.resubmit,category,title,description,filename]);
    let entry=active.get(userId);
    if (!start) {
      if (entry) { active.delete(userId);await forget(entry); }
      if (active.size>=12) throw fail(429,'上传人数较多，请稍后重试');
      const disk=await statfs(staging);
      if (disk.bavail*disk.bsize<total+1024**3) throw fail(507,'资料库剩余空间不足，请联系站主');
      entry={key,dest:path.join(staging,randomUUID()+'.part'),received:0,updated:Date.now()};
      active.set(userId,entry);
    }
    if (!entry || entry.key!==key || entry.received!==start || entry.updated<Date.now()-ttl) {
      throw fail(409,'上传进度已失效，请重新上传');
    }
    entry.busy=true;
    try {
      await writeFile(entry.dest,bytes,{flag:start?'a':'wx',mode:0o600});
      entry.received=end+1;
      entry.updated=Date.now();
      if (entry.received!==total) return {received:entry.received};
      const completed=await readFile(entry.dest);
      if (completed.length!==total) throw fail(400,'文件不完整，请重新上传');
      return {bytes:completed};
    } catch(err) {
      active.delete(userId);
      throw err;
    } finally {
      entry.busy=false;
      if (entry.received===total || !active.has(userId)) {
        active.delete(userId);
        await forget(entry);
      }
    }
  };
}
