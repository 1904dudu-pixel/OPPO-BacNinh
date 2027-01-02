// Robot quet TikTok cho kenh PG — doc trang CONG KHAI cua tung tai khoan bang yt-dlp (mien phi), KHONG xem noi dung video, KHONG ton token AI.
// Chay: node scripts/quet-tiktok.mjs            (can yt-dlp trong PATH: pip install -U yt-dlp)
//       node scripts/quet-tiktok.mjs --gia      (tao so GIA de thu trang, khong goi TikTok)
// Ket qua: data/ket-qua.json (trang index.html doc file nay).
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const chay = promisify(execFile);
const CH = JSON.parse(fs.readFileSync('cau-hinh.json', 'utf8'));
const OUT = 'data/ket-qua.json';
const GIA = process.argv.includes('--gia');
const TAG = boDau(CH.hashtag).replace(/[^a-z0-9]/g, '');
if (!TAG) { console.error('Chua dien "hashtag" trong cau-hinh.json'); process.exit(1); }

function boDau(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase(); }
const ngayVN = ms => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);

// ---- 1. Danh sach tai khoan: TAI_KHOAN_CSV_URL (Google Sheet xuat ban CSV, de trong GitHub Secret) hoac file tai-khoan.csv ----
function docCsv(txt) {
  const dong = txt.replace(/\r/g, '').split('\n').filter(x => x.trim());
  const tach = l => { const o = []; let cur = '', q = false; for (const c of l) { if (c === '"') q = !q; else if (c === ',' && !q) { o.push(cur); cur = ''; } else cur += c; } o.push(cur); return o.map(x => x.trim()); };
  const dau = tach(dong.shift() || '').map(x => boDau(x));
  const iTk = dau.findIndex(x => /tiktok|link|tai ?khoan|kenh/.test(x)), iNhom = dau.findIndex(x => /nhom|team|sale/.test(x));
  if (iTk < 0) throw new Error('File danh sach thieu cot "tiktok"');
  const ds = new Map();
  for (const l of dong) {
    const c = tach(l), raw = c[iTk] || '';
    const h = ((raw.match(/tiktok\.com\/@([^\/?#\s]+)/i) || raw.match(/^@?([\w.]+)$/) || [])[1] || '').toLowerCase();
    if (h) ds.set(h, (iNhom >= 0 ? c[iNhom] : '') || 'Chưa có nhóm');
  }
  return ds;
}
async function layDanhSach() {
  const app = process.env.ROBOT_APP_URL, key = process.env.ROBOT_SYNC_KEY;
  if (app || key) {
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(app || '') || !key) throw new Error('Thieu cau hinh dong bo Creator League');
    const r = await fetch(app, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'robotRoster',key}), redirect:'follow', signal:AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('Khong doc duoc danh sach Creator League: '+r.status);
    const j = await r.json();
    if (j.schema !== 'creator-roster@1' || !Array.isArray(j.channels) || !j.channels.length) throw new Error('Danh sach Creator League khong hop le hoac chua cap quyen');
    const ds = new Map();
    for (const x of j.channels) {
      if (!/^[a-z0-9_.-]{1,24}$/.test(x.handle || '') || !/^(BN|BG|LS|HY)$/.test(x.group || '') || ds.has(x.handle)) throw new Error('Danh sach kenh co dong khong hop le');
      ds.set(x.handle, x.group);
    }
    return ds;
  }
  const direct = process.env.TAI_KHOAN_CSV;
  if (direct && direct.trim()) { const parsed = docCsv(direct); if (!parsed.size) throw new Error('Danh sach kenh rong'); return parsed; }
  const url = process.env.TAI_KHOAN_CSV_URL;
  if (url) { const r = await fetch(url); if (!r.ok) throw new Error('Khong tai duoc TAI_KHOAN_CSV_URL: ' + r.status); return docCsv(await r.text()); }
  if (fs.existsSync('tai-khoan.csv')) return docCsv(fs.readFileSync('tai-khoan.csv', 'utf8'));
  if (GIA) return docCsv(fs.readFileSync('tai-khoan.mau.csv', 'utf8'));
  throw new Error('Chua co danh sach: tao file tai-khoan.csv (cot tiktok,nhom) hoac Secret TAI_KHOAN_CSV_URL');
}

// ---- 2. Doc 1 tai khoan bang yt-dlp ----
let CU = { taiKhoan: {}, video: [], secUid: {} };
try { const previous=JSON.parse(fs.readFileSync(OUT, 'utf8')); if(previous.source==='1904dudu-pixel/OPPO-BacNinh' && previous.synthetic===false) CU={...CU,...previous}; } catch (e) {}
const SEC = { ...(CU.secUid || {}) };
const loiNgan = e => String(e.stderr || e.message || e).trim().split('\n').pop().slice(0, 160);
async function layDs(url) {
  const { stdout } = await chay('yt-dlp', ['--no-warnings', '-J', '--flat-playlist', '--playlist-end', String(CH.soVideoMoiKenh || 30), url], { maxBuffer: 64e6, timeout: 120000 });
  return JSON.parse(stdout).entries || [];
}
async function docKenh(h) {
  // yt-dlp doi khi bao "Unable to extract secondary user ID" khi doc @ten -> doc lai bang tiktokuser:<secUid> lay tu 1 video cu
  if (SEC[h]) { try { return { ds: await layDs('tiktokuser:' + SEC[h]) }; } catch (e) { delete SEC[h]; } }
  let msg;
  try { return { ds: await layDs('https://www.tiktok.com/@' + h) }; }
  catch (e) { msg = loiNgan(e); if (/does not have any videos/i.test(msg)) return { ds: [] }; }
  const cu = (CU.video || []).filter(v => v.h === h).sort((a, b) => (b.d > a.d ? 1 : -1)).slice(0, 3);
  for (const v of cu) {
    try {
      const { stdout } = await chay('yt-dlp', ['--no-warnings', '-J', 'https://www.tiktok.com/@' + h + '/video/' + v.id], { maxBuffer: 64e6, timeout: 120000 });
      const cid = JSON.parse(stdout).channel_id; if (!cid) continue;
      const ds = await layDs('tiktokuser:' + cid); SEC[h] = cid; return { ds };
    } catch (e) { msg = loiNgan(e); }
  }
  return { loi: msg || 'khong doc duoc' };
}
function soGia(h) {   // --gia: so ngau nhien co dinh theo ten tai khoan
  let s = [...h].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7); const r = () => ((s = s * 1103515245 + 12345 >>> 0) % 1000) / 1000;
  return Array.from({ length: 6 + Math.floor(r() * 10) }, (_, i) => { const n = Math.floor(r() ** 3 * 4000) + 20;
    return { id: String(7e18 + Math.floor(r() * 1e15)), timestamp: Math.floor(Date.now() / 1000) - i * 86400 * (1 + Math.floor(r() * 2)), view_count: n, like_count: Math.floor(n * r() * .08), comment_count: Math.floor(r() * 6), repost_count: Math.floor(r() * 4), title: r() > .2 ? 'video #' + CH.hashtag : 'video khong tag' }; });
}


// ---- 2b. Doc so follower cong khai (khong dang nhap, khong luu HTML) ----
function followerCount(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^\d+$/.test(value)) return null;
  const n=Number(value);
  return Number.isSafeInteger(n)&&n>=0?n:null;
}
function parsePublicFollower(html,handle) {
  const norm=x=>String(x||'').trim().replace(/^@/,'').toLowerCase();
  const scripts=String(html||'').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi);
  for(const m of scripts) {
    const id=(m[1].match(/\bid\s*=\s*["']([^"']+)["']/i)||[])[1];
    if(id!=='__UNIVERSAL_DATA_FOR_REHYDRATION__'&&id!=='SIGI_STATE')continue;
    let j;try{j=JSON.parse(m[2]);}catch{continue;}
    if(id==='__UNIVERSAL_DATA_FOR_REHYDRATION__'){
      const detail=j?.__DEFAULT_SCOPE__?.['webapp.user-detail'], info=detail?.userInfo;
      if(!info||(detail.statusCode!==undefined&&Number(detail.statusCode)!==0)||norm(info.user?.uniqueId)!==norm(handle)||info.user?.privateAccount===true)continue;
      // Prefer the exact numeric count; try the other public stats object if the first is malformed.
      const n=followerCount(info.statsV2?.followerCount)??followerCount(info.stats?.followerCount);
      if(n!==null)return n;
    }else{
      const users=j?.UserModule?.users||{}, stats=j?.UserModule?.stats||{};
      for(const [key,user] of Object.entries(users)){
        if(norm(user?.uniqueId)!==norm(handle)||user?.privateAccount===true)continue;
        const s=stats[key]??stats[user.id]??stats[user.uniqueId];
        const n=followerCount(s?.followerCount);
        if(n!==null)return n;
      }
    }
  }
  return null;
}
function followerState(previous,now) {
  const n=followerCount(previous?.followers), at=previous?.followersObservedAt;
  if(n===null||typeof at!=='string'||!Number.isFinite(Date.parse(at))||Date.parse(at)>Date.parse(now))return {followers:null,followersObservedAt:null,followersCheckedAt:null,followersStatus:'unavailable',followersError:''};
  return {followers:n,followersObservedAt:at,followersCheckedAt:previous.followersCheckedAt||null,followersStatus:'cached',followersError:''};
}
function followerSummary(accounts,startedAt,now) {
  const groups={},total={channels:0,known:0,updated:0,fresh24h:0,unknown:0,knownTotal:0,fresh24hTotal:0,updatedTotal:0};
  const add=(a,r)=>{
    a.channels++;
    const n=followerCount(r.followers);
    if(n===null){a.unknown++;return;}
    a.known++;a.knownTotal+=n;
    const t=Date.parse(r.followersObservedAt);
    if(Number.isFinite(t)&&t<=Date.parse(now)&&Date.parse(now)-t<=86400000){a.fresh24h++;a.fresh24hTotal+=n;}
    if(r.followersStatus==='updated'&&t>=Date.parse(startedAt)){a.updated++;a.updatedTotal+=n;}
  };
  for(const r of Object.values(accounts)){
    const group=String(r.nhom||'Chưa có nhóm');
    if(!Object.hasOwn(groups,group))Object.defineProperty(groups,group,{value:{channels:0,known:0,updated:0,fresh24h:0,unknown:0,knownTotal:0,fresh24hTotal:0,updatedTotal:0},enumerable:true});
    add(total,r);add(groups[group],r);
  }
  for(const a of [total,...Object.values(groups)]){
    a.totalFollowers=a.known===a.channels&&a.channels>0?a.knownTotal:null;
    a.freshTotalFollowers=a.fresh24h===a.channels&&a.channels>0?a.fresh24hTotal:null;
  }
  return {asOf:now,...total,groups};
}
let followerStop = false;
async function docFollower(h) {
  if(!/^[a-z0-9_.-]{1,24}$/.test(h))return {error:'invalid handle'};
  if(followerStop)return {error:'profile access limited in this run'};
  try{
    const r=await fetch('https://www.tiktok.com/@'+encodeURIComponent(h),{
      headers:{Accept:'text/html,application/xhtml+xml','Accept-Language':'en-US,en;q=0.9'},
      redirect:'follow',signal:AbortSignal.timeout(15000)
    });
    if(r.status===403||r.status===429){followerStop=true;return {error:'HTTP '+r.status};}
    if(!r.ok)return {error:'HTTP '+r.status};
    if(!['www.tiktok.com','tiktok.com'].includes(new URL(r.url).hostname))return {error:'unexpected profile redirect'};
    const n=parsePublicFollower(await r.text(),h);
    return n===null?{error:'public follower count unavailable'}:{followers:n};
  }catch{return {error:'profile request failed or timed out'};}
}
async function refreshFollower(h,row) {
  if(GIA)return;
  const now=new Date().toISOString();
  // Tai khoan da doc trong 20 gio: dung so lieu da co, khong tang luu luong khong can thiet.
  if(row.followers!==null&&Date.parse(now)-Date.parse(row.followersObservedAt)<20*3600e3)return;
  const r=await docFollower(h);
  row.followersCheckedAt=new Date().toISOString();
  if(followerCount(r.followers)!==null){
    row.followers=r.followers;
    row.followersObservedAt=row.followersCheckedAt;
    row.followersStatus='updated';
    row.followersError='';
  }else{
    row.followersStatus=row.followers===null?'unavailable':'stale';
    row.followersError=r.error||'unavailable';
  }
}

// January: only public tag matches, never captions or internal targets.
// Keep a separate daily time series per clip, using the last observed VN sample.
function janStats(e, previous, observedAt, h) {
  const d = ngayVN(e.timestamp * 1000), today = ngayVN(Date.parse(observedAt));
  if (GIA || d < '2027-01-01' || d > '2027-01-31' || today > '2027-01-31' || d > today) return {};
  const old = previous?.h === h && !previous.synthetic ? previous.jan : null;
  const text = String(e.description || e.title || '').normalize('NFC').trim();
  const tags = text ? [...new Set(Array.from(text.matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu), m => m[1].toLowerCase())
    .filter(t => ['vnopporeno17','thietkemeo3d','reno17fisheye','vnoppocoloros17','vnoppoa7series'].includes(t)))] : null;
  const urls = [e.webpage_url, e.url, e.original_url].map(x => String(x || '').split(/[?#]/)[0]);
  const kind = urls.some(x => x.endsWith('/photo/' + e.id)) || e.images?.length ? 'photo'
    : urls.some(x => x.endsWith('/video/' + e.id)) ? 'video' : null;
  const seconds = Number(e.duration) > 0 && Number.isFinite(Number(e.duration)) ? Number(e.duration) : null;
  const views = followerCount(e.view_count);
  const days = { ...(old?.days || {}) };
  if (views !== null) days[today.slice(8)] = views;
  return {jan: {tags,kind,seconds,views,days}};
}

// ---- 3. Chay ----
// Các kênh bổ sung chỉ phục vụ quét, không ghi đè kênh đã đăng ký.
function themKenhBoSung(ds, nhomKenh) {
  for (const [nhom, kenh] of Object.entries(nhomKenh || {})) {
    if (!/^(BN|BG|LS|HY)$/.test(nhom) || !Array.isArray(kenh)) throw new Error('Nhom kenh bo sung khong hop le');
    for (const h of kenh) {
      if (typeof h !== 'string' || !/^[a-z0-9_.]{1,24}$/.test(h)) throw new Error('Ten kenh bo sung khong hop le');
      if (!ds.has(h)) ds.set(h, nhom);
      else if (ds.get(h) !== nhom) console.warn('Khac nhom, giu nhom da dang ky:', h);
    }
  }
  return ds;
}
const ds = themKenhBoSung(await layDanhSach(), CH.kenhBoSung);
const tatCa = [...ds.keys()];
const tkCu = CU.taiKhoan || {};
// moi luot toi da toiDaMoiLuot tai khoan, uu tien tai khoan lau chua quet nhat -> nhieu tai khoan thi tu xoay vong
const hangDoi = tatCa.sort((a, b) => ((tkCu[a] || {}).quet || '') < ((tkCu[b] || {}).quet || '') ? -1 : 1).slice(0, CH.toiDaMoiLuot || 300);
console.log('Khu vuc', CH.khuVuc, '| #' + CH.hashtag, '|', tatCa.length, 'tai khoan, luot nay quet', hangDoi.length);
const video = new Map((CU.video || []).map(v => [v.id, v]));
const taiKhoan = {};
const followerRunStartedAt = new Date().toISOString();
tatCa.forEach(h => taiKhoan[h] = { nhom: ds.get(h), quet: (tkCu[h] || {}).quet || '', ok: (tkCu[h] || {}).ok || 0, loi: (tkCu[h] || {}).loi || '', ...followerState(GIA?null:tkCu[h],followerRunStartedAt) });
let ok = 0, i = 0;
await Promise.all(Array.from({ length: CH.soLuongSongSong || 3 }, async () => {
  while (i < hangDoi.length) {
    const h = hangDoi[i++];
    const r = GIA ? { ds: soGia(h) } : await docKenh(h);
    taiKhoan[h].quet = new Date().toISOString();
    // Follower la du lieu doc lap; ke ca kenh khong co video cung thu doc profile.
    await refreshFollower(h,taiKhoan[h]);
    if (r.loi) { taiKhoan[h].ok = 0; taiKhoan[h].loi = r.loi; console.log('  loi', h, r.loi); continue; }
    ok++; taiKhoan[h].ok = 1; taiKhoan[h].loi = '';
    for (const e of r.ds) {
      if (!e.id || !e.timestamp) continue;
      // Exact hashtag check below.
      // Creator League: timestamp and completeness for each real observation.
      const observedAt = new Date().toISOString();
      const complete = !GIA && [e.view_count,e.like_count,e.comment_count,e.repost_count].every(x => x !== null && x !== undefined && x !== '' && Number.isSafeInteger(Number(x)) && Number(x) >= 0);
      const exactTag = /(^|[^\p{L}\p{N}_])#OPPOBacNinh(?![\p{L}\p{N}_])/iu.test([e.title,e.description].filter(Boolean).join(' '));
      const vor17 = /(^|[^\p{L}\p{N}_])#VOR17(?![\p{L}\p{N}_])/iu.test([e.title,e.description].filter(Boolean).join(' '));
      video.set(String(e.id), { id: String(e.id), h, d: ngayVN(e.timestamp * 1000), n: +e.view_count || 0, l: +e.like_count || 0, c: +e.comment_count || 0, s: +e.repost_count || 0, t: exactTag ? 1 : 0, observedAt, postedAt: new Date(e.timestamp * 1000).toISOString(), metricsComplete: complete, exactTag, vor17, ...janStats(e, video.get(String(e.id)), observedAt, h), synthetic: GIA });
    }
    if (!GIA) await new Promise(z => setTimeout(z, 800));   // gian nhip de TikTok it chan
  }
}));
if (!GIA && hangDoi.length && ok === 0) { console.error('Khong doc duoc tai khoan nao (co the TikTok dang chan) -> giu nguyen so cu'); process.exit(1); }
if (ok < hangDoi.length * 0.5) console.log('::warning::Chi doc duoc ' + ok + '/' + hangDoi.length + ' tai khoan');
const moc = ngayVN(Date.now() - (CH.giuSoNgay || 62) * 86400e3);
const conLai = [...video.values()].filter(v => v.d >= moc && taiKhoan[v.h]).sort((a, b) => (a.d < b.d ? 1 : -1));
const kq = { source: '1904dudu-pixel/OPPO-BacNinh', synthetic:GIA, mau: 'kenh-pg@1', khuVuc: CH.khuVuc, hashtag: CH.hashtag, capNhat: new Date().toISOString(), docDuoc: ok, luotNay: hangDoi.length, taiKhoan, video: conLai, secUid: SEC, followerSummary: followerSummary(taiKhoan,followerRunStartedAt,new Date().toISOString()) };
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(kq));
console.log('Follower: moi '+kq.followerSummary.updated+'/'+kq.followerSummary.channels+'; co so lieu '+kq.followerSummary.known+'/'+kq.followerSummary.channels+'; tong da biet '+kq.followerSummary.knownTotal);
console.log('Xong: doc duoc', ok + '/' + hangDoi.length, 'tai khoan ·', conLai.length, 'video trong', CH.giuSoNgay || 62, 'ngay');
