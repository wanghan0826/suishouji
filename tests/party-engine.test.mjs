import {test} from 'node:test';
import assert from 'node:assert/strict';
import {act,games,startGame,tick,viewGame} from '../scripts/party-engine.mjs';

const t=1_800_000_000_000;
const players=n=>Array.from({length:n},(_,i)=>({id:101+i,name:'座位'+(i+1)+'号'}));
const game=(key,n)=>startGame(key,players(n),t);
const actAs=(s,id,type,value)=>act(s,id,{type,value,step:s.step},t+1);
const alive=s=>s.players.filter(p=>!p.out);
const wolfTable=()=>{
  const s=game('wolf',8);
  s.players.forEach((p,i)=>{p.role=['狼人','狼人','预言家','女巫','猎人','平民','平民','平民'][i];});
  return s;
};
const skipSpeeches=s=>{
  assert.equal(s.phase,'speech');
  while(s.phase==='speech')actAs(s,s.queue[0],'pass');
  assert.equal(s.phase,'ballot');
};
const voteOut=(s,id)=>{
  const step=s.step;
  for(const p of alive(s)){
    assert.equal(s.step,step);
    if(p.id===id)actAs(s,p.id,'pass');
    else actAs(s,p.id,'vote',id);
  }
};
const night=(s,id,check=0)=>{
  for(const p of alive(s).filter(p=>p.role==='狼人'))actAs(s,p.id,'attack',id);
  const seer=alive(s).find(p=>p.role==='预言家');
  if(seer&&viewGame(s,seer.id).actions.length)actAs(s,seer.id,check?'inspect':'pass',check);
};

test('only seated players can act or read and all states survive serialization',()=>{
  assert.throws(()=>game('constructor',4));
  assert.throws(()=>startGame('bomb',[players(1)[0],players(1)[0]],t));
  for(const [key,{min,max}] of Object.entries(games)){
    assert.throws(()=>game(key,min-1));
    assert.throws(()=>game(key,max+1));
    const s=game(key,max);
    assert.throws(()=>viewGame(s,9000));
    assert.throws(()=>actAs(s,9000,'pass'));
    assert.throws(()=>actAs(s,101,'__proto__'));
    const clone=JSON.parse(JSON.stringify(s));
    assert.deepEqual(viewGame(clone,101),viewGame(s,101));
    const v=viewGame(s,101);
    v.log.push('污染');
    v.players[0].name='';
    if(v.actions[0]?.options)v.actions[0].options.length=0;
    assert.deepEqual(clone,s);
    assert.equal(tick(s,s.deadline-1),false);
    assert.equal(tick(s,t+7_200_000),true);
    assert.equal(s.ended,true);
    assert.equal(s.deadline,0);
    assert.equal(tick(s,t+9_000_000),false);
    assert.deepEqual(viewGame(s,101).actions,[]);
    assert.throws(()=>actAs(s,101,'pass'));
  }
});

test('bomb range shrinks inclusively, last number stays playable, scores and next starter persist',()=>{
  const s=game('bomb',3);
  s.bomb=52;
  const starter=s.players[s.next].id,second=s.players[(s.next+1)%3].id,third=s.players[(s.next+2)%3].id;
  const view=viewGame(s,starter);
  assert.equal(Object.hasOwn(view,'bomb'),false);
  assert.equal(view.actions[0].min,1);assert.equal(view.actions[0].max,100);
  assert.throws(()=>actAs(s,second,'guess',52));
  for(const invalid of [0,101,3.8,'1e1','',true,null,{},['55']])assert.throws(()=>actAs(s,starter,'guess',invalid));
  assert.throws(()=>act(s,starter,{type:'guess',value:1,step:s.step-1},t));
  assert.throws(()=>act(s,starter,{type:'guess',value:1},s.deadline));
  actAs(s,starter,'guess','51');
  assert.equal(s.low,52);
  assert.throws(()=>actAs(s,second,'guess',51));
  actAs(s,second,'guess',53);
  assert.equal(s.high,52);
  tick(s,s.deadline);
  assert.equal(s.phase,'boom');
  assert.equal(s.players.find(p=>p.id===third).score,0);
  for(let r=2;r<=3;r++){
    const now=s.deadline;
    tick(s,now);
    assert.equal(s.players[s.next].id,third);
    assert.equal(s.round,r);
    assert.deepEqual([s.low,s.high],[1,100]);
    act(s,third,{type:'guess',value:s.bomb},now);
  }
  assert.deepEqual(s.players.map(p=>p.score).sort(),[0,3,3]);
  assert.equal(s.ended,true);
});

test('five distinct anonymous questions, one submission per player, aggregate ties and skips',()=>{
  const s=game('vote',3);
  assert.equal(new Set(s.prompts).size,5);
  const submittedAt=s.step;
  assert.throws(()=>actAs(s,101,'vote',999));
  actAs(s,101,'vote',101);
  assert.equal(s.step,submittedAt);
  assert.deepEqual(viewGame(s,101).actions,[]);
  assert.throws(()=>actAs(s,101,'vote',102));
  const other=structuredClone(s);
  other.answers[101]=102;
  assert.deepEqual(viewGame(other,103),viewGame(s,103));
  actAs(s,102,'vote','102');actAs(s,103,'pass');
  assert.equal(s.phase,'reveal');
  assert.deepEqual(viewGame(s,101).players.map(p=>p.score),[1,1,0]);
  assert.match(s.reveal,/座位1号、座位2号/);
  for(let r=2;r<=5;r++){
    const now=s.deadline;tick(s,now);
    assert.equal(s.round,r);
    for(const id of [101,102,103])act(s,id,{type:'vote',value:103},now);
  }
  assert.equal(s.ended,true);
  assert.deepEqual(s.players.map(p=>p.score),[1,1,12]);
  assert.match(s.result.description,/12 票/);
});

test('spy conceals roles and the other word, validates speaking turn, plays out a runoff and reveals winners',()=>{
  const s=game('spy',4);
  const spy=s.players.find(p=>p.role==='卧底');
  assert.equal(s.players.filter(p=>p.role==='卧底').length,1);
  assert.equal(game('spy',8).players.filter(p=>p.role==='卧底').length,2);
  for(const p of s.players){
    const v=viewGame(s,p.id);
    assert.ok(v.secret.includes(p.word));
    assert.ok(!v.secret.includes(p===spy?s.common:s.spy));
    assert.ok(v.players.every(q=>!q.role&&!q.word));
  }
  const who=s.players.find(p=>p.id===s.queue[0]);
  assert.throws(()=>actAs(s,s.queue[1],'say','试一试'));
  for(const text of ['',who.word,[...who.word].join('，'),'换\n行','a'.repeat(61)]){
    assert.throws(()=>actAs(s,who.id,'say',text));
  }
  actAs(s,who.id,'say','这是个很特别的词');
  assert.match(viewGame(s,s.queue[0]).log.at(-1),/这是个很特别的词/);
  skipSpeeches(s);
  assert.throws(()=>actAs(s,101,'vote',101));
  const other=s.players.find(p=>p!==spy);
  actAs(s,spy.id,'vote',other.id);actAs(s,other.id,'vote',spy.id);
  for(const p of s.players.filter(p=>p!==spy&&p!==other))actAs(s,p.id,'pass');
  assert.equal(s.phase,'runoff');
  const excluded=s.players.find(p=>p!==spy&&p!==other);
  assert.throws(()=>actAs(s,spy.id,'vote',excluded.id));
  voteOut(s,spy.id);
  assert.equal(s.result.title,'平民获胜');
  assert.ok(viewGame(s,spy.id).players.every((p,i)=>p.status===s.players[i].role));
});

test('spy parity wins, eliminated players cannot vote, repeated stalemate ends the game',()=>{
  const s=game('spy',4);
  const civilians=s.players.filter(p=>p.role==='平民');
  skipSpeeches(s);voteOut(s,civilians[0].id);
  assert.equal(s.round,2);
  skipSpeeches(s);
  assert.throws(()=>actAs(s,civilians[0].id,'vote',civilians[1].id));
  voteOut(s,civilians[1].id);
  assert.equal(s.result.title,'卧底获胜');
  const tie=game('spy',4);
  tick(tie,t+600000);
  assert.match(tie.result.title,/平局/);
});

test('wolf team and oracle have private actions, vote and inspect results never leak to the town',()=>{
  for(let n=6;n<=12;n++){
    const s=game('wolf',n);
    assert.equal(s.players.filter(p=>p.role==='狼人').length,n===12?4:n>=9?3:2);
    for(const role of ['预言家','女巫','猎人'])assert.equal(s.players.filter(p=>p.role===role).length,1);
  }
  const s=wolfTable();
  const town=viewGame(s,106);
  assert.equal(town.secret,'你的身份：平民');
  assert.deepEqual(town.actions,[]);
  assert.throws(()=>actAs(s,102,'attack',101));
  assert.throws(()=>actAs(s,103,'inspect',103));
  assert.throws(()=>actAs(s,104,'poison',105));
  actAs(s,101,'attack',107);
  assert.match(viewGame(s,102).secret,/座位1号 选择了 座位7号/);
  assert.deepEqual(viewGame(s,106),town);
  actAs(s,103,'inspect',101);
  assert.deepEqual(viewGame(s,106),town);
  actAs(s,102,'attack',107);
  assert.equal(s.phase,'witch');
  assert.match(viewGame(s,104).secret,/今晚遇袭：座位7号/);
  assert.match(viewGame(s,103).secret,/座位1号 是狼人/);
  const variant=structuredClone(s);
  variant.victim=108;variant.inspections=[];
  assert.deepEqual(viewGame(s,106),viewGame(variant,106));
  actAs(s,104,'save');
  assert.equal(s.save,false);
  assert.equal(alive(s).length,8);
  assert.throws(()=>actAs(s,104,'poison',101));
  skipSpeeches(s);voteOut(s,108);
  assert.equal(s.phase,'night');
  assert.ok(!viewGame(s,103).actions[0].options.includes(101));
  night(s,106);
  assert.ok(!viewGame(s,104).secret.includes('今晚遇袭'));
  assert.throws(()=>actAs(s,104,'save'));
  actAs(s,104,'poison',105);
  assert.equal(s.phase,'speech','a poisoned hunter has no shot');
  assert.equal(s.poison,false);
  assert.equal(alive(s).length,5);
  skipSpeeches(s);voteOut(s,107);
  assert.equal(s.result.title,'狼人获胜');
});

test('witch can only save herself on the first night; hunter shot resolves before victory',()=>{
  const first=wolfTable();
  night(first,104);actAs(first,104,'save');
  assert.equal(alive(first).length,8);
  const s=wolfTable();
  night(s,105);actAs(s,104,'pass');
  assert.equal(s.phase,'hunter');
  assert.throws(()=>actAs(s,104,'shoot',102));
  assert.throws(()=>actAs(s,105,'shoot',105));
  actAs(s,105,'shoot',102);
  skipSpeeches(s);voteOut(s,106);
  night(s,104);assert.throws(()=>actAs(s,104,'save'));
  actAs(s,104,'poison',101);
  assert.equal(s.result.title,'好人获胜');
  assert.equal(viewGame(s,101).secret,undefined);
  const voted=wolfTable();
  night(voted,107);actAs(voted,104,'pass');
  skipSpeeches(voted);voteOut(voted,105);
  assert.equal(voted.phase,'hunter');
  actAs(voted,105,'pass');
  assert.equal(voted.phase,'night');assert.equal(voted.round,2);
});

test('room presentation only receives the current public bounds, settled votes and its own wolf card',()=>{
  const bomb=game('bomb',3);
  const first=viewGame(bomb,101);
  assert.deepEqual(first.bounds,[1,100]);
  assert.equal(first.duration,18);
  assert.equal(first.bomb,undefined);
  actAs(bomb,bomb.players[bomb.next].id,'guess',bomb.bomb===1?100:1);
  assert.deepEqual(viewGame(bomb,102).bounds,[bomb.low,bomb.high]);
  const poll=game('vote',3);
  actAs(poll,101,'vote',102);
  assert.ok(viewGame(poll,103).players.every(p=>p.votes==null));
  actAs(poll,102,'vote',102);actAs(poll,103,'vote',101);
  assert.deepEqual(viewGame(poll,103).players.map(p=>p.votes),[1,2,0]);
  tick(poll,poll.deadline);
  assert.ok(viewGame(poll,103).players.every(p=>p.votes==null));
  const wolves=wolfTable();
  for(const p of wolves.players){
    const v=viewGame(wolves,p.id);
    assert.equal(v.myRole,p.role);
    assert.ok(v.players.every(q=>!q.role&&!q.myRole));
  }
  assert.equal(viewGame(game('spy',4),101).myRole,undefined);
});

