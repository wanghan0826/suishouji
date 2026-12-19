import {classify, beats, rankOf} from './landlord-shapes.js';

(() => {
  const $ = id => document.getElementById(id);
  const route = /^\/landlord\/([a-f0-9]{32})\/?$/;
  const roomId = /^[a-f0-9]{32}$/;
  const $auth = window.SJAuth;
  const phases = {lobby:'等待入座', bidding:'叫分', playing:'出牌', result:'结算', closed:'已结束'};
  const shapes = {
    single:'单牌',pair:'对子',triple:'三张',tripleSingle:'三带单',triplePair:'三带对',
    straight:'顺子',pairs:'连对',plane:'飞机',planeSingles:'飞机带单',planePairs:'飞机带对',
    fourSingles:'四带二',fourPairs:'四带两对',bomb:'炸弹',rocket:'王炸'
  };
  const ranks = ['3','4','5','6','7','8','9','10','J','Q','K','A','2'];
  const suits = ['♠','♥','♣','♦'];
  const suitNames = ['黑桃','红桃','梅花','方片'];
  let token = route.exec(location.pathname)?.[1] || '';
  let room = null;
  let preview = null;
  let account;
  let epoch = 0;
  let writes = 0;
  let busy = false;
  let polling = false;
  let pendingCreate = null;
  let disconnected = false;
  let clockOffset = 0;
  let hint = 0;
  const selected = new Set();
  let drag = null;
  let ledgerVisible = false;
  let suppressHandClick = false;

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  const exitFullscreen = window.SJLandscape.bind($('llFullscreen'),({active,unavailable}) => {
    $('llFullscreen').textContent = active ? '退出全屏' : '⛶ 全屏';
    $('llRotate').textContent = unavailable ? '浏览器暂时无法隐藏工具栏，牌桌仍可横向使用。' : '';
  });

  function storedRoom(value) {
    if (!account) return '';
    const key = 'sj-landlord-room:' + account;
    try {
      if (value === '') localStorage.removeItem(key);
      else if (value) localStorage.setItem(key,value);
      const stored = localStorage.getItem(key);
      return roomId.test(stored || '') ? stored : '';
    } catch { return ''; }
  }

  function message(text = '') { $('llError').textContent = text; }

  async function api(path, data) {
    const at = epoch;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),9500);
    try {
      const response = await fetch('/api/landlord' + path,{
        credentials:'same-origin', cache:'no-store', signal:controller.signal,
        ...(data === undefined ? {} : {
          method:'POST', headers:{'Content-Type':'application/json','X-SJ-CSRF':$auth.csrf}, body:JSON.stringify(data)
        })
      });
      const value = await response.json();
      if (at !== epoch) throw new DOMException('Room changed','AbortError');
      if (!response.ok) throw Object.assign(new Error(value.error || '牌桌暂时无法同步。'),{status:response.status});
      return value;
    } finally {
      clearTimeout(timeout);
    }
  }

  function reset() {
    epoch++;
    room = preview = null;
    selected.clear();
    drag = null;
    busy = polling = false;
    pendingCreate = null;
    disconnected = false;
    $('llShareDialog').close();
    $('llRankCounts').replaceChildren();
    $('llShareLink').value = '';
    for (const id of ['llHand','llLeft','llRight','llLast','llBottom','llSeats','llScores','llControls']) $(id).replaceChildren();
    message();
  }

  function navigate(id, push = true) {
    reset();
    token = id;
    if (push) history.pushState(null,'',id ? '/landlord/'+id : '/landlord');
    if (!id) exitFullscreen();
    render();
    if (id) refresh();
  }

  function accept(value) {
    if (room && value.room?.version < room.version) return;
    if (value.room?.version === room?.version && value.room && !preview) {
      clockOffset = Date.now()-value.room.now;
      return;
    }
    const sameHand = room?.phase === 'playing' && value.room?.phase === 'playing' &&
      room.round === value.room.round && room.me === value.room.me && room.hand.join(',') === value.room.hand.join(',');
    room = value.room || null;
    drag = null;
    preview = value.preview || null;
    if (room) {
      clockOffset = Date.now()-room.now;
      if (room.phase === 'closed') storedRoom('');
      else storedRoom(token);
    }
    if (!sameHand) selected.clear();
    hint = 0;
    render();
  }

  async function refresh() {
    if (!account || !token || busy || polling) return;
    const at = epoch;
    const write = writes;
    polling = true;
    try {
      const value = await api('/'+token);
      if (at === epoch && write === writes) {
        if (disconnected) { disconnected = false; message(); }
        accept(value);
      }
    } catch (error) {
      if (at !== epoch || write !== writes) return;
      if (error.status === 401) await $auth.refresh();
      else if ([404,410].includes(error.status)) {
        if (storedRoom() === token) storedRoom('');
        navigate('');
        message(error.message);
      } else {
        disconnected = true;
        message('同步暂时中断，正在重连。');
      }
    } finally {
      if (at === epoch) polling = false;
    }
  }

  function authenticate(purpose, resume) {
    if (account) return true;
    $auth.open({purpose,resume});
    return false;
  }

  async function operate(action, data = {}) {
    if (busy || !authenticate('登录后加入斗地主牌室。', () => operate(action,data))) return;
    busy = true;
    writes++;
    setControls();
    message();
    const at = epoch;
    const creating = action === 'create';
    let opId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
    if (creating) {
      const solo = data.solo === true;
      if (pendingCreate?.solo === solo) opId = pendingCreate.opId;
      else pendingCreate = {solo,opId};
    }
    try {
      const result = await api(creating ? '' : '/'+token+'/'+action, {...data,version:room?.version,opId});
      if (at !== epoch) return;
      if (creating) {
        pendingCreate = null;
        token = (result.room || result.preview).token;
        history.pushState(null,'','/landlord/'+token);
      }
      if (action === 'leave') {
        storedRoom('');
        navigate('');
      } else accept(result);
    } catch (error) {
      if (at !== epoch) return;
      if (creating && error.status && error.status < 500) pendingCreate = null;
      message(error.status ? error.message : '连接超时，请等牌桌同步后再试。');
      if (error.status === 401) await $auth.refresh();
    } finally {
      if (at === epoch) {
        busy = false;
        setControls();
        if (!creating && token) refresh();
      }
    }
  }

  function card(value, interactive = false) {
    if (value === null) return node('span','ll-card ll-card-back');
    const joker = value >= 52;
    const suit = value % 4;
    const red = value === 53 || (!joker && (suit === 1 || suit === 3));
    const face = node(interactive ? 'button' : 'span','ll-card'+(red ? ' is-red' : '')+(joker ? ' is-joker' : ''));
    const rank = joker ? (red ? '大王' : '小王') : ranks[Math.floor(value/4)];
    face.append(node('strong','ll-rank',rank),node('span','ll-suit',joker ? '✦' : suits[suit]),node('i','ll-pip',joker ? '✦' : suits[suit]));
    if (interactive) {
      face.type = 'button';
      face.dataset.card = value;
      face.setAttribute('aria-label',joker ? rank : suitNames[suit]+rank);
      face.addEventListener('click',() => {
        if (selected.has(value)) selected.delete(value);
        else selected.add(value);
        setControls();
      });
    }
    return face;
  }

  function chibiAvatar(player) {
    const portrait=node('span','table-avatar ll-chibi-avatar');let hash=2166136261;
    for(const c of String(player.name))hash=Math.imul(hash^c.codePointAt(0),16777619);
    portrait.style.setProperty('--ll-portrait',"url('/assets/mahjong-chibi-v1-"+((hash>>>0)%9+1)+".webp')");
    portrait.setAttribute('aria-hidden','true');return portrait;
  }

  function opponent(el, index) {
    const player = room.seats[index];
    const active = room.turn === index;
    el.classList.toggle('is-turn',active);
    const portrait = chibiAvatar(player);
    el.classList.toggle('is-owner',index===room.landlord);
    el.classList.toggle('is-low',player.count<=2);
    const fan=node('span','ll-deck');
    fan.setAttribute('aria-label','还剩 '+player.count+' 张');
    for(let i=0;i<Math.min(player.count,4);i++)fan.append(node('i'));
    fan.append(node('b','',player.count));
    el.replaceChildren(portrait,fan,
      node('span','ll-seat-mark',index === room.landlord ? '地主' : room.landlord === null ? '牌友' : '农民'),
      node('strong','',player.name),
      node('small','',player.score+' 分'),
      node('span','ll-seat-action',room.phase === 'bidding' ?
        (room.bids[index] === null ? (active ? '叫分中' : '等待') : room.bids[index] ? '叫 '+room.bids[index]+' 分' : '不叫') :
        active ? '出牌中' : room.actions[index]?.pass ? '不出' : player.bot || player.away ? '托管' : '')
    );
  }

  function action(label, callback, style = '') {
    const button = node('button',style,label);
    button.type = 'button';
    button.addEventListener('click',callback);
    return button;
  }

  function showHint() {
    if (!room.suggestions.length) {
      message('没有能压过上一手的牌。');
      return;
    }
    selected.clear();
    for (const value of room.suggestions[hint++ % room.suggestions.length]) selected.add(value);
    message();
    setControls();
  }

  function setControls() {
    for (const id of ['llCreate','llSolo','llStart','llNext','llLeave','llResultLeave']) $(id).disabled = busy;
    $('llJoin').disabled = busy || (account && !preview?.canJoin);
    const inPlay = room?.phase === 'playing';
    const playing = inPlay && room.turn === room.me;
    const shapesFound = selected.size ? classify([...selected]) : [];
    const playable = playing && shapesFound.find(shape => beats(shape, room.tablePlay?.shape));
    for (const button of $('llHand').children) {
      button.disabled = busy || !inPlay;
      button.setAttribute('aria-pressed',String(selected.has(Number(button.dataset.card))));
    }
    for (const button of $('llControls').children) {
      if(button.id==='llReset' && !playing) button.hidden=!selected.size;
      button.disabled = busy || (button.id === 'llPlay' && !playable) ||
        (button.id === 'llReset' && !selected.size) || (button.id === 'llHint' && !room.suggestions.length);
      if(button.id === 'llPlay') button.textContent = playable && selected.size === room.hand.length ? '出完' : '出牌';
    }
    const help=$('llSelectHelp');
    help.classList.toggle('is-invalid',!!(selected.size && playing && !playable));
    if(selected.size){
      const kind=playable || shapesFound[0];
      const label=kind ? shapes[kind.kind] : '牌型未成';
      help.textContent=(playing ? '已选 ' : '预选 ')+selected.size+' 张 · '+label+
        (!playing ? ' · 轮到你再确认' : playable ? ' · 可以出牌' : kind ? ' · 压不过上一手' : ' · 继续选牌或重选');
    } else help.textContent=room?.phase==='bidding' ? '叫到 3 分即成为地主' :
      !playing ? '等其他人出牌时，可以先选好手牌' :
      !room.suggestions.length ? '没有能压过的牌，点「不出」跳过' :
      room.canPass ? '可压过上一手 · 点提示切换出法' : '你先出牌 · 点选或划过手牌';
  }

  // Hit testing uses screen coordinates, so swiping also works in the CSS-rotated view.
  $('llHand').addEventListener('pointerdown',event => {
    const button=event.target.closest('button[data-card]');
    if(!button || button.disabled || (event.pointerType==='mouse' && event.button!==0))return;
    drag={id:event.pointerId,start:Number(button.dataset.card),x:event.clientX,y:event.clientY,baseline:new Set(selected),moved:false};
  });
  $('llHand').addEventListener('pointermove',event => {
    if(!drag || event.pointerId!==drag.id)return;
    if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5 && !drag.moved)return;
    const hit=document.elementsFromPoint(event.clientX,event.clientY).map(n=>n.closest?.('#llHand button[data-card]')).find(Boolean);
    if(!hit)return;
    drag.moved=true;
    // Touch has implicit capture on the starting card; mouse drags need explicit capture.
    if(event.pointerType!=='touch' && !$('llHand').hasPointerCapture(event.pointerId))$('llHand').setPointerCapture(event.pointerId);
    const cards=[...$('llHand').children].map(b=>Number(b.dataset.card));
    const a=cards.indexOf(drag.start),b=cards.indexOf(Number(hit.dataset.card));
    selected.clear();for(const value of drag.baseline)selected.add(value);
    for(let i=Math.min(a,b);i<=Math.max(a,b);i++){
      if(drag.baseline.has(drag.start))selected.delete(cards[i]);else selected.add(cards[i]);
    }
    setControls();
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture'])$('llHand').addEventListener(type,event=>{
    if(type==='lostpointercapture' && event.target!==$('llHand'))return;
    if(!drag || drag.id!==event.pointerId)return;
    if(drag.moved){suppressHandClick=true;setTimeout(()=>{suppressHandClick=false;},0);}
    drag=null;
  });
  $('llHand').addEventListener('click',event=>{
    if(!suppressHandClick)return;
    suppressHandClick=false;event.stopImmediatePropagation();
  },true);

  function seatPlay(root,index){
    const move=room.actions[index],seat=root.parentElement;
    const signature=JSON.stringify([token,room.round,index,move]);
    seat.classList.toggle('is-latest',room.tablePlay?.seat===index);
    if(root._signature===signature)return;
    root._signature=signature;
    root.replaceChildren();
    seat.removeAttribute('aria-label');
    seat.classList.toggle('is-heavy',['bomb','rocket'].includes(move?.shape?.kind));
    seat.classList.toggle('is-long',(move?.cards?.length||0)>8);
    if(!move)return;
    if(move.pass){root.append(node('span','ll-pass','不出'));return;}
    const cards=move.cards||[];
    root.style.setProperty('--played-count',cards.length);
    root.append(...cards.map(value=>card(value)));
    root.parentElement.setAttribute('aria-label',room.seats[index].name+'出的'+shapes[move.shape.kind]);
  }

  function ledger() {
    const available = room?.phase === 'playing' && !!room.playedRanks;
    $('llLedgerToggle').hidden=!available;
    $('llLedgerToggle').setAttribute('aria-expanded',String(available && ledgerVisible));
    $('llLedger').hidden=!available || !ledgerVisible;
    $('llTable').classList.toggle('has-ledger',!$('llLedger').hidden);
    if($('llLedger').hidden) return;
    const counts=room.playedRanks.map((used,i)=>(i<13 ? 4 : 1)-used);
    for(const card of room.hand)counts[rankOf(card)]--;
    $('llRankCounts').replaceChildren(...[...ranks,'小王','大王'].map((rank,i)=>{
      const entry=node('span',counts[i] ? '' : 'empty');
      entry.append(node('b','',rank),node('strong','',String(counts[i])));
      return entry;
    }).reverse());
  }
  $('llLedgerToggle').onclick=()=>{ledgerVisible=!ledgerVisible;ledger();};

  function renderTable() {
    const {me,turn,phase,tablePlay} = room;
    const bidding = phase === 'bidding';
    $('llTable').classList.toggle('is-first',!tablePlay&&!bidding);
    $('llTable').classList.toggle('is-bidding',bidding);
    $('llTable').classList.toggle('is-owner',room.landlord===me);
    $('llTable').classList.toggle('is-blast',!!tablePlay&&['bomb','rocket'].includes(tablePlay.shape.kind));
    opponent($('llLeft'),(me+2)%3);
    opponent($('llRight'),(me+1)%3);
    $('llBottom').replaceChildren(...(room.bottom.length ? room.bottom : [null,null,null]).map(value => card(value)));
    seatPlay($('llLeftPlay'),(me+2)%3);
    seatPlay($('llRightPlay'),(me+1)%3);
    seatPlay($('llLast'),me);
    $('llLastTitle').textContent = tablePlay
      ? (tablePlay.seat===me?'你':room.seats[tablePlay.seat].name) + ' · ' + shapes[tablePlay.shape.kind] + ' · ' + tablePlay.cards.length + ' 张'
      : bidding ? room.redeal ? '三家都不叫，已重新发牌' : '叫 3 分直接成为地主' : (turn===me?'轮到你 · 自由领出':'等待 '+room.seats[turn].name+' 领出');
    $('llClockLabel').textContent = (turn===me?'请':'')+(bidding ? '叫分' : '出牌');
    const myTurn = turn === me;
    $('llTurnStatus').textContent = myTurn ? (bidding ? '轮到你叫分' : '轮到你出牌') : '等 '+room.seats[turn].name+(bidding?' 叫分':' 出牌');
    $('llSelf').replaceChildren(chibiAvatar(room.seats[me]),node('span','ll-self-name','你 · ' + (room.landlord === null ? '待定' : room.landlord === me ? '地主' : '农民') + ' · ' + room.hand.length + ' 张'));
    $('llMultiplier').textContent = (room.bid ? '底分 '+room.bid+' · ' : '') + '×'+room.multiplier;
    $('llHand').style.setProperty('--card-count',room.hand.length);
    const count=room.hand.length;
    $('llHand').style.gridTemplateColumns=count>1?'repeat('+(count-1)+',minmax(0,1fr)) var(--ll-card-width)':'var(--ll-card-width)';
    $('llHand').replaceChildren(...room.hand.map((value,i)=>{const c=card(value,true);c.style.zIndex=i;return c;}));
    const buttons = [];
    if (myTurn && bidding) {
      buttons.push(action('不叫',() => operate('bid',{score:0})));
      for (let score = room.bid+1; score <= 3; score++) {
        buttons.push(action(score+' 分',() => operate('bid',{score}),score === 3 ? 'll-primary' : ''));
      }
    } else if (myTurn) {
      const reset=action('重选',()=>{ selected.clear(); setControls(); });
      reset.id='llReset';
      const hintButton=action('提示',showHint);
      hintButton.id='llHint';
      buttons.push(reset,hintButton);
      if (room.canPass) buttons.push(action('不出',() => operate('pass'),room.suggestions.length ? '' : 'll-primary'));
      const play = action('出牌',() => operate('play',{cards:[...selected]}),'ll-primary');
      play.id = 'llPlay';
      buttons.push(play);
    }
    if(!myTurn && !bidding){
      const reset=action('取消预选',()=>{selected.clear();setControls()});
      reset.id='llReset';
      buttons.push(reset);
    }
    $('llControls').replaceChildren(...buttons);
    tick();
  }

  function renderResult() {
    const {result, seats, landlord, bid, multiplier, bombs} = room;
    const won = result.landlordWon === (room.me===landlord);
    $('llResult').classList.toggle('ll-won',won);
    $('llResult').dataset.gain=(result.scores[room.me]>0?'+':'')+result.scores[room.me]+' 分';
    $('llWin').textContent = (won?'你赢了':'本局失利')+' · '+(result.landlordWon ? '地主胜' : '农民胜');
    $('llScoreInfo').textContent = '底分 '+bid+' × '+multiplier+' 倍 · '+bombs+' 次炸弹或王炸' +
      (result.spring ? result.landlordWon ? ' · 春天' : ' · 反春' : '');
    $('llScores').replaceChildren(...seats.map((player,i) => {
      const delta = result.scores[i];
      const row = node('li');
      row.classList.toggle('ll-me',i===room.me);
      row.classList.toggle('ll-winner',i===result.seat);
      const who=node('span','ll-person');
      who.append(chibiAvatar(player),node('span','',(i===room.me?'你':player.name)+' · '+(i===landlord?'地主':'农民')));
      if(i===result.seat)who.append(node('b','ll-out','出完'));
      row.append(who,
        node('b',delta > 0 ? 'is-positive' : '',(delta > 0 ? '+' : '')+delta+' 分'),
        node('small','', '总分 '+player.score));
      if(room.showdown){
        const cards=i===result.seat ? room.tablePlay.cards : room.showdown[i];
        const strip=node('div','ll-reveal');
        strip.append(node('small','',i===result.seat ? '最后一手' : '剩 '+cards.length+' 张'), ...cards.map(value=>card(value)));
        row.append(strip);
      }
      return row;
    }));
    $('llNext').hidden = !room.isHost;
    $('llNextWait').textContent = room.isHost ? '' : '等待房主开始下一局。';
  }

  function render() {
    ledger();
    const phase = room?.phase;
    const panel = phase === 'lobby' ? 'llLobby' : phase === 'result' ? 'llResult' : phase === 'closed' ? 'llClosed'
      : phase ? 'llTable' : token ? 'llPreview' : 'llHome';
    for (const id of ['llLobby','llResult','llClosed','llTable','llPreview','llHome']) $(id).hidden = id !== panel;
    document.body.classList.toggle('ll-in-room',!!token);
    document.body.classList.toggle('game-landscape-page',!!token);
    $('llFullscreen').hidden = !token;
    $('llRound').textContent = phase && phase !== 'lobby' && phase !== 'closed' ? '第 '+room.round+' 局 · '+phases[phase] : '经典斗地主';
    $('llBack').href = token ? '/landlord' : '/games';
    $('llBack').textContent = token ? '← 斗地主' : '← 游戏大厅';
    $('llShare').hidden = phase !== 'lobby';
    if (panel === 'llHome') {
      const recent = storedRoom();
      $('llResume').hidden = !recent;
      $('llRecentEmpty').hidden = !!recent;
      $('llRecentEmpty').textContent = account ? '还没有牌室记录，开一桌或加入朋友吧。' : '登录后可找回最近的牌室。';
      if (recent) $('llResume').href = '/landlord/'+recent;
    } else if (panel === 'llPreview') {
      $('llInviteInfo').textContent = preview
        ? preview.host+' 的牌室 · '+preview.count+'/3 人 · '+phases[preview.phase]
        : account ? '正在连接牌室…' : '先登录，再加入朋友的牌室。';
      $('llJoin').textContent = account ? '加入牌室' : '登录后加入';
    } else if (panel === 'llLobby') {
      $('llSeats').replaceChildren(...room.seats.map((p,i) => {const row=node('li','ll-player-row');if(p)row.append(chibiAvatar(p),node('span','',p.name));else row.textContent='等待牌友 · 座位 '+(i+1);return row;}));
      $('llStart').hidden = !room.isHost;
      $('llWaiting').textContent = room.isHost ? '' : '等待房主开始。';
    } else if (panel === 'llTable') renderTable();
    else if (panel === 'llResult') renderResult();
    setControls();
  }

  function tick() {
    if (!room?.deadline) return;
    const seconds = Math.max(0, Math.ceil((room.deadline - Date.now() + clockOffset)/1000));
    $('llTimer').textContent = String(seconds).padStart(2,'0');
    $('llTable').style.setProperty('--ll-left-time',Math.min(100,seconds/30*100)+'%');
    $('llTable').classList.toggle('is-urgent',seconds<=8);
    $('llTable').classList.toggle('is-my-turn',room.turn===room.me);
  }

  $('llCreate').onclick = () => operate('create');
  $('llSolo').onclick = () => operate('create',{solo:true});
  $('llJoin').onclick = () => {
    if (authenticate('登录后加入朋友的牌室。',refresh) && preview?.canJoin) operate('join');
  };
  $('llStart').onclick = () => operate('start');
  $('llNext').onclick = () => operate('next');
  $('llLeave').onclick = $('llResultLeave').onclick = () => operate('leave');
  $('llBack').onclick = event => { if (token) { event.preventDefault(); navigate(''); } };
  $('llJoinForm').onsubmit = event => {
    event.preventDefault();
    const link = $('llJoinLink').value.trim();
    let target = roomId.test(link) ? link : '';
    try { target ||= route.exec(new URL(link,location.origin).pathname)?.[1]; } catch {}
    if (!target) { message('请输入完整的邀请链接或 32 位房间号。'); return; }
    navigate(target);
  };
  $('llShare').onclick = () => {
    $('llShareLink').value = location.origin+'/landlord/'+token;
    $('llCopyStatus').textContent = '';
    $('llShareDialog').showModal();
  };
  $('llCloseShare').onclick = () => $('llShareDialog').close();
  $('llCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('llShareLink').value);
      $('llCopyStatus').textContent = '已复制牌室链接。';
    } catch {
      $('llShareLink').select();
      $('llCopyStatus').textContent = '请长按或手动复制链接。';
    }
  };
  function authChanged() {
    const next = $auth.user?.id || null;
    if (next === account) return;
    account = next;
    reset();
    render();
    refresh();
  }
  document.addEventListener('sj:auth-change',authChanged);
  document.addEventListener('sj:logout',() => { account = null; reset(); exitFullscreen(); render(); });
  $auth.ready.then(authChanged);
  window.addEventListener('popstate',() => navigate(route.exec(location.pathname)?.[1] || '',false));
  window.addEventListener('online',refresh);
  document.addEventListener('visibilitychange',() => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); },1000);
  setInterval(tick,250);
  render();
})();
