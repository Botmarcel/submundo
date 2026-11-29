const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const brl=n=>'R$ '+Number(n).toLocaleString('pt-BR',{minimumFractionDigits:0,maximumFractionDigits:2});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function toast(m){const t=$('toast');t.textContent=m;t.classList.add('on');clearTimeout(toast.h);toast.h=setTimeout(()=>t.classList.remove('on'),2400)}
function copy(x,m){(navigator.clipboard?navigator.clipboard.writeText(x):Promise.reject()).then(()=>toast(m)).catch(()=>toast(x))}
async function api(p,o={}){
  const r=await fetch('/api'+p,{method:o.method||'GET',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:o.body?JSON.stringify(o.body):undefined});
  let d={};try{d=await r.json()}catch(e){}
  if(!r.ok){const er=new Error(d.error||'Sem conexão com o servidor');er.status=r.status;throw er}return d}

let OFFERS=[],ME=null,store='Todas',query='',cur=null,sig='';

/* faixa */
$('mq').innerHTML=Array(2).fill(['CORRE QUE ACABA','PREÇO HISTÓRICO CONFERIDO','SÓ COM CONVITE','SEM PEGADINHA','ZHERO VIGIA O SISTEMA'].map(x=>`<span>${x}</span>`).join('')).join('');

/* chuva de código */
(function(){
  if(matchMedia('(prefers-reduced-motion:reduce)').matches)return;
  const c=$('rain'),x=c.getContext('2d'),ch='01%$R#@',sz=16;let cols,drops;
  function size(){c.width=innerWidth;c.height=innerHeight;cols=Math.ceil(c.width/sz);drops=Array.from({length:cols},()=>Math.random()*-40)}
  size();addEventListener('resize',size);let last=0;
  (function loop(t){requestAnimationFrame(loop);if(t-last<60)return;last=t;
    x.fillStyle='rgba(3,7,5,.14)';x.fillRect(0,0,c.width,c.height);x.fillStyle='#00ff85';x.font=sz+'px monospace';
    drops.forEach((d,i)=>{x.fillText(ch[Math.floor(Math.random()*ch.length)],i*sz,d*sz);if(d*sz>c.height&&Math.random()>.975)drops[i]=0;drops[i]+=1});
  })(0);
})();
addEventListener('pointermove',e=>{if(innerWidth<821)return;const b=$('bgimg');if(b)b.style.transform=`translate(${(e.clientX/innerWidth-.5)*-22}px,${(e.clientY/innerHeight-.5)*-14}px) scale(1.04)`});

/* porta */
const say=h=>{const d=document.createElement('div');d.innerHTML=h;$('log').appendChild(d)};
async function bootLines(){for(const l of ['> abrindo túnel seguro ........ <span class="g">ok</span>','> clube fechado detectado','> aguardando chave de acesso']){say(l);await sleep(380)}}
function showPortal(){
  document.body.classList.add('in');$('portal').classList.remove('hide');
  $('gate').classList.add('out');setTimeout(()=>$('gate').classList.add('hide'),720);
  loadAll();
}
$('prompt').addEventListener('submit',async e=>{
  e.preventDefault();const v=$('codeIn').value.trim();if(!v)return;
  try{
    await api('/access',{method:'POST',body:{code:v}});
    say('<span class="g">✔ ACESSO CONCEDIDO</span> — descriptografando...');await sleep(900);showPortal();
  }catch(er){
    say('<span class="r">✖ ACESSO NEGADO</span> — '+esc(er.message));
    const f=$('prompt');f.classList.remove('shake');void f.offsetWidth;f.classList.add('shake')}
});
$('reqBtn').onclick=()=>$('waitForm').classList.toggle('hide');
$('waitForm').addEventListener('submit',async e=>{
  e.preventDefault();
  try{await api('/waitlist',{method:'POST',body:{name:$('wName').value,whatsapp:$('wZap').value}});
    $('wOk').textContent='Pedido registrado. Chamamos você no WhatsApp quando abrir vaga.';e.target.reset()}
  catch(er){$('wOk').textContent=er.message}
});

/* decrypt de preço */
function decrypt(el,fin){const set='01#%$@&';let n=0;const iv=setInterval(()=>{n++;el.textContent=fin.split('').map((c,i)=>(i<n/2||c===' '||c==='R'||c==='$')?c:set[Math.floor(Math.random()*set.length)]).join('');if(n>=fin.length*2+2){el.textContent=fin;clearInterval(iv)}},35)}

/* dados */
async function loadOffers(){
  try{const d=await api('/offers');OFFERS=d.offers.map(o=>({...o,end:new Date(o.ends_at).getTime()}));
    const s=JSON.stringify(OFFERS.map(o=>[o.id,o.price_to,o.ends_at,o.featured]));if(s!==sig){sig=s;render()}}
  catch(er){if(er.status===401){location.reload()}}
}
async function loadAlerts(){try{const d=await api('/alerts');renderAlerts(d.alerts)}catch(e){}}
async function loadMe(){try{ME=await api('/me');renderInvites()}catch(e){}}
function loadAll(){loadOffers();loadAlerts();loadMe()}
setInterval(()=>{if(document.body.classList.contains('in'))loadOffers()},60000);

/* alvo do dia */
function target(){
  const o=OFFERS.find(x=>x.featured)||OFFERS[0];
  if(!o){$('tgt').innerHTML='<div class="lab">● ALVO DO DIA</div><h2>O ZHERO está caçando</h2><p class="m">Nenhuma oferta ativa agora. Crie um alerta de preço abaixo e volte em instantes.</p>';return}
  const off=Math.round((1-o.price_to/o.price_from)*100);
  $('tgt').innerHTML=`<div class="lab">● ALVO DO DIA · ${esc(o.store).toUpperCase()}</div><h2>${esc(o.title)}</h2>
  <div class="px"><s>${brl(o.price_from)}</s><strong data-p="${brl(o.price_to)}">${brl(o.price_to)}</strong></div>
  <div class="low" style="margin-bottom:6px">${o.low_note?'✓ '+esc(o.low_note)+' · ':''}${off}% abaixo do preço normal</div>
  <div class="big cd" data-end="${o.end}"></div>
  <div class="acts"><a class="btn" href="/go/${o.id}" target="_blank" rel="noopener">Pegar oferta</a>${o.coupon?`<button class="btn o" data-c="${esc(o.coupon)}" type="button">Cupom ${esc(o.coupon)}</button>`:''}<button class="btn o" data-bell="${o.id}" type="button">🔔 Avisar</button></div>`;
}

/* feed */
function render(){
  target();
  const stores=['Todas',...new Set(OFFERS.map(o=>o.store))];
  $('chips').innerHTML=stores.map(s=>`<button class="chip" type="button" aria-pressed="${s===store}" data-s="${esc(s)}">${esc(s)}</button>`).join('');
  const list=OFFERS.filter(o=>(store==='Todas'||o.store===store)&&o.title.toLowerCase().includes(query));
  $('grid').innerHTML=list.length?list.map(o=>{const off=Math.round((1-o.price_to/o.price_from)*100);
    return `<article class="card"><div class="pic${o.foto_url?' ph':''}">${o.foto_url?`<img src="${esc(o.foto_url)}" alt="${esc(o.title)}" loading="lazy" onerror="this.parentNode.classList.remove('ph');this.remove()">`:''}${esc(o.emoji)}<span class="store">${esc(o.store).toUpperCase()}</span><span class="tag">-${off}%</span></div>
    <div class="cbd"><h3>${esc(o.title)}</h3><div class="px"><s>${brl(o.price_from)}</s><strong data-p="${brl(o.price_to)}">${brl(o.price_to)}</strong></div>
    ${o.low_note?`<div class="low">✓ ${esc(o.low_note)}</div>`:''}<div class="cd" data-end="${o.end}"></div>
    <div class="row">${o.coupon?`<button class="cp" type="button" data-c="${esc(o.coupon)}">${esc(o.coupon)}</button>`:''}<a class="btn" href="/go/${o.id}" target="_blank" rel="noopener">Pegar</a><button class="bell" type="button" data-bell="${o.id}" aria-label="Avisar quando baixar">🔔</button></div></div></article>`}).join(''):'<p class="m">Nada encontrado. Troque o filtro ou crie um alerta de preço.</p>';
  document.querySelectorAll('[data-p]').forEach(el=>decrypt(el,el.dataset.p));tick();
}
function tick(){document.querySelectorAll('.cd').forEach(el=>{const s=Math.max(0,Math.floor((+el.dataset.end-Date.now())/1000));
  if(!s){el.textContent='ENCERRADA';return}const p=n=>String(n).padStart(2,'0');
  el.textContent='⏱ T-'+p(Math.floor(s/3600))+':'+p(Math.floor(s%3600/60))+':'+p(s%60);el.classList.toggle('urg',s<3600)})}
setInterval(tick,1000);
$('q').addEventListener('input',e=>{query=e.target.value.toLowerCase();render()});
$('chips').addEventListener('click',e=>{const b=e.target.closest('[data-s]');if(b){store=b.dataset.s;render()}});
$('portal').addEventListener('click',e=>{
  const c=e.target.closest('[data-c]');if(c){copy(c.dataset.c,'Cupom '+c.dataset.c+' copiado');return}
  const b=e.target.closest('[data-bell]');if(b)openAlert(+b.dataset.bell);
});

/* tilt do pôster */
const pe=$('poster');
pe.addEventListener('pointermove',e=>{const r=pe.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;$('posterImg').style.transform=`rotateY(${x*16}deg) rotateX(${-y*16}deg)`});
pe.addEventListener('pointerleave',()=>{$('posterImg').style.transform=''});

/* alertas */
function openAlert(id){cur=OFFERS.find(o=>o.id===id);if(!cur)return;$('dlgTitle').textContent=cur.title+' · agora '+brl(cur.price_to);$('aPrice').value='';$('dlg').showModal()}
$('aCancel').onclick=()=>$('dlg').close();
$('alertForm').addEventListener('submit',async()=>{
  const p=parseFloat($('aPrice').value.replace(',','.'));if(!p||!cur)return;
  try{await api('/alerts',{method:'POST',body:{product:cur.title,offer_id:cur.id,target_price:p,contact:$('aContact').value.trim()}});toast('Alerta criado');loadAlerts()}
  catch(er){toast(er.message)}
});
function renderAlerts(a){
  $('alertCount').textContent=a.length;
  $('alertList').innerHTML=a.length?a.map(x=>`<div class="item"><span>${esc(x.product)}<br><small class="m">${x.triggered_at?'✓ Chegou no preço! ':''}avisar em ${esc(x.contact)} quando chegar a ${brl(x.target_price)}</small></span><button type="button" data-del="${x.id}">remover</button></div>`).join(''):'<div class="item m">Nenhum alerta ainda. Toque no 🔔 de uma oferta.</div>';
}
$('alertList').addEventListener('click',async e=>{const d=e.target.closest('[data-del]');if(d){try{await api('/alerts/'+d.dataset.del,{method:'DELETE'});loadAlerts()}catch(er){toast(er.message)}}});
$('alertsBtn').onclick=()=>$('alertsSec').scrollIntoView({behavior:'smooth'});

/* convites */
function renderInvites(){
  if(!ME)return;
  $('invites').innerHTML=ME.invites.map(c=>`<div class="item"><b class="g" style="letter-spacing:.12em;font-family:var(--m)">${esc(c.code)}</b>${c.used?'<small class="m">usado</small>':`<button type="button" data-inv="${esc(c.code)}">copiar</button>`}</div>`).join('');
  const n=Math.min(ME.invited,3);$('meter').style.width=(n/3*100)+'%';
  $('vip').textContent=ME.vip?'Você é VIP: alertas de oferta antes dos outros.':n+' de 3 convidados entraram.';
}
$('invites').addEventListener('click',e=>{const b=e.target.closest('[data-inv]');if(b)copy(b.dataset.inv,'Chave copiada')});

/* compartilhar */
$('shareBtn').onclick=async()=>{
  const free=ME&&ME.invites.find(c=>!c.used);
  if(!free){toast('Você não tem convites livres no momento');return}
  const txt='Te chamei pro Submundo do Desconto, o clube fechado de ofertas. Seu código de convite: '+free.code+' — '+location.origin;
  try{const r=await fetch($('shareImg').src),b=await r.blob(),f=new File([b],'zhero-submundo.webp',{type:b.type});
    if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f],text:txt});return}}catch(e){if(e&&e.name==='AbortError')return}
  copy(txt,'Texto do convite copiado')};

/* início: quem já tem sessão entra direto */
(async()=>{
  try{ME=await api('/me');$('gate').classList.add('hide');document.body.classList.add('in');$('portal').classList.remove('hide');loadAll()}
  catch(er){if(er.status===401)bootLines();else{say('<span class="r">✖ servidor indisponível</span> — tente de novo em instantes')}}
})();
