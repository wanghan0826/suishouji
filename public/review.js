(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const auth = window.SJAuth;
  const course = document.body.dataset.course;
  const labels = {notes:'笔记',slides:'课件',exercises:'习题',other:'其他'};
  const list = $('reviewRows');
  let category = '', page = 1, revision = 0, delay, toastTimer;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text!==undefined) node.textContent = text;
    return node;
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','ri');
    svg.setAttribute('aria-hidden','true');
    const use = document.createElementNS(svg.namespaceURI,'use');
    use.setAttribute('href','#i-'+name);
    svg.append(use);
    return svg;
  }
  const formatSize = size => size<1024 ? size+' B' : size<1048576 ? Math.ceil(size/1024)+' KB' : (size/1048576).toFixed(1)+' MB';
  const formatDate = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
  function toast(text) {
    $('notice').textContent=text;
    $('notice').hidden=false;
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>$('notice').hidden=true,3200);
  }
  $('copyPage').onclick = async () => {
    const link = location.origin+'/review/'+course;
    try { await navigator.clipboard.writeText(link); toast('课程链接已复制，可以发给同学了'); }
    catch { window.prompt('复制这门课的资料链接',link); }
  };

  function row(data) {
    const card = el('article','material');
    const format = el('span','filetype',data.ext.toUpperCase());
    format.dataset.ext = data.ext;
    const info = el('div','info');
    const heading = el('div','file-heading');
    heading.append(el('h3','',data.title),el('span','file-category',labels[data.category]));
    info.append(heading);
    if (data.description) info.append(el('p','description',data.description));
    info.append(el('p','file-meta',data.filename+' · '+formatSize(data.size)));
    const author = el('a','author','@'+data.author);
    author.href='/u/'+encodeURIComponent(data.author);
    const details = el('p','file-meta');
    details.append(author,' · '+formatDate.format(data.createdAt)+' · '+data.downloads+' 次下载');
    info.append(details);
    const actions = el('div','file-actions');
    if (data.canDelete) {
      const remove = el('button','rc remove','撤回');
      remove.setAttribute('aria-label','撤回 '+data.title);
      remove.onclick=()=>confirmWithdrawal(data);
      actions.append(remove);
    }
    if ($('onlineQuiz').hasAttribute('href') && data.author==='sj_review' && data.ext==='html' && data.course===course) {
      const quiz = el('a','rc primary','在线刷题');
      quiz.prepend(icon('quiz'));
      quiz.href=$('onlineQuiz').getAttribute('href');
      actions.append(quiz);
    }
    const download = el('a','rc get','下载');
    download.prepend(icon('down'));
    download.href='/api/reviews/'+data.id+'/download';
    download.download=data.filename;
    download.setAttribute('aria-label','下载 '+data.filename);
    actions.append(download);
    card.append(format,info,actions);
    return card;
  }
  function empty(failed=false) {
    const filtered = category || $('query').value.trim() || $('mine').checked;
    const block = el('div','empty');
    const glyph = el('div','empty-icon');
    glyph.append(icon(filtered||failed?'find':'folder'));
    block.append(glyph);
    if (failed) {
      block.append(el('h3','','暂时无法加载资料'));
      const retry = el('button','inline-action','重新加载');
      retry.onclick=load;
      block.append(retry);
    } else if (filtered) {
      block.append(el('h3','','没有找到符合条件的资料'));
      const reset = el('button','inline-action','清除筛选，查看全部资料');
      reset.onclick=resetList;
      block.append(reset);
    } else {
      block.append(el('h3','','这门课还没有资料'));
      const first = el('button','inline-action','上传第一份资料');
      first.onclick=()=>startUpload();
      const hint = el('p');
      hint.append(first,'，或把课程链接发给同学一起整理。');
      block.append(hint);
    }
    list.replaceChildren(block);
  }
  async function load() {
    clearTimeout(delay);
    const current = ++revision;
    const params = new URLSearchParams({course,category,page,q:$('query').value.trim(),sort:$('sort').value});
    if ($('mine').checked) params.set('mine','1');
    list.setAttribute('aria-busy','true');
    try {
      const response = await fetch('/api/reviews?'+params,{cache:'no-store'});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (current!==revision) return;
      const pages = Math.max(1,Math.ceil(data.total/data.pageSize));
      if (page>pages) {page=pages;return load();}
      $('total').textContent=data.total+' 份';
      if (data.items.length) list.replaceChildren(...data.items.map(row));
      else empty();
      $('pages').hidden=pages<=1;
      $('prev').disabled=page<=1;
      $('next').disabled=page>=pages;
      $('pageNumber').textContent=page+' / '+pages;
    } catch {
      if (current!==revision) return;
      $('pages').hidden=true;
      $('total').textContent='';
      empty(true);
    } finally {
      if(current===revision) list.setAttribute('aria-busy','false');
    }
  }
  function choose(value) {
    category=value;
    for (const b of $('categories').children) b.setAttribute('aria-pressed',String(b.dataset.value===value));
    page=1;load();
  }
  function resetList() {
    $('query').value='';
    $('sort').value='new';
    $('mine').checked=false;
    choose('');
  }
  for (const b of $('categories').children) b.onclick=()=>choose(b.dataset.value);
  $('query').oninput=()=>{ clearTimeout(delay); revision++; page=1; delay=setTimeout(load,200); };
  $('sort').onchange=$('mine').onchange=()=>{page=1;load();};
  for (const delta of [-1,1]) $(delta===1?'next':'prev').onclick=()=>{
    page+=delta;
    load();
    $('listHeading').scrollIntoView({block:'start'});
  };

  const dialog = $('uploadDialog'), form = $('uploadForm');
  let selected=null, lastAutoTitle='', sending=false, draftOwner=null;
  function selectFile(file) {
    selected=null;
    $('fileName').textContent='点击选择或拖入文件';
    $('fileDetails').textContent='每份最多 50 MB';
    $('uploadError').textContent='';
    if (!file) return;
    if (file.size<1 || file.size>50*1024*1024) { $('uploadError').textContent='请选择非空文件，每份最多 50 MB';return; }
    const ext=file.name.split('.').pop().toLowerCase();
    if (!$('file').accept.split(',').includes('.'+ext)) { $('uploadError').textContent='不支持这种文件类型，请按下方格式选择';return; }
    selected=file;
    $('fileName').textContent=file.name;
    $('fileDetails').textContent=formatSize(file.size)+' · 点击更换';
    if (!$('uploadName').value.trim() || $('uploadName').value===lastAutoTitle) {
      lastAutoTitle=file.name.replace(/\.[^.]+$/,'').slice(0,80);
      $('uploadName').value=lastAutoTitle;
    }
    if (!category && !categoryChanged) $('uploadCategory').value=ext==='pptx'?'slides':/习题|练习|试卷|真题/.test(file.name)?'exercises':'notes';
  }
  let categoryChanged=false;
  $('uploadCategory').onchange=()=>{categoryChanged=true;};
  function clearForm() {
    form.reset();lastAutoTitle='';draftOwner=null;categoryChanged=false;selectFile(null);
  }
  function startUpload() {
    auth.open({purpose:'登录后可向「'+$('courseTitle').textContent+'」分享资料，确认上传后所有人都能下载。',resume:()=>{
      if (draftOwner!==auth.user.id) clearForm();
      draftOwner=auth.user.id;
      if (!selected) $('uploadCategory').value=category || 'notes';
      dialog.showModal();
    }});
  }
  $('openUpload').onclick=startUpload;
  $('closeUpload').onclick=$('cancelUpload').onclick=()=>{if(!sending){dialog.close();clearForm();}};
  dialog.oncancel=e=>{if(sending)e.preventDefault();else clearForm();};
  $('file').onchange=e=>selectFile(e.target.files[0]);
  const drop = $('drop');
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('dragover');};
  drop.ondragleave=()=>drop.classList.remove('dragover');
  drop.ondrop=e=>{
    e.preventDefault();drop.classList.remove('dragover');
    if(sending)return;
    if(e.dataTransfer.files.length!==1){selectFile(null);$('uploadError').textContent='每次请选择一份资料';return;}
    selectFile(e.dataTransfer.files[0]);
  };
  const chunkSize=768*1024;
  async function sendFile(body) {
    const file=body.get('file');
    if (file.size<=chunkSize) return sendPart(body,null,0,file.size,file.size);
    const id=crypto.randomUUID();
    // Only replace the file after each acknowledgement, keeping the original metadata.
    for (let start=0;start<file.size;start+=chunkSize) {
      const end=Math.min(start+chunkSize,file.size);
      body.set('file',file.slice(start,end,file.type),file.name);
      if (!(await sendPart(body,id,start,end,file.size))) return false;
    }
    return true;
  }
  function sendPart(body,id,start,end,total) {
    return new Promise((resolve,reject)=>{
      const req=new XMLHttpRequest();
      req.open('POST','/api/reviews');
      req.setRequestHeader('X-SJ-CSRF',auth.csrf);
      if (id) {
        req.setRequestHeader('X-Review-Id',id);
        req.setRequestHeader('Content-Range',`bytes ${start}-${end-1}/${total}`);
      }
      req.responseType='json';
      req.timeout=300000;
      req.upload.onprogress=e=>{
        if(!e.lengthComputable || !e.total)return;
        const sent=start+(end-start)*(e.loaded/e.total);
        const pct=Math.floor(100*sent/total);
        $('uploadProgress').value=pct;
        $('submitUpload').textContent=pct===100?'正在保存…':('上传中 '+pct+'%');
      };
      req.onerror=req.ontimeout=req.onabort=()=>reject(Error('网络异常，请检查网络后重试'));
      req.onload=()=>{
        if(req.status===401) {resolve(false);return;}
        if (end<total) {
          if (req.status===202 && req.response?.received===end) return resolve(true);
        } else if ((id ? req.status===201 : req.status>=200 && req.status<300) && req.response?.item) {
          return resolve(true);
        }
        reject(Error(req.response?.error || (req.status===413?'文件过大，请压缩后再试':'上传失败，请稍后重试')));
      };
      req.send(body);
    });
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    if (sending) return;
    if (!selected) { $('uploadError').textContent='请先选择文件';return; }
    const body=new FormData(form);
    body.set('file',selected);body.set('course',course);
    sending=true;
    $('uploadError').textContent='';
    $('uploadProgress').value=0;$('uploadProgress').hidden=false;
    $('uploadFields').disabled=$('submitUpload').disabled=$('closeUpload').disabled=$('cancelUpload').disabled=true;
    $('submitUpload').textContent='正在上传…';
    try {
      if (!(await sendFile(body))) {
        dialog.close();await auth.refresh();startUpload();return;
      }
      dialog.close();clearForm();resetList();toast('已上传到「'+$('courseTitle').textContent+'」');
    } catch (err) { $('uploadError').textContent=err.message; }
    finally {
      sending=false;
      $('uploadFields').disabled=$('submitUpload').disabled=$('closeUpload').disabled=$('cancelUpload').disabled=false;
      $('uploadProgress').hidden=true;$('submitUpload').textContent='确认上传';
    }
  };

  function confirmWithdrawal(data) {
    const modal=$('withdrawDialog');
    $('withdrawName').textContent=data.title;
    $('cancelWithdraw').onclick=()=>modal.close();
    $('withdraw').onclick=async()=>{
      $('withdraw').disabled=true;
      try {
        const res=await fetch('/api/reviews/'+data.id,{method:'DELETE',headers:{'X-SJ-CSRF':auth.csrf}});
        const result=await res.json();
        toast(res.ok?'已撤回这份资料':result.error);
      } catch { toast('撤回失败，请刷新后重试'); }
      finally { modal.close();$('withdraw').disabled=false;load(); }
    };
    modal.showModal();
  }
  function authChanged() {
    $('mineLabel').hidden=!auth.user;
    if(!auth.user) $('mine').checked=false;
    load();
  }
  document.addEventListener('sj:logout',clearForm);
  document.addEventListener('sj:auth-change',authChanged);
  window.addEventListener('pageshow',e=>{if(e.persisted)auth.refresh();});
  authChanged();
})();
