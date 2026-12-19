
import test from 'node:test';
import assert from 'node:assert/strict';
import {newRoom,roomView} from '../scripts/mahjong-engine.mjs';
import {newRoom as newLandlord,humanSeat,deal,act,viewRoom} from '../scripts/landlord-engine.mjs';
import {classify,beats} from '../public/landlord-shapes.js';

function mahjong(rules={}) {
  const r=newRoom({id:1,username:'seat1'},10,rules);
  for(let s=1;s<4;s++)r.seats[s]={userId:s+1,name:'seat'+s,score:0};
  r.phase='playing';
  r.handNo=1;
  r.hands[0]=[0,1,2,9,10,11,18,19,20,27,27,27,28,29];
  return r;
}
const read=r=>roomView(r,1,'test',100).room.listening;

test('Mahjong waits use only public discards and sets, never hidden hands or concealed kongs',()=>{
  const r=mahjong();
  const initial=read(r);
  assert.deepEqual(initial[29],[{tile:28,unseen:3}]);
  r.wall=[28,28];
  r.hands[1]=[28,28];
  r.melds[2]=[{type:'an',tile:29}];
  assert.deepEqual(read(r),initial);
  assert.equal(roomView(r,5,'test',100).preview.listening,undefined);
  r.rivers[1]=[28];
  assert.deepEqual(read(r)[29],[{tile:28,unseen:2}]);
  r.rivers[1]=[];
  r.melds[1]=[{type:'pong',tile:28}];
  assert.equal(read(r)[29],undefined);
  r.melds[1]=[];
  r.hands[0].pop();
  r.turn=2;
  assert.deepEqual(read(r).now,[{tile:28,unseen:3}]);
});
test('Mahjong waits reflect seven-pairs rules, discard exits and open hands',()=>{
  const r=mahjong();
  r.hands[0]=[0,0,3,3,6,6,9,9,12,12,18,18,27,28];
  assert.deepEqual(read(r)[28],[{tile:27,unseen:3}]);
  r.rules.sevenPairs=false;
  assert.equal(read(r)[28],undefined);
  r.hands[0]=[0,1,2,9,10,11,18,19,20,21,21,21,22,23];
  assert.equal(read(r)[21]?.find(w=>w.tile===21)?.unseen,1);
  r.melds[0]=[0,1,2,3].map(tile=>({type:'pong',tile}));
  r.hands[0]=[22,28];
  assert.deepEqual(read(r)[28],[{tile:22,unseen:3}]);
  r.phase='finished';
  assert.deepEqual(read(r),{});
});
test('Landlord public counter resets on redeal and rival hands appear only in settlement',()=>{
  const r=newLandlord({id:1,username:'host'});
  r.seats[1]=humanSeat(2,'seat2');r.seats[2]=humanSeat(3,'seat3');
  const mine=()=>viewRoom(r,1,'test',30).room;
  deal(r,10,{start:0});
  assert.equal(mine().playedRanks,undefined);
  act(r,0,'bid',{score:3},11);
  r.hands=[[0,2],[4],[52,53]];
  act(r,0,'play',{cards:[0]},12);
  assert.equal(mine().playedRanks[0],1);
  assert.equal(mine().showdown,undefined);
  assert.equal(beats(classify([4])[0],mine().tablePlay.shape),true);
  assert.equal(beats(classify([1])[0],mine().tablePlay.shape),false);
  act(r,1,'play',{cards:[4]},13);
  assert.deepEqual(mine().showdown,[[2],[],[52,53]]);
  assert.equal(viewRoom(r,8,'test',14).preview.showdown,undefined);
  deal(r,20,{start:1});act(r,1,'bid',{score:3},21);
  assert.equal(mine().playedRanks.every(n=>n===0),true);
  assert.equal(mine().showdown,undefined);
});

