import { DEADLINE_ISO, isClosed } from '../odev4/deadline.mjs';
const SIZE = 160 * 1024, TOTAL = 10 * SIZE + 16 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PERSON = /^[\p{L}\p{M}][\p{L}\p{M} .’'-]{0,99}$/u;
function headers(origin) {
  const h = new Headers({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Vary':'Origin'});
  if (origin) h.set('Access-Control-Allow-Origin',origin);
  return h;
}
function json(data,h,status=200) { return Response.json(data,{status,headers:h}); }
function prefix(bytes, offset, ...need) { return need.every((n,i) => bytes[offset+i]===n); }
function detected(b) {
  if (b.length>=16 && prefix(b,0,82,73,70,70) && prefix(b,8,87,69,66,80) &&
      prefix(b,12,86,80,56) && [32,76,88].includes(b[15]) && new DataView(b.buffer).getUint32(4,true)+8===b.length) return 'image/webp';
  if (b.length>=12 && prefix(b,0,255,216,255) && prefix(b,b.length-2,255,217)) return 'image/jpeg';
  return null;
}
async function readForm(request) {
  if (!/^multipart\/form-data\s*;/i.test(request.headers.get('Content-Type')??'') || !request.body) return null;
  if (Number(request.headers.get('Content-Length')) > TOTAL) return false;
  const reader=request.body.getReader(); let size=0; const chunks=[];
  while (true) {
    const {done,value}=await reader.read(); if (done) break;
    size+=value.byteLength;
    if (size>TOTAL) { await reader.cancel(); return false; }
    chunks.push(value);
  }
  try { return await new Response(new Blob(chunks),{headers:{'Content-Type':request.headers.get('Content-Type')}}).formData(); }
  catch { return null; }
}
async function allowAdmin(request,env) {
  const submitted=request.headers.get('Authorization')||'';
  if(!env.ADMIN_TOKEN || submitted.length>200) return false;
  const enc=new TextEncoder();
  const [a,b]=await Promise.all([submitted,'Bearer '+env.ADMIN_TOKEN].map(async (value)=>new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(value)))));
  let difference=0; for(let i=0;i<a.length;i++) difference|=a[i]^b[i]; return difference===0;
}
async function limited(env,scope,request) {
  const minute=Math.floor(Date.now()/60_000), day=Math.floor(minute/1440);
  const ip=request.headers.get('CF-Connecting-IP')||'unknown';
  const bytes=new TextEncoder().encode((env.ADMIN_TOKEN||'local')+'|'+day+'|'+ip);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),(n)=>n.toString(16).padStart(2,'0')).join('');
  const count=await env.DB.prepare('INSERT INTO rate_windows (scope,minute,client_key,hits) VALUES (?,?,?,1) ON CONFLICT(scope,minute,client_key) DO UPDATE SET hits=MIN(hits+1,10000) RETURNING hits')
    .bind(scope,minute,hash).first('hits');
  if (Math.random()<.05) await env.DB.prepare('DELETE FROM rate_windows WHERE minute<?').bind(minute-60).run();
  return count>(scope==='submit'?45:8);
}
function deadlineError(h) {
  return json({error:'Teslim süresi doldu. Yeni ödev gönderilemez.', serverNow:Date.now()},h,410);
}
async function submit(request,env,h) {
  if(isClosed()) return deadlineError(h);
  if(await limited(env,'submit',request)) return json({error:'Çok fazla deneme yapıldı. Bir dakika sonra yeniden dene.'},h,429);
  const data=await readForm(request);
  if(isClosed()) return deadlineError(h);
  if(data===false) return json({error:'Teslim dosyaları boyut sınırını aşıyor.'},h,413);
  if(!data) return json({error:'Teslim okunamadı.'},h,400);
  const value=(key)=>typeof data.get(key)==='string'?data.get(key):'';
  const student=value('student').normalize('NFKC').trim().replace(/\s+/g,' ');
  const description=value('description').trim(), key=value('key'), sharing=value('share');
  if(sharing!=='true') return json({error:'Bu ödevde yeni teslimler herkese açık. Sayfayı yenileyip tekrar dene.'},h,400);
  const shots=data.getAll('shot');
  if(!PERSON.test(student)||!student.includes(' ')||!description||description.length>600||!UUID.test(key)||
      shots.length<1||shots.length>10) return json({error:'Adını, açıklamayı ve ekran görüntülerini kontrol et.'},h,400);
  const shared=1;
  const existing=await env.DB.prepare('SELECT id,shared FROM submissions WHERE request_key=?').bind(key).first();
  if(existing) return json({receipt:existing.id,shared:!!existing.shared},h);
  const id=crypto.randomUUID(), date=new Date().toISOString();
  const rows=[env.DB.prepare('INSERT INTO submissions (id,request_key,student,description,shot_count,shared,created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(id,key,student,description,shots.length,shared,date)];
  for(const [i,file] of shots.entries()) {
    if(typeof file==='string'||file.size>SIZE) return json({error:`${i+1}. görsel boyut sınırını aşıyor.`},h,413);
    const b=new Uint8Array(await file.arrayBuffer()), mime=detected(b);
    if(!mime||file.type!==mime) return json({error:`${i+1}. görsel okunamadı. Yeniden seç.`},h,400);
    const string=b.toBase64 ? b.toBase64() : btoa(Array.from(b,(n)=>String.fromCharCode(n)).join(''));
    rows.push(env.DB.prepare('INSERT INTO screenshots VALUES (?,?,?,?)').bind(id,i,mime,string));
  }
  if(isClosed()) return deadlineError(h);
  try { await env.DB.batch(rows); }
  catch (error) {
    const replay=await env.DB.prepare('SELECT id,shared FROM submissions WHERE request_key=?').bind(key).first();
    if(replay) return json({receipt:replay.id,shared:!!replay.shared},h);
    throw error;
  }
  return json({receipt:id,shared:!!shared},h,201);
}
export default {
  async fetch(request, env) {
    const url=new URL(request.url), path=url.pathname;
    const supplied=request.headers.get('Origin');
    const allowed=['https://umutozk.com','https://www.umutozk.com',env.TEST_ORIGIN].filter(Boolean);
    const origin=allowed.includes(supplied)?supplied:null;
    const h=headers(origin);
    if(request.method==='OPTIONS') {
      if(!origin) return json({error:'İzin yok.'},h,403);
      h.set('Access-Control-Allow-Methods','GET, POST, OPTIONS');
      h.set('Access-Control-Allow-Headers','Authorization, Content-Type');
      h.set('Access-Control-Max-Age','600');
      return new Response(null,{status:204,headers:h});
    }
    try {
      if(path==='/submit'&&request.method==='POST') return origin?await submit(request,env,h):json({error:'İzin yok.'},h,403);
      if(request.method!=='GET') return json({error:'Bulunamadı.'},h,404);
      if(path==='/deadline') return json({deadline:DEADLINE_ISO,serverNow:Date.now(),closed:isClosed()},h);
      const admin=path.startsWith('/admin/');
      if(admin && !(await allowAdmin(request,env))) {
        if(await limited(env,'admin',request)) return json({error:'Bir dakika sonra tekrar dene.'},h,429);
        return json({error:'Yönetim kodu geçersiz.'},h,401);
      }
      if(path==='/feed'||path==='/admin/feed') {
        const cursor=url.searchParams.get('before')||'0';
        if(!/^\d{1,15}$/.test(cursor)) return json({error:'Geçersiz sayfa.'},h,400);
        const limit=admin?20:5, before=Number(cursor)||Number.MAX_SAFE_INTEGER;
        const scope=admin?'':'AND shared=1';
        const {results}=await env.DB.prepare(`SELECT seq,id,student,description,shot_count AS count,created_at AS date,shared FROM submissions WHERE seq<? ${scope} ORDER BY seq DESC LIMIT ?`).bind(before,limit+1).all();
        const page=results.slice(0,limit);
        return json({posts:page.map(({seq,shared,...post})=>admin?{...post,shared:!!shared}:post),before:results.length>limit?page.at(-1).seq:null},h);
      }
      const image=path.match(/^\/(?:admin\/)?image\/([0-9a-f-]{36})\/(\d)$/);
      if(image&&UUID.test(image[1])) {
        const scope=admin?'':'AND s.shared=1';
        const result=await env.DB.prepare(`SELECT p.mime,p.data FROM screenshots p JOIN submissions s ON s.id=p.submission_id WHERE p.submission_id=? AND p.position=? ${scope}`).bind(image[1],Number(image[2])).first();
        if(result) {
          const b=Uint8Array.fromBase64?Uint8Array.fromBase64(result.data):Uint8Array.from(atob(result.data),(c)=>c.charCodeAt(0));
          h.set('Content-Type',result.mime); h.set('Content-Security-Policy',"default-src 'none'; sandbox");
          if(!admin) h.set('Cache-Control','public, max-age=300');
          return new Response(b,{headers:h});
        }
      }
      return json({error:'Bulunamadı.'},h,404);
    } catch {
      return json({error:'Teslim servisi şu an yanıt vermiyor. Biraz sonra tekrar dene.'},h,503);
    }
  }
};
