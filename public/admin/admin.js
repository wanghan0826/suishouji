(() => {
  'use strict';
  const $=id=>document.getElementById(id),local=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  const themes={mood:'心情',daily:'日常',scene:'风景',food:'美食',vent:'吐槽',secret:'树洞',game:'游戏',campus:'校园',life:'生活',music:'音乐',travel:'旅行',tech:'科技'};
  const titles={reviews:['COURSE MATERIALS','复习资料'],feedback:['GAME IDEAS','游戏建议'],growth:['USER GROWTH','用户增长'],users:['ACCOUNT MANAGEMENT','账号管理'],overview:['SITE OVERVIEW','数据概览'],posts:['POST MANAGEMENT','帖子管理'],comments:['COMMENT MANAGEMENT','评论管理'],topics:['DAILY TOPICS','每日话题']};
  let csrf='',view='overview',page=1,totalPages=1,requestId=0,toastTimer;
  const fmt=value=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));
  const node=(tag,className,text)=>{const e=document.createElement(tag);if(className)e.className=className;if(text!==undefined)e.textContent=String(text);return e;};
  const toast=text=>{clearTimeout(toastTimer);$('toast').textContent=text;$('toast').classList.add('show');toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3000);};
  let likesRevision=0,likesPost=null,likesBefore=null,likesBusy=false;
  function clearLikes(){likesRevision++;likesPost=null;likesBefore=null;likesBusy=false;for(const id of ['adminLikesList','adminLikesCount','adminLikesLegacy','adminLikesStatus'])$(id).replaceChildren();}
  function showLogin(){resetOverview();closeMailDialog();$('mailState').textContent='';clearReviewDecision();setReviewPending(0);$('reviewCourse').replaceChildren(new Option('全部课程',''));$('reviewState').value='pending';$('reviewList').replaceChildren();$('reviewTotal').textContent='';$('reviewPage').textContent='';$('assistantKey').value='';clearLikes();if($('adminLikesDialog').open)$('adminLikesDialog').close();csrf='';requestId++;resetFeedbackEditor();$('adminFeedbackList').replaceChildren();$('feedbackNotice').textContent='查看游戏建议 →';$('growthData').hidden=true;$('growthStatus').textContent='';$('appView').classList.add('hidden');$('loginView').classList.remove('hidden');$('password').value='';}
  function openLikes(id){clearLikes();likesPost=id;$('adminLikesTitle').textContent='帖子 #'+id+' · 点赞名单';$('adminLikesMore').hidden=true;if(!$('adminLikesDialog').open)$('adminLikesDialog').showModal();loadLikes();}
  async function loadLikes(){if(likesBusy||!likesPost||!csrf)return;likesBusy=true;const version=likesRevision,account=csrf,id=likesPost,before=likesBefore;$('adminLikesMore').disabled=true;$('adminLikesStatus').textContent='正在加载…';
    try{const data=await api('posts/'+id+'/likes'+(before?'?before='+before:''));if(version!==likesRevision||account!==csrf||!$('adminLikesDialog').open)return;$('adminLikesCount').textContent=data.accountHearts+' 位用户点赞';$('adminLikesLegacy').textContent=data.legacyHearts?'另有 '+data.legacyHearts+' 次历史点赞未记录账号，无法展示名单。':'';for(const item of data.items){const a=node('a','','@'+item.username);a.href='/u/'+encodeURIComponent(item.username);a.target='_blank';a.rel='noopener';$('adminLikesList').append(a);}likesBefore=data.nextBefore;$('adminLikesMore').hidden=!likesBefore;$('adminLikesMore').textContent='加载更多';$('adminLikesStatus').textContent=data.accountHearts?'':'还没有账号点赞。';}
    catch(e){if(version!==likesRevision||account!==csrf)return;$('adminLikesStatus').textContent='名单暂时无法加载：'+e.message;$('adminLikesMore').hidden=false;$('adminLikesMore').textContent='重试';}
    finally{if(version===likesRevision&&account===csrf){likesBusy=false;$('adminLikesMore').disabled=false;}}
  }
  $('adminLikesClose').onclick=()=>$('adminLikesDialog').close();$('adminLikesMore').onclick=loadLikes;$('adminLikesDialog').addEventListener('close',clearLikes);
  async function api(route,{method='GET',body}={}){
    const response=await fetch('/api/admin/'+route,{method,credentials:'same-origin',cache:'no-store',headers:method==='GET'?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    let data;try{data=await response.json();}catch{throw Error('服务器暂时没有返回有效内容，请稍后重试');}
    if(!response.ok){if(response.status===401&&route!=='login')showLogin();throw Error(data.error||'操作失败，请稍后重试');}return data;
  }
  function mediaElement(post,className='content-media'){
    if(post.media&&/^[A-Za-z0-9._-]+$/.test(post.media)&&post.media_type==='image'){const image=node('img',className);image.src='/uploads/'+encodeURIComponent(post.media);image.alt='帖子配图';image.loading='lazy';return image;}
    return node('span',className,post.media_type==='video'?'▷':'✎');
  }
  function details(post){
    $('detailMeta').textContent=(post.name||'匿名小伙伴')+' · '+(themes[post.theme]||'评论')+' · '+fmt(post.created_at);
    $('detailTitle').textContent=post.post_id?'评论详情':'分享详情';$('detailText').textContent=post.text;$('detailMedia').replaceChildren();
    if(post.media&&/^[A-Za-z0-9._-]+$/.test(post.media)){
      const e=node(post.media_type==='video'?'video':'img');e.src='/uploads/'+encodeURIComponent(post.media);if(e.tagName==='VIDEO')e.controls=true;else e.alt='帖子配图';$('detailMedia').append(e);
    }
    if(!post.post_id){const likes=node('button','secondary','查看点赞');likes.onclick=()=>openLikes(post.id);$('detailMedia').append(likes);}
    $('postDialog').showModal();$('postDialog').scrollTop=0;
  }
  function confirmAction(title,text){
    $('confirmTitle').textContent=title;$('confirmText').textContent=text;$('confirmDialog').showModal();
    return new Promise(resolve=>{let done=false;const finish=value=>{if(done)return;done=true;$('confirmDialog').close();$('confirmDialog').removeEventListener('cancel',cancel);resolve(value);};const cancel=e=>{e.preventDefault();finish(false);};$('cancelConfirm').onclick=()=>finish(false);$('acceptConfirm').onclick=()=>finish(true);$('confirmDialog').addEventListener('cancel',cancel);});
  }
  function recentItem(post){const item=node('div','recent-item');item.append(mediaElement(post,'recent-media'));const copy=node('div','recent-copy');copy.append(node('p','',post.text.split(/[\r\n]/)[0]),node('small','',(post.name||'匿名小伙伴')+' · '+(themes[post.theme]||'分享')+' · '+fmt(post.created_at)));const button=node('button','text-button','查看 →');button.onclick=()=>details(post);item.append(copy,button);return item;}
  // One snapshot backs the KPI cards, trends, detail table and export.
  const metricNames={visitors:'访客',views:'浏览量',registrations:'新增账号',players:'实际玩家'};
  const notes={visitors:'按浏览器每日去重',views:'同页 30 秒内合并',registrations:'按创建日期，含导入账号',players:'按账号跨游戏去重'};
  const num=n=>n==null?'—':n.toLocaleString('zh-CN');
  const dateLabel=s=>s.slice(5).replace('-','/');
  const svgNode=(tag,attrs={},text)=>{
    const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);
    if(text!=null)e.textContent=text;
    return e;
  };
  let dash=null,metric='visitors',span=7,rankDays=7,selectedDay=-1;
  function resetOverview(){
    dash=null;
    $('dashBody').hidden=true;
    $('snapshot').textContent='正在读取数据…';
    $('feedbackNotice').textContent='查看游戏建议 →';
    for(const id of ['allAccounts','statPosts','statImages','statComments','statToday'])$(id).textContent='—';
    for(const id of ['chartCanvas','dailyRows','gameRanks','growthBarList'])$(id).replaceChildren();
    for(const el of document.querySelectorAll('.metric')){
      el.querySelector('strong').textContent='—';
      el.querySelector('small').textContent='昨日全天 —';
      el.querySelector('.spark').replaceChildren();
    }
  }
  function cards(){
    const today=dash.trend.at(-1),yesterday=dash.trend.at(-2);
    for(const el of document.querySelectorAll('.metric')){
      const key=el.dataset.metric;
      el.setAttribute('aria-pressed',String(key===metric));
      el.querySelector('strong').textContent=num(today[key]);
      el.querySelector('small').textContent='昨日全天 '+num(yesterday[key]);
      const last=dash.trend.slice(-7).map(d=>d[key]),max=Math.max(1,...last);
      const spark=el.querySelector('.spark');
      spark.replaceChildren();
      const points=last.flatMap((n,i)=>n==null?[]:[(3+14*i)+','+(32-27*n/max)]);
      if(points.length) spark.append(svgNode('polyline',{points:points.join(' '),stroke:'currentColor','stroke-width':2.5,fill:'none','stroke-linejoin':'round','stroke-linecap':'round'}));
    }
  }
  const rowsForSpan=()=>dash.trend.slice(-span);
  function showDay(index){
    selectedDay=index;
    const r=rowsForSpan()[index];
    $('chartReadout').textContent=dateLabel(r.day)+(index===span-1?' 今天':'')+'   '+(r[metric]==null?'未记录':num(r[metric]));
    const marker=$('chartCanvas').querySelector('.marker');
    const dot=$('chartCanvas').querySelectorAll('.day-point')[index];
    if(!dot)return;
    marker.setAttribute('x1',dot.getAttribute('cx'));
    marker.setAttribute('x2',dot.getAttribute('cx'));
    for(const c of $('chartCanvas').querySelectorAll('.day-point'))c.classList.toggle('current',c===dot);
    $('chartCanvas').setAttribute('aria-valuenow',index+1);
    $('chartCanvas').setAttribute('aria-valuetext',$('chartReadout').textContent);
  }
  function drawChart(){
    if(!dash||view!=='overview')return;
    const rows=rowsForSpan(),root=$('chartCanvas');
    const w=Math.max(root.clientWidth,240),h=180,pad=42,step=(w-pad-18)/(span-1);
    const valid=rows.filter(r=>r[metric]!=null);
    const peak=valid.reduce((best,r)=>!best||r[metric]>=best[metric]?r:best,null);
    const max=Math.max(4,peak?.[metric]||0);
    const unit=10**Math.floor(Math.log10(max/4));
    const tick=Math.ceil(max/(4*unit))*unit;
    const svg=svgNode('svg',{viewBox:'0 0 '+w+' '+h,'aria-hidden':'true'});
    const defs=svgNode('defs'),grad=svgNode('linearGradient',{id:'graphFill',x1:0,y1:0,x2:0,y2:1});
    grad.append(svgNode('stop',{offset:'0%','stop-color':'currentColor','stop-opacity':.23}),svgNode('stop',{offset:'100%','stop-color':'currentColor','stop-opacity':.015}));
    defs.append(grad);svg.append(defs);
    for(let n=0;n<=4;n++){
      const y=150-n*34,qty=tick*n;
      svg.append(svgNode('line',{x1:pad,x2:w-18,y1:y,y2:y,class:'guide'}),
        svgNode('text',{x:pad-7,y:y+4,'text-anchor':'end'},qty>=10000?+(qty/10000).toFixed(2)+'万':qty));
    }
    const points=rows.map((r,i)=>[pad+i*step,150-136*(r[metric]??0)/(4*tick)]);
    const path=points.filter((p,i)=>rows[i][metric]!=null);
    if(path.length){
      const line='M'+path.map(p=>p.join(',')).join(' L');
      svg.append(svgNode('path',{d:line+' L'+path.at(-1)[0]+',150 L'+path[0][0]+',150 Z',fill:'url(#graphFill)'}),
        svgNode('path',{d:line,fill:'none',stroke:'currentColor','stroke-width':2.6,'stroke-linejoin':'round'}));
    }
    svg.append(svgNode('line',{y1:10,y2:150,class:'marker'}));
    const marks=w<410?4:7;
    const labels=new Set(Array.from({length:marks},(_,i)=>Math.round(i*(span-1)/(marks-1))));
    points.forEach(([x,y],i)=>{
      const dot=svgNode('circle',{cx:x,cy:y,r:span===7?3.5:2.2,class:'day-point',visibility:rows[i][metric]==null?'hidden':'visible'});
      svg.append(dot);
      if(labels.has(i))svg.append(svgNode('text',{x,y:173,'text-anchor':'middle'},dateLabel(rows[i].day)));
    });
    root.replaceChildren(svg);
    root.tabIndex=0;root.setAttribute('role','slider');root.setAttribute('aria-valuemin','1');root.setAttribute('aria-valuemax',span);
    root.setAttribute('aria-label',metricNames[metric]+'趋势，左右切换日期');
    const pick=e=>{
      const box=svg.getBoundingClientRect();
      const i=Math.round(((e.clientX-box.left)*w/box.width-pad)/step);
      showDay(Math.min(span-1,Math.max(0,i)));
    };
    svg.onpointermove=pick;svg.onpointerdown=pick;
    root.onkeydown=e=>{
      const i={ArrowLeft:selectedDay-1,ArrowRight:selectedDay+1,Home:0,End:span-1}[e.key];
      if(Number.isInteger(i)){e.preventDefault();showDay(Math.min(span-1,Math.max(0,i)));}
    };
    $('chartTitle').textContent=metricNames[metric]+'趋势';
    $('metricNote').textContent=notes[metric];
    $('chartPeak').textContent=peak?.[metric]?'峰值 '+num(peak[metric])+' · '+dateLabel(peak.day):valid.length?'暂无活动':'暂无记录';
    root.dataset.series=metric;
    showDay(selectedDay<0?span-1:selectedDay);
  }
  function showTrend(){
    for(const b of document.querySelectorAll('[data-trend]'))b.setAttribute('aria-pressed',String(+b.dataset.trend===span));
    $('dailyCaption').textContent='近 '+span+' 天明细 · 含今天';
    $('dailyRows').replaceChildren(...rowsForSpan().reverse().map(r=>{
      const tr=node('tr');
      tr.append(node('td','',r.day),...Object.keys(metricNames).map(k=>node('td','',num(r[k]))));
      return tr;
    }));
    selectedDay=span-1;
    drawChart();
  }
  function gameBars(target,games){
    const top=Math.max(1,...games.map(g=>g.players));
    $(target).replaceChildren(...games.map(g=>{
      const row=node('div','rank-line');
      const art=node('img');art.src='/assets/prism-'+g.game+'.webp';art.alt='';
      const copy=node('div','rank-copy'),bar=node('progress');
      bar.max=top;bar.value=g.players;bar.setAttribute('aria-label',g.name+'相对玩家数');
      copy.append(node('strong','',g.name),bar);
      const n=node('div','rank-nums');
      n.append(node('strong','',num(g.players)+' 人'),node('small','',num(g.matches)+' 局'));
      row.append(art,copy,n);return row;
    }));
  }
  function showRanking(){
    const r=dash.ranges[rankDays];
    for(const b of document.querySelectorAll('[data-rank]'))b.setAttribute('aria-pressed',String(+b.dataset.rank===rankDays));
    $('rankTotal').textContent=r.players==null?'暂无记录':(rankDays===1?'今日':'近 '+rankDays+' 天')+'共 '+num(r.players)+' 位玩家 · 跨游戏去重';
    gameBars('gameRanks',r.games);
    $('rankNote').textContent=r.startedAt==null?'尚未开始统计':new Date(r.startedAt+28800000).toISOString().slice(0,10)>=r.since?'从 '+fmt(r.startedAt).slice(0,5)+' 起记录':'按玩家数排序';
    $('usageCoverage').textContent=r.startedAt==null?'尚未开始记录游戏数据。':'游戏统计始于 '+new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(r.startedAt)+'，此前显示为“—”。';
  }
  async function loadDashboard(id){
    const session=csrf;
    try{
      const result=await api('dashboard');
      if(id!==requestId||!session||session!==csrf||view!=='overview')return;
      dash=result;
      $('allAccounts').textContent=num(dash.accounts);
      $('feedbackNotice').textContent='待查看建议 '+num(dash.pending)+' 条 →';
      $('feedbackNotice').classList.toggle('pending',dash.pending>0);
      $('dashBody').hidden=false;
      $('snapshot').textContent='北京时间 '+fmt(dash.asOf)+' 更新';
      cards();showTrend();showRanking();
    }catch(e){
      if(id===requestId&&session===csrf){
        $('dashBody').hidden=true;
        $('snapshot').textContent='概览未加载，请刷新重试。';
        showError(e.message);
      }
    }
  }
  for(const b of document.querySelectorAll('[data-metric]'))b.onclick=()=>{
    if(!dash)return;
    metric=b.dataset.metric;cards();selectedDay=-1;drawChart();
  };
  for(const b of document.querySelectorAll('[data-trend]'))b.onclick=()=>{if(dash){span=+b.dataset.trend;showTrend();}};
  for(const b of document.querySelectorAll('[data-rank]'))b.onclick=()=>{if(dash){rankDays=+b.dataset.rank;showRanking();}};
  if(window.ResizeObserver)new ResizeObserver(()=>drawChart()).observe($('chartCanvas'));
  else window.addEventListener('resize',drawChart);
  $('exportTrend').onclick=()=>{
    if(!dash||!csrf||view!=='overview')return;
    const data=['日期（北京时间）,每日访客,浏览量,新增可用账号,去重玩家',...rowsForSpan().map(r=>[r.day,r.visitors,r.views,r.registrations,r.players].join(','))];
    const link=node('a');link.download='随手记-'+dash.trend.at(-1).day+'-近'+span+'天.csv';
    const url=URL.createObjectURL(new Blob(['\uFEFF'+data.join('\r\n')],{type:'text/csv;charset=utf-8'}));
    link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  };


  async function loadOverview(id){
    resetOverview();
    const dashboard=loadDashboard(id);
    const data=await api('overview');if(id!==requestId)return;loadAssistant();
    for(const [key,stat] of [['statPosts','posts'],['statComments','comments'],['statImages','images'],['statToday','todayPosts']])$(key).textContent=data[stat];
    $('todayDate').textContent=data.topic.date;$('todayTopic').textContent=data.topic.topic;$('archiveCount').textContent='回收站：'+data.archived+' 项';
    $('recentPosts').replaceChildren(...(data.recent.length?data.recent.map(recentItem):[node('p','empty-state','还没有分享')]));
    loadTraffic();loadSpaceModeration();loadInvitations();loadSocialMetrics();
    setReviewPending(data.pendingReviews);
    const actions={email_test:'发送邮箱测试码',email_enable:'启用邮箱验证',email_disable:'关闭邮箱验证',review_approve:'通过复习资料',review_reject:'退回复习资料',review_archive:'下架复习资料',review_restore:'恢复复习资料',game_feedback:'处理游戏建议',login:'登录管理端',logout:'退出管理端',archive:'移入回收站',restore:'恢复内容',topic_set:'设置每日话题',topic_auto:'恢复自动话题'};
    $('auditList').replaceChildren(...(data.audit.length?data.audit.map(a=>{const row=node('div','audit-row');row.append(node('span','',(actions[a.action]||a.action)+(a.target==='session'?'':' · '+a.target)),node('time','',fmt(a.created_at)));return row;}):[node('p','empty-state','还没有管理操作')]));
    await dashboard;
  }
  async function loadSpaceDanmaku(){try{const data=await api('space-danmaku');$('spaceDanmakuModeration').replaceChildren(...(data.items.length?data.items.map(p=>{const row=node('div','account-record');row.append(node('strong','','@'+p.username+' → @'+p.space_owner+' 的空间 · '+(p.hidden?'已下架':p.contextHidden?'随原留言隐藏':'展示中')),node('p','',p.text));const b=node('button','text-button',p.hidden?'恢复':'下架');b.onclick=async()=>{b.disabled=true;try{await api('space-danmaku/'+p.id+'/'+(p.hidden?'restore':'archive'),{method:'POST',body:{}});loadSpaceDanmaku();}catch(e){toast(e.message);}finally{b.disabled=false;}};row.append(b);return row;}):[node('p','empty-state','还没有空间弹幕留言')]));}catch(e){$('spaceDanmakuModeration').textContent='空间弹幕暂时无法加载';}}
  async function loadSpaceModeration(){loadSpaceDanmaku();try{const data=await api('space-updates');$('spaceModeration').replaceChildren(...(data.items.length?data.items.map(p=>{const row=node('div','account-record');row.append(node('strong','','@'+p.username+' · '+(p.hidden?'已下架':'展示中')),node('p','',p.text));const b=node('button','text-button',p.hidden?'恢复':'下架');b.onclick=async()=>{b.disabled=true;try{await api('space-updates/'+p.id+'/'+(p.hidden?'restore':'archive'),{method:'POST',body:{}});loadSpaceModeration();}catch(e){toast(e.message);}finally{b.disabled=false;}};row.append(b);return row;}):[node('p','empty-state','还没有空间动态')]));}catch(e){$('spaceModeration').textContent='空间动态暂时无法加载';}}
  async function loadSocialMetrics(){try{const d=await api('social-metrics'),r=d.retention;$('socialCollectionStart').textContent='开始记录：'+fmt(d.startedAt);$('socialActive').textContent=d.today.users;$('socialActions').textContent=d.today.actions;$('socialPairs').textContent=d.mutualPairs;$('socialRetention').textContent=r.rate===null?'待观察':(r.rate*100).toFixed(1)+'%';$('socialRetentionSample').textContent=r.returned+' / '+r.eligible+' 个完整样本 · '+r.pending+' 个待观察';$('socialMetricsError').textContent=r.eligible?'样本较少时，百分比波动较大，请结合人数判断。':'目前没有完整第7日观察样本，暂不计算留存率。';}catch(e){$('socialMetricsError').textContent='复访统计暂时无法加载：'+e.message;}}
  async function loadInvitations(){try{const data=await api('invitations'),n=data.totals;for(const [field,id]of [['visitors','inviteVisitors'],['registrations','inviteRegistrations'],['mutual','inviteMutual'],['notes','inviteNotes']])$(id).textContent=n[field];const labels={direct:'普通邀请 / 未标记',xiaohongshu:'小红书',qq:'QQ',wechat:'微信',campus:'校园小圈子',other:'其他'},variants={default:'普通',a:'文案 A',b:'文案 B'};const formats={link:'普通邀请链接',card:'卡片链接（含扫码/转发）',unknown:'旧链接 / 未标注'};$('inviteFormats').replaceChildren(...(data.formats?.length?data.formats.map(g=>{const row=node('tr');for(const text of [formats[g.format]||formats.unknown,g.visitors,g.registrations,g.mutual,g.notes,g.visitors?(g.notes/g.visitors*100).toFixed(1)+'%':'暂无分母'])row.append(node('td','',text));return row;}):[(()=>{const row=node('tr'),cell=node('td','','还没有载体记录');cell.colSpan=6;row.append(cell);return row;})()]));$('inviteGroups').replaceChildren(...(data.groups.length?data.groups.map(g=>{const row=node('tr');for(const text of [labels[g.channel]||'其他',variants[g.variant]||'普通',g.visitors,g.registrations,g.mutual,g.notes,g.visitors?(g.notes/g.visitors*100).toFixed(1)+'%':'暂无分母'])row.append(node('td','',text));return row;}):[(()=>{const row=node('tr'),cell=node('td','','还没有渠道记录');cell.colSpan=7;row.append(cell);return row;})()]));const pct=(a,b)=>b?(a/b*100).toFixed(1)+'%':'暂无分母';$('inviteRegistrationRate').textContent='到访→注册：'+pct(n.registrations,n.visitors);$('inviteMutualRate').textContent='注册→互关：'+pct(n.mutual,n.registrations);$('inviteNoteRate').textContent='互关→留弹：'+pct(n.notes,n.mutual);$('inviteDays').replaceChildren(...data.days.slice(-7).map(d=>{const row=node('tr');for(const k of ['day','visitors','registrations','mutual','notes'])row.append(node('td','',d[k]));return row;}));$('inviteAnalyticsError').textContent=n.visitors?'':'还没有邀请到访记录。可以从我的空间复制邀请，发给愿意一起试用的朋友。';}catch(e){$('inviteAnalyticsError').textContent='邀请统计暂时无法加载：'+e.message;}}
  let campaignRevision=0;function invalidateCampaign(){campaignRevision++;$('campaignURL').value='';$('campaignCopy').disabled=true;$('campaignStatus').textContent='';}for(const id of ['campaignHost','campaignChannel','campaignVariant'])$(id).addEventListener('input',invalidateCampaign);
  $('campaignForm').onsubmit=async event=>{event.preventDefault();invalidateCampaign();const current=campaignRevision,button=event.submitter;button.disabled=true;const name=$('campaignHost').value.trim().toLowerCase();try{if(!/^[a-z0-9_]{3,20}$/.test(name))throw Error('请填写有效用户名');const r=await fetch('/api/spaces/'+encodeURIComponent(name),{cache:'no-store'});if(!r.ok)throw Error('没有找到可用空间，请检查用户名');if(current!==campaignRevision)return;const url=new URL('/u/'+name,location.origin);url.search=new URLSearchParams({from:'invite',source:$('campaignChannel').value,variant:$('campaignVariant').value,format:'link'}).toString();$('campaignURL').value=url.href;$('campaignCopy').disabled=false;$('campaignStatus').textContent='链接已生成。对方注册后，请及时回应关注。';}catch(e){if(current===campaignRevision)$('campaignStatus').textContent=e.message;}finally{button.disabled=false;}};
  $('campaignCopy').onclick=async()=>{const text=$('campaignURL').value;if(!text)return;try{await navigator.clipboard.writeText(text);$('campaignStatus').textContent='推广邀请已复制';}catch{$('campaignURL').focus();$('campaignURL').select();$('campaignStatus').textContent='链接已选中，可以手动复制';}};
  const feedbackStatuses={new:'待查看',planned:'已计划',building:'开发中',done:'已上线',closed:'暂不安排'},feedbackModes={any:'玩法不限',solo:'单人',two:'双人',party:'多人'};
  let feedbackEdit=null,feedbackRevision=0;
  function resetFeedbackEditor(){feedbackRevision++;feedbackEdit=null;if($('feedbackReviewDialog').open)$('feedbackReviewDialog').close();$('feedbackReviewForm').reset();$('feedbackReviewAuthor').textContent='';$('feedbackReviewTitle').textContent='处理游戏建议';$('feedbackReviewText').textContent='';$('feedbackReviewError').textContent='';$('feedbackReviewFields').disabled=false;$('feedbackReviewSave').disabled=false;}
  function reviewFeedback(item){resetFeedbackEditor();feedbackEdit=item;$('feedbackReviewAuthor').textContent='@'+item.username+' · '+fmt(item.created_at)+' · '+feedbackModes[item.mode];$('feedbackReviewTitle').textContent=item.title;$('feedbackReviewText').textContent=item.details||'没有补充玩法说明';$('feedbackReviewStatus').value=item.status;$('feedbackReviewReply').value=item.reply;$('feedbackReviewDialog').showModal();}
  async function loadFeedback(id){
    const d=await api('game-feedback?'+new URLSearchParams({status:$('adminFeedbackFilter').value,page:String(page)}));if(id!==requestId||view!=='feedback')return;totalPages=Math.max(1,Math.ceil(d.total/d.limit));if(page>totalPages){page=totalPages;return load();}
    $('adminFeedbackCounts').textContent='待查看 '+d.counts.new+' · 已计划 '+d.counts.planned+' · 开发中 '+d.counts.building+' · 已上线 '+d.counts.done;
    $('adminFeedbackTotal').textContent='共 '+d.total+' 条';$('adminFeedbackPage').textContent=page+' / '+totalPages;$('adminFeedbackPrev').disabled=page<=1;$('adminFeedbackNext').disabled=page>=totalPages;
    $('adminFeedbackList').replaceChildren(...(d.items.length?d.items.map(item=>{const card=node('article','admin-feedback-item'),meta=node('div','admin-feedback-meta');meta.append(node('span','tiny-tag',feedbackStatuses[item.status]),node('span','','@'+item.username),node('span','',feedbackModes[item.mode]),node('time','',fmt(item.created_at)));card.append(meta,node('h3','',item.title));if(item.details)card.append(node('p','',item.details));if(item.reply)card.append(node('p','admin-feedback-reply','站主回复：'+item.reply));const button=node('button','secondary','查看 / 处理建议');button.onclick=()=>reviewFeedback(item);card.append(button);return card;}):[node('p','empty-state',$('adminFeedbackFilter').value==='new'?'暂时没有待查看的建议':'这个状态下还没有建议')]));
  }
  $('adminFeedbackFilter').onchange=()=>{page=1;if(view==='feedback')load();};$('adminFeedbackFilterForm').onsubmit=e=>e.preventDefault();
  $('adminFeedbackPrev').onclick=()=>{if(page>1){page--;load();}};$('adminFeedbackNext').onclick=()=>{if(page<totalPages){page++;load();}};
  $('feedbackReviewClose').onclick=()=>$('feedbackReviewDialog').close();$('feedbackReviewDialog').addEventListener('close',()=>{feedbackRevision++;feedbackEdit=null;});
  $('feedbackReviewForm').onsubmit=async e=>{e.preventDefault();if(!feedbackEdit||$('feedbackReviewSave').disabled)return;const item=feedbackEdit,revision=feedbackRevision,account=csrf,body={version:item.version,status:$('feedbackReviewStatus').value,reply:$('feedbackReviewReply').value};$('feedbackReviewFields').disabled=true;$('feedbackReviewSave').disabled=true;$('feedbackReviewError').textContent='';try{await api('game-feedback/'+item.id,{method:'POST',body});if(revision!==feedbackRevision||csrf!==account||!$('feedbackReviewDialog').open)return;$('feedbackReviewDialog').close();toast('建议进度与回复已保存');if(view==='feedback')load();}catch(error){if(revision===feedbackRevision&&csrf===account)$('feedbackReviewError').textContent=error.message;}finally{if(revision===feedbackRevision&&csrf===account){$('feedbackReviewFields').disabled=false;$('feedbackReviewSave').disabled=false;}}};
  async function loadGrowth(id){
    $('growthData').hidden=true;$('growthStatus').textContent='正在读取用户增长数据…';
    try{
      const d=await api('growth?days='+$('growthPeriod').value);if(id!==requestId||view!=='growth')return;
      const n=d.registrations,pct=(a,b)=>b?(100*a/b).toFixed(1)+'%':'暂无样本';
      const labels={home:'弹幕首页',games:'游戏大厅',feedback:'游戏建议',word:'同频猜词大厅',word_invite:'猜词房间 / 邀请入口',draw:'你画我猜大厅',draw_invite:'你画我猜房间 / 邀请入口',mahjong:'激战麻将大厅',mahjong_invite:'麻将牌室 / 邀请入口',landlord:'斗地主',landlord_invite:'斗地主邀请',wolf:'狼人杀',wolf_invite:'狼人杀邀请',spy:'谁是卧底',spy_invite:'卧底邀请',bomb:'数字炸弹',bomb_invite:'数字炸弹邀请',vote:'谁最可能',vote_invite:'投票邀请',plaza:'讨论广场',post:'帖子详情',space:'个人空间',friends:'朋友动态',unknown:'未记录'};
      const channels={qq:'QQ',wechat:'微信',xiaohongshu:'小红书',campus:'校园',github:'GitHub',direct:'普通链接',other:'其他',search:'搜索引擎'};
      const channelLabel=value=>{if(value==='unknown')return '直接或未识别';const [kind,key]=value.split(':');return (channels[key]||'其他')+' · '+(kind==='link'?'链接标记':'外站来源');};
      const rows=(id,items,empty='还没有记录')=>{const target=$(id);target.replaceChildren(...(items.length?items.map(cells=>{const row=node('tr');for(const value of cells)row.append(node('td','',value));return row;}):[(()=>{const row=node('tr'),cell=node('td','',empty);cell.colSpan=4;row.append(cell);return row;})()]));};
      const usage=d.gameUsage;
      gameBars('growthBarList',usage.games);
      const formatTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'});
      const hasPlay=usage.games.some(game=>game.matches>0);
      $('gameUsageStatus').textContent=(usage.startedAt?'记录始于 '+formatTime.format(usage.startedAt):'等待开始记录')+
        (hasPlay?'。当前显示近 '+d.days+' 天。':'。这个范围还没有游玩记录。');
      rows('gameUsageRows',usage.games.map(game=>[
        game.name,game.players,game.matches,game.completed,game.matches?pct(game.completed,game.matches):'—'
      ]));
      $('growthStarted').textContent='来源和精确行为开始记录：'+new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(d.startedAt));
      $('growthUsers').textContent=n.total;$('growthPlayers').textContent=n.played;$('growthPlayerRate').textContent='占新增账号 '+pct(n.played,n.total)+' · 含可确认的历史记录';$('growthGameSignups').textContent=n.gamePage;$('growthInviteSignups').textContent=n.inviteEntry;
      $('growthSummary').textContent=n.total?'近'+d.days+'天注册了'+n.total+'个可用账号，其中'+n.played+'人实际参与过游戏。游戏参与不等于注册原因，请结合入口和后续回访判断。':'这个范围内还没有新增账号。新数据会从真实访问、注册和成功操作中积累。';
      rows('growthParticipation',[
        ['注册当天实际参与游戏',n.firstDayPlayers,'本次记录后新增账号 '+n.observed+' 人'],
        ['玩过后在社区发言',n.communityAfter,'本次记录后的新用户；发帖、评论、空间动态或留弹'],
        ['玩过且目前有互关朋友',n.mutual,'全部新增账号中确认玩过的 '+n.played+' 人']
      ]);
      $('growthCoverage').textContent='这个范围有'+n.observed+'个新账号在开始记录后注册；'+n.unattributed+'个新账号没有可归属的首次来源。历史来源不补造。“玩过后在社区发言”须在本次记录到的实际参与游戏之后成功发布；互关按当前关系计算。';
      rows('growthRetention',[['次日再次玩',d.retention.day1],['第7日再次玩',d.retention.day7]].map(([title,r])=>[title,r.returned+' / '+r.eligible,r.rate===null?'待观察':pct(r.returned,r.eligible),r.pending]));
      rows('growthEntries',d.entries.map(r=>[labels[r.entry]||'其他',r.visitors,r.registrations,pct(r.registrations,r.visitors)]));
      rows('growthChannels',d.channels.map(r=>[channelLabel(r.channel),r.visitors,r.registrations,pct(r.registrations,r.visitors)]));
      rows('growthRegisterEntries',d.registrationEntries.map(r=>[labels[r.entry]||'未记录',r.users]));
      rows('growthTrend',d.trend.map(r=>[r.day,r.registrations,r.played]));
      $('growthData').hidden=false;$('growthStatus').textContent='';
    }catch(e){if(id===requestId&&view==='growth')$('growthStatus').textContent='增长数据暂时无法加载：'+e.message;}
  }
  $('growthPeriod').onchange=()=>{if(view==='growth')load();};
  async function loadTraffic(){
    try{const data=await api('analytics');$('trafficError').textContent='';for(const [key,id]of [['views','trafficViews'],['visitors','trafficVisitors'],['shares','trafficShares'],['cards','trafficCards']])$(id).textContent=data.today[key];
    $('trafficDays').replaceChildren(...data.days.map(d=>{const row=node('tr');for(const key of ['day','views','visitors','shares','cards'])row.append(node('td','',d[key]));return row;}));
    $('trafficTop').replaceChildren(...(data.top.length?data.top.map(p=>{const a=node('a','traffic-post',p.text.split('\n')[0].slice(0,65)+' · '+p.views+' 次阅读');a.href='/post/'+p.id;a.target='_blank';a.rel='noopener';return a;}):[node('p','empty-state','还没有访问记录，分享一条帖子邀请朋友来看看吧。')]));
    }catch(e){$('trafficError').textContent='访问统计暂时无法加载：'+e.message;}
  }
  function contentItem(post){
    const item=node('article','content-item');if(view==='posts')item.append(mediaElement(post));
    const copy=node('div','content-copy'),meta=node('div','content-meta');meta.append(node('span','tiny-tag',view==='posts'?(themes[post.theme]||'分享'):'评论'),node('span','',post.name||'匿名小伙伴'),node('time','',fmt(post.created_at)),node('span','','#'+post.id));
    if(post.archived)meta.append(node('span','archived-label','回收站'));
    if(post.parent_id)meta.append(node('span','tiny-tag','回复评论 #'+post.parent_id));
    copy.append(meta,node('div','content-text',post.text));if(post.post_id)copy.append(node('p','post-reference','所属帖子 #'+post.post_id+'：'+post.post_text));
    const actions=node('div','content-actions'),open=node('button','text-button','查看详情');open.onclick=()=>details(post);
    const action=node('button',post.archived?'restore-button':'danger-button',post.archived?'恢复展示':'移入回收站');
    action.onclick=async()=>{
      const restore=!!post.archived;
      if(!await confirmAction(restore?'恢复这条内容？':'移入回收站？',restore?'恢复后，该内容会重新在前台显示。':'内容将从前台隐藏，图片文件保留。你可以在回收站中恢复。'))return;
      action.disabled=true;
      try{await api(view+'/'+post.id+'/'+(restore?'restore':'archive'),{method:'POST',body:{}});toast(restore?'已恢复展示':'已移入回收站');await load();}catch(e){showError(e.message);}finally{action.disabled=false;}
    };
    if(post.user_id){const account=node('button','text-button','账号 #'+post.user_id);account.onclick=()=>traceUser(post.user_id);actions.append(account);}else actions.append(node('span','muted','历史匿名记录'));if(view==='posts'){const likes=node('button','text-button','查看点赞');likes.dataset.adminLikesId=String(post.id);likes.onclick=()=>openLikes(post.id);actions.append(likes);}actions.append(open,action);item.append(copy,actions);return item;
  }
  async function loadContent(id){
    const params=new URLSearchParams({page:String(page),limit:'20',state:$('stateFilter').value,q:$('searchInput').value.trim()});if(view==='posts'&&$('themeFilter').value)params.set('theme',$('themeFilter').value);
    const data=await api(view+'?'+params);if(id!==requestId)return;
    totalPages=Math.max(1,Math.ceil(data.total/data.limit));if(page>totalPages){page=totalPages;return load();}
    $('contentList').replaceChildren(...(data.items.length?data.items.map(contentItem):[node('div','empty-state',$('stateFilter').value==='archived'?'回收站是空的':'没有找到符合条件的内容')]));
    $('listTotal').textContent='共 '+data.total+' 条';$('pageIndicator').textContent=page+' / '+totalPages;$('prevPage').disabled=page<=1;$('nextPage').disabled=page>=totalPages;
  }
  async function traceUser(id){
    try{
      const data=await api('users/'+id),u=data.user;
      $('detailTitle').textContent='账号 '+u.username+' · #'+u.id;
      $('detailMeta').textContent=(u.disabled?'已封禁':'正常')+' · 注册于 '+fmt(u.created_at);
      $('detailText').textContent='注册 IP：'+u.registration_ip+'。以下记录仅供站主管理。内容归属为站内账号，不代表已核验真实身份。';
      const wrap=$('detailMedia');wrap.replaceChildren();
      for(const [title,rows,format] of [
        ['最近帖子（最多50条）',data.posts,p=>'#'+p.id+' · '+fmt(p.created_at)+' · '+p.text],
        ['最近评论（最多50条）',data.comments,p=>'#'+p.id+' / 帖子 #'+p.post_id+' · '+fmt(p.created_at)+' · '+p.text],
        ['近30天登录记录（最多30条）',data.access,p=>fmt(p.created_at)+' · '+(p.event==='register'?'注册':'登录')+' · '+p.ip]
      ]){wrap.append(node('h3','',title));for(const row of rows)wrap.append(node('p','account-record',format(row)));if(!rows.length)wrap.append(node('p','muted','暂无记录'));}
      $('postDialog').showModal();
    }catch(e){showError(e.message);}
  }
  const reviewCategories={notes:'复习笔记',slides:'课件',exercises:'练习题',other:'其他'};
  const reviewActions={
    approve:['通过并发布','确认发布','审核通过，资料已发布'],
    reject:['退回修改','确认退回','已退回，投稿人可查看原因'],
    archive:['下架','确认下架','资料已下架'],
    restore:['恢复','确认恢复','资料已恢复']
  };
  let reviewEdit=null;
  function setReviewPending(count){
    $('reviewNotice').hidden=$('reviewBadge').hidden=!count;
    $('reviewNotice').textContent=count?'期末复习 · '+count+' 份资料待审核　去审核 →':'';
    $('reviewBadge').textContent=count>99?'99+':String(count);
    $('reviewBadge').setAttribute('aria-label',count+' 份待审核');
  }
  function clearReviewDecision(){
    reviewEdit=null;
    if($('reviewDialog').open)$('reviewDialog').close();
    $('reviewDecision').reset();
    $('reviewTarget').textContent=$('reviewError').textContent='';
    $('submitReview').disabled=$('cancelReview').disabled=$('reviewReason').disabled=false;
  }
  function openReviewDecision(item,course,action){
    clearReviewDecision();
    reviewEdit={id:item.id,action};
    $('reviewActionTitle').textContent=reviewActions[action][0]+'这份资料？';
    $('submitReview').textContent=reviewActions[action][1];
    const hint={
      approve:'发布后，所有访客都可以下载这份资料。',reject:'请告诉投稿人如何修改后重新提交。',
      archive:'下架后将从课程中隐藏，原下载链接也会停用。文件保留，可随时恢复。',
      restore:item.disabled?'投稿人账号已停用，恢复账号后资料才会公开。':'恢复后，访客将可以重新下载。'
    }[action];
    $('reviewTarget').textContent=course+' · 《'+item.title+'》\n'+hint;
    $('reviewReasonField').hidden=action!=='reject';
    $('reviewReason').required=action==='reject';
    $('reviewDialog').showModal();
    if(action==='reject')$('reviewReason').focus();
  }
  $('cancelReview').onclick=clearReviewDecision;
  $('reviewDialog').oncancel=e=>{e.preventDefault();if(!$('submitReview').disabled)clearReviewDecision();};
  $('reviewDecision').onsubmit=async e=>{
    e.preventDefault();
    if(!reviewEdit||$('submitReview').disabled)return;
    const current=reviewEdit,{id,action}=current,reason=$('reviewReason').value.trim();
    if(action==='reject'&&(!reason||[...reason].length>200)){
      $('reviewError').textContent='请填写退回原因，最多 200 字。';$('reviewReason').focus();return;
    }
    $('submitReview').disabled=$('cancelReview').disabled=$('reviewReason').disabled=true;
    $('reviewError').textContent='';
    try{
      await api('reviews/'+id+'/'+action,{method:'POST',body:action==='reject'?{reason}:{}});
      if(reviewEdit!==current)return;
      clearReviewDecision();toast(reviewActions[action][2]);
      if(view==='reviews')await load();
    }catch(error){
      if(reviewEdit!==current)return;
      $('reviewError').textContent=error.message;
      $('submitReview').disabled=$('cancelReview').disabled=$('reviewReason').disabled=false;
    }
  };
  function reviewText(id){
    const details=node('details','review-text'),copy=node('div');
    details.append(node('summary','','阅读笔记'),copy);
    details.ontoggle=async()=>{
      if(!details.open||copy.dataset.loaded)return;
      copy.dataset.loaded='true';copy.textContent='正在读取…';
      try{const data=await api('reviews/'+id+'/text');copy.textContent=data.text;}
      catch(error){delete copy.dataset.loaded;copy.textContent=error.message+'，可重新展开重试。';}
    };
    return details;
  }
  function reviewItem(item,courses){
    const row=node('article','review-entry'),copy=node('div','review-copy'),meta=node('div','review-meta');
    const course=courses.get(item.course)||item.course;
    const pending=item.status==='pending',rejected=item.status==='rejected';
    const state=pending?'待审核':rejected?'已退回':item.hidden?'已下架':item.disabled?'暂停展示':'已发布';
    meta.append(node('strong',pending?'waiting':'',state),node('b','',course),
      node('span','',reviewCategories[item.category]||'其他'),node('span','','@'+item.username),
      node('time','',fmt(item.created_at)),node('span','','#'+item.id));
    if(item.disabled)meta.append(node('span','error','投稿人账号已停用'));
    copy.append(meta,node('h3','',item.title));
    if(item.description)copy.append(node('p','review-description',item.description));
    const download=node('a','review-file');
    download.download=item.filename;
    download.href='/api/admin/reviews/'+item.id+'/download';
    const size=item.size<1024?item.size+' B':item.size<1048576?Math.ceil(item.size/1024)+' KB':(item.size/1048576).toFixed(1)+' MB';
    download.append(node('strong','','下载查阅'),node('span','',item.filename+' · '+size));
    copy.append(download);
    if(item.ext==='txt'&&item.size<=128*1024)copy.append(reviewText(item.id));
    if(item.reviewed_at)copy.append(node('p',rejected?'review-return':'muted',fmt(item.reviewed_at)+(rejected?' 退回原因　'+item.reason:' 审核通过')));
    const controls=node('div','review-controls');
    for(const action of pending?['reject','approve']:rejected?[]:[item.hidden?'restore':'archive']){
      const button=node('button',action==='approve'?'primary':'secondary',reviewActions[action][0]);
      button.disabled=action==='approve'&&!!item.disabled;
      button.onclick=()=>openReviewDecision(item,course,action);
      controls.append(button);
    }
    row.append(copy);
    if(controls.childElementCount)row.append(controls);
    return row;
  }
  async function loadReviews(id){
    $('reviewPrev').disabled=$('reviewNext').disabled=true;
    $('reviewTotal').textContent='正在加载…';
    $('reviewHeading').textContent=$('reviewState').selectedOptions[0].textContent;
    $('reviewList').replaceChildren();
    $('reviewPage').textContent='';
    const course=$('reviewCourse').value,state=$('reviewState').value;
    const query=new URLSearchParams({page:String(page),limit:'20',course,state});
    let data;
    try{data=await api('reviews?'+query);}catch(e){if(id===requestId)$('reviewTotal').textContent='加载失败';throw e;}
    if(id!==requestId)return;
    setReviewPending(data.pending);
    const courses=new Map(data.courses.map(c=>[c.id,c.name]));
    $('reviewCourse').replaceChildren(new Option('全部课程',''),...data.courses.map(c=>new Option(c.name,c.id,false,course===c.id)));
    totalPages=Math.max(1,Math.ceil(data.total/data.limit));
    if(page>totalPages){page=totalPages;return load();}
    $('reviewTotal').textContent='共 '+data.total+' 份';
    $('reviewPage').textContent=page+' / '+totalPages;
    $('reviewPrev').disabled=page<=1;
    $('reviewNext').disabled=page>=totalPages;
    const empty=state==='pending'?'暂无待审核资料':'暂无符合条件的复习资料';
    $('reviewList').replaceChildren(...(data.items.length?data.items.map(item=>reviewItem(item,courses)):[node('p','empty-state',empty)]));
  }
  let mailRevision=0;
  function mailBusy(busy){
    for(const id of ['mailTest','mailEnable','mailDisable','mailBack','mailAddress','mailAuthCode','mailCode'])$(id).disabled=busy;
  }
  function setMailStatus({enabled,sender}){
    const broken=enabled&&!sender?.includes('@');
    $('mailState').textContent=broken?'配置异常，注册已暂停':enabled?'已启用 · '+sender:'未启用';
    $('mailStatus').textContent=broken?'发信配置无法读取。请重新设置或关闭邮箱验证，以恢复注册。':enabled
      ?'当前由 '+sender+' 发信。新账号注册需验证邮箱，老用户可自愿绑定。更换发信邮箱前，请先测试。'
      :'启用后，新账号注册需验证邮箱。老用户可自愿绑定，登录不受影响。';
    $('mailDisable').hidden=!enabled;
  }
  function resetMailForms(){
    $('mailTestForm').reset();$('mailEnableForm').reset();
    $('mailTest').textContent='向发信邮箱发送测试码';
    $('mailEnableForm').hidden=true;$('mailTestForm').hidden=false;
    $('mailError').textContent=$('mailSent').textContent='';
    mailBusy(false);
  }
  function closeMailDialog(){
    mailRevision++;
    if($('mailDialog').open)$('mailDialog').close();
    resetMailForms();$('mailStatus').textContent='';$('mailDisable').hidden=true;
  }
  async function loadMailStatus(){
    const revision=++mailRevision;
    $('mailState').textContent='正在读取状态…';
    $('mailStatus').textContent='正在读取状态…';
    mailBusy(true);
    try{
      const data=await api('email');
      if(revision!==mailRevision)return;
      setMailStatus(data);mailBusy(false);
    }catch(error){
      if(revision!==mailRevision)return;
      $('mailState').textContent='状态读取失败，点此重试';
      $('mailStatus').textContent='暂时无法读取发信设置';
      $('mailError').textContent=error.message;
    }
  }
  $('mailSettings').onclick=()=>{
    resetMailForms();$('mailDialog').showModal();loadMailStatus();
  };
  $('mailClose').onclick=closeMailDialog;
  $('mailDialog').oncancel=e=>{e.preventDefault();closeMailDialog();};
  $('mailBack').onclick=()=>{resetMailForms();$('mailAddress').focus();};
  async function configureMail(action,body){
    const revision=++mailRevision;
    mailBusy(true);$('mailError').textContent='';
    $('mailTest').textContent=action==='test'?'正在发送…':'向发信邮箱发送测试码';
    try{
      const result=await api('email/'+action,{method:'POST',body});
      if(revision!==mailRevision)return;
      if(action==='test'){
        $('mailAddress').value='';
        $('mailSent').textContent='已发送至 '+result.sender+'，请在 5 分钟内填写 6 位测试码。';
        $('mailTestForm').hidden=true;$('mailEnableForm').hidden=false;
      }else{
        setMailStatus(result);closeMailDialog();
        toast(action==='enable'?'已启用邮箱验证':'已关闭邮箱验证');
      }
    }catch(error){
      if(revision===mailRevision)$('mailError').textContent=error.message;
    }finally{
      if(revision===mailRevision){
        mailBusy(false);
        $('mailTest').textContent='向发信邮箱发送测试码';
        if(!$('mailEnableForm').hidden)$('mailCode').focus();
      }
    }
  }
  $('mailTestForm').onsubmit=e=>{
    e.preventDefault();
    if($('mailTest').disabled)return;
    const email=$('mailAddress').value.trim(),authCode=$('mailAuthCode').value.trim();
    $('mailAuthCode').value='';
    if(!/^[^@\s]+@qq\.com$/i.test(email)||!authCode){
      $('mailError').textContent='请填写完整的 QQ 邮箱地址和 SMTP 授权码。';return;
    }
    configureMail('test',{email,authCode});
  };
  $('mailEnableForm').onsubmit=e=>{
    e.preventDefault();
    if($('mailEnable').disabled)return;
    const code=$('mailCode').value;
    $('mailCode').value='';
    configureMail('enable',{code});
  };
  $('mailDisable').onclick=async()=>{
    const revision=mailRevision;
    if(await confirmAction('关闭邮箱验证？','将清除发信设置，新用户注册时无需验证邮箱。已绑定的邮箱会保留。')&&revision===mailRevision)configureMail('disable',{});
  };
  async function loadUsers(id){
    loadMailStatus();
    const data=await api('users?'+new URLSearchParams({page:String(page),limit:'20',q:$('userSearch').value.trim()}));if(id!==requestId)return;
    totalPages=Math.max(1,Math.ceil(data.total/data.limit));$('userTotal').textContent='共 '+data.total+' 个账号';$('userPage').textContent=page+' / '+totalPages;$('userPrev').disabled=page<=1;$('userNext').disabled=page>=totalPages;
    $('userList').replaceChildren(...(data.items.length?data.items.map(u=>{
      const row=node('article','content-item'),copy=node('div','content-copy');
      copy.append(node('strong','',u.username+' · #'+u.id+(u.disabled?' · 已封禁':'')),node('p','muted','帖子 '+u.posts+' / 评论 '+u.comments+' · 最近登录 '+fmt(u.last_login)));
      const actions=node('div','content-actions'),detail=node('button','text-button','查看关联记录'),ban=node('button',u.disabled?'restore-button':'danger-button',u.disabled?'解除封禁':'封禁账号');detail.onclick=()=>traceUser(u.id);
      ban.onclick=async()=>{if(!await confirmAction(u.disabled?'解除封禁？':'封禁这个账号？',u.disabled?'账号将可以重新登录和发布。':'会立即注销该账号的全部会话，并阻止登录和发布。已有内容保留，可另行移入回收站。'))return;ban.disabled=true;try{await api('users/'+u.id+'/'+(u.disabled?'unban':'ban'),{method:'POST',body:{}});await load();}catch(e){showError(e.message);}finally{ban.disabled=false;}};
      actions.append(detail,ban);row.append(copy,actions);return row;
    }):[node('p','empty-state','还没有符合条件的注册账号')]));
  }
  async function loadTopics(id){
    const data=await api('topics');if(id!==requestId)return;
    $('topicDate').min=data.today;if(!$('topicDate').value||$('topicDate').value<data.today)$('topicDate').value=data.today;
    $('automaticTopic').textContent=data.automatic;
    $('scheduledTopics').replaceChildren(...(data.items.length?data.items.map(t=>{
      const row=node('div','topic-row');row.append(node('time','',t.date),node('p','',t.topic));const edit=node('button','text-button','编辑'),reset=node('button','secondary','恢复自动');
      edit.onclick=()=>{$('topicDate').value=t.date;$('topicInput').value=t.topic;updateChars();$('topicInput').focus();};
      reset.onclick=async()=>{if(!await confirmAction('恢复自动轮换？',t.date+' 将不再使用手动话题，改为系统话题库自动轮换。'))return;reset.disabled=true;try{await api('topics/'+t.date,{method:'DELETE',body:{}});toast('已恢复自动轮换');await load();}catch(e){showError(e.message);}finally{reset.disabled=false;}};
      row.append(edit,reset);return row;
    }):[node('div','empty-state','暂未安排手动话题，系统正在自动轮换')]));
  }
  function showError(message){$('pageError').textContent=message;$('pageError').classList.remove('hidden');}
  async function load(){const id=++requestId;$('pageError').classList.add('hidden');$('refreshButton').disabled=true;try{if(view==='overview')await loadOverview(id);else if(view==='growth')await loadGrowth(id);else if(view==='feedback')await loadFeedback(id);else if(view==='reviews')await loadReviews(id);else if(view==='users')await loadUsers(id);else if(view==='topics')await loadTopics(id);else await loadContent(id);}catch(e){if(id===requestId)showError(e.message);}finally{if(id===requestId)$('refreshButton').disabled=false;}}
  function navigate(next){if(!titles[next])return;view=next;window.scrollTo(0,0);page=1;document.querySelectorAll('[data-view]').forEach(b=>{const on=b.dataset.view===next;b.classList.toggle('active',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});$('pageEyebrow').textContent=titles[next][0];$('pageTitle').textContent=titles[next][1];$('overviewView').classList.toggle('hidden',next!=='overview');$('growthView').classList.toggle('hidden',next!=='growth');$('feedbackView').classList.toggle('hidden',next!=='feedback');$('contentView').classList.toggle('hidden',!['posts','comments'].includes(next));$('topicsView').classList.toggle('hidden',next!=='topics');$('usersView').classList.toggle('hidden',next!=='users');$('reviewsView').classList.toggle('hidden',next!=='reviews');$('themeFilter').classList.toggle('hidden',next!=='posts');$('listTitle').textContent=next==='comments'?'评论列表':'帖子列表';$('searchInput').value='';$('stateFilter').value='visible';$('themeFilter').value='';load();}
  function enter(data){csrf=data.csrf;$('accountName').textContent=data.username;$('loginView').classList.add('hidden');$('appView').classList.remove('hidden');$('previewBadge').classList.toggle('hidden',!local);$('password').value='';
    if(location.hash==='#email'){navigate('users');resetMailForms();$('mailDialog').showModal();}
    else navigate(location.hash==='#reviews'?'reviews':'overview');
  }
  function updateChars(){$('topicCharCount').textContent=$('topicInput').value.length+' / 80';}
  for(const [value,label] of Object.entries(themes)){const option=node('option','',label);option.value=value;$('themeFilter').append(option);}
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>navigate(b.dataset.view));document.querySelectorAll('[data-goto]').forEach(b=>b.onclick=()=>{if(b.id==='reviewNotice'){$('reviewState').value='pending';$('reviewCourse').value='';}if(b.id==='feedbackNotice')$('adminFeedbackFilter').value='new';if(b.dataset.goto==='growth')$('growthPeriod').value=String(rankDays===30?30:7);navigate(b.dataset.goto);});
  $('reviewCourse').onchange=$('reviewState').onchange=()=>{page=1;load();};
  $('reviewPrev').onclick=()=>{if(page>1){page--;load();window.scrollTo(0,0);}};
  $('reviewNext').onclick=()=>{if(page<totalPages){page++;load();window.scrollTo(0,0);}};
  $('userFilterForm').onsubmit=e=>{e.preventDefault();page=1;load();};$('userPrev').onclick=()=>{if(page>1){page--;load();}};$('userNext').onclick=()=>{if(page<totalPages){page++;load();}};
  $('refreshButton').onclick=load;$('postDialog').querySelector('.dialog-close').onclick=()=>$('postDialog').close();
  $('filterForm').onsubmit=e=>{e.preventDefault();page=1;load();};$('resetFilter').onclick=()=>{$('searchInput').value='';$('stateFilter').value='visible';$('themeFilter').value='';page=1;load();};
  $('prevPage').onclick=()=>{if(page>1){page--;load();}};$('nextPage').onclick=()=>{if(page<totalPages){page++;load();}};
  $('loginForm').onsubmit=async e=>{e.preventDefault();$('loginError').textContent='';if(location.protocol!=='https:'&&!local){$('loginError').textContent='请先切换到HTTPS后再登录';return;}$('loginButton').disabled=true;try{enter(await api('login',{method:'POST',body:{username:$('username').value.trim(),password:$('password').value}}));}catch(e){$('loginError').textContent=e.message;$('password').value='';}finally{$('loginButton').disabled=false;}};
  $('logoutButton').onclick=async()=>{try{await api('logout',{method:'POST',body:{}});showLogin();toast('已退出登录');}catch(e){showError(e.message);}};
  $('topicInput').oninput=updateChars;$('topicForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;try{await api('topics/'+$('topicDate').value,{method:'PUT',body:{topic:$('topicInput').value.trim()}});toast('话题已保存');$('topicInput').value='';updateChars();await load();}catch(e){showError(e.message);}finally{button.disabled=false;}};
  async function init(){
    if(location.protocol!=='https:'&&!local){$('connectionNotice').classList.remove('hidden');$('connectionNotice').append(document.createTextNode('管理登录需要加密连接。'),Object.assign(document.createElement('a'),{href:'https://'+location.host+'/admin',textContent:'切换到HTTPS →'}));$('loginButton').disabled=true;$('password').disabled=true;return;}
    try{const data=await api('status');if(data.authenticated)enter(data);else if(!data.configured){$('connectionNotice').textContent='管理账户尚未启用，请由站主完成首次账户设置。';$('connectionNotice').classList.remove('hidden');$('loginButton').disabled=true;$('password').disabled=true;}}catch(e){$('loginError').textContent=e.message;}
  }
  async function loadAssistant(){try{const s=await api('assistant');$('assistantBase').value=s.baseUrl||'https://api.deepseek.com';$('assistantStatus').textContent=s.enabled?'小记已启用 · deepseek-flash':'小记尚未启用，请配置有效密钥。';}catch(e){$('assistantStatus').textContent=e.message;}}
  $('assistantForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;$('assistantStatus').textContent='正在验证 Flash 连接…';try{await api('assistant',{method:'POST',body:{enabled:true,baseUrl:$('assistantBase').value,apiKey:$('assistantKey').value}});$('assistantKey').value='';await loadAssistant();}catch(e){$('assistantStatus').textContent=e.message;$('assistantKey').value='';}finally{button.disabled=false;}};
  $('assistantDisable').onclick=async()=>{try{await api('assistant',{method:'POST',body:{enabled:false}});$('assistantKey').value='';await loadAssistant();}catch(e){$('assistantStatus').textContent=e.message;}};
  init();
})();
