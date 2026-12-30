(() => {
 const $=id=>document.getElementById(id),dialog=$('accountDialog'),description=dialog.querySelector('.account-description'),defaultDescription=description.textContent;let register=false,pending=null,flow=0,authRevision=0;
 const state={emailEnabled:false,user:null,csrf:'',ready:null,open,render,refresh};window.SJAuth=state;
 // The shared dialog is embedded on each page. Keep a single pair of email
 // controls and only put it in the form which currently needs verification.
 const footnote=dialog.querySelector('.account-footnote');
 const originalNote=footnote.textContent;
 const verifiedNote=originalNote.replace('不绑定邮箱，不支持邮箱找回，请妥善保存密码。','邮箱用于验证和绑定账号，不公开展示。暂不支持邮箱找回密码。');
 const binding=document.createElement('details');
 binding.className='email-binding';
 binding.innerHTML='<summary>绑定邮箱（自愿）</summary><p>用邮箱验证并绑定当前账号，邮箱不会对其他用户公开。</p><form id="accountBindForm"><button class="account-primary" type="submit" id="accountBindSubmit">确认绑定</button></form>';
 const verified=document.createElement('p');
 verified.className='email-verified';
 verified.setAttribute('role','status');
 $('accountIdentity').after(verified,binding);
 const fields=document.createElement('fieldset');
 fields.className='email-check';
 fields.innerHTML=`
  <label for="accountEmail">邮箱</label>
  <input id="accountEmail" type="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" maxlength="254" required placeholder="填写常用邮箱">
  <label for="accountCode">邮箱验证码</label>
  <div class="email-code-row">
   <input id="accountCode" type="text" autocomplete="one-time-code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required placeholder="6 位数字">
   <button id="accountSendCode" type="button">获取验证码</button>
  </div>
  <p role="status" id="accountMailStatus"></p>`;
 $('accountConfirm').after(fields);
 const email=$('accountEmail'),code=$('accountCode'),send=$('accountSendCode'),mailStatus=$('accountMailStatus');
 let mailPurpose='',mailOwner=null,cooldownUntil=0,timer,sending=false;
 function resetMail(){
  email.value='';code.value='';mailStatus.textContent='';binding.open=false;
 }
 function countdown(){
  clearTimeout(timer);
  const seconds=Math.ceil((cooldownUntil-Date.now())/1000);
  send.disabled=sending||seconds>0;
  send.textContent=sending?'发送中…':seconds>0?seconds+' 秒后重发':'获取验证码';
  if(seconds>0) timer=setTimeout(countdown,1000);
 }
 function renderEmail(){
  const owner=state.user?.id||null;
  const purpose=!state.emailEnabled?'':state.user?(state.user.emailVerified?'':'bind'):(register?'register':'');
  if(mailOwner!==owner||mailPurpose!==purpose){
   resetMail();
   if(mailOwner!==owner){cooldownUntil=0;countdown();}
   mailOwner=owner;mailPurpose=purpose;
  }
  fields.hidden=fields.disabled=!purpose;
  binding.hidden=purpose!=='bind';
  verified.hidden=!state.user?.emailVerified;
  verified.textContent=verified.hidden?'':'邮箱已验证  '+(state.user.emailMasked||'');
  footnote.textContent=state.emailEnabled?verifiedNote:originalNote;
  if(purpose==='bind'){if(fields.parentElement!==$('accountBindForm'))$('accountBindSubmit').before(fields);}
  else if(fields.parentElement!==$('accountConfirmWrap'))$('accountConfirm').after(fields);
 }
 email.oninput=()=>{code.value='';mailStatus.textContent='';};
 send.onclick=async()=>{
  if(send.disabled||!mailPurpose||!email.reportValidity())return;
  const purpose=mailPurpose,address=email.value.trim(),owner=mailOwner;
  mailStatus.textContent='';code.value='';sending=true;countdown();
  const current=()=>dialog.open&&purpose===mailPurpose&&owner===mailOwner&&email.value.trim()===address;
  try{
   const data=await call('email-code',{email:address,purpose});
   if(owner===mailOwner)cooldownUntil=Date.now()+(Number(data.retryAfter)||60)*1000;
   if(!current())return;
   mailStatus.textContent='请查收验证码，5 分钟内有效。已绑定的邮箱不会重复发码。';
   code.focus();
  }catch(error){if(current())mailStatus.textContent=error.message;}
  finally{sending=false;countdown();}
 };
 function session(data){
  state.emailEnabled=data.emailEnabled===true;
  state.user=data.user;state.csrf=data.csrf||'';
  render();
 }
 $('accountBindForm').onsubmit=async event=>{
  event.preventDefault();
  const button=$('accountBindSubmit'),owner=mailOwner;
  if(button.disabled||mailPurpose!=='bind'||!owner)return;
  button.disabled=true;mailStatus.textContent='';
  try{
   const data=await call('bind-email',{email:email.value.trim(),code:code.value});
   if(owner!==state.user?.id)return;
   authRevision++;session(data);
  }catch(error){if(owner===mailOwner)mailStatus.textContent=error.message;}
  finally{button.disabled=false;}
 };
 function render(){
  renderEmail();
  const demo=document.body.classList.contains('demo-page'),accountLabel=demo?'演示模式':state.user?state.user.username:'登录 / 注册';if(window.SJIcons)window.SJIcons.setLabel($('btnAccount'),accountLabel);else $('btnAccount').textContent=accountLabel;$('btnAccount').title=demo?'演示页不提供账号操作':state.user?'账号：'+state.user.username:'登录或注册';$('btnAccount').setAttribute('aria-label',$('btnAccount').title);
  $('accountSignedOut').hidden=!!state.user;$('accountSignedIn').hidden=!state.user;
  $('accountIdentity').textContent=state.user?state.user.username+' · 账号 #'+state.user.id:'';
  document.dispatchEvent(new Event('sj:auth-change'));
  for(const id of ['postName','commentName'])if($(id))$(id).value=state.user?.username||'';
 }
 function mode(value){register=value;renderEmail();$('accountLoginTab').setAttribute('aria-pressed',String(!value));$('accountRegisterTab').setAttribute('aria-pressed',String(value));$('accountConfirmWrap').hidden=!value;$('accountConfirm').required=value;$('accountAccept').required=value;$('accountSubmit').textContent=value?'注册并登录 →':'登录 →';$('accountPassword').autocomplete=value?'new-password':'current-password';$('accountPassword').maxLength=value?12:128;$('accountPassword').placeholder=value?'6–12 位密码':'输入密码';$('accountError').textContent='';$('accountPassword').value='';$('accountConfirm').value='';}
 function continueUI(resume,id){requestAnimationFrame(()=>{if(state.user?.id!==id)return;Promise.resolve().then(resume).catch(()=>{if(state.user?.id!==id)return;description.textContent='已登录，请重新打开刚才的操作。';if(!dialog.open)dialog.showModal();});});}
 async function open(options={}){if(location.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname)){location.replace('https://'+location.host+location.pathname+location.search+location.hash);return;}const resume=typeof options?.resume==='function'?options.resume:null,context=++flow;pending=resume?{resume,flow:context}:null;await state.ready;if(state.user)await refresh();if(context!==flow)return;if(resume&&state.user){pending=null;if(dialog.open)dialog.close();continueUI(resume,state.user.id);return;}description.textContent=resume?(options.purpose||'登录后继续刚才的操作，内容仍需你确认发布。'):defaultDescription;if(!dialog.open)dialog.showModal();}
 async function call(route,body){const response=await fetch('/api/auth/'+route,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-SJ-CSRF':state.csrf},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Error(data.error||'暂时无法完成操作');return data;}
 async function refresh(){const version=authRevision;try{const r=await fetch('/api/auth/status',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error();const data=await r.json();if(version!==authRevision)return;session(data);}catch{if(version!==authRevision)return;state.user=null;state.csrf='';render();$('accountError').textContent='账号服务暂时不可用，请刷新后重试。';}}
 $('btnAccount').addEventListener('click',()=>open());$('accountClose').onclick=()=>dialog.close();$('accountLoginTab').onclick=()=>mode(false);$('accountRegisterTab').onclick=()=>mode(true);
 $('accountForm').onsubmit=async event=>{
  event.preventDefault();$('accountError').textContent='';
  if(register&&$('accountPassword').value!==$('accountConfirm').value){$('accountError').textContent='两次输入的密码不一致';return;}
  const button=$('accountSubmit'),context=flow;
  if(button.disabled)return;
  const route=register?'register':'login';
  const body={username:$('accountUsername').value,password:$('accountPassword').value,accept:$('accountAccept').checked};
  if(register&&state.emailEnabled){body.email=email.value.trim();body.code=code.value;}
  button.disabled=true;
  try{
   if(register&&window.SJInviteReady)await window.SJInviteReady;
   const data=await call(route,body);
   const resume=dialog.open&&context===pending?.flow?pending.resume:null;
   pending=null;authRevision++;$('accountForm').reset();session(data);dialog.close();
   if(resume)continueUI(resume,state.user.id);
  }catch(e){
   $('accountError').textContent=e.message;
   if(route==='login'){$('accountPassword').value='';$('accountConfirm').value='';}
   else if(!state.emailEnabled)await refresh();
  }finally{button.disabled=false;}
 };
 $('accountLogout').onclick=async()=>{const button=$('accountLogout');button.disabled=true;try{await call('logout',{});flow++;pending=null;authRevision++;state.user=null;state.csrf='';$('accountPasswordForm').reset();document.dispatchEvent(new Event('sj:logout'));render();mode(false);}catch(e){$('accountPasswordError').textContent=e.message;}finally{button.disabled=false;}};
 $('accountPasswordForm').onsubmit=async e=>{e.preventDefault();const button=e.submitter;button.disabled=true;$('accountPasswordError').textContent='';try{const data=await call('password',{currentPassword:$('accountCurrentPassword').value,password:$('accountNewPassword').value});authRevision++;state.csrf=data.csrf;$('accountPasswordForm').reset();$('accountPasswordError').textContent='密码已修改，其他设备已退出登录。';}catch(error){$('accountPasswordError').textContent=error.message;}finally{button.disabled=false;}};
 $('btnOpenPost')?.addEventListener('click',async e=>{if(state.user)return;e.stopImmediatePropagation();await state.ready;if(state.user)$('btnOpenPost').click();else open({resume:()=>$('btnOpenPost').click(),purpose:'登录后继续写一条弹幕，发布前仍可编辑。'});},true);
 dialog.addEventListener('close',()=>{flow++;pending=null;description.textContent=defaultDescription;resetMail();$('accountPassword').value='';$('accountConfirm').value='';$('accountPasswordForm').reset();});
 state.ready=refresh();render();
})();
