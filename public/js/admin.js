const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const brl=n=>'R$ '+Number(n).toLocaleString('pt-BR');
let T=sessionStorage.getItem('adm')||'';
const say=t=>{$('msg').textContent=t;if(t)setTimeout(()=>{if($('msg').textContent===t)$('msg').textContent=''},4000)};
async function A(p,method='GET',body){
  const r=await fetch('/admin/api'+p,{method,headers:{'content-type':'application/json','x-admin-token':T},body:body?JSON.stringify(body):undefined});
  const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Erro');return d;
}
async function load(){
  const [s,o,w,a]=await Promise.all([A('/stats'),A('/offers'),A('/waitlist'),A('/alerts')]);
  $('stats').innerHTML=`<div class="stat"><b>${s.members}</b>membros</div><div class="stat"><b>${s.waitlist}</b>na fila</div><div class="stat"><b>${s.clicks24h}</b>cliques 24h</div>`+(s.top.length?`<div class="stat">Top 7 dias<br>${s.top.map(t=>esc(t.title).slice(0,40)+' ('+t.clicks+')').join('<br>')}</div>`:'');
  $('offers').innerHTML=o.offers.map(x=>{const live=x.active&&new Date(x.ends_at)>new Date();return `<div class="row ${live?'':'off'}"><div>${x.foto_url?`<img class="th" src="${esc(x.foto_url)}" alt="">`:''}<b>${esc(x.emoji)} ${esc(x.title)}</b><br><small>${esc(x.store)} · ${brl(x.price_from)} → ${brl(x.price_to)} · ${x.clicks} cliques · ${live?'acaba '+new Date(x.ends_at).toLocaleString('pt-BR'):'encerrada'}${x.featured?' · alvo do dia':''}</small></div><div class="btns"><button class="o" data-act="price" data-id="${x.id}">Mudar preço</button><button class="o" data-act="photo" data-id="${x.id}">${x.foto_url?'Trocar foto':'Adicionar foto'}</button><button class="o" data-act="${x.active?'off':'on'}" data-id="${x.id}">${x.active?'Desativar':'Ativar'}</button><button class="d" data-act="del" data-id="${x.id}">Apagar</button></div></div>`}).join('')||'<small>Nenhuma oferta ainda.</small>';
  $('wait').innerHTML=w.waitlist.map(x=>`<div class="row"><span>${esc(x.name)} · <a href="https://wa.me/${x.whatsapp.length<=11?'55'+x.whatsapp:x.whatsapp}" target="_blank" rel="noopener">${esc(x.whatsapp)}</a></span><small>${new Date(x.created_at).toLocaleString('pt-BR')}</small></div>`).join('')||'<small>Ninguém na fila.</small>';
  $('alerts').innerHTML=a.alerts.map(x=>{const d=String(x.contact).replace(/\D/g,'');const link=d.length>=10?`https://wa.me/${d.length<=11?'55'+d:d}?text=${encodeURIComponent('O '+(x.offer_title||x.product)+' chegou a '+brl(x.price_to)+' no Submundo do Desconto!')}`:null;
    return `<div class="row ${x.notified_at?'off':''}"><div><b>${esc(x.offer_title||x.product)}</b> a ${brl(x.price_to)}<br><small>meta ${brl(x.target_price)} · ${esc(x.contact)}</small></div><div class="btns">${link?`<a href="${link}" target="_blank" rel="noopener"><button class="o" type="button">Abrir WhatsApp</button></a>`:''}${x.notified_at?'':`<button data-act="done" data-id="${x.id}">Marcar avisado</button>`}</div></div>`}).join('')||'<small>Nenhum alerta disparado.</small>';
}
async function enter(){try{await A('/stats');$('login').hidden=true;$('app').hidden=false;sessionStorage.setItem('adm',T);await load()}catch(e){$('login').hidden=false;say('Token inválido')}}
$('login').onsubmit=e=>{e.preventDefault();T=$('tok').value;enter()};
$('f').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.featured=!!d.featured;d.announce=!!d.announce;
  try{await A('/offers','POST',d);e.target.reset();e.target.ends_in_hours.value=6;e.target.emoji.value='🔥';e.target.announce.checked=true;$('prev').hidden=true;$('upMsg').textContent='';say('Oferta publicada');load()}catch(x){say(x.message)}};
$('cf').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));if(!d.code)delete d.code;try{const r=await A('/codes','POST',d);say('Código criado: '+r.code);e.target.reset();e.target.max_uses.value=1}catch(x){say(x.message)}};
document.addEventListener('click',async e=>{const b=e.target.closest('[data-act]');if(!b)return;const id=b.dataset.id,a=b.dataset.act;
  try{
    if(a==='del'){if(!confirm('Apagar esta oferta e os cliques dela?'))return;await A('/offers/'+id,'DELETE')}
    else if(a==='off'||a==='on')await A('/offers/'+id,'PATCH',{active:a==='on'});
    else if(a==='price'){const p=prompt('Novo preço "por" (R$):');if(!p)return;await A('/offers/'+id,'PATCH',{price_to:p})}
    else if(a==='photo'){photoFor=id;$('file').click();return}
    else if(a==='done')await A('/alerts/'+id+'/notified','POST');
    load()}catch(x){say(x.message)}});

/* foto: reduz no navegador (máx. 900px, JPEG) e envia */
let photoFor=null;
function shrink(file){return new Promise((ok,no)=>{const u=URL.createObjectURL(file),im=new Image();
  im.onload=()=>{const k=Math.min(1,900/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);
    const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(u);
    c.toBlob(b=>b?ok(b):no(new Error('Falha ao preparar a imagem')),'image/jpeg',.86)};
  im.onerror=()=>no(new Error('Não consegui abrir essa imagem'));im.src=u})}
async function upload(file){
  const blob=await shrink(file);
  const r=await fetch('/admin/api/upload',{method:'POST',headers:{'content-type':'image/jpeg','x-admin-token':T},body:blob});
  const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Erro no envio');return d.url}
$('upBtn').onclick=()=>{photoFor=null;$('file').click()};
$('file').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
  const msg=$('upMsg');msg.textContent='Enviando...';
  try{const url=await upload(f);
    if(photoFor){await A('/offers/'+photoFor,'PATCH',{foto_url:url});photoFor=null;msg.textContent='';say('Foto atualizada');load()}
    else{$('fotoUrl').value=url;$('prev').src=url;$('prev').hidden=false;msg.textContent='Foto enviada'}}
  catch(x){msg.textContent='';say(x.message)}};
$('fotoUrl').oninput=e=>{const u=e.target.value.trim();$('prev').hidden=!u;if(u)$('prev').src=u};
if(T)enter();
