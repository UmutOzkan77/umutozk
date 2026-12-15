import { DEADLINE_ISO, DEADLINE_MS, isClosed, remaining } from './deadline.mjs?v=1';
const id = (key) => document.getElementById(key);
const api = 'https://ybst-odev4.mehmetumut2005.workers.dev';
const profile = id('profile-form'), composer = id('composer'), preview = id('preview');
const gallery = id('shot-gallery'), shot = id('shot'), list = id('feed-list'), more = id('feed-more');
const MAX = 10, MAX_BYTES = 160 * 1024;
const person = /^[\p{L}\p{M}][\p{L}\p{M} .’'-]*$/u;
const date = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
let student = '', items = [], preparing = false, sending = false, key = null, before = null, loading = false;
let serverTime = null, syncedAt = 0;
const now = () => serverTime === null ? Date.now() : serverTime + (performance.now() - syncedAt);
const deadlineDate = id('deadline-date');
deadlineDate.dateTime = DEADLINE_ISO;
deadlineDate.textContent = new Intl.DateTimeFormat('tr-TR', {
  day:'numeric',month:'long',weekday:'long',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/Istanbul'
}).format(DEADLINE_MS);
function updateDeadline() {
  const current = now(), closed = isClosed(current);
  const { days, hours, minutes } = remaining(current);
  id('deadline-days').textContent = days; id('deadline-hours').textContent = hours; id('deadline-minutes').textContent = minutes;
  id('deadline-timer').hidden = closed;
  id('deadline-title').textContent = closed ? 'Teslimler kapandı' : 'Son teslim tarihine kalan';
  id('deadline-closed').hidden = !closed;
  id('welcome').hidden = closed || !!student || !id('delivery-status').hidden;
  composer.hidden = closed || !student || !id('delivery-status').hidden;
  if (closed && !sending && preview.open) preview.close();
  id('publish').disabled = closed || sending;
  return closed;
}
async function syncClock() {
  try {
    const start = performance.now();
    const response = await fetch(api+'/deadline',{cache:'no-store'});
    if (!response.ok) return;
    const { serverNow } = await response.json();
    if (!Number.isFinite(serverNow)) return;
    syncedAt = performance.now();
    serverTime = serverNow + (syncedAt - start) / 2;
    updateDeadline();
  } catch { /* The Worker still enforces the cutoff if the clock request fails. */ }
}
updateDeadline();
syncClock();
setInterval(updateDeadline, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { updateDeadline(); syncClock(); } });
function message(key, text = '') { const el = id(key); el.textContent = text; el.hidden = !text; }
function initials(name) { return name.split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toLocaleUpperCase('tr'); }
function setStudent(value) {
  student = value;
  id('header-profile').hidden = !value; updateDeadline();
  id('header-name').textContent = id('compose-name').textContent = value;
  id('header-avatar').textContent = id('compose-avatar').textContent = initials(value);
}
profile.addEventListener('submit', (event) => {
  event.preventDefault(); if (updateDeadline()) return;
  const parts = ['first','last'].map((name) => profile.elements[name].value.normalize('NFKC').trim().replace(/\s+/g,' '));
  if (parts.some((part) => !person.test(part)) || parts.join(' ').length > 100) return message('profile-error','Adını ve soyadını kontrol et.');
  message('profile-error'); setStudent(parts.join(' ')); id('choose').focus();
});
id('change-name').onclick = () => { setStudent(''); profile.elements.first.focus(); };
id('choose').onclick = () => shot.click();
const kb = (n) => Math.ceil(n / 1024).toLocaleString('tr-TR');
function tile(src, index, remove = null, lazy = false) {
  const cell = document.createElement('div'); cell.className = 'thumbnail';
  const button = document.createElement('button'); button.type = 'button'; button.className = 'image-button';
  const img = document.createElement('img'); img.alt = `Ekran görüntüsü ${index + 1}`; img.src = src; img.decoding = 'async';
  if (lazy) img.loading = 'lazy';
  button.setAttribute('aria-label', img.alt + ' büyüt'); button.append(img); cell.append(button);
  button.onclick = () => {
    const image = id('large-image'); image.src = src; image.alt = img.alt; id('image-dialog').showModal();
  };
  if (remove) {
    const del = document.createElement('button'); del.type = 'button'; del.className = 'icon-button remove'; del.textContent = '×';
    del.setAttribute('aria-label', img.alt + ' kaldır'); del.onclick = remove; cell.append(del);
  }
  return cell;
}
function showItems() {
  gallery.replaceChildren(...items.map((item, i) => tile(item.url, i, () => {
    if (preparing) return;
    URL.revokeObjectURL(item.url); items.splice(i, 1); showItems(); id('choose').focus();
  })));
  gallery.hidden = !items.length;
  message('shot-meta', items.length ? `${items.length}/10 görsel · ${kb(items.reduce((n,x) => n+x.original,0))} KB → ${kb(items.reduce((n,x) => n+x.blob.size,0))} KB` : '');
}
async function compress(file) {
  if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !['image/jpeg','image/png','image/webp'].includes(file.type)) throw Error('JPG, PNG veya WebP seç.');
  if (file.size > 32 * 1024 * 1024) throw Error('Dosya 32 MB’dan büyük.');
  const source = URL.createObjectURL(file), img = new Image();
  try {
    img.src = source; await img.decode();
    if (!img.naturalWidth || img.naturalWidth * img.naturalHeight > 36_000_000) throw Error('Ekran görüntüsü çok büyük.');
    const c = document.createElement('canvas');
    for (let size of [1600, 1440, 1280, 1080, 900, 760, 640]) {
      const ratio = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
      c.width = Math.max(1, Math.round(img.naturalWidth * ratio)); c.height = Math.max(1, Math.round(img.naturalHeight * ratio));
      const ctx = c.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [.88,.78,.68]) {
        let blob = await new Promise((resolve) => c.toBlob(resolve, 'image/webp', q));
        if (blob?.type !== 'image/webp') blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', q));
        if (blob && blob.size <= MAX_BYTES) return blob;
      }
    }
    throw Error('Görsel sınırın altına indirilemedi.');
  } finally { URL.revokeObjectURL(source); }
}
shot.onchange = async () => {
  const files = [...shot.files]; shot.value = '';
  if (preparing || !files.length) return;
  preparing = true; id('choose').disabled = composer.querySelector('[type=submit]').disabled = true;
  const remaining = MAX-items.length, errors = files.length > remaining ? ['En fazla 10 görsel eklenebilir.'] : [];
  message('compose-error');
  try {
    const queue = files.slice(0, remaining);
    for (let i=0; i<queue.length; i++) {
      message('shot-meta', `Görseller hazırlanıyor… ${i+1}/${queue.length}`);
      try {
        const blob = await compress(queue[i]);
        items.push({ blob, original: queue[i].size, url: URL.createObjectURL(blob) });
      } catch (error) { errors.push(`${i+1}. görsel: ${error.name === 'EncodingError' ? 'Dosya okunamadı.' : error.message}`); }
    }
  } finally {
    preparing = false; id('choose').disabled = composer.querySelector('[type=submit]').disabled = false;
    showItems(); message('compose-error',errors.join(' '));
  }
};
function card(title, description, images, time = '') {
  const post = document.createElement('article'); post.className = 'post card';
  const header = document.createElement('header'); header.className = 'feed-post-head';
  const avatar = document.createElement('span'); avatar.className = 'avatar'; avatar.textContent = initials(title); avatar.setAttribute('aria-hidden','true');
  const meta = document.createElement('div'), heading = document.createElement('h3'); heading.textContent = title; meta.append(heading);
  if (time) { const t = document.createElement('time'); t.dateTime = time; t.textContent = date.format(new Date(time)); meta.append(t); }
  header.append(avatar,meta);
  const copy = document.createElement('p'); copy.className = 'app-description'; copy.textContent = description;
  const thumbs = document.createElement('div'); thumbs.className = 'shot-grid'; thumbs.append(...images.map((url,i) => tile(url,i,null,!!time)));
  post.append(header,copy,thumbs); return post;
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelectorAll('[data-close]').forEach((button) => button.onclick = () => { if (!sending || dialog !== preview) dialog.close(); });
  dialog.addEventListener('cancel',(e) => { if (sending && dialog === preview) e.preventDefault(); });
}
let draft;
composer.onsubmit = (event) => {
  event.preventDefault(); if (preparing || sending || updateDeadline()) return; message('compose-error');
  const description = composer.elements.description.value.trim();
  if (!items.length) return message('compose-error','En az bir ekran görüntüsü ekle. Hedef 8–10 görsel.');
  if (!description) return message('compose-error','Kendi cümlelerinle kısa bir açıklama yaz.');
  draft = { student, description }; if (!key) key = crypto.randomUUID();
  id('preview-content').replaceChildren(card(student,description,items.map(({url}) => url)));
  message('publish-error'); preview.showModal();
};
async function feed(reset) {
  if (loading) return; loading = true; more.disabled = true;
  try {
    const response = await fetch(api+'/feed'+(!reset&&before?'?before='+before:''),{cache:'no-store'});
    if (!response.ok) throw Error();
    const data = await response.json();
    const cards = data.posts.map((post) => card(post.student,post.description,
      Array.from({length:post.count},(_,i) => `${api}/image/${post.id}/${i}`),post.date));
    if (reset) list.replaceChildren();
    list.append(...cards); before=data.before; more.hidden=!before; more.textContent='Daha fazla göster';
    message('feed-status',list.children.length?'':'Henüz akışta gönderi yok.');
  } catch { message('feed-status','Akış yüklenemedi. Tekrar deneyebilirsin.'); more.hidden=false; more.textContent='Tekrar dene'; }
  finally { loading=false; more.disabled=false; }
}
more.onclick = () => feed(!before); feed(true);
async function deliver() {
  if (sending || !draft || updateDeadline()) return;
  sending=true; message('publish-error');
  id('publish').disabled=true;
  try {
    const data=new FormData();
    data.set('student',draft.student); data.set('description',draft.description); data.set('key',key); data.set('share','true');
    items.forEach(({blob},i) => data.append('shot',blob,`ekran-${i+1}.${blob.type==='image/webp'?'webp':'jpg'}`));
    const response=await fetch(api+'/submit',{method:'POST',body:data});
    const result=await response.json();
    if (response.status === 410) { serverTime=Number.isFinite(result.serverNow)?result.serverNow:DEADLINE_MS; syncedAt=performance.now(); }
    if (!response.ok || !result.receipt) throw Error(result.error || 'Teslim kaydedilemedi. Tekrar dene.');
    preview.close(); composer.hidden=true; items.forEach(({url}) => URL.revokeObjectURL(url)); items=[]; showItems();
    const status=id('delivery-status'), h=document.createElement('h3'), p=document.createElement('p');
    h.textContent=result.shared?'Ödevin teslim alındı ve akışta paylaşıldı.':'Ödevin teslim alındı.';
    p.textContent='Kayıt kodu: '+result.receipt;
    status.replaceChildren(h,p); status.hidden=false; status.tabIndex=-1; status.setAttribute('role','status'); status.focus();
    if(result.shared){ const a=document.createElement('a'); a.className='text-button'; a.textContent='Akışa git ↓'; a.href='#akis'; status.append(a); await feed(true); }
  } catch (error) { message('publish-error',error instanceof TypeError || error instanceof SyntaxError ? 'Teslim servisine ulaşılamadı. Görsellerin silinmedi. Tekrar dene.' : error.message); }
  finally { sending=false; updateDeadline(); }
}
id('publish').onclick=deliver;
