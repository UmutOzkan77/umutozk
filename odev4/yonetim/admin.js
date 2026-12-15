const api='https://ybst-odev4.mehmetumut2005.workers.dev/admin';
const id=(key)=>document.getElementById(key);
const form=id('login'), list=id('entries'), status=id('status'), more=id('more'), logout=id('logout');
const date=new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
let token='', before=null, busy=false;
const urls=new Set();
const request=(path)=>fetch(api+path,{cache:'no-store',headers:{Authorization:'Bearer '+token}});
function clear() { for(const url of urls) URL.revokeObjectURL(url); urls.clear(); list.replaceChildren(); }
function render(post) {
  const card=document.createElement('article'); card.className='card';
  const h=document.createElement('h2'); h.textContent=post.student;
  const t=document.createElement('p'); t.textContent=date.format(new Date(post.date))+' · '+(post.shared?'Akışta paylaşıldı':'Özel teslim')+' · '+post.count+' görsel';
  const p=document.createElement('p'); p.textContent=post.description;
  const code=document.createElement('small'); code.textContent='Kayıt kodu: '+post.id;
  const photos=document.createElement('div'); photos.className='photos';
  const button=document.createElement('button'); button.type='button'; button.className='button secondary'; button.textContent='Ekran görüntülerini göster';
  button.onclick=async()=>{
    button.disabled=true; button.textContent='Görseller yükleniyor…';
    const oldToken=token;
    try {
      const files=await Promise.all(Array.from({length:post.count},async(_,index)=>{
        const r=await request('/image/'+post.id+'/'+index); if(!r.ok) throw Error(); return r.blob();
      }));
      if(token!==oldToken||!photos.isConnected) return;
      files.forEach((file,i)=>{
        const url=URL.createObjectURL(file); urls.add(url);
        const a=document.createElement('a'); a.href=url; a.target='_blank'; a.rel='noopener noreferrer';
        const img=document.createElement('img'); img.alt='Ekran görüntüsü '+(i+1); img.src=url;
        a.append(img); photos.append(a);
      });
      button.remove();
    } catch { button.textContent='Görselleri tekrar yükle'; button.disabled=false; }
  };
  const toolbar=document.createElement('div'); toolbar.className='toolbar'; toolbar.append(button);
  card.append(h,t,p,code,toolbar,photos); return card;
}
async function load(reset) {
  if(busy) return; busy=true; more.disabled=true; logout.disabled=true;
  const submit=form.querySelector('button'); submit.disabled=true;
  try {
    const result=await request('/feed'+(!reset&&before?'?before='+before:''));
    const data=await result.json();
    if(!result.ok) throw Error(data.error||'Teslimler açılamadı.');
    form.hidden=true; form.reset(); logout.hidden=false;
    if(reset) clear();
    list.append(...data.posts.map(render)); before=data.before; more.hidden=!before;
    status.textContent=list.children.length?'':'Henüz teslim yok.';
  } catch(error) { status.textContent=error.message==='Failed to fetch'?'Teslim servisine ulaşılamadı.':error.message; if(!form.hidden) token=''; }
  finally { busy=false; more.disabled=false; logout.disabled=false; submit.disabled=false; }
}
form.onsubmit=(e)=>{e.preventDefault(); if(busy) return; token=form.elements.token.value.trim(); load(true);};
more.onclick=()=>load(false);
logout.onclick=()=>{token='';before=null;clear();form.reset();form.hidden=false;more.hidden=logout.hidden=true;status.textContent='';form.elements.token.focus();};
