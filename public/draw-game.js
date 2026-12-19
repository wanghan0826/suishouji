(()=>{
  const $=id=>document.getElementById(id),make=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;};
  const playerName=p=>p?p.name+' · '+(p.seat+1)+'号':'离开的玩家';
  const COLORS=['#25352d','#ef606c','#efaa44','#63a77d','#5c90dc','#a982d6','#ffffff'];
  let token=location.pathname.match(/^\/draw\/([a-f0-9]{32})\/?$/)?.[1]||null,room=null,stream=null,read=null,epoch=0,userId=null,busy=false,clockOffset=0,brushColor=COLORS[0],brushSize=6,path=null,pendingPoints=[],flushTimer=null,sending=false,queue=[],board=new Map(),lastBoardKey='',composing=false,inkError=false;
  const seenMessages=new Set();
  let tool='free',bubblesOn=true,recap=null,replayFrame=0,replaySeq=0;
  const replay=$('drawReplayCanvas'),pen=replay.getContext('2d');
  function closeReplay(){
    replaySeq++;cancelAnimationFrame(replayFrame);recap=null;
    pen.clearRect(0,0,replay.width,replay.height);
    $('drawReplayTitle').textContent='画作回放';$('drawReplayStatus').textContent='';
  }
  function savePicture(source,number){
    source.toBlob(blob=>{
      if(!blob)return;
      const url=URL.createObjectURL(blob),a=make('a');
      a.href=url;a.download='随手记-灵魂画手-第'+number+'轮.png';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1500);
    },'image/png');
  }
  function showRecording(animate){
    if(!recap)return;
    cancelAnimationFrame(replayFrame);
    const {board:marks,height}=recap;
    replay.height=height;pen.fillStyle='#fff';pen.fillRect(0,0,960,height);
    const start=performance.now(),duration=Math.min(11000,Math.max(1600,marks.length*52));
    let i=0;
    function tick(time){
      const end=animate?Math.min(marks.length,Math.ceil(marks.length*(time-start)/duration)):marks.length;
      while(i<end)line(marks[i++],pen);
      $('drawReplayPlay').textContent=i<marks.length?'看成品':'重播';
      if(i<marks.length)replayFrame=requestAnimationFrame(tick);
    }
    tick(start);
  }
  async function openRecording(index){
    if(!$('drawReplay').open)$('drawReplay').showModal();
    closeReplay();
    const nonce=replaySeq;
    $('drawReplayStatus').textContent='正在读取画作…';
    for(const b of document.querySelectorAll('.replay-actions button'))b.disabled=true;
    try{
      const r=await api('/'+token+'/recap?index='+index);
      if(replaySeq!==nonce||!$('drawReplay').open)return;
      if(!r.count){$('drawReplayStatus').textContent='没有可回看的画作';return;}
      recap=r;
      $('drawReplayTitle').textContent='第 '+r.round+' 轮 · '+r.answer;
      $('drawReplayStatus').textContent=(r.index+1)+' / '+r.count+' 幅　'+playerName(r.artist)+'　'+(r.cancelled?'未计分':r.guessed+' 人猜中');
      $('drawPrev').disabled=r.index===0;$('drawMore').disabled=r.index>=r.count-1;
      $('drawReplayPlay').disabled=$('drawReplaySave').disabled=false;
      showRecording(!matchMedia('(prefers-reduced-motion:reduce)').matches);
    }catch(e){if(replaySeq===nonce)$('drawReplayStatus').textContent=e.message;}
  }
  $('drawGallery').onclick=()=>openRecording(0);
  $('drawReplayClose').onclick=()=>$('drawReplay').close();
  $('drawReplay').onclose=closeReplay;
  $('drawReplayPlay').onclick=()=>showRecording($('drawReplayPlay').textContent==='重播');
  $('drawReplaySave').onclick=()=>{showRecording(false);savePicture(replay,recap.round);};
  $('drawPrev').onclick=()=>openRecording(recap.index-1);
  $('drawMore').onclick=()=>openRecording(recap.index+1);
  $('drawRematch').onclick=async()=>{
    const version=epoch;
    const target=room.rematch||(await action('rematch'))?.room?.rematch;
    if(!target||version!==epoch)return;
    clearPrivate();token=target;history.pushState(null,'','/draw/'+token);
    const outcome=await action('join');
    if(!outcome)await load();
  };
  $('drawBubbleToggle').onclick=()=>{
    bubblesOn=!bubblesOn;$('drawBubbles').replaceChildren();
    $('drawBubbleToggle').setAttribute('aria-pressed',bubblesOn);
    $('drawBubbleToggle').textContent=bubblesOn?'弹幕开':'弹幕关';
  };
  function finalScore(){
    const list=[...room.members].sort((a,b)=>b.score-a.score||a.seat-b.seat),best=list[0].score;
    const won=list.filter(m=>m.score===best);
    $('drawFinalTitle').textContent=!best?'这局没人得分':won.length===1?playerName(won[0])+' 拿下第一':won.length+' 人并列第一';
    $('drawMedals').replaceChildren(...list.map(m=>{
      const li=make('li');li.dataset.self=m.id===userId;
      li.append(make('b',1+list.findIndex(v=>v.score===m.score)),make('span',playerName(m)+(m.id===userId?'（我）':'')),make('strong',m.score+' 分'));
      return li;
    }));
    $('drawGallery').hidden=!room.hasArt;
    $('drawRematch').textContent=room.rematch?'进入下一局':room.hostId===userId?'再来一局':'等房主开下一局';
  }
  const canvas=$('drawCanvas'),ctx=canvas.getContext('2d');
  function status(text){$('drawError').textContent=text||'';}
  function isArtist(){return room?.phase==='playing'&&room.turn?.drawerId===SJAuth.user?.id;}
  function stopStream(){stream?.close();stream=null;}
  function stopStroke(){clearTimeout(flushTimer);flushTimer=null;path=null;pendingPoints=[];}
  function clearPrivate(){
    closeReplay();$('drawReplay').close();$('drawMedals').replaceChildren();$('drawFinalTitle').textContent='';
    $('drawQuickInvite').textContent='复制邀请 ↗';$('drawShareStatus').textContent='';$('drawCopyStatus').textContent='';
    document.body.classList.remove('draw-settled','draw-waiting','draw-break');$('drawNicknameDialog').close();$('drawNicknameInput').value='';$('drawNicknameIdentity').textContent='';$('drawNicknameError').textContent='';epoch++;stopStream();read?.abort();read=null;stopStroke();queue=[];board.clear();seenMessages.clear();$('drawBubbles').replaceChildren();$('drawWordChoices').replaceChildren();delete $('drawWordChoices').dataset.key;$('drawChoosePanel').hidden=true;inkError=false;room=null;lastBoardKey='';$('drawGuess').value='';$('drawMessages').replaceChildren();$('drawPlayers').replaceChildren();$('drawRanking').replaceChildren();$('drawRecent').replaceChildren();$('drawWord').textContent='';$('drawInviteURL').value='';$('drawRoom').hidden=true;$('drawJoin').hidden=true;document.body.classList.remove('in-draw-room','draw-playing','draw-immersive','draw-artist');redraw();}
  async function api(action='',data,signal){
    let r;try{r=await fetch('/api/draw-game'+action,{credentials:'same-origin',cache:'no-store',signal,...(data!==undefined?{method:'POST',headers:{'Content-Type':'application/json','X-SJ-CSRF':SJAuth.csrf},body:JSON.stringify(data)}:{})});}catch(e){throw Object.assign(Error(e.name==='AbortError'?'连接等待较久，请重试。':'网络暂时不可用，画笔会在恢复后继续同步。'),{network:true});}
    let value;try{value=await r.json();}catch{throw Object.assign(Error('没有收到完整回复，请重试。'),{network:true});}if(!r.ok)throw Object.assign(Error(value.error||'暂时无法完成操作'),{status:r.status});return value;
  }
  function line(stroke,ctx=canvas.getContext("2d")){const p=stroke.points;if(!p.length)return;ctx.strokeStyle=stroke.color;ctx.fillStyle=stroke.color;ctx.lineWidth=stroke.size;ctx.lineCap='round';ctx.lineJoin='round';if(p.length===1){ctx.beginPath();ctx.arc(p[0][0],p[0][1],stroke.size/2,0,Math.PI*2);ctx.fill();return;}ctx.beginPath();ctx.moveTo(...p[0]);for(const point of p.slice(1))ctx.lineTo(...point);ctx.stroke();}
  function redraw(){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);for(const value of board.values())line(value);if(path&&pendingPoints.length)line({points:pendingPoints,color:path.color,size:path.size});}
  function addStroke(value){if(!room||room.phase!=='playing'||value.round!==room.round||value.epoch!==room.turn?.epoch)return;const existed=board.has(value.opId);board.set(value.opId,value);if(!existed)line(value);}
  function paintBoard(values){const previous=[...board.values()];board.clear();for(const value of values||[])board.set(value.opId,value);for(const value of previous)if(room.phase==='playing'&&!board.has(value.opId))board.set(value.opId,value);for(const item of queue)if(item.payload.round===room.round&&item.payload.epoch===room.turn?.epoch)board.set(item.payload.opId,item.payload);redraw();}
  function updateControls(){
    $('drawRematch').disabled=busy||!room||(!room.rematch&&room.hostId!==userId);
    $('drawNicknameOpen').hidden=!room||['finished','closed'].includes(room.phase);$('drawNicknameOpen').disabled=busy;$('drawNicknameSave').disabled=busy;$('drawNicknameCancel').disabled=busy;
    if(room&&['finished','closed'].includes(room.phase))$('drawNicknameDialog').close();
    for(const b of $('drawWordChoices').children)b.disabled=busy;
    $('drawTools').hidden=!isArtist();canvas.setAttribute('aria-label',isArtist()?'绘画区域，使用手指或鼠标绘画':'实时画板，等待画者绘画');canvas.classList.toggle('can-draw',isArtist());
    $('drawGuessForm').hidden=room?.phase!=='playing'||isArtist();$('drawGuess').disabled=!!room?.turn?.myRank;$('drawGuessSubmit').disabled=busy||!!room?.turn?.myRank||composing||!$('drawGuess').value.trim();
    $('drawStart').hidden=room?.phase!=='lobby'||room.hostId!==userId;$('drawStart').disabled=busy||(room?.mode==='party'&&(room?.members.length||0)<3);$('drawStart').textContent=room?.mode==='studio'?'开始画画':'开始这一局';$('drawEnd').hidden=!room||room.mode!=='studio'||!['choosing','playing','between'].includes(room.phase)||room.hostId!==userId;
    $('drawSkip').hidden=!['choosing','playing'].includes(room?.phase)||room.hostId!==userId;$('drawNext').hidden=room?.phase!=='between'||room.hostId!==userId;$('drawNext').disabled=busy||room?.nextAt>Date.now()+clockOffset+6000;$('drawNext').textContent=room?.mode==='studio'?'下一题':'下一位开画';
    for(const id of ['drawUndo','drawClear'])$(id).disabled=busy||!!queue.length||sending||!board.size||!!path;
  }
  function render(data,full=false){
    if(data.preview){if(room)clearPrivate();$('drawLobby').hidden=true;$('drawJoin').hidden=false;$('drawJoinText').textContent='@'+data.preview.host+' 的画室 · '+data.preview.count+' / 10 人。'+(data.preview.canJoin?'加入后即可观看画作、参与抢答。':'本局已开始、已结束或房间已满，请朋友重新开房。');$('drawJoinButton').disabled=!data.preview.canJoin;return;}
    const value=data.room;if(!value||value.me!==SJAuth.user?.id)return;if(room&&value.version<room.version)return;
    const previous=room,oldRound=previous?.round;room=value;userId=SJAuth.user.id;clockOffset=value.serverNow-Date.now();
    const finished=['finished','closed'].includes(room.phase);
    document.body.classList.toggle('draw-settled',finished);
    document.body.classList.toggle('draw-waiting',room.phase==='lobby');
    document.body.classList.toggle('draw-break',room.phase==='between');
    if(finished)finalScore();
    if(previous?.phase!==room.phase){
      if(room.phase!=='playing'){stopStroke();queue=[];$('drawBubbles').replaceChildren();}
      if(finished||room.phase==='lobby')window.scrollTo(0,0);
    }
    $('drawLobby').hidden=true;$('drawJoin').hidden=true;$('drawRoom').hidden=false;document.body.classList.add('in-draw-room');document.body.classList.toggle('draw-playing',room.phase==='playing');document.body.classList.toggle('draw-immersive',['choosing','playing','between'].includes(room.phase));document.body.classList.toggle('draw-artist',room.phase==='choosing'&&room.turn?.drawerId===userId||isArtist()||room.mode==='studio'&&room.hostId===userId);if(canvas.height!==(room.canvasHeight||640)){canvas.height=room.canvasHeight||640;redraw();}
    const key=room.round+':'+(room.turn?.epoch||0);if(lastBoardKey!==key){stopStroke();queue=queue.filter(v=>v.payload.round===room.round&&v.payload.epoch===room.turn?.epoch);lastBoardKey=key;board.clear();redraw();}
    if(full||Object.hasOwn(room,'board'))paintBoard(room.board);
    if(oldRound!==room.round){$('drawGuess').value='';$('drawGuessFeedback').textContent='';seenMessages.clear();$('drawBubbles').replaceChildren();}
    $('drawPhase').textContent=room.phase==='lobby'?(room.mode==='studio'?'随时开画，不用等人齐':'朋友到齐就开始'):room.phase==='choosing'?'第 '+room.round+' 轮 · 画手选题':room.phase==='playing'?(room.mode==='studio'?'自由画室 · 第 '+room.round+' 题':'第 '+room.round+' / '+room.totalRounds+' 轮'):room.phase==='between'?'本轮已揭晓':room.phase==='finished'?'这一局画完啦':'画室已结束';
    const drawer=room.members.find(m=>m.id===room.turn?.drawerId);
    $('drawRole').textContent=room.phase==='lobby'?(room.mode==='studio'?'1人可开画 · 最多10人 · 可中途加入':'至少3人开局 · 最多10人'):room.phase==='playing'?(isArtist()?'轮到你画，别写出答案哦':'@'+playerName(drawer)+' 正在画 · '+room.turn.category+' · '+room.turn.length+'字'):(room.mode==='studio'?'房主画，朋友猜；全部猜中也正常得分。':'一人一画，猜得快，也别让大家全猜到。');
    $('drawWord').textContent=room.phase==='choosing'?'画手选题中':room.turn?.answer?(room.phase==='playing'?'你的题目：':'本轮答案：')+room.turn.answer:(room.turn?room.turn.category+' · '+room.turn.length+'字':'画板准备好了');
    if(room.phase==='lobby'){
      const need=Math.max(0,3-room.members.length);
      $('drawRole').textContent=room.members.length+' / 10 人 · '+(room.mode==='party'&&need?'再来 '+need+' 人就能开局':room.hostId===userId?'可以开始了':'等待房主开始');
    }
    $('drawProgress').textContent=room.turn&&!room.turn.eligibleCount?'单人练习':room.turn?room.turn.correctCount+' / '+room.turn.eligibleCount+' 人猜中':'等待朋友加入';
    $('drawGuessFeedback').textContent=room.turn?.myRank&&room.phase==='playing'?'你第'+room.turn.myRank+'个猜中，暂定 +'+room.turn.provisional+' 分。'+(room.mode==='studio'?'等待本轮结算。':'全员猜中会全员清零。'):room.phase==='playing'?$('drawGuessFeedback').textContent:'';
    const cancel=['left','skip'].includes(room.turn?.reason),all=room.turn?.reason==='all';
    $('drawScoringNote').textContent=room.mode==='studio'?'猜中依次100 / 80 / 60 / 40 / 20分，画者每位猜中者+10分。':'分数以本轮最终结算为准；所有猜题者都猜中，全员0分。';$('drawResult').hidden=!room.turn||['choosing','playing'].includes(room.phase);$('drawResultTitle').textContent=all?(room.mode==='studio'?'全部猜中！':'太好猜了！本轮全员 0 分'):cancel?(room.turn.reason==='left'?'有玩家离开，本轮取消计分':'房主跳过本轮，全员 0 分'):'本轮结算';
    $('drawRoundScores').replaceChildren(...(room.turn?.scores?.length?room.turn.scores.map(s=>make('span','@'+playerName(room.members.find(m=>m.id===s.userId))+' +'+s.points,'draw-score-pill')):[make('span','本轮没有新增积分','draw-muted')]));
    $('drawPlayers').replaceChildren(...room.members.map(m=>{const e=make('div',undefined,'draw-player');e.dataset.drawing=String(m.id===room.turn?.drawerId&&room.phase==='playing');e.dataset.guessed=String(m.guessed);const name=make('span',undefined,'draw-player-name');name.append(make('span',m.name,'draw-player-nickname'),make('span',(m.seat+1)+'号','draw-player-seat'));e.append(name,make('small',m.id===userId?'我':m.id===room.turn?.drawerId?'画手':m.id===room.hostId?'房主':'','draw-player-role'),make('strong',m.score+'分'+(m.guessed&&room.phase==='playing'?' · +'+(room.mode==='studio'?Math.max(20,100-(m.rank-1)*20):room.turn.eligibleCount-m.rank+1)+'待结算':'')));return e;}));
    $('drawRanking').replaceChildren(...[...room.members].sort((a,b)=>b.score-a.score||a.seat-b.seat).map((m,i)=>{const row=make('li');row.append(make('span',(i+1)+'名','draw-rank-number'),make('span',playerName(m)),make('strong',m.score+' 分'));return row;}));
    $('drawResult').dataset.reason=cancel?'skip':room.mode==='party'&&all?'clear':room.turn?.correctCount?'score':'normal';
    const chat=$('drawMessages'),atEnd=chat.scrollHeight-chat.scrollTop-chat.clientHeight<50;
    chat.replaceChildren(...room.messages.map(m=>{if(!seenMessages.has(m.id)){seenMessages.add(m.id);if(previous&&room.phase==='playing')bubble('@'+playerName(m)+'：'+m.text);}const row=make('p');row.append(make('strong','@'+playerName(m)+' '),document.createTextNode(m.text));return row;}));
    for(const m of room.members.filter(m=>m.guessed)){if(previous&&!previous.members.find(v=>v.id===m.id)?.guessed&&room.phase==='playing')bubble('@'+playerName(m)+' 猜中了！');const row=make('p',undefined,'draw-guessed-message');row.append(make('strong','@'+playerName(m)+' '),document.createTextNode('第'+m.rank+'个猜中了！'));chat.append(row);}
    if(!chat.childNodes.length)chat.append(make('p',room.phase==='lobby'?'朋友的猜测会出现在这里。':room.phase==='choosing'?'画手正在选题，稍等一下。':'试试你的第一个答案吧。','draw-muted'));if(atEnd)chat.scrollTop=chat.scrollHeight;
    $('drawQuickInvite').hidden=finished||room.mode!=='studio'||room.phase==='lobby';
    $('drawPlayers').previousElementSibling.firstChild.textContent=room.phase==='lobby'?'已入座的玩家 ':'本局积分 · '+room.members.length+' 人 ';$('drawInvite').hidden=room.phase!=='lobby';$('drawInviteURL').value=location.origin+'/draw/'+token;$('drawFinished').hidden=!['finished','closed'].includes(room.phase);$('drawSave').hidden=!room.turn||!room.turn.answer||['choosing','playing'].includes(room.phase);
    const selecting=room.phase==='choosing',canChoose=selecting&&room.turn?.drawerId===userId;$('drawChoosePanel').hidden=!selecting;$('drawChooseTitle').textContent=canChoose?'选一个你想画的词':'画手正在选题';$('drawChooseHint').textContent=canChoose?'选好后有 90 秒作画，超时将随机选题。':'选好后开始猜题，候选词仅画手可见。';
    const chooseRound=room.round,choiceKey=canChoose?room.round+':'+JSON.stringify(room.turn.choices):'';if($('drawWordChoices').dataset.key!==choiceKey){$('drawWordChoices').dataset.key=choiceKey;$('drawWordChoices').replaceChildren(...(canChoose?room.turn.choices.map(w=>{const b=make('button',undefined,'draw-choice-button');b.type='button';b.dataset.choice=String(w.index);b.dataset.level=String(w.difficulty);b.setAttribute('aria-label','选择题目：'+w.text);b.append(make('span',['普通','进阶','烧脑'][w.difficulty]),make('strong',w.text),make('small',w.category));b.onclick=()=>action('choose',{round:chooseRound,choice:w.index});return b;}):[]));}
    updateControls();countdown();
  }
  function bubble(text){if(!bubblesOn||matchMedia('(prefers-reduced-motion:reduce)').matches)return;const host=$('drawBubbles'),e=make('span',text);e.style.top=(host.childNodes.length%2)*28+'px';e.addEventListener('animationend',()=>e.remove(),{once:true});host.append(e);while(host.childNodes.length>4)host.firstChild.remove();}
  function countdown(){
    if(!room)return;
    const {phase,turn}=room,choosing=phase==='choosing',drawing=phase==='playing',revealing=phase==='between';
    const end=choosing?turn.chooseDeadline:drawing?turn.deadline:revealing?room.nextAt:0;
    const seconds=Math.max(0,Math.ceil((end-Date.now()-clockOffset)/1000));
    const timer=$('drawTimer');
    $('drawSync').dataset.live=String(stream?.readyState===1);
    timer.textContent=choosing||drawing?seconds+' 秒':revealing?seconds+(room.mode==='studio'?' 秒后换题':' 秒后下一位'):'—';
    if(revealing)$('drawNext').disabled=busy||seconds>6;
    $('inkMeter').style.transform='scaleX('+Math.min(1,seconds/(drawing?90:choosing?20:8))+')';
    timer.dataset.urgent=String(drawing&&seconds<=15||choosing&&seconds<=5);
  }
  function connect(){
    if(stream||!token||!SJAuth.user||!room||document.hidden)return;
    if(!window.EventSource){$('drawSync').textContent='定时同步';return;}const version=epoch,id=SJAuth.user.id,source=new EventSource('/api/draw-game/'+token+'/events');stream=source;
    const valid=()=>epoch===version&&SJAuth.user?.id===id&&stream===source;
    source.addEventListener('snapshot',e=>{if(!valid())return;render(JSON.parse(e.data),true);$('drawSync').textContent='实时连接中';drain();});
    source.addEventListener('state',e=>{if(valid())render(JSON.parse(e.data));});source.addEventListener('stroke',e=>{if(valid())addStroke(JSON.parse(e.data));});
    source.addEventListener('revoked',()=>{if(valid()){clearPrivate();status('已离开画室或登录已失效，请重新登录后检查。');SJAuth.refresh();}});
    source.onopen=()=>{if(valid()){$('drawSync').textContent='实时连接中';if(inkError&&!queue.length){status('');inkError=false;}}};source.onerror=()=>{if(valid()){$('drawSync').textContent='正在重连 · 定时同步';if(source.readyState===EventSource.CLOSED)stopStream();}};
  }
  async function load(){
    await SJAuth.ready;if(!SJAuth.user){$('drawLogin').hidden=false;$('drawRecentEmpty').textContent='登录后可查看最近画室。';$('drawCreate').hidden=!!token;$('drawLobby').hidden=false;$('drawJoin').hidden=true;return;}
    $('drawLogin').hidden=true;$('drawRecentEmpty').textContent='还没有画室记录，开一间试试吧。';$('drawCreate').hidden=!!token;if(read)return;const version=epoch,id=SJAuth.user.id,controller=new AbortController();read=controller;const timeout=setTimeout(()=>controller.abort(),10000);
    try{const data=await api(token?'/'+token:'',undefined,controller.signal);if(epoch!==version||SJAuth.user?.id!==id||read!==controller)return;if(inkError&&!queue.length){status('');inkError=false;}if(token){render(data,true);connect();}else{$('drawLobby').hidden=false;$('drawRecent').replaceChildren(...data.items.map(item=>{const a=make('a','画室 · '+({lobby:'等待开局',choosing:'画手选题',playing:'正在画',between:'回合结算',finished:'已结束',closed:'已关闭'}[item.phase]||'画室')+(item.round?' · 第'+item.round+'轮':''),'draw-recent-link');a.href='/draw/'+item.token;return a;}));}}catch(e){if(epoch!==version||SJAuth.user?.id!==id||read!==controller)return;if(e.network)inkError=true;status(e.message);if([401,403,404,410].includes(e.status)){clearPrivate();if(e.status===401)SJAuth.refresh();}}finally{clearTimeout(timeout);if(read===controller)read=null;}
  }
  function login(){SJAuth.open({purpose:'登录后进入最多10人的你画我猜画室，再确认加入或开房。',resume:load});}
  async function action(name,data={}){
    await SJAuth.ready;if(!SJAuth.user){login();return;}if(busy)return;busy=true;const version=epoch,id=SJAuth.user.id;status('');updateControls();
    try{const value=await api(token?'/'+token+'/'+name:'',data);if(epoch!==version||SJAuth.user?.id!==id)return;if(value.left){clearPrivate();token=null;history.replaceState(null,'','/draw');$('drawLobby').hidden=false;$('drawCreate').hidden=false;await load();return;}
      if(!token){token=value.room.token;history.pushState(null,'','/draw/'+token);}render(value,Object.hasOwn(value.room||{},'board'));connect();return value;
    }catch(e){status(e.message);if([401,403,404,410].includes(e.status)){clearPrivate();if(e.status===401)SJAuth.refresh();}else if(e.status===409)await load();}
    finally{busy=false;updateControls();}
  }
  function point(e,strict=false){const r=canvas.getBoundingClientRect(),scale=Math.min(r.width/canvas.width,r.height/canvas.height),x=(e.clientX-r.left-(r.width-canvas.width*scale)/2)/scale,y=(e.clientY-r.top-(r.height-canvas.height*scale)/2)/scale;if(strict&&(x<0||x>canvas.width||y<0||y>canvas.height))return null;return [Math.max(0,Math.min(canvas.width,Math.round(x))),Math.max(0,Math.min(canvas.height,Math.round(y)))];}
  function enqueue(final=false){clearTimeout(flushTimer);flushTimer=null;if(!path||!pendingPoints.length)return;const points=pendingPoints.slice(),payload={round:room.round,epoch:room.turn.epoch,opId:crypto.randomUUID().replaceAll('-',''),strokeId:path.id,color:path.color,size:path.size,points};queue.push({payload,context:epoch,user:userId});board.set(payload.opId,payload);pendingPoints=final?[]:[points.at(-1)];drain();}
  async function drain(){
    if(sending||!queue.length||!isArtist()||!navigator.onLine)return;sending=true;updateControls();
    try{while(queue.length){const item=queue[0];if(item.context!==epoch||item.user!==SJAuth.user?.id||item.payload.round!==room?.round||item.payload.epoch!==room.turn?.epoch){queue.shift();continue;}
      try{await api('/'+token+'/stroke',item.payload);if(queue[0]===item)queue.shift();if(!queue.length&&inkError){status('');inkError=false;}}catch(e){if(item.context!==epoch||item.user!==SJAuth.user?.id)return;inkError=!!e.network;status(e.network?'画笔尚未全部同步，恢复网络后会自动重试。':e.message);if(!e.network){for(const item of queue)board.delete(item.payload.opId);queue=[];stopStroke();redraw();await load();}break;}}
    }finally{sending=false;updateControls();}
  }
  function setShape(mode){
    tool=mode;
    for(const b of $('drawShapes').children)b.setAttribute('aria-pressed',String(b.dataset.tool===mode));
  }
  for(const b of $('drawShapes').children)b.onclick=()=>{
    if(path)return;
    if(brushColor==='#ffffff')$('drawColors').firstChild.click();
    setShape(b.dataset.tool);
  };
  function shapePoints(a,b,mode){
    const [x,y]=a,[u,v]=b;
    if(mode==='rect')return [a,[u,y],b,[x,v],a];
    if(mode==='oval')return Array.from({length:81},(_,i)=>{
      const t=i*Math.PI/40;
      return [Math.round((x+u)/2+(u-x)/2*Math.cos(t)),Math.round((y+v)/2+(v-y)/2*Math.sin(t))];
    });
    return [a,b];
  }
  canvas.addEventListener('pointerdown',e=>{if(!isArtist()||busy||queue.length>50||e.button>0||path)return;const start=point(e,true);if(!start)return;e.preventDefault();canvas.setPointerCapture(e.pointerId);path={id:crypto.randomUUID().replaceAll('-',''),color:brushColor,size:brushSize,pointer:e.pointerId,tool,start};pendingPoints=[start];line({color:path.color,size:path.size,points:pendingPoints});updateControls();if(tool!=='free')return;flushTimer=setTimeout(()=>enqueue(),100);});
  canvas.addEventListener('pointermove',e=>{if(!path||e.pointerId!==path.pointer||!isArtist())return;e.preventDefault();const next=point(e),previous=pendingPoints.at(-1);
    if(path.tool!=='free'){
      pendingPoints=shapePoints(path.start,next,path.tool);redraw();return;
    }if(previous&&next[0]===previous[0]&&next[1]===previous[1])return;line({color:path.color,size:path.size,points:[previous||next,next]});pendingPoints.push(next);if(pendingPoints.length>=100)enqueue();else if(!flushTimer)flushTimer=setTimeout(()=>enqueue(),100);});
  function end(e){
    if(!path||e.pointerId!==path.pointer)return;
    if(path.tool!=='free'&&e.type==='pointerup'){pendingPoints=shapePoints(path.start,point(e),path.tool);redraw();}
    enqueue(true);path=null;pendingPoints=[];updateControls();
  }
  canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);canvas.addEventListener('lostpointercapture',end);
  for(const color of COLORS){const button=make('button',undefined,'draw-color');button.type='button';button.style.setProperty('--brush',color);button.setAttribute('aria-label',color==='#ffffff'?'橡皮':'画笔颜色 '+color);button.setAttribute('aria-pressed',String(color===brushColor));if(color==='#ffffff'){button.append($('inkEraser').content.cloneNode(true));button.title='橡皮擦';button.classList.add('brush-eraser');}button.onclick=()=>{if(path)return;brushColor=color;if(color==='#ffffff')setShape('free');for(const b of $('drawColors').children)b.setAttribute ('aria-pressed',String(b===button));};$('drawColors').append(button);}
  const widths=make('div',undefined,'brush-widths');
  widths.setAttribute('role','group');
  widths.setAttribute('aria-label','画笔粗细');
  const sizeSelect=$('drawSize');
  function updateWidth(){
    brushSize=Number(sizeSelect.value);
    for(const button of widths.children)button.setAttribute('aria-pressed',String(button.value===sizeSelect.value));
  }
  for(const option of sizeSelect.options){
    const button=make('button',option.textContent);
    button.type='button';button.value=option.value;
    button.setAttribute('aria-label','笔粗 · '+option.textContent);button.style.setProperty('--weight',Math.max(2,Number(option.value)/2)+'px');
    button.onclick=()=>{sizeSelect.value=option.value;updateWidth();};
    widths.append(button);
  }
  sizeSelect.parentElement.after(widths);
  sizeSelect.onchange=updateWidth;
  updateWidth();
  document.addEventListener('keydown',e=>{
    if(!isArtist()||path||!(e.metaKey||e.ctrlKey)||e.key.toLowerCase()!=='z'||e.target.matches('input,textarea,[contenteditable=true]'))return;
    e.preventDefault();$('drawUndo').click();
  });
  $('drawUndo').onclick=()=>action('undo',{round:room.round,epoch:room.turn.epoch});$('drawClear').onclick=()=>{if(confirm('清空本轮画板？已经同步的笔迹也会被清除。'))action('clear',{round:room.round,epoch:room.turn.epoch});};
  // Set one shared canvas ratio for the whole room. Use the artist's layout,
  // not the lobby's dimensions, so touch and replay coordinates stay identical.
  function canvasHeightForRoom(){
    const css=getComputedStyle(document.body);
    const px=name=>parseFloat(css.getPropertyValue('--ink-'+name))||0;
    const side=matchMedia('(min-width:850px), (min-width:620px) and (max-height:520px)').matches;
    const width=innerWidth-(side?Math.min(390,Math.max(235,innerWidth*.29)):0);
    const usable=innerHeight-px('bar')-px('heading')-px('palette')-px('foot')-(side?0:px('audience'));
    return Math.min(1600,Math.max(480,Math.round(960*usable/Math.max(1,width))));
  }
  $('drawCreate').onclick=()=>action('create',{mode:document.querySelector('[name=drawMode]:checked').value,canvasHeight:canvasHeightForRoom()});$('drawEnd').onclick=()=>{if(confirm('结束这个自由画室？本轮不计分，已结算积分保留。'))action('close');};$('drawLogin').onclick=login;$('drawJoinButton').onclick=()=>action('join');$('drawStart').onclick=()=>action('start');$('drawNext').onclick=()=>action('next',{round:room.round});$('drawSkip').onclick=()=>{const round=room.round;if(confirm('跳过本轮？本轮所有人都不加分。'))action('skip',{round});};$('drawLeave').onclick=()=>{if(confirm(room?.phase==='playing'?(room.mode==='studio'?(room.hostId===userId?'你是画者，离开将结束画室。确认离开？':'确认离开画室？可以通过邀请链接再次加入。'):'离开会取消本轮计分，且本局开始后无法重新加入。确认离开？'):'确认离开这个画室？'))action('leave');};$('drawNew').onclick=()=>{clearPrivate();token=null;history.pushState(null,'','/draw');$('drawLobby').hidden=false;$('drawCreate').hidden=false;load();};
  $('drawNicknameOpen').onclick=()=>{const mine=room?.members.find(m=>m.id===userId);if(!mine||busy)return;$('drawNicknameInput').value=mine.name;$('drawNicknameIdentity').textContent='你的固定序号：'+(mine.seat+1)+'号';$('drawNicknameError').textContent='';$('drawNicknameDialog').showModal();$('drawNicknameInput').focus();$('drawNicknameInput').select();};
  $('drawNicknameCancel').onclick=()=>$('drawNicknameDialog').close();
  $('drawNicknameForm').onsubmit=async e=>{e.preventDefault();if(busy)return;const input=$('drawNicknameInput'),value=input.value.normalize('NFC').trim();if(!value||Array.from(value).length>20||/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input.value)){$('drawNicknameError').textContent='请输入1–20字，不要包含换行或隐藏字符。';return;}const version=epoch,target=token;$('drawNicknameError').textContent='';const result=await action('nickname',{nickname:value});if(version!==epoch||target!==token)return;if(result)$('drawNicknameDialog').close();else $('drawNicknameError').textContent=$('drawError').textContent||'暂时没有保存成功，请重试。';};
  $('drawJoinForm').onsubmit= e=>{e.preventDefault();const input=$('drawJoinLink'),value=input.value.trim();let target=/^[a-f0-9]{32}$/.test(value)?value:null;try{target||=new URL(value.match(/https?:\/\/[^\s]+?\/draw\/[a-f0-9]{32}/)?.[0]||value,location.origin).pathname.match(/^\/draw\/([a-f0-9]{32})\/?$/)?.[1];}catch{}if(!target){input.setAttribute('aria-invalid','true');status('请输入完整的画室邀请链接或32位房间号。');input.focus();return;}input.removeAttribute('aria-invalid');clearPrivate();token=target;status('');history.pushState(null,'','/draw/'+token);load();};
  $('drawJoinLink').addEventListener('input',()=>{$('drawJoinLink').removeAttribute('aria-invalid');});
  $('drawGuess').addEventListener('input',updateControls);$('drawGuess').addEventListener('compositionstart',()=>{composing=true;updateControls();});$('drawGuess').addEventListener('compositionend',()=>{composing=false;updateControls();});
  $('drawGuessForm').onsubmit=async e=>{e.preventDefault();if(composing||busy||!room||room.phase!=='playing'||room.turn?.myRank)return;const input=$('drawGuess'),text=input.value.trim(),version=epoch,round=room.round;if(!text)return;const value=await action('guess',{round,text});if(!value||epoch!==version||room?.round!==round)return;if(input.value.trim()===text)input.value='';$('drawGuessFeedback').textContent=value.guess?.correct?(room.phase==='playing'?'猜中了！暂定 +'+room.turn.provisional+' 分，等待本轮结算。':$('drawResultTitle').textContent):'还没猜中，换个想法试试。';updateControls();};
  $('drawCopy').onclick=async()=>{const text='来随手记玩「灵魂画手」：'+(room.mode==='studio'?'一个人先画，朋友随时来猜！':'最多10人轮流画、抢先猜，全员猜中本轮0分！')+'\n'+$('drawInviteURL').value;try{await navigator.clipboard.writeText(text);$('drawCopyStatus').textContent='邀请已复制，发给朋友一起玩吧。';}catch{$('drawInviteURL').focus();$('drawInviteURL').select();$('drawCopyStatus').textContent='链接已选中，可以手动复制。';}};
  $('drawQuickInvite').onclick=async()=>{try{await navigator.clipboard.writeText('来随手记玩灵魂画手，一人画、朋友猜！\n'+location.origin+'/draw/'+token);$('drawQuickInvite').textContent='邀请已复制 ✓';}catch{prompt('复制画室邀请链接',location.origin+'/draw/'+token);}};
  document.querySelectorAll('[name=drawMode]').forEach(input=>input.addEventListener('change',()=>{$('drawCreate').textContent=input.value==='party'?'开启轮流挑战 ↗':'开一间自由画室 ↗';$('drawModeHint').textContent=input.value==='party'?'3–10人开局，每人都能当画手':'1人就能开始，朋友随时加入';$('drawRules').innerHTML=input.value==='party'?'<li>3–10人开局，名单固定，每人轮流三选一，选定后每题90秒。</li><li>第1位猜中暂定N分，随后递减；画者暂定得猜中人数的分数。</li><li><strong>全部猜题者猜中，本轮所有人0分。</strong></li><li>90秒统一结算，8秒后下一位；中途主动离开取消本轮计分。</li>':'<li>房主负责画，每轮从三个词中选一个，选定后开始90秒绘画；一个人也可以先练画，不计分。</li><li>猜中依次得100、80、60、40分，此后每人20分；每位猜中者为画者带来10分。</li><li>全部猜中正常得分；无人猜中不得分。朋友随时加入。</li><li>结算8秒后重新三选一。只画图、不写答案；房主可结束画室。连续10分钟无人绘画或答题会自动结束。</li>';}));
  $('drawCopyResult').onclick=async()=>{const score=room?.members.find(m=>m.id===userId)?.score||0,text='我在随手记「灵魂画手」拿到了'+score+'分！一人画、朋友猜，来接住朋友的脑洞吧。\n一起来玩：'+location.origin+'/draw';try{await navigator.clipboard.writeText(text);$('drawShareStatus').textContent='战绩已复制，由你选择分享给谁。';}catch{$('drawShareStatus').textContent=text;}};
  $('drawSave').onclick=()=>savePicture(canvas,room.round);
  document.addEventListener('sj:logout',clearPrivate);document.addEventListener('sj:auth-change',()=>{const id=SJAuth.user?.id;if(userId!==id){clearPrivate();userId=id;load();}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){if(path)enqueue(true);stopStroke();stopStream();$('drawBubbles').replaceChildren();}else{load();drain();}});window.addEventListener('pagehide',()=>{stopStream();read?.abort();});window.addEventListener('pageshow',e=>{if(e.persisted){SJAuth.refresh().then(load);}});window.addEventListener('online',()=>{$('drawSync').textContent='正在重新连接…';read?.abort();read=null;stopStream();load();connect();drain();});window.addEventListener('offline',()=>{stopStream();$('drawSync').textContent='网络已断开，恢复后自动同步。';});window.addEventListener('popstate',()=>{clearPrivate();token=location.pathname.match(/^\/draw\/([a-f0-9]{32})\/?$/)?.[1]||null;load();});
  setInterval(()=>{
    if(!document.hidden&&navigator.onLine&&room&&(!stream||stream.readyState!==1))load();
  },3000);
  setInterval(()=>{if(!document.hidden){countdown();if(queue.length)drain();}},1000);SJAuth.ready.then(()=>{userId=SJAuth.user?.id;load();});redraw();
})();
