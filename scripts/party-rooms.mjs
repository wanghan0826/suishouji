import {randomBytes, randomInt} from 'node:crypto';
import {games,startGame,act,tick,viewGame} from './party-engine.mjs';
import {ensureGrowthMetrics,recordGrowthGuess} from './growth-metrics.mjs';

const ttl=3*3600000;
const fail=(status,message)=>Object.assign(new Error(message),{status});
async function readInput(req){
  if(!/^application\/json\b/i.test(req.headers['content-type']||''))throw fail(415,'请使用 JSON');
  const chunks=[];let size=0;
  for await(const chunk of req){
    if((size+=chunk.length)>2048)throw fail(413,'发送的内容太长了');
    chunks.push(chunk);
  }
  try{
    const body=JSON.parse(Buffer.concat(chunks).toString());
    if(body&&typeof body==='object'&&!Array.isArray(body))return body;
  }catch{}
  throw fail(400,'操作格式无效');
}

export function createPartyRooms({db,users,usage,clock=Date.now}){
  ensureGrowthMetrics(db);
  db.exec('CREATE TABLE IF NOT EXISTS party_queue(user_id INTEGER PRIMARY KEY,game TEXT NOT NULL,entered INTEGER NOT NULL,seen INTEGER NOT NULL,token TEXT);'+
    'CREATE TABLE IF NOT EXISTS party_rooms(token TEXT PRIMARY KEY,code TEXT UNIQUE NOT NULL,game TEXT NOT NULL,updated INTEGER NOT NULL,data TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS party_seats(token TEXT NOT NULL,user_id INTEGER NOT NULL,PRIMARY KEY(token,user_id));'+
    'CREATE INDEX IF NOT EXISTS party_seats_user ON party_seats(user_id);'+
    'CREATE INDEX IF NOT EXISTS party_rooms_updated ON party_rooms(updated);');
  const sql=query=>db.prepare(query);
  const seen=new Map(),limits=new Map();
  let lastClean=0;
  function limit(key,max,interval,now){
    let entry=limits.get(key);
    if(!entry||entry.until<=now)limits.set(key,entry={count:0,until:now+interval});
    if(++entry.count>max)throw fail(429,'操作频繁，请稍后再试');
  }
  function clean(now){
    if(now-lastClean<60000)return;
    sql('DELETE FROM party_seats WHERE token IN (SELECT token FROM party_rooms WHERE updated<=?)').run(now-ttl);
    sql('DELETE FROM party_rooms WHERE updated<=?').run(now-ttl);
    for(const [key,time]of seen)if(now-time>ttl)seen.delete(key);
    for(const [key,v]of limits)if(now>=v.until)limits.delete(key);
    clearQueue(now);
    lastClean=now;
  }
  const save=(r,now)=>sql('UPDATE party_rooms SET data=?,updated=? WHERE token=?').run(JSON.stringify(r.data),now,r.token);
  function createRoom(game,players,now,matched=false){
    const token=randomBytes(16).toString('hex');
    const engine=matched?startGame(game,players.map(p=>({...p})),now):null;
    const data={players,status:matched?'playing':'waiting',match:matched?1:0,engine,revision:1};
    for(let i=0;i<12;i++){
      const code=String(randomInt(100000,1000000));
      if(sql('INSERT OR IGNORE INTO party_rooms VALUES(?,?,?,?,?)').run(token,code,game,now,JSON.stringify(data)).changes){
        for(const p of players)sql('INSERT INTO party_seats VALUES(?,?)').run(token,p.id);
        return token;
      }
    }
    throw fail(503,'房间繁忙，请稍后再试');
  }
  // Only an explicit queue operation can enroll a player. Each account has one seat.
  function matchmake(uid,game,op,now){
    clearQueue(now);
    const row=sql('SELECT game,token FROM party_queue WHERE user_id=?').get(uid);
    if(row?.game===game&&row.token)return {matched:row.token};
    if(op==='cancel'){
      sql('DELETE FROM party_queue WHERE game=? AND user_id=?').run(game,uid);
      return {cancelled:true};
    }
    if(row?.game!==game){
      if(op!=='queue')return {cancelled:true};
      if(row?.token)throw fail(409,'另一款游戏已经匹配成功，请先从最近房间进入');
      limit('queue'+uid,20,60000,now);
      sql('INSERT OR REPLACE INTO party_queue VALUES(?,?,?,?,NULL)').run(uid,game,now,now);
    }else sql('UPDATE party_queue SET seen=? WHERE user_id=?').run(now,uid);
    const min=games[game].min;
    const players=sql('SELECT u.id,u.username name FROM party_queue q JOIN site_users u ON u.id=q.user_id WHERE q.game=? AND q.token IS NULL AND u.disabled=0 ORDER BY q.entered,q.user_id LIMIT ?').all(game,min);
    if(players.length<min)return {waiting:players.length,min};
    const token=createRoom(game,players,now,true);
    for(const p of players)sql('UPDATE party_queue SET token=?,seen=? WHERE user_id=?').run(token,now,p.id);
    return {matched:token};
  }
  function clearQueue(now){
    sql('DELETE FROM party_queue WHERE (token IS NULL AND seen<?) OR (token IS NOT NULL AND seen<?)').run(now-15000,now-60000);
  }

  function handleRoom(user,game,token,body,now){
    const config=games[game],uid=user.id;
    const player={id:uid,name:user.username};
    if(!token&&!body){
      const rows=sql('SELECT r.* FROM party_rooms r JOIN party_seats s ON r.token=s.token WHERE s.user_id=? AND r.game=? AND r.updated>? ORDER BY r.updated DESC LIMIT 8').all(uid,game,now-ttl);
      return {items:rows.map(r=>{
        const {players,status}=JSON.parse(r.data);
        return {token:r.token,code:r.code,host:players[0].name,count:players.length,status};
      })};
    }
    if(body)limit('write'+uid,90,60000,now);
    if(!token){
      if(['queue','pulse','cancel'].includes(body.op))return matchmake(uid,game,body.op,now);
      if(body.op==='create'){
        limit('create'+uid,12,3600000,now);
        token=createRoom(game,[player],now);
        body=null;
      }else if(body.op==='join'&&typeof body.code==='string'&&/^\d{6}$/.test(body.code)){
        limit('code'+uid,10,60000,now);
        token=sql('SELECT token FROM party_rooms WHERE code=? AND game=?').get(body.code,game)?.token;
        if(!token)throw fail(404,'没有找到房间，请确认游戏和房间号');
      }else throw fail(400,'请填写 6 位房间号');
    }
    const r=sql('SELECT * FROM party_rooms WHERE token=? AND game=?').get(token,game);
    if(!r||r.updated<=now-ttl)throw fail(410,'房间已过期或已关闭，请重新开房');
    r.data=JSON.parse(r.data);
    const d=r.data,players=d.players;
    const index=players.findIndex(p=>p.id===uid);
    let changed=false;
    const canJoin=d.status==='waiting'&&players.length<config.max;
    if(index<0){
      if(!body)return {preview:{host:players[0].name,count:players.length,canJoin}};
      if(body.op!=='join')throw fail(403,'请先加入房间');
      if(!canJoin)throw fail(409,'房间已满或对局已经开始');
      sql('INSERT INTO party_seats VALUES(?,?)').run(token,uid);
      players.push(player);
      changed=true;
      body=null;
    }
    if(!body)sql('DELETE FROM party_queue WHERE user_id=? AND token=?').run(uid,token);
    seen.set(token+':'+uid,now);
    const idle=p=>now-(seen.get(token+':'+p.id)??r.updated);
    if(d.status==='playing'&&tick(d.engine,now)){
      changed=true;
      // The submitted action belongs to an expired turn. Persist the timeout even on POST.
      if(body?.op==='act')body=null;
    }
    if(body&&body.op!=='join'){
      const {op}=body;
      if(op==='act'){
        if(d.status!=='playing'||body.match!==d.match||body.step!==viewGame(d.engine,uid).step)
          throw fail(409,'已进入下一步，请查看最新进度');
        if(typeof body.type!=='string'||!['string','number','undefined'].includes(typeof body.value))throw fail(400,'无效操作');
        try{act(d.engine,uid,{type:body.type,value:body.value},now);}
        catch(e){throw fail(400,e.constructor===Error?e.message:'请检查操作');}
        usage?.play(game,token,d.match,uid,now);
        recordGrowthGuess(db,uid,now);
      }else if(d.status==='playing')throw fail(409,'本局进行中，可稍后通过最近房间返回');
      else if(op==='leave'){
        players.splice(index,1);
        sql('DELETE FROM party_seats WHERE token=? AND user_id=?').run(token,uid);
        if(!players.length)sql('DELETE FROM party_rooms WHERE token=?').run(token);
        else{d.revision++;save(r,now);}
        return {left:true};
      }else if(op==='takeover'){
        if(!index||idle(players[0])<90000)throw fail(409,'房主仍在线');
        players.unshift(...players.splice(index,1));
      }else{
        if(index!==0)throw fail(403,'只有房主可以操作');
        if(body.revision!==d.revision)throw fail(409,'房间有变化，请确认最新成员');
        if(op==='reset'&&d.status==='ended'){
          d.engine=null;d.status='waiting';
        }else if(op==='remove'&&d.status==='waiting'){
          const target=players.findIndex(p=>p.id===body.id);
          if(target<=0)throw fail(400,'不能移除该成员');
          sql('DELETE FROM party_seats WHERE token=? AND user_id=?').run(token,body.id);
          players.splice(target,1);
        }else if(op==='start'&&d.status==='waiting'){
          if(players.length<config.min||players.length>config.max)throw fail(409,'人数不足，至少需要 '+config.min+' 人');
          d.engine=startGame(game,players.map(p=>({...p})),now);
          d.status='playing';d.match++;
        }else throw fail(400,'不支持的操作');
      }
      changed=true;
    }
    const state=d.engine?viewGame(d.engine,uid):null;
    if(state?.ended&&d.status==='playing'){
      d.status='ended';
      usage?.finish(game,token,d.match,now);
      changed=true;
    }
    if(changed){d.revision++;save(r,now);}
    return {token,code:r.code,host:players[0].id,status:d.status,match:d.match,revision:d.revision,
      canTakeOver:d.status!=='playing'&&players[0].id!==uid&&idle(players[0])>=90000,
      members:players,offline:players.filter(p=>idle(p)>30000).map(p=>p.id),state,now};
  }
  return {async handle(req,res){
    const path=new URL(req.url,'http://local').pathname;
    if(!path.startsWith('/api/party/'))return false;
    const send=(code,data)=>{
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff'});
      res.end(JSON.stringify(data));return true;
    };
    try{
      const m=/^\/api\/party\/([a-z]+)(?:\/([a-f0-9]{32}))?$/.exec(path);
      if(!m||!Object.hasOwn(games,m[1]))throw fail(404,'游戏不存在');
      if(!['GET','POST'].includes(req.method))throw fail(405,'请求方法无效');
      const body=req.method==='POST'?await readInput(req):null;
      const user=body?users.requireUser(req):users.currentUser(req);
      if(!user)throw fail(401,'请先登录');
      const now=clock();
      clean(now);
      db.exec('BEGIN IMMEDIATE');
      let result;
      try{result=handleRoom(user,m[1],m[2],body,now);db.exec('COMMIT');}
      catch(e){db.exec('ROLLBACK');throw e;}
      return send(200,result);
    }catch(e){
      return send(e.status||500,{error:e.status?e.message:'房间暂时无法访问，请稍后重试'});
    }
  }};
}


