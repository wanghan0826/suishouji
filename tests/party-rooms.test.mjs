import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {createPartyRooms} from '../scripts/party-rooms.mjs';
import {createGameUsage,readGameUsage} from '../scripts/game-usage.mjs';
import {growthEntry} from '../scripts/growth-metrics.mjs';

function fixture(t,game){
  let now=Date.parse('2026-12-01T09:00:00+08:00');
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE site_users(id INTEGER PRIMARY KEY,username TEXT,disabled INTEGER DEFAULT 0)');
  for(let i=1;i<=14;i++)db.prepare('INSERT INTO site_users(id,username) VALUES(?,?)').run(i,'player'+i);
  const currentUser=req=>req.uid?db.prepare('SELECT id,username FROM site_users WHERE id=?').get(req.uid):null;
  const options={db,clock:()=>now,users:{currentUser,requireUser:currentUser},usage:createGameUsage(db,now)};
  let service=createPartyRooms(options);
  async function call(uid,path,body,status=200){
    const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]);
    Object.assign(req,{uid,url:'/api/party/'+path,method:body?'POST':'GET',headers:{'content-type':'application/json'}});
    const res={
      writeHead(code,headers){this.status=code;this.headers=headers;},
      end(json){this.data=JSON.parse(json);}
    };
    assert.equal(await service.handle(req,res),true);
    assert.equal(res.status,status,JSON.stringify(res.data));
    assert.match(res.headers['Cache-Control'],/no-store/);
    assert.equal(res.headers.Vary,'Cookie');
    return res.data;
  }
  const lobby=(uid,body,status)=>call(uid,game,body,status);
  const room=(uid,token,body,status)=>call(uid,game+'/'+token,body,status);
  async function start(n){
    let r=await lobby(1,{op:'create'});
    for(let uid=2;uid<=n;uid++)r=await room(uid,r.token,{op:'join'});
    return room(1,r.token,{op:'start',revision:r.revision});
  }
  return {db,call,lobby,room,start,skip:ms=>{now+=ms;},resume:()=>{service=createPartyRooms(options);},
    metrics:()=>readGameUsage(db,7,now).games.find(g=>g.game===game)};
}
const action=(r,type,value)=>({op:'act',match:r.match,step:r.state.step,type,value});

test('room access, private invitation preview, short codes, membership and host revisions',async t=>{
  const {lobby,call,room}=fixture(t,'bomb');
  await lobby(null,null,401);
  await lobby(null,{op:'create'},401);
  await call(1,'constructor',null,404);
  const r=await lobby(1,{op:'create'});
  assert.match(r.code,/^\d{6}$/);
  assert.match(r.token,/^[0-9a-f]{32}$/);
  await room(null,r.token,null,401);
  await room(1,r.token,{op:'start',revision:r.revision},409);
  await room(2,r.token,{op:'start',revision:r.revision},403);
  await call(2,'vote',{op:'join',code:r.code},404);
  assert.deepEqual((await room(2,r.token)),{preview:{host:'player1',count:1,canJoin:true}});
  const joined=await lobby(2,{op:'join',code:r.code});
  assert.equal(joined.token,r.token);
  assert.equal((await room(2,r.token,{op:'join'})).members.length,2);
  assert.equal((await lobby(2)).items[0].token,r.token);
  await room(2,r.token,{op:'start',revision:joined.revision},403);
  await room(1,r.token,{op:'start',revision:r.revision},409);
  await room(1,r.token,{op:'remove',id:1,revision:joined.revision},400);
  const removed=await room(1,r.token,{op:'remove',id:2,revision:joined.revision});
  assert.equal(removed.members.length,1);
  assert.deepEqual((await lobby(2)).items,[]);
  await room(1,r.token,{op:'leave'});
  await room(1,r.token,null,410);
});

test('anonymous votes from the same step commit atomically, reconnect and round changes preserve privacy and counts',async t=>{
  const {room,lobby,start,skip,resume,metrics,db}=fixture(t,'vote');
  const r=await start(3);
  assert.equal(r.state.phase,'question');
  assert.equal(metrics().matches,0);
  assert.deepEqual(await room(4,r.token),{preview:{host:'player1',count:3,canJoin:false}});
  assert.deepEqual((await lobby(4)).items,[]);
  await room(4,r.token,{op:'join'},409);
  await room(4,r.token,action(r,'vote',1),403);
  await room(1,r.token,{op:'leave'},409);
  await room(1,r.token,action(r,'vote',5),400);
  await room(1,r.token,action(r,'vote',{}),400);
  assert.equal(metrics().players,0);
  await Promise.all([room(1,r.token,action(r,'vote',2)),room(2,r.token,action(r,'vote',2))]);
  await room(1,r.token,action(r,'vote',3),400);
  resume();
  const third=await room(3,r.token);
  assert.equal(third.state.step,r.state.step);
  assert.equal(third.state.actions[0].type,'vote');
  assert.equal((await room(1,r.token)).state.actions.length,0);
  assert.ok(!Object.hasOwn(third.state,'answers'));
  assert.ok(third.state.players.every(p=>p.score===0&&p.votes===undefined));
  assert.deepEqual(third.state.log,r.state.log);
  assert.equal(metrics().players,2);
  const reveal=await room(3,r.token,action(r,'vote',1));
  assert.equal(reveal.state.phase,'reveal');
  assert.deepEqual(reveal.state.players.map(p=>p.score),[1,2,0]);
  await room(3,r.token,action(r,'vote',1),409);
  skip(7000);
  const next=await room(1,r.token);
  assert.equal(next.state.round,2);
  await room(1,r.token,action(r,'vote',2),409);
  await room(1,r.token,action(next,'vote',2));
  assert.equal(metrics().players,3);
  assert.equal(metrics().matches,1);
  assert.equal(metrics().completed,0);
  skip(140000);
  const ended=await room(2,r.token);
  assert.equal(ended.status,'ended');
  assert.equal(ended.state.players[1].score,3);
  assert.equal(metrics().completed,1);
  assert.equal(db.prepare('SELECT count(*) n FROM growth_game_users').get().n,3);
  assert.equal(db.prepare('SELECT sum(guesses) n FROM growth_game_daily').get().n,4);
  const reset=await room(1,r.token,{op:'reset',revision:ended.revision});
  assert.equal(reset.state,null);
  const again=await room(1,r.token,{op:'start',revision:reset.revision});
  assert.equal(again.match,r.match+1);
  await room(1,r.token,action(r,'vote',1),409);
  await room(1,r.token,action(again,'vote',1));
  assert.equal(metrics().matches,2);
  assert.equal(metrics().players,3);
});

test('spy and wolf send private cards only to the authorised seat even after a process restart',async t=>{
  for(const [key,n] of [['wolf',6],['spy',4]]){
    const {db,room,start,lobby,resume}=fixture(t,key);
    const r=await start(n);
    const engine=JSON.parse(db.prepare('SELECT data FROM party_rooms').get().data).engine;
    assert.equal(growthEntry('/'+key+'/'+r.token),key+'_invite');
    resume();
    for(const p of engine.players){
      const mine=await room(p.id,r.token);
      const {secret,...rest}=mine.state;
      assert.ok(secret.includes(key==='spy'?p.word:p.role));
      assert.ok(rest.players.every(q=>!q.word&&!q.role));
      assert.ok(mine.members.every(q=>!q.word&&!q.role));
      if(key==='spy'){
        const other=p.word===engine.spy?engine.common:engine.spy;
        assert.ok(!JSON.stringify(mine).includes(other));
      }else if(p.role==='平民'){
        assert.equal(secret,'你的身份：平民');
        assert.deepEqual(rest.actions,[]);
        await room(p.id,r.token,action(mine,'attack',1),400);
      }
      assert.ok(!Object.hasOwn((await lobby(p.id)).items[0],'state'));
    }
    assert.equal((await room(14,r.token)).state,undefined);
  }
});

test('timed out actions advance once, never charge spectators or score a stale guess as a new turn',async t=>{
  const {start,room,metrics,skip}=fixture(t,'bomb');
  const r=await start(2);
  const actor=r.state.players.find(p=>p.status==='猜数中').id;
  skip(18000);
  const fresh=await room(actor,r.token,action(r,'guess',50));
  assert.ok(fresh.state.step>r.state.step);
  assert.equal(metrics().players,0);
  assert.equal(metrics().matches,0);
  assert.match(fresh.state.log.at(-1),/自动猜/);
  assert.equal((await room(actor,r.token)).state.step,fresh.state.step);
  await room(actor,r.token,action(r,'guess',50),409);
  skip(7200000);
  const finished=await room(actor,r.token);
  assert.equal(finished.status,'ended');
  assert.equal(metrics().matches,0);
});

test('waiting room capacity, idle host transfer, leaving and expiry clear membership and stale invites',async t=>{
  const {room,lobby,skip,db}=fixture(t,'wolf');
  let r=await lobby(1,{op:'create'});
  for(let i=2;i<=12;i++)r=await room(i,r.token,{op:'join'});
  await room(13,r.token,{op:'join'},409);
  await room(2,r.token,{op:'takeover'},409);
  skip(91000);
  assert.equal((await room(2,r.token)).canTakeOver,true);
  const moved=await room(2,r.token,{op:'takeover'});
  assert.equal(moved.host,2);
  await room(1,r.token,{op:'start',revision:moved.revision},403);
  await room(2,r.token,{op:'leave'});
  assert.equal((await room(3,r.token)).host,1);
  skip(10800000);
  await room(1,r.token,null,410);
  assert.deepEqual((await lobby(1)).items,[]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM party_seats').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM party_rooms').get().n,0);
});

test('public queue opens all four games at the right minimum and acknowledges each seat independently',async t=>{
  for(const [key,min] of Object.entries({wolf:6,spy:4,bomb:2,vote:3})){
    const {lobby,room,metrics,resume}=fixture(t,key);
    for(const op of ['queue','pulse','cancel'])await lobby(null,{op},401);
    assert.deepEqual(await lobby(1,{op:'pulse'}),{cancelled:true});
    for(let uid=1;uid<min;uid++){
      const waiting={waiting:uid,min};
      assert.deepEqual(await lobby(uid,{op:'queue'}),waiting);
      assert.deepEqual(await lobby(uid,{op:'queue'}),waiting);
      assert.deepEqual(await lobby(1,{op:'pulse'}),waiting);
      assert.deepEqual(await lobby(uid),{items:[]});
    }
    const match=await lobby(min,{op:'queue'});
    assert.match(match.matched,/^[0-9a-f]{32}$/);
    assert.deepEqual(Object.keys(match),['matched']);
    resume();
    const token=match.matched;
    const preview=await room(14,token);
    assert.equal(preview.preview.count,min);
    assert.equal(preview.preview.canJoin,false);
    assert.equal(preview.state,undefined);
    assert.deepEqual(await lobby(14),{items:[]});
    await room(14,token,{op:'join'},409);
    for(let uid=1;uid<=min;uid++){
      const items=(await lobby(uid)).items;
      assert.equal(items.length,1);
      assert.equal(items[0].token,token);
      assert.equal(items[0].status,'playing');
      // A late cancel after the group is complete cannot silently abandon a seat.
      for(const op of ['pulse','cancel','queue'])assert.deepEqual(await lobby(uid,{op}),match);
      const r=await room(uid,token);
      assert.equal(r.match,1);
      assert.equal(r.state.ended,false);
      assert.equal(r.members.length,min);
      assert.equal(new Set(r.members.map(p=>p.id)).size,min);
      assert.ok(r.members.some(p=>p.id===uid));
      assert.deepEqual(await lobby(uid,{op:'pulse'}),{cancelled:true});
      assert.equal((await lobby(uid)).items[0].token,token);
    }
    assert.equal(metrics().matches,0);
    assert.equal(metrics().players,0);
  }
});

test('queue heartbeat extends only the active seat; expiry and cancellation never enroll a player',async t=>{
  const {lobby,room,skip}=fixture(t,'vote');
  await lobby(1,{op:'queue'});
  await lobby(2,{op:'queue'});
  skip(10000);
  assert.deepEqual(await lobby(2,{op:'pulse'}),{waiting:2,min:3});
  skip(5001);
  assert.deepEqual(await lobby(1,{op:'pulse'}),{cancelled:true});
  assert.deepEqual(await lobby(2,{op:'pulse'}),{waiting:1,min:3});
  assert.deepEqual(await lobby(3,{op:'queue'}),{waiting:2,min:3});
  assert.deepEqual(await lobby(3,{op:'cancel'}),{cancelled:true});
  assert.deepEqual(await lobby(3,{op:'pulse'}),{cancelled:true});
  assert.deepEqual(await lobby(4,{op:'queue'}),{waiting:2,min:3});
  const {matched}=await lobby(5,{op:'queue'});
  const group=await room(2,matched);
  assert.deepEqual(group.members.map(p=>p.id).sort(),[2,4,5]);
  assert.deepEqual(await lobby(1),{items:[]});
  assert.deepEqual(await lobby(3),{items:[]});
});

test('switching games removes the old waiting seat, stale tabs cannot cancel a different queue',async t=>{
  const {lobby,call,room}=fixture(t,'bomb');
  assert.deepEqual(await lobby(1,{op:'queue'}),{waiting:1,min:2});
  assert.deepEqual(await call(1,'spy',{op:'queue'}),{waiting:1,min:4});
  assert.deepEqual(await lobby(1,{op:'pulse'}),{cancelled:true});
  assert.deepEqual(await lobby(1,{op:'cancel'}),{cancelled:true});
  assert.deepEqual(await call(1,'spy',{op:'pulse'}),{waiting:1,min:4});
  assert.deepEqual(await lobby(2,{op:'queue'}),{waiting:1,min:2});
  const {matched}=await lobby(3,{op:'queue'});
  assert.deepEqual((await room(2,matched)).members.map(p=>p.id).sort(),[2,3]);
  assert.deepEqual(await lobby(1),{items:[]});
  assert.deepEqual(await call(1,'spy',{op:'cancel'}),{cancelled:true});
});

test('simultaneous matchmaking creates disjoint tables without duplicate seats',async t=>{
  const {lobby,room}=fixture(t,'bomb');
  const users=[1,2,3,4,5,6];
  await Promise.all(users.map(uid=>lobby(uid,{op:'queue'})));
  const groups=new Map();
  for(const uid of users){
    const {matched}=await lobby(uid,{op:'pulse'});
    assert.match(matched,/^[0-9a-f]{32}$/);
    if(!groups.has(matched))groups.set(matched,[]);
    groups.get(matched).push(uid);
    assert.equal((await lobby(uid)).items.length,1);
  }
  assert.equal(groups.size,3);
  for(const [token,ids] of groups){
    assert.equal(ids.length,2);
    const r=await room(ids[0],token);
    assert.deepEqual(r.members.map(p=>p.id).sort(),ids);
  }
});
