/* 夜更かしビデオ（3D店舗）本体：three.js による店舗描画・FANZA Webサービス（server.py 経由）連携・UI
   ・パッケージ画像は切り抜き・フィルタ・文字の重ね描きをしない（枠の中に縦横比を保って全体を表示）
   ・作品の説明文やレビューは扱わない。表示するのはAPIの事実データだけ */
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

/* =====================================================================
   1. DATA
   ===================================================================== */
// 棚のキー（k）は店内レイアウト用の内部名（旧版の名前のまま）。表示名は n、振り分けは classify() で決まる
const AISLES = [
  {k:'new',n:'新作',e:'NEW RELEASE',s:'新作',c:'#ff6b6b'},
  {k:'anime_s',n:'単体作品',e:'SINGLE',s:'単体',c:'#ffab5e'},
  {k:'anime_m',n:'VR作品',e:'VR',s:'VR',c:'#ff8fa3'},
  {k:'jp',n:'ドラマ',e:'DRAMA',s:'ドラマ',c:'#ffd84d'},
  {k:'action',n:'企画作品',e:'VARIETY',s:'企画',c:'#6ee08a'},
  {k:'sf',n:'ベスト・総集編',e:'BEST & OMNIBUS',s:'ベスト',c:'#5db4ff'},
  {k:'horror',n:'シリーズ作品',e:'SERIES',s:'シリーズ',c:'#b79bff'},
  {k:'drama',n:'4K・高画質',e:'4K / HIGH QUALITY',s:'4K',c:'#ff8fbd'},
  {k:'romance',n:'共演作品',e:'CO-STARRING',s:'共演',c:'#ffa8e2'},
  {k:'comedy',n:'旧作',e:'CATALOG',s:'旧作',c:'#46e0b8'},
  {k:'family',n:'準新作',e:'RECENT',s:'準新',c:'#9be15d'},
  {k:'classic',n:'その他',e:'OTHERS',s:'他',c:'#d9b38c'},
];
const AISLE = Object.fromEntries(AISLES.map(a=>[a.k,a]));
AISLE.trend = {k:'trend',n:'話題作',e:'TRENDING',s:'話題',c:'#ff8787'};
const ART_STYLE = {new:'action',romance:'drama',family:'comedy',classic:'jp',trend:'jp'};
// 実在の作品名は持たない（API未接続時は架空の「見本ケース」を並べる）
const STAFF_POPS = {};

/* =====================================================================
   2. UTIL / STATE
   ===================================================================== */
const $ = id=>document.getElementById(id);
const esc = s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isTouch = matchMedia('(pointer:coarse)').matches;
function hashStr(s){let h=2166136261;for(const c of String(s)){h^=c.codePointAt(0);h=Math.imul(h,16777619);}return h>>>0;}
function rng(seed){let a=seed>>>0;return()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
const hsl=(h,s,l,a=1)=>`hsla(${((h%360)+360)%360},${s}%,${l}%,${a})`;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const easeOut=t=>1-Math.pow(1-t,3);
const easeInOut=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;

// 店内で書いたPOPなどはこのページを開いている間だけ保持する（ブラウザのストレージには保存しない）
const store=(()=>{const mem={};return{
  get(k,d){return k in mem?mem[k]:d;},
  set(k,v){mem[k]=v;}
};})();
const S = {
  phase:'loading', // ページを開いたら、すぐ開店前の画面（入口の紙カードは廃止）
  mode:store.get('rva_mode',(window.APP_CONFIG&&window.APP_CONFIG.DEFAULT_MODE)||'auto'),
  items:[], faces:[], catalog:[], source:'offline', loadPromise:null, modal:false, query:'', page:0, apiTotal:null, apiPageSize:0, pageStarts:new Map(), mode:{id:'rank',floor:'videoa'},
  span:1, viewStack:[], fillToken:0, slotTotal:0, slotNeed:0, faceShare:0, // 表示中の棚＝ page から span ページ分（追加入荷で増える）
};
// --- POP storage ---
const POP_STYLES = {
  yellow:{paper:'#fff3a6',frame:'#f59f00',name:'黄'},
  pink:{paper:'#ffe0ec',frame:'#e64980',name:'ピンク'},
  green:{paper:'#e3f9e5',frame:'#2f9e44',name:'緑'},
  blue:{paper:'#e3f0ff',frame:'#1c7ed6',name:'青'},
  white:{paper:'#fffdf6',frame:'#222222',name:'白'},
};
const LEGACY = {'#fff3a0':'yellow','#ffd6e7':'pink','#c3fae8':'green','#d0ebff':'blue','#ffe8cc':'white'};
const popStyle = c=>POP_STYLES[c]||POP_STYLES[LEGACY[c]]||POP_STYLES.yellow;
function getPops(){return store.get('rva_pops_v1',{});}
function popsFor(item){
  const list=[...(getPops()[item.key]||[])];
  if(S.mode==='demo'&&STAFF_POPS[item.title]) list.push({text:STAFF_POPS[item.title],name:'店長',color:'yellow',staff:true});
  return list;
}
function addPop(item,pop){const p=getPops();(p[item.key] ||= []).unshift({...pop,ts:Date.now(),title:item.title});store.set('rva_pops_v1',p);}

function wrapText(ctx,text,maxW){
  const lines=[];
  const NOSTART='、。」』）！？!?,.・ー';
  for(const para of String(text).split('\n')){
    const toks=para.match(/[A-Za-z0-9'’"“”.,!?;:()\[\]\-–—\/&%$#@+*=_]+\s*|\s+|[\s\S]/g)||[''];
    let cur='';
    for(const t of toks){
      if(!cur&&!t.trim())continue;
      if(!cur||ctx.measureText(cur+t).width<=maxW||NOSTART.includes(t)){
        cur+=t;
        if(ctx.measureText(cur).width>maxW&&cur===t&&t.length>1){let part='';for(const ch of t){if(ctx.measureText(part+ch).width>maxW&&part){lines.push(part);part=ch;}else part+=ch;}cur=part;}
      }else{lines.push(cur.trimEnd());cur=t.trim()?t.replace(/^\s+/,''):'';}
    }
    lines.push(cur.trimEnd());
  }
  return lines.filter((l,i)=>l||i<lines.length-1);
}
const ALL_FONTS=['900 20px "Zen Kaku Gothic New"','700 20px "Zen Kaku Gothic New"','500 20px "Zen Kaku Gothic New"','20px "Dela Gothic One"','700 20px Oswald','500 20px Oswald','20px Yomogi'];
const TITLE_FONTS=['900 20px "Zen Kaku Gothic New"','700 20px "Zen Kaku Gothic New"','20px "Dela Gothic One"','700 20px Oswald','500 20px Oswald','20px Yomogi'];
async function loadFonts(texts,fonts=ALL_FONTS){
  const t=[...new Set(texts.join(''))].join('')||'あ';
  try{await Promise.race([Promise.all(fonts.map(f=>document.fonts.load(f,t))),new Promise(r=>setTimeout(r,4000))]);}catch{}
}

/* =====================================================================
   3. PACKAGE ART (Canvas)
   ===================================================================== */
function palette(item){
  const H=hashStr(item.key);
  const base={new:[10,30],anime_m:[205,30],anime_s:[330,40],jp:[10,30],action:[22,25],sf:[235,40],horror:[350,20],drama:[30,40],romance:[330,25],comedy:[50,60],family:[100,40],classic:[35,15],trend:[260,60],a_r18:[345,12],a_violence:[5,12],a_erotic:[320,15],a_anime:[280,20]}[item.aisle]||[0,180];
  return {hue:(base[0]+(H%(base[1]*2))-base[1]+360)%360,H};
}
function starPath(ctx,cx,cy,r){ctx.beginPath();for(let i=0;i<10;i++){const rr=i%2?r*0.45:r,a=-Math.PI/2+i*Math.PI/5;ctx.lineTo(cx+Math.cos(a)*rr,cy+Math.sin(a)*rr);}ctx.closePath();}
// ジャンル別の“ポスター風”グラフィック
function drawArt(ctx,x,y,w,h,item,seed=0){
  const {hue}=palette(item); const R=rng(hashStr(item.key)+seed*7919);
  ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();ctx.translate(x,y);
  const lin=(c0,c1)=>{const g=ctx.createLinearGradient(0,0,0,h);g.addColorStop(0,c0);g.addColorStop(1,c1);ctx.fillStyle=g;ctx.fillRect(0,0,w,h);};
  const circle=(cx,cy,r,f)=>{ctx.beginPath();ctx.arc(cx,cy,Math.max(0.1,r),0,Math.PI*2);ctx.fillStyle=f;ctx.fill();};
  const person=(cx,base,s,f)=>{ctx.fillStyle=f;ctx.beginPath();ctx.arc(cx,base-s*0.86,s*0.14,0,7);ctx.fill();ctx.beginPath();ctx.roundRect(cx-s*0.16,base-s*0.7,s*0.32,s*0.72,s*0.12);ctx.fill();};
  const st=ART_STYLE[item.aisle]||item.aisle;
  if(st==='anime_m'||st==='anime_s'){
    const night=R()<0.4;
    lin(night?hsl(hue+20,55,16):hsl(hue,75,60), night?hsl(hue+60,50,38):hsl(hue+330,80,84));
    if(night)for(let i=0;i<70;i++)circle(R()*w,R()*h*0.65,R()*w*0.006+0.4,`rgba(255,255,255,${0.35+R()*0.65})`);
    circle(w*(0.25+R()*0.5),h*(0.2+R()*0.18),w*(0.11+R()*0.1),night?'#fff6d8':'rgba(255,250,225,.95)');
    ctx.fillStyle=night?'rgba(190,200,255,.14)':'rgba(255,255,255,.78)';
    for(let k=0;k<4;k++){const cx=R()*w,cy=h*(0.3+R()*0.25),s=w*(0.07+R()*0.07);for(let j=0;j<5;j++){ctx.beginPath();ctx.arc(cx+(j-2)*s*0.72,cy+(j%2)*s*0.25,s*(0.6+R()*0.4),0,7);ctx.fill();}}
    ctx.fillStyle=night?hsl(hue+40,40,10):hsl(hue+200,35,30);
    let bx=0;while(bx<w){const bw=w*(0.05+R()*0.09),bh=h*(0.06+R()*0.2);ctx.fillRect(bx,h*0.78-bh,bw,bh+h);
      if(night){ctx.save();ctx.fillStyle='rgba(255,220,120,.7)';for(let wy=h*0.78-bh+3;wy<h*0.78;wy+=Math.max(3,h*0.02))for(let wx=bx+2;wx<bx+bw-2;wx+=Math.max(3,w*0.02))if(R()<0.25)ctx.fillRect(wx,wy,Math.max(1,w*0.008),Math.max(1,h*0.008));ctx.restore();}
      bx+=bw;}
    ctx.fillStyle=night?hsl(hue+40,40,6):hsl(hue+200,40,18);ctx.fillRect(0,h*0.78,w,h);
    person(w*(0.35+R()*0.3),h*0.88,h*0.24,night?'#05060c':hsl(hue+200,50,10));
    if(st==='anime_s'){ctx.globalAlpha=.16;for(let i=0;i<w;i+=w*0.045)for(let j=0;j<h*0.55;j+=w*0.045)circle(i+((j/(w*0.045))%2)*w*0.022,j,w*0.008,'#fff');ctx.globalAlpha=1;
      ctx.fillStyle=hsl(hue+160,90,60,.55);ctx.beginPath();ctx.moveTo(0,h*0.1);ctx.lineTo(w*0.5,0);ctx.lineTo(w*0.62,0);ctx.lineTo(0,h*0.2);ctx.fill();}
  }else if(st==='sf'){
    lin(hsl(hue,60,6),hsl(hue+40,60,22));
    for(let i=0;i<140;i++)circle(R()*w,R()*h,R()*w*0.005+0.3,`rgba(255,255,255,${R()})`);
    const ng=ctx.createRadialGradient(w*0.3,h*0.4,0,w*0.3,h*0.4,w*0.75);ng.addColorStop(0,hsl(hue+80,90,60,.45));ng.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=ng;ctx.fillRect(0,0,w,h);
    const px=w*(0.55+R()*0.2),py=h*(0.33+R()*0.15),pr=w*(0.2+R()*0.1);
    const pg=ctx.createRadialGradient(px-pr*0.4,py-pr*0.4,pr*0.1,px,py,pr);pg.addColorStop(0,hsl(hue+30,70,72));pg.addColorStop(1,hsl(hue+30,60,14));circle(px,py,pr,pg);
    ctx.strokeStyle=hsl(hue+60,70,80,.7);ctx.lineWidth=w*0.012;ctx.beginPath();ctx.ellipse(px,py,pr*1.7,pr*0.33,-0.35,0,Math.PI*2);ctx.stroke();
    ctx.fillStyle='#03030a';ctx.beginPath();ctx.moveTo(0,h);ctx.lineTo(0,h*0.86);ctx.quadraticCurveTo(w*0.4,h*0.8,w,h*0.9);ctx.lineTo(w,h);ctx.fill();
    person(w*0.27,h*0.9,h*0.2,'#020208');
  }else if(st==='horror'){
    lin('#050506',hsl(hue,40,12));
    const dx=w*(0.3+R()*0.4),dw=w*0.22,dh=h*0.38,dy=h*0.36;
    const dg=ctx.createLinearGradient(0,dy,0,dy+dh);dg.addColorStop(0,hsl(hue+(R()<.5?0:120),80,55));dg.addColorStop(1,hsl(hue,80,18));
    ctx.fillStyle=dg;ctx.fillRect(dx-dw/2,dy,dw,dh);
    ctx.fillStyle=hsl(hue,80,40,.22);ctx.beginPath();ctx.moveTo(dx-dw/2,dy+dh);ctx.lineTo(dx+dw/2,dy+dh);ctx.lineTo(dx+dw*1.7,h);ctx.lineTo(dx-dw*1.7,h);ctx.fill();
    person(dx,dy+dh,dh*0.9,'#000');
    ctx.strokeStyle='rgba(255,255,255,.07)';ctx.lineWidth=1;for(let i=0;i<34;i++){ctx.beginPath();const sx=R()*w,sy=R()*h;ctx.moveTo(sx,sy);ctx.lineTo(sx+(R()-.5)*w*0.1,sy+R()*h*0.2);ctx.stroke();}
    ctx.fillStyle='rgba(160,0,0,.55)';for(let i=0;i<3;i++){const hx=R()*w,hy=R()*h*0.4;ctx.beginPath();ctx.ellipse(hx,hy,w*0.03,w*0.045,R(),0,7);ctx.fill();}
    const vg=ctx.createRadialGradient(w/2,h/2,w*0.2,w/2,h/2,w*0.9);vg.addColorStop(0,'rgba(0,0,0,0)');vg.addColorStop(1,'rgba(0,0,0,.85)');ctx.fillStyle=vg;ctx.fillRect(0,0,w,h);
  }else if(st==='action'){
    lin(hsl(hue+180,50,12),hsl(hue,80,30));
    const cx=w*(0.4+R()*0.2),cy=h*(0.45+R()*0.1);
    ctx.save();ctx.translate(cx,cy);for(let i=0;i<40;i++){ctx.rotate(Math.PI*2/40);ctx.fillStyle=i%2?hsl(hue+10,100,55,.33):'rgba(255,220,120,.16)';ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(w*1.3,-w*0.045);ctx.lineTo(w*1.3,w*0.045);ctx.fill();}ctx.restore();
    for(let i=0;i<7;i++){const r=w*(0.08+R()*0.14);const ex=cx+(R()-.5)*w*0.5,ey=cy+(R()-.5)*h*0.2;const g=ctx.createRadialGradient(ex,ey,0,ex,ey,r*2);g.addColorStop(0,'rgba(255,240,180,.9)');g.addColorStop(0.4,hsl(hue+15,100,55,.7));g.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);}
    person(w*0.5,h*1.0,h*0.44,'#07080c');
  }else if(st==='comedy'){
    lin(hsl(hue,90,62),hsl(hue+30,95,55));
    const dot=hsl(hue+180,80,45,.33);for(let i=0;i<w;i+=w*0.06)for(let j=0;j<h;j+=w*0.06)circle(i+((Math.round(j/(w*0.06)))%2)*w*0.03,j,w*0.012,dot);
    const cx=w*0.72,cy=h*0.28,r1=w*0.24,r2=w*0.15;ctx.fillStyle='#fff';ctx.beginPath();for(let i=0;i<24;i++){const r=i%2?r2:r1,a=i*Math.PI/12;ctx.lineTo(cx+Math.cos(a)*r,cy+Math.sin(a)*r);}ctx.fill();
    ctx.fillStyle=hsl(hue+200,70,30);ctx.font=`${w*0.12}px "Dela Gothic One",sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('!?',cx,cy);
    person(w*0.3,h*1.0,h*0.42,hsl(hue+200,60,20));person(w*0.5,h*1.0,h*0.34,hsl(hue+220,60,26));
  }else if(st==='drama'){
    lin(hsl(hue+200,40,30),hsl(hue,85,68));
    circle(w*0.5,h*0.62,w*0.25,hsl(hue+10,100,80,.85));
    for(let i=0;i<14;i++)circle(R()*w,R()*h*0.6,w*(0.02+R()*0.05),`rgba(255,240,220,${0.08+R()*0.15})`);
    ctx.fillStyle=hsl(hue+220,40,14);ctx.beginPath();ctx.moveTo(0,h*0.78);ctx.quadraticCurveTo(w*0.5,h*0.68,w,h*0.8);ctx.lineTo(w,h);ctx.lineTo(0,h);ctx.fill();
    person(w*0.44,h*0.735,h*0.16,hsl(hue+220,40,8));person(w*0.56,h*0.74,h*0.14,hsl(hue+220,40,8));
  }else{
    lin(hsl(hue,25,86),hsl(hue,20,70));
    ctx.fillStyle='rgba(0,0,0,.04)';for(let i=0;i<220;i++)ctx.fillRect(R()*w,R()*h,R()*w*0.08,1);
    ctx.strokeStyle=hsl(355,75,45,.9);ctx.lineWidth=w*0.05;ctx.lineCap='round';ctx.beginPath();ctx.arc(w*(0.45+R()*0.2),h*0.36,w*0.26,0.3+R(),Math.PI*1.85);ctx.stroke();
    ctx.fillStyle='rgba(20,20,30,.85)';let bx=0;while(bx<w){const bw=w*(0.06+R()*0.08),bh=h*(0.05+R()*0.18);ctx.fillRect(bx,h*0.8-bh,bw,bh+h);bx+=bw;}
    person(w*0.62,h*0.8,h*0.2,'rgba(20,20,30,.95)');
  }
  ctx.restore();
}
function ratingColor(r){return '#b8432f';}
// --- 表紙 ---
// 画像はケースの枠の中に「縦横比を保って全体」を収める（拡大・縮小だけ。切り抜き・引き伸ばしはしない）
function fitRect(img,x,y,w,h){
  const iw=img.naturalWidth||img.width, ih=img.naturalHeight||img.height;
  const s=Math.min(w/iw,h/ih), dw=iw*s, dh=ih*s;
  return {x:x+(w-dw)/2,y:y+(h-dh)/2,w:dw,h:dh};
}
function drawImageContain(ctx,img,x,y,w,h){const r=fitRect(img,x,y,w,h);ctx.drawImage(img,r.x,r.y,r.w,r.h);return r;}
// DVDジャケットの展開図（左＝ウラ面／中央の細い帯＝背表紙／右＝オモテ面）の判定
// 横長（幅÷高さ 1.25 以上）なら展開図として扱い、下の割合で3つの面に分けて貼る（3つを合わせると画像全体＝100%）
const SPREAD_MIN_AR=1.25, SPREAD_BACK=0.47, SPREAD_FRONT=0.53;
const imgW=img=>img.naturalWidth||img.width, imgH=img=>img.naturalHeight||img.height;
const isSpread=img=>!!img&&imgW(img)/imgH(img)>=SPREAD_MIN_AR;
const SPREAD_PARTS={back:[0,SPREAD_BACK],spine:[SPREAD_BACK,SPREAD_FRONT],front:[SPREAD_FRONT,1]};
// 展開図のうち1つの面に当たる部分を、枠の中に縦横比を保って描く（棚のケース用）
function drawSpreadPart(ctx,img,part,x,y,w,h){
  const [a,b]=SPREAD_PARTS[part], sx=imgW(img)*a, sw=imgW(img)*(b-a), sh=imgH(img);
  const s=Math.min(w/sw,h/sh), dw=sw*s, dh=sh*s;
  ctx.drawImage(img,sx,0,sw,sh,x+(w-dw)/2,y+(h-dh)/2,dw,dh);
}
function drawFront(ctx,w,h,item,img){
  if(img){ // 本物のパッケージ画像：黒いケースの中にそのまま置く（文字・POP・光沢・グラデーションは重ねない）
    ctx.fillStyle='#0d0e12';ctx.fillRect(0,0,w,h);
    if(isSpread(img))drawSpreadPart(ctx,img,'front',0,0,w,h); // 展開図ならオモテ面の部分
    else drawImageContain(ctx,img,0,0,w,h);                   // 表面だけの画像は全体
    return;
  }
  drawPlaceholderFront(ctx,w,h,item);
}
// 画像が無い・読めないときの代わりのケース（VHS風の自動生成デザイン。パッケージ画像ではない）
function drawPlaceholderFront(ctx,w,h,item){
  const u=w/100,{hue}=palette(item);
  ctx.fillStyle='#16161c';ctx.fillRect(0,0,w,h);
  const m=u*3.2, band=h*0.062, ax=m, ay=m+band, aw=w-2*m, ah=h-2*m-band;
  const bg=ctx.createLinearGradient(0,m,0,m+band);bg.addColorStop(0,'#30323a');bg.addColorStop(.5,'#0c0d11');bg.addColorStop(1,'#202229');
  ctx.fillStyle=bg;ctx.fillRect(m,m,aw,band);
  const sg=ctx.createLinearGradient(0,m,0,m+band);sg.addColorStop(0,'#f6f8fb');sg.addColorStop(.55,'#959cab');sg.addColorStop(1,'#e8ebf0');
  ctx.fillStyle=sg;ctx.textBaseline='middle';ctx.textAlign='left';
  ctx.font=`700 ${band*0.64}px Oswald,sans-serif`;ctx.fillText('VHS',m+u*3,m+band*0.53);
  const dw=ctx.measureText('VHS').width;
  ctx.font=`500 ${band*0.3}px Oswald,sans-serif`;ctx.fillText('VIDEO',m+u*3+dw+u*1.2,m+band*0.56);
  ctx.textAlign='right';ctx.fillText('YOFUKASHI VIDEO',w-m-u*3,m+band*0.56);
  drawArt(ctx,ax,ay,aw,ah,item,0);
  const og=ctx.createLinearGradient(0,ay+ah*0.42,0,ay+ah);og.addColorStop(0,'rgba(0,0,0,0)');og.addColorStop(1,'rgba(0,0,0,.8)');ctx.fillStyle=og;ctx.fillRect(ax,ay+ah*0.42,aw,ah*0.58);
  ctx.textAlign='center';
  const len=[...item.title].length; let fs=u*(len<=5?15:len<=9?12:len<=16?9.6:7.6);
  ctx.font=`${fs}px "Dela Gothic One",sans-serif`;
  let lines=wrapText(ctx,item.title,aw*0.88);
  if(lines.length>3){fs*=0.8;ctx.font=`${fs}px "Dela Gothic One",sans-serif`;lines=wrapText(ctx,item.title,aw*0.9).slice(0,4);}
  const lh=fs*1.12, base=ay+ah*0.7-(lines.length-1)*lh;
  ctx.lineJoin='round';
  lines.forEach((l,i)=>{
    const yy=base+i*lh;
    ctx.lineWidth=fs*0.16;ctx.strokeStyle=hsl(hue,60,14,.95);ctx.strokeText(l,w/2,yy);
    const fg=ctx.createLinearGradient(0,yy-fs/2,0,yy+fs/2);fg.addColorStop(0,'#ffffff');fg.addColorStop(1,hsl(hue+30,90,82));
    ctx.fillStyle=fg;ctx.fillText(l,w/2,yy);
  });
  const genre=(item.genres&&item.genres.length?item.genres.slice(0,2).join('・'):item.genreText)||'';
  if(genre){
    ctx.font=`700 ${u*3.6}px "Zen Kaku Gothic New",sans-serif`;
    const gt=wrapText(ctx,genre,aw*0.8)[0]||'',gw=ctx.measureText(gt).width+u*5;
    ctx.fillStyle=hsl(hue+30,80,62,.92);ctx.fillRect(w/2-gw/2,ay+u*5,gw,u*6.4);
    ctx.fillStyle='#14141a';ctx.fillText(gt,w/2,ay+u*8.4);
  }
  ctx.fillStyle='rgba(255,255,255,.75)';ctx.font=`700 ${u*3.4}px "Zen Kaku Gothic New",sans-serif`;
  ctx.fillText(item.src==='sample'?'見本ケース（架空）':'RENTAL VIDEO',w/2,ay+ah-u*6);
  ctx.strokeStyle='rgba(255,255,255,.08)';ctx.lineWidth=Math.max(1,u*0.4);ctx.strokeRect(m,m,aw,h-2*m);
}
// --- 縦書き ---
function drawVertical(ctx,text,cx,top,bottom,maxW,font){
  const toks=String(text).match(/[A-Za-z0-9 .,:'&!?×\-\/]+|[\s\S]/gu)||[];
  const isLatin=t=>/^[A-Za-z0-9 .,:'&!?×\-\/]+$/.test(t);
  const avail=bottom-top;
  const total=s=>{ctx.font=`${font.replace('{s}',s)}`;let tt=0;for(const t of toks){if(t===' ')tt+=s*0.35;else if(isLatin(t))tt+=ctx.measureText(t.trim()).width+s*0.15;else tt+=s;}return tt;};
  let size=maxW, tot=total(size);
  for(let k=0;k<4&&tot>avail;k++){size*=avail/tot;tot=total(size);}
  size=Math.max(size,4);ctx.font=font.replace('{s}',size);
  ctx.textAlign='center';ctx.textBaseline='middle';
  let y=top+Math.max(0,(avail-tot)/2);
  const rot=(t,adv)=>{ctx.save();ctx.translate(cx,y+adv/2);ctx.rotate(Math.PI/2);ctx.fillText(t,0,0);ctx.restore();};
  for(const t of toks){
    if(t===' '){y+=size*0.35;continue;}
    if(isLatin(t)){const tt=t.trim();const tw=ctx.measureText(tt).width;rot(tt,tw);y+=tw+size*0.15;}
    else if('ー－〜~…‐—「」『』（）()【】［］〈〉'.includes(t)){rot(t,size);y+=size;}
    else if('、。，．'.includes(t)){ctx.fillText(t,cx+size*0.35,y+size*0.2);y+=size;}
    else {ctx.fillText(t,cx,y+size/2);y+=size;}
  }
}
// --- 背表紙 ---
// 背表紙：展開図の画像があれば、その中央の帯（本物の背表紙）をそのまま貼る（文字や棚番号は重ねない）
// 表面だけの画像・画像なしのときは、タイトルと棚番号のレトロな背表紙
function drawSpine(ctx,w,h,item,_img,lite){
  if(_img&&isSpread(_img)){ctx.fillStyle='#0d0e12';ctx.fillRect(0,0,w,h);drawSpreadPart(ctx,_img,'spine',0,0,w,h);return;}
  const {hue}=palette(item); const a=AISLE[item.aisle]||AISLE.trend;
  ctx.fillStyle='#141419';ctx.fillRect(0,0,w,h);
  const m=w*0.08, iw=w-2*m;
  const g=ctx.createLinearGradient(0,0,0,h);g.addColorStop(0,hsl(hue,45,22));g.addColorStop(1,hsl(hue+20,50,9));
  ctx.fillStyle=g;ctx.fillRect(m,m,iw,h-2*m);
  ctx.textAlign='center';ctx.textBaseline='middle';
  let y=m+w*0.12;
  const bh=iw*0.95; ctx.fillStyle='#f2f2f2';ctx.fillRect(m+iw*0.08,y,iw*0.84,bh);
  ctx.fillStyle='#111';ctx.font=`700 ${iw*0.42}px Oswald,sans-serif`;ctx.fillText('DVD',w/2,y+bh*0.36);
  ctx.font=`500 ${iw*0.19}px Oswald,sans-serif`;ctx.fillText('VIDEO',w/2,y+bh*0.76);
  y+=bh+w*0.18;
  const r=iw*0.42;const bs=item.rated?item.rated.replace('+',''):a.s;ctx.beginPath();ctx.arc(w/2,y+r,r,0,7);ctx.fillStyle=item.rated?ratingColor(item.rated):a.c;ctx.fill();
  ctx.fillStyle=item.rated?'#fff':'#14141a';ctx.font=`900 ${r*([...bs].length>2?0.62:0.88)}px "Zen Kaku Gothic New",sans-serif`;ctx.fillText(bs,w/2,y+r+r*0.05);
  y+=2*r+w*0.22;
  const stickerH=w*1.25, thumbH=iw*1.15;
  const bottom=h-m-w*0.12-stickerH-w*0.15-thumbH-w*0.25;
  ctx.fillStyle='#fff';
  drawVertical(ctx,item.title,w/2,y,bottom,iw*0.82,'900 {s}px "Zen Kaku Gothic New",sans-serif');
  ctx.shadowBlur=0;
  const ty=bottom+w*0.25;
  if(lite){const tg=ctx.createLinearGradient(0,ty,0,ty+thumbH);tg.addColorStop(0,hsl(hue+40,60,55));tg.addColorStop(1,hsl(hue,60,25));ctx.fillStyle=tg;ctx.fillRect(m+iw*0.06,ty,iw*0.88,thumbH);}
  else drawArt(ctx,m+iw*0.06,ty,iw*0.88,thumbH,item,3);
  ctx.strokeStyle='rgba(255,255,255,.6)';ctx.lineWidth=Math.max(1,w*0.025);ctx.strokeRect(m+iw*0.06,ty,iw*0.88,thumbH);
  const sy=ty+thumbH+w*0.15;
  ctx.fillStyle='#fffbe8';ctx.fillRect(m+iw*0.04,sy,iw*0.92,stickerH);
  ctx.fillStyle='#e03131';ctx.fillRect(m+iw*0.04,sy,iw*0.92,stickerH*0.18);
  ctx.fillStyle='#111';ctx.font=`700 ${iw*0.3}px Oswald,sans-serif`;
  const [p1,p2]=(item.no||'YF-000').split('-');ctx.fillText(p1,w/2,sy+stickerH*0.44);ctx.fillText(p2,w/2,sy+stickerH*0.77);
  const gl=ctx.createLinearGradient(0,0,w,0);gl.addColorStop(0,'rgba(255,255,255,0)');gl.addColorStop(.35,'rgba(255,255,255,.14)');gl.addColorStop(.6,'rgba(255,255,255,0)');ctx.fillStyle=gl;ctx.fillRect(0,0,w,h);
}
// --- 裏面：APIの作品データ（出演者・監督・メーカー・レーベル・シリーズ・ジャンル・収録時間・発売日・品番）だけ ---
const FACT_ROWS=[['出演者','cast'],['監督','directors'],['メーカー','makers'],['レーベル','labels'],['シリーズ','series'],['ジャンル','genres'],['収録時間','min'],['発売日','date'],['品番','pid']];
function factList(it){
  const out=[];
  for(const [label,f] of FACT_ROWS){
    let v=it[f];
    if(Array.isArray(v))v=v.join('、');
    if(f==='min')v=v?`${v}分`:'';
    v=String(v||'').trim();
    if(v)out.push([label,v]);
  }
  return out;
}
function drawBack(ctx,w,h,item){
  const {hue}=palette(item);
  ctx.fillStyle='#16161c';ctx.fillRect(0,0,w,h);
  const m=Math.min(w,h)*0.035;
  const g=ctx.createLinearGradient(0,m,0,h-m);g.addColorStop(0,hsl(hue,30,16));g.addColorStop(1,hsl(hue+20,25,7));ctx.fillStyle=g;ctx.fillRect(m,m,w-2*m,h-2*m);
  const fs=Math.min(h/24,w/17), px=m+fs*1.2, pw=w-2*px, lw=fs*4.8;
  const J='"Zen Kaku Gothic New",sans-serif';
  ctx.textAlign='left';ctx.textBaseline='top';
  let y=m+fs*1.2;
  ctx.fillStyle='#fff';ctx.font=`900 ${fs*1.2}px ${J}`;
  for(const l of wrapText(ctx,item.title,pw).slice(0,3)){ctx.fillText(l,px,y);y+=fs*1.55;}
  y+=fs*0.4;ctx.fillStyle=hsl(hue+30,80,70,.7);ctx.fillRect(px,y,fs*4,Math.max(1,fs*0.12));y+=fs*0.9;
  const rows=factList(item), bottom=h-m-fs*2.6;
  for(const [k,v] of rows){
    if(y>bottom-fs*1.2)break;
    ctx.fillStyle=hsl(hue+30,85,72);ctx.font=`700 ${fs*0.8}px ${J}`;ctx.fillText(k,px,y+fs*0.1);
    ctx.fillStyle='#f1f1f4';ctx.font=`500 ${fs*0.9}px ${J}`;
    let lines=wrapText(ctx,v,pw-lw);
    if(lines.length>2){lines=lines.slice(0,2);lines[1]=lines[1].slice(0,-1)+'…';}
    for(const l of lines){if(y>bottom-fs)break;ctx.fillText(l,px+lw,y);y+=fs*1.25;}
    y+=fs*0.3;
  }
  if(!rows.length){
    ctx.fillStyle='rgba(255,255,255,.65)';ctx.font=`500 ${fs*0.85}px ${J}`;
    for(const l of wrapText(ctx,item.src==='sample'?'見本ケース（架空）です。APIに接続すると、ここに作品データが並びます。':'作品データはありません。',pw).slice(0,3)){ctx.fillText(l,px,y);y+=fs*1.25;}
  }
  ctx.fillStyle='rgba(255,255,255,.5)';ctx.font=`500 ${fs*0.68}px Oswald,${J}`;ctx.textBaseline='bottom';
  ctx.fillText(item.src==='api'?'DATA : FANZA Webサービス':'SAMPLE CASE',px,h-m-fs*0.8);
}
function drawEdge(ctx,w,h){ // 開き口側
  const g=ctx.createLinearGradient(0,0,w,0);g.addColorStop(0,'#101015');g.addColorStop(.5,'#26262f');g.addColorStop(1,'#101015');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
  ctx.fillStyle='rgba(0,0,0,.6)';ctx.fillRect(w*0.46,h*0.02,w*0.08,h*0.96);
  ctx.fillStyle='rgba(255,255,255,.05)';for(let y=0;y<h;y+=6)ctx.fillRect(0,y,w,1);
  ctx.fillStyle='#0b0b0f';ctx.fillRect(w*0.3,h*0.45,w*0.4,h*0.1);
}
function drawTop(ctx,w,h){
  ctx.fillStyle='#17171d';ctx.fillRect(0,0,w,h);
  ctx.fillStyle='rgba(255,255,255,.06)';ctx.fillRect(0,h*0.15,w,h*0.08);
  ctx.fillStyle='rgba(0,0,0,.5)';ctx.fillRect(0,h*0.75,w,h*0.1);
  ctx.fillStyle='#2a2a33';ctx.fillRect(w*0.02,h*0.4,w*0.96,h*0.2);
}
// --- 手書きPOP ---
function drawPop(ctx,w,h,pop,seed=0){
  const st=popStyle(pop.color), R=rng(hashStr(pop.text)+seed);
  ctx.clearRect(0,0,w,h);
  const pad=w*0.06;
  ctx.fillStyle=st.paper;ctx.fillRect(pad*0.5,pad*0.9,w-pad,h-pad*1.4);
  // マーカー枠（ゆらぎ）
  ctx.strokeStyle=st.frame;ctx.lineWidth=w*0.035;ctx.lineJoin='round';ctx.lineCap='round';
  const j=()=> (R()-.5)*w*0.012;
  const x0=pad*1.1,y0=pad*1.5,x1=w-pad*1.1,y1=h-pad*1.1;
  ctx.beginPath();ctx.moveTo(x0+j(),y0+j());ctx.lineTo(x1+j(),y0+j());ctx.lineTo(x1+j(),y1+j());ctx.lineTo(x0+j(),y1+j());ctx.closePath();ctx.stroke();
  // 見出し（赤マジック）
  ctx.fillStyle='#e03131';ctx.font=`${w*0.085}px Yomogi,cursive`;ctx.textBaseline='top';ctx.textAlign='left';
  const head=pop.staff?'★店長イチオシ!!':'★おすすめ!!';
  ctx.lineWidth=w*0.006;ctx.strokeStyle='#e03131';ctx.strokeText(head,x0+w*0.04,y0+w*0.035);ctx.fillText(head,x0+w*0.04,y0+w*0.035);
  // 本文（黒マジック）
  ctx.fillStyle='#1b1b1b';ctx.strokeStyle='#1b1b1b';ctx.lineWidth=w*0.005;
  let fs=w*0.092;ctx.font=`${fs}px Yomogi,cursive`;
  let lines=wrapText(ctx,pop.text,x1-x0-w*0.08);
  if(lines.length>4){fs=w*0.078;ctx.font=`${fs}px Yomogi,cursive`;lines=wrapText(ctx,pop.text,x1-x0-w*0.08);}
  lines=lines.slice(0,5);
  let ty=y0+w*0.15;
  lines.forEach((l,i)=>{ctx.strokeText(l,x0+w*0.05,ty);ctx.fillText(l,x0+w*0.05,ty);
    if(i===0){ctx.save();ctx.strokeStyle=st.frame;ctx.globalAlpha=.7;ctx.lineWidth=w*0.012;ctx.beginPath();const lw=Math.min(ctx.measureText(l).width,x1-x0-w*0.1);for(let k=0;k<=lw;k+=w*0.03)ctx.lineTo(x0+w*0.05+k,ty+fs*1.08+Math.sin(k*0.4)*w*0.008);ctx.stroke();ctx.restore();}
    ty+=fs*1.22;});
  // 落書き
  ctx.fillStyle=st.frame;ctx.globalAlpha=.8;
  starPath(ctx,x1-w*0.07,y0+w*0.07,w*0.035);ctx.fill();starPath(ctx,x1-w*0.15,y0+w*0.045,w*0.02);ctx.fill();ctx.globalAlpha=1;
  ctx.fillStyle='#444';ctx.font=`${w*0.06}px Yomogi,cursive`;ctx.textAlign='right';ctx.textBaseline='bottom';
  ctx.fillText(`by ${pop.name||'お客さん'}`,x1-w*0.04,y1-w*0.025);
  // マスキングテープ
  ctx.save();ctx.translate(w/2,pad*1.0);ctx.rotate((R()-.5)*0.15);ctx.fillStyle='rgba(235,225,180,.82)';ctx.fillRect(-w*0.16,-h*0.045,w*0.32,h*0.09);
  ctx.fillStyle='rgba(255,255,255,.25)';for(let k=-w*0.16;k<w*0.16;k+=w*0.03)ctx.fillRect(k,-h*0.045,w*0.012,h*0.09);ctx.restore();
}

/* =====================================================================
   4. THREE.JS — SCENE
   ===================================================================== */
const canvas=$('c');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,isTouch?1.5:1.75));
const MAX_ANISO=renderer.capabilities.getMaxAnisotropy();
const scene=new THREE.Scene();
const FOG_COL=new THREE.Color('#0a0d15');
scene.background=FOG_COL; scene.fog=new THREE.FogExp2(FOG_COL,0.045);
const camera=new THREE.PerspectiveCamera(66,1,0.05,60);camera.rotation.order='YXZ';
const P={x:0,z:3.8,yaw:0,pitch:-0.06};
function resize(){
  const w=innerWidth,h=innerHeight;renderer.setSize(w,h,false);pvRenderer.setSize(w,h,false);
  camera.aspect=w/h;camera.fov=w<h?86:66;camera.updateProjectionMatrix();mainDirty=true;
}
let mainDirty=true;
const DEBUG=/[?&]debug/.test(location.search)?(window.__yv={n:0,tp:(x,z,yaw,pitch=-0.1)=>{P.x=x;P.z=z;P.yaw=yaw;P.pitch=pitch;},stats:()=>({atlases:atlases.map(a=>a.kind+':'+a.n),onShelf:S.onShelf,items:S.items.length,queue:paintQueue.length,slots:slotQueue.size}),
  state:()=>S,tex:()=>texStat,pv:()=>pv,cam:()=>camera,P:()=>P,guide:()=>guide,lm:()=>LM,
  swapYs:t=>swapYs(t),swap:()=>swap?{t0:swap.t0,oldY:swap.old.root.position.y,newY:swap.neu.root.position.y,oldBodyY:swap.old.bodies?swap.old.bodies.position.y:null}:null,
  bodies:()=>{const r={units:[],back:false,y:shelfBodies?shelfBodies.position.y:null,root:storeRoot.position.y,faces:S.faces.map(f=>f.label),cols:colliders.map(c=>!c.off)};if(shelfBodies)shelfBodies.children.forEach(c=>{if(c.isGroup)r.units.push(+c.position.x.toFixed(2));else if(c.isMesh&&Math.abs(c.position.z-(ROOM.z0+0.03))<0.02)r.back=true;});return r;},lmShow:(t,q)=>showResults(t,q),lmDetail:k=>openDetail(LM.items.get(k)),
  caseInfo:key=>{const it=S.items.find(i=>i.key===key);if(!it)return null;const refs=(it.meshes||[]).filter(m=>!m.userData.onTable);const m=refs.find(r=>r.kind==='face')||refs[0];if(!m)return {key,shown:false};const dir=m.rotation.y?new THREE.Vector3(-1,0,0):new THREE.Vector3(0,0,1);const {p,n}=worldOf(m,dir);return {key,shown:true,face:m.kind==='face',p:[p.x,p.y,p.z],n:[n.x,n.z],pin:!!it._pin};},
  ld:()=>ld?{phase:ld.phase,p:ld.p,yaw:ld.yaw,tilt:ld.tilt,vy:ld.vy,vt:ld.vt,drag:!!ld.drag,item:ld.item&&ld.item.key,rankNo:ld.item?ld.item.rankNo:null,swapped:ld.swapped,w:ld.w,h:ld.h,mats:(Array.isArray(ld.mesh.material)?ld.mesh.material:[ld.mesh.material]).map(m=>m.type+(m.map&&m.map.image?':'+m.map.image.width+'x'+m.map.image.height:''))}:null,ldLast:()=>ldLast,ldMesh:()=>ld&&ld.mesh,
  layout:()=>S.faces.filter(f=>f.rows).map(f=>{const inv=new THREE.Matrix4().copy(f.group.matrixWorld).invert();if(!CASE_GEO.boundingBox)CASE_GEO.computeBoundingBox();const bb=CASE_GEO.boundingBox;return {label:f.label,kind:f.kind,len:f.len,rows:f.rows.map(r=>({y:r.y,w:r.w,cases:r.seq.map(s=>{if(!s.ref)return {empty:true,face:s.face};const m=new THREE.Matrix4().multiplyMatrices(inv,s.ref.matrix);let x0=1e9,x1=-1e9;for(const x of [bb.min.x,bb.max.x])for(const y of [bb.min.y,bb.max.y])for(const z of [bb.min.z,bb.max.z]){const v=new THREE.Vector3(x,y,z).applyMatrix4(m);x0=Math.min(x0,v.x);x1=Math.max(x1,v.x);}return {face:s.face,key:s.it.key,dup:!!s.dup,fslot:!!s.it._fslot,sslot:!!s.it._slot,x0,x1};})}))};}),plates:()=>plateInfo.map(p=>({...p})),pvr:()=>pvRenderer,pvs:()=>pvScene,
  slotPx:(key,kind)=>{const it=S.items.find(i=>i.key===key);const sl=it&&(kind==='face'?it._fslot:it._slot);if(!sl)return null;const {x,y}=sl.a.pos(sl.idx);return [...sl.a.x.getImageData((x+sl.a.w/2)|0,(y+sl.a.h/2)|0,1,1).data];},pick:k=>{const it=S.items.find(i=>i.key===k);if(it)openPreview(it,null);},
  pkg:()=>{let total=0,plain=0;const seen=new Set();scene.traverse(o=>{if(!o.isMesh||!o.visible)return;for(const m of (Array.isArray(o.material)?o.material:[o.material]))if(m&&m.userData.pkg&&!seen.has(m)){seen.add(m);total++;if(m.map===PLAIN_TEX)plain++;}});return {total,plain,swapping:!!plainSwap,blur:canvas.classList.contains('bgblur')};}}):null; // ?debug のときだけ（動作確認用）

function mkCanvas(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h;draw&&draw(c.getContext('2d'),w,h);return c;}
function toTex(c,{repeat}={}){const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=Math.min(8,MAX_ANISO);if(repeat){t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(repeat[0],repeat[1]);}return t;}
const lam=(c,o={})=>new THREE.MeshLambertMaterial({color:c,...o});
const box=(w,h,d,mat)=>new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
const plane=(w,h,mat)=>new THREE.Mesh(new THREE.PlaneGeometry(w,h),mat);
const basicTex=(c,o={})=>new THREE.MeshBasicMaterial({map:toTex(c),...o});

// --- lights ---
scene.add(new THREE.HemisphereLight('#dfe6ff','#2b2433',1.15));
scene.add(new THREE.AmbientLight('#ffffff',0.18));
const dl=new THREE.DirectionalLight('#f2fff4',0.35);dl.position.set(2,6,4);scene.add(dl);
function spot(color,intensity,pos,target,angle=0.6){const s=new THREE.SpotLight(color,intensity,9,angle,0.65,1.6);s.position.set(...pos);s.target.position.set(...target);scene.add(s,s.target);return s;}

// --- room ---
const ROOM={x0:-8,x1:8,z0:-5.6,z1:5.2,h:3.3};
const RW=ROOM.x1-ROOM.x0, RD=ROOM.z1-ROOM.z0, RCX=(ROOM.x0+ROOM.x1)/2, RCZ=(ROOM.z0+ROOM.z1)/2;
// タイルカーペット
const carpet=mkCanvas(512,512,(x,w,h)=>{
  const R=rng(7);const T=w/2;
  for(let ty=0;ty<2;ty++)for(let tx=0;tx<2;tx++){
    const base=40+R()*6;x.fillStyle=`rgb(${base},${base+2},${base+7})`;x.fillRect(tx*T,ty*T,T,T);
    const horiz=(tx+ty)%2===0;
    for(let i=0;i<T;i+=2){x.fillStyle=`rgba(${R()<.5?255:0},${R()<.5?255:0},${R()<.5?255:0},${0.03+R()*0.04})`;
      if(horiz)x.fillRect(tx*T,ty*T+i,T,1);else x.fillRect(tx*T+i,ty*T,1,T);}
    for(let k=0;k<900;k++){x.fillStyle=`rgba(${R()<.5?120:10},${R()<.5?125:10},${R()<.5?140:14},${0.15+R()*0.2})`;x.fillRect(tx*T+R()*T,ty*T+R()*T,1.5,1.5);}
    x.strokeStyle='rgba(0,0,0,.45)';x.lineWidth=2;x.strokeRect(tx*T+1,ty*T+1,T-2,T-2);
  }
});
const floor=plane(RW,RD,lam('#ffffff',{map:toTex(carpet,{repeat:[RW,RD]})}));
floor.rotation.x=-Math.PI/2;floor.position.set(RCX,0,RCZ);scene.add(floor);
// システム天井
const ceilC=mkCanvas(256,256,(x,w,h)=>{x.fillStyle='#4a5064';x.fillRect(0,0,w,h);const R=rng(3);for(let k=0;k<1500;k++){x.fillStyle=`rgba(0,0,0,${R()*0.15})`;x.fillRect(R()*w,R()*h,2,2);}x.strokeStyle='#22252f';x.lineWidth=6;x.strokeRect(0,0,w,h);});
const ceil=plane(RW,RD,lam('#ffffff',{map:toTex(ceilC,{repeat:[RW/0.6,RD/0.6]})}));ceil.rotation.x=Math.PI/2;ceil.position.set(RCX,ROOM.h,RCZ);scene.add(ceil);
// 壁
const wallMat=lam('#1c2132'), wainMat=lam('#12151f'), baseMat=lam('#0a0c12');
function wall(x,z,ry,len,wm=wallMat,wnm=wainMat){
  const g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=ry;scene.add(g);
  const p=plane(len,ROOM.h,wm);p.position.y=ROOM.h/2;g.add(p);
  const wn=plane(len,0.95,wnm);wn.position.set(0,0.475,0.003);g.add(wn);
  const rail=box(len,0.03,0.03,lam('#3a3f52'));rail.position.set(0,0.95,0.015);g.add(rail);
  const bb=box(len,0.1,0.02,baseMat);bb.position.set(0,0.05,0.01);g.add(bb);
  return g;
}
wall((ROOM.x0-1)/2,ROOM.z1,Math.PI,-1-ROOM.x0); wall((1+ROOM.x1)/2,ROOM.z1,Math.PI,ROOM.x1-1);
{const hdr=plane(2,ROOM.h-2.4,wallMat);hdr.position.set(0,2.4+(ROOM.h-2.4)/2,ROOM.z1);hdr.rotation.y=Math.PI;scene.add(hdr);}
wall(ROOM.x0,RCZ,Math.PI/2,RD); wall(ROOM.x1,RCZ,-Math.PI/2,RD);
// 仕切り壁（入口の開口部を残す）
wall(RCX,ROOM.z0,0,RW);

// 接地影テクスチャ
const shadowTex=toTex(mkCanvas(128,128,(x,w,h)=>{
  x.fillStyle='rgba(0,0,0,.82)';x.fillRect(0,0,w,h);x.globalCompositeOperation='destination-in';
  let g=x.createLinearGradient(0,0,w,0);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(.3,'rgba(0,0,0,1)');g.addColorStop(.7,'rgba(0,0,0,1)');g.addColorStop(1,'rgba(0,0,0,0)');x.fillStyle=g;x.fillRect(0,0,w,h);
  g=x.createLinearGradient(0,0,0,h);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(.3,'rgba(0,0,0,1)');g.addColorStop(.7,'rgba(0,0,0,1)');g.addColorStop(1,'rgba(0,0,0,0)');x.fillStyle=g;x.fillRect(0,0,w,h);
}));
const shadowMat=new THREE.MeshBasicMaterial({map:shadowTex,transparent:true,depthWrite:false,color:'#000'});
function contactShadow(parent,x,z,w,d,ry=0){const s=plane(w,d,shadowMat);s.rotation.x=-Math.PI/2;s.rotation.z=ry;s.position.set(x,0.004,z);parent.add(s);return s;}
// 壁際の影
contactShadow(scene,RCX,ROOM.z0+0.2,RW,0.6);contactShadow(scene,RCX,ROOM.z1-0.2,RW,0.6);
contactShadow(scene,ROOM.x0+0.2,RCZ,RD,0.6,Math.PI/2);contactShadow(scene,ROOM.x1-0.2,RCZ,RD,0.6,Math.PI/2);

// --- レイアウト定数 ---
const UNIT_X=[-5.5,-3.3,-1.1,1.1,3.3,5.5], UNIT_ZC=-2.3, UNIT_L=3.2, UNIT_Z0=UNIT_ZC-UNIT_L/2, UNIT_Z1=UNIT_ZC+UNIT_L/2;
const AISLE_X=[-6.98,-4.4,-2.2,0,2.2,4.4,6.98], CROSS_Z=0.4, BACK_Z=-4.53;
const ROW_Y=[0.78,1.38,0.18,1.98]; // 目線→上→下→最上段の順に陳列
const CW=0.35, CH=0.49, CD=0.046, PS=0.05, PF=0.39, SHELF_D=0.38;
const BACK_WALL_L=5.0, BACK_SHELF_X=-2.6, GOND_H=2.62;
// 左右の壁一面の棚（ゴンドラに入りきらない在庫を並べる）
const WALL_FACES=[
  {pos:new THREE.Vector3(-8+0.06,0,-3.0),rotY:Math.PI/2,len:5.0,label:'まだまだあります（左の通路の続き）',color:'#ffd84d',from:['jp','anime_s','anime_m','drama','romance','classic']},
  {pos:new THREE.Vector3(8-0.06,0,-3.0),rotY:-Math.PI/2,len:5.0,label:'まだまだあります（右の通路の続き）',color:'#6ee08a',from:['new','action','sf','horror','comedy','family']},
];
const TABLE={x:-5.4,z:2.4};

// 蛍光灯（インスタンス）
{
  const pos=[];for(const x of AISLE_X)for(let z=ROOM.z0+0.7;z<=ROOM.z1-0.5;z+=1.6){if(x===AISLE_X[1]&&Math.abs(z-(ROOM.z0+0.7))<0.01)continue;pos.push([x,z]);}
  const hous=new THREE.InstancedMesh(new THREE.BoxGeometry(0.24,0.06,1.25),lam('#2a2e3a'),pos.length);
  const tube=new THREE.InstancedMesh(new THREE.BoxGeometry(0.16,0.02,1.18),new THREE.MeshBasicMaterial({color:'#f6f8ff'}),pos.length);
  const m=new THREE.Matrix4();pos.forEach(([x,z],i)=>{m.makeTranslation(x,ROOM.h-0.03,z);hous.setMatrixAt(i,m);m.makeTranslation(x,ROOM.h-0.07,z);tube.setMatrixAt(i,m);});
  scene.add(hous,tube);
}
// ちらつく蛍光灯（奥の通路）
const flickerMat=new THREE.MeshBasicMaterial({color:'#eef6f0'});
{const h=box(0.24,0.06,1.25,lam('#2a2e3a'));h.position.set(AISLE_X[1],ROOM.h-0.03,ROOM.z0+0.7);scene.add(h);
 const t=box(0.16,0.02,1.18,flickerMat);t.position.set(AISLE_X[1],ROOM.h-0.07,ROOM.z0+0.7);scene.add(t);}
const flickerLight=new THREE.PointLight('#e8fff0',0.7,4,2);flickerLight.position.set(AISLE_X[1],ROOM.h-0.3,ROOM.z0+0.7);scene.add(flickerLight);
// スポットライト（陰影用）
spot('#ffb070',3.2,[6.9,ROOM.h-0.05,2.7],[6.9,1.3,2.7],0.65);              // レジ
spot('#ffe0b0',6,[TABLE.x,ROOM.h-0.05,TABLE.z],[TABLE.x,0.8,TABLE.z],0.55); // おすすめ台
spot('#ffd6ea',7,[BACK_SHELF_X,ROOM.h-0.05,ROOM.z0+1.3],[BACK_SHELF_X,1.2,ROOM.z0],0.7); // 返却棚
const neonLight=new THREE.PointLight('#ff4f9a',2.2,4.5,2);neonLight.position.set(BACK_SHELF_X,2.75,ROOM.z0+0.5);scene.add(neonLight);

// --- 看板・ポスター類 ---
function signCanvas(w,h,draw){return mkCanvas(w,h,draw);}
function plateCanvas(a){
  return signCanvas(512,160,(x,w,h)=>{
    x.fillStyle='#10131c';x.fillRect(0,0,w,h);
    x.fillStyle=a.c;x.fillRect(0,0,16,h);
    x.fillStyle='rgba(255,255,255,.06)';x.fillRect(16,0,w,h*0.5);
    x.fillStyle='#fff';x.textBaseline='middle';x.textAlign='left';
    let fs=58;x.font=`900 ${fs}px "Zen Kaku Gothic New",sans-serif`;while(x.measureText(a.n).width>w-70&&fs>30){fs-=4;x.font=`900 ${fs}px "Zen Kaku Gothic New",sans-serif`;}
    x.fillText(a.n,40,h*0.42);
    x.fillStyle=a.c;x.font='500 22px Oswald,sans-serif';x.fillText(a.e,42,h*0.8);
    x.strokeStyle='rgba(255,255,255,.15)';x.lineWidth=3;x.strokeRect(1.5,1.5,w-3,h-3);
  });
}
// 吊り下げジャンルプレート＋チェーン
const chainLinks=[];
function hangingPlate(a,x,z,y=2.5,w=0.56,ry=0){
  const c=plateCanvas(a);const t=toTex(c);
  const fm=new THREE.MeshLambertMaterial({map:t,emissive:'#ffffff',emissiveMap:t,emissiveIntensity:0.35});
  const dark=lam('#0c0e14');
  const m=new THREE.Mesh(new THREE.BoxGeometry(w,w*0.3125,0.018),[dark,dark,dark,dark,fm,fm]);
  m.position.set(x,y,z);m.rotation.y=ry;scene.add(m);
  const top=y+w*0.156;
  for(const dx of [-w*0.38,w*0.38]){for(let yy=top;yy<ROOM.h;yy+=0.034)chainLinks.push([x+dx*Math.cos(ry),yy,z-dx*Math.sin(ry),chainLinks.length%2]);}
  return m;
}
const FACE_DEFS=[]; // 8面＋返却棚
UNIT_X.forEach((X,ui)=>{
  FACE_DEFS.push({unit:ui,side:-1,pos:new THREE.Vector3(X-0.04,0,UNIT_ZC),rotY:-Math.PI/2});
  FACE_DEFS.push({unit:ui,side:1,pos:new THREE.Vector3(X+0.04,0,UNIT_ZC),rotY:Math.PI/2});
});
// 奥の棚の吊り下げ札：人気順のときは「人気ランキング」、それ以外は「今月で返却」
let backPlate=null, backPlateRank=false;
// rank：true＝人気ランキング / false＝今月で返却 / 文字列＝検索結果の特設棚（検索語）
function setBackPlate(rank){
  if(!backPlate||rank===backPlateRank)return;backPlateRank=rank;
  const a=typeof rank==='string'?{n:`検索結果：${rank}`,e:'SEARCH RESULTS',c:'#4dd4c6'}:rank?{n:'人気ランキング',e:'RANKING',c:'#f6c945'}:{n:'今月で返却',e:'LEAVING THIS MONTH',c:'#ff8787'};
  const fm=backPlate.material[4],t=toTex(plateCanvas(a));fm.map.dispose();fm.map=t;fm.emissiveMap=t;fm.needsUpdate=true;mainDirty=true;
}
function buildPlates(){
FACE_DEFS.forEach((f,i)=>{
  const a=AISLES[i]; f.aisle=a.k;
  const px=f.pos.x+f.side*0.6;
  hangingPlate(a,px,UNIT_Z1+0.25,2.82);
});
backPlate=hangingPlate({n:'今月で返却',e:'LEAVING THIS MONTH',c:'#ff8787'},BACK_SHELF_X-1.2,ROOM.z0+1.3,2.82,0.72);
hangingPlate({n:'店長おすすめ',e:"MANAGER'S PICKS",c:'#ffb547'},TABLE.x,TABLE.z,2.82,0.72);
  const g=new THREE.TorusGeometry(0.011,0.0028,4,8);
  const im=new THREE.InstancedMesh(g,lam('#9aa0ad'),chainLinks.length);
  const o=new THREE.Object3D();
  chainLinks.forEach(([x,y,z,alt],i)=>{o.position.set(x,y,z);o.rotation.set(0,alt?Math.PI/2:0,0);o.scale.set(1,1.5,1);o.updateMatrix();im.setMatrixAt(i,o.matrix);});
  scene.add(im);
}
// レトロ看板
function wallSign(c,w,h,x,y,z,ry,emissive=0.25){
  const t=toTex(c);const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshLambertMaterial({map:t,emissive:'#ffffff',emissiveMap:t,emissiveIntensity:emissive}));
  m.position.set(x,y,z);m.rotation.y=ry;scene.add(m);
  const fr=box(w+0.06,h+0.06,0.03,lam('#0d0f15'));fr.position.copy(m.position);fr.rotation.y=ry;fr.translateZ(-0.018);scene.add(fr);
  return m;
}
let neonMesh;
/* ---------------------------------------------------------------------
   店の外：深夜のスクランブル交差点（全部この場で描いたオリジナル）
   --------------------------------------------------------------------- */
const outside={cars:[],peds:[],screens:[],t:0};
function buildOutside(){
  const Z0=ROOM.z1, CX=0, CZ=Z0+13;         // 交差点の中心
  const g=new THREE.Group();scene.add(g);
  const B=(o={})=>new THREE.MeshBasicMaterial({fog:false,...o});
  // 空
  const sky=mkCanvas(64,512,(x,w,h)=>{const gr=x.createLinearGradient(0,0,0,h);gr.addColorStop(0,'#05060f');gr.addColorStop(.55,'#141a3a');gr.addColorStop(.8,'#3a2550');gr.addColorStop(1,'#6b3a4a');x.fillStyle=gr;x.fillRect(0,0,w,h);});
  const dome=new THREE.Mesh(new THREE.SphereGeometry(260,24,12,0,Math.PI*2,0,Math.PI/2),B({map:toTex(sky),side:THREE.BackSide}));dome.position.set(0,-10,Z0);g.add(dome);
  // 路面（交差点・横断歩道・街灯の光だまり）
  const S=48,PX=1024/S;
  const road=mkCanvas(1024,1024,(x,w,h)=>{
    x.fillStyle='#17191f';x.fillRect(0,0,w,h);
    const R=rng(11);for(let k=0;k<9000;k++){x.fillStyle=`rgba(255,255,255,${R()*0.035})`;x.fillRect(R()*w,R()*h,2,2);}
    const m=v=>v*PX, cx=w/2, cz=m(13); // 店の前の歩道ぎわ = 上端
    // 歩道
    x.fillStyle='#202229';x.fillRect(0,0,w,m(2.2));x.fillRect(0,0,m(S/2-9),m(S));x.fillRect(w-m(S/2-9),0,m(S/2-9),m(S));x.fillRect(0,m(24),w,h);
    x.fillStyle='#3a3d46';x.fillRect(0,m(2.2)-3,w,3);
    // 横断歩道（4辺＋斜め2本）
    x.fillStyle='rgba(205,210,222,.34)';
    const zebra=(x0,z0,x1,z1,width)=>{const L=Math.hypot(x1-x0,z1-z0),n=Math.floor(L/0.9),ux=(x1-x0)/L,uz=(z1-z0)/L;x.save();x.translate(m(x0)+cx,m(z0));x.rotate(Math.atan2(uz,ux));for(let k=0;k<n;k++)x.fillRect(m(k*0.9+0.2),-m(width/2),m(0.48),m(width));x.restore();};
    zebra(-8,4,8,4,3.4);zebra(-8,22,8,22,3.4);zebra(-9.2,5.5,-9.2,20.5,3.4);zebra(9.2,5.5,9.2,20.5,3.4);
    zebra(-7,6,7,20,3.2);zebra(7,6,-7,20,3.2);
    // 車線
    x.strokeStyle='rgba(240,240,240,.5)';x.lineWidth=3;x.setLineDash([m(3),m(3)]);
    for(const zz of [13])for(const [a,b] of [[0,m(S/2-11.5)],[w-m(S/2-11.5),w]]){x.beginPath();x.moveTo(a,m(zz));x.lineTo(b,m(zz));x.stroke();}
    x.beginPath();x.moveTo(cx,m(24));x.lineTo(cx,h);x.stroke();x.setLineDash([]);
    x.fillStyle='rgba(240,240,240,.7)';x.fillRect(cx-m(6),m(24)+m(1.4),m(5.6),m(0.3));
    // 濡れた路面の光
    const glow=(gx,gz,r,c)=>{const gr=x.createRadialGradient(cx+m(gx),m(gz),0,cx+m(gx),m(gz),m(r));gr.addColorStop(0,c);gr.addColorStop(1,'rgba(0,0,0,0)');x.fillStyle=gr;x.fillRect(cx+m(gx-r),m(gz-r),m(r*2),m(r*2));};
    for(const [gx,gz] of [[-11,2],[11,2],[-11,24],[11,24]])glow(gx,gz,5,'rgba(255,200,130,.16)');
    glow(-14,30,10,'rgba(80,160,255,.18)');glow(13,28,9,'rgba(255,60,80,.2)');glow(4,40,10,'rgba(255,120,200,.14)');
  });
  const ground=plane(S,S,B({map:toTex(road)}));ground.rotation.x=-Math.PI/2;ground.position.set(CX,0.01,Z0+S/2);g.add(ground);
  const far=plane(400,300,B({color:'#121318'}));far.rotation.x=-Math.PI/2;far.position.set(0,0,Z0+150);g.add(far);

  // 建物の窓テクスチャ
  const facade=(seed,{bg='#0c0e16',lit=['#c9a46a','#7f97c4','#d8c08e'],cols=8,rows=24,p=0.28,glass=false}={})=>toTex(mkCanvas(256,512,(x,w,h)=>{
    const R=rng(seed);x.fillStyle=bg;x.fillRect(0,0,w,h);
    const cw=w/cols,rh=h/rows;
    for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){const on=R()<p;x.fillStyle=on?lit[(R()*lit.length)|0]:(glass?'#1e2a44':'#0b0d14');x.globalAlpha=on?0.35+R()*0.5:1;x.fillRect(c*cw+5,r*rh+4,cw-10,rh-(glass?5:9));}
    x.globalAlpha=1;if(glass){x.fillStyle='rgba(120,170,255,.08)';for(let k=0;k<6;k++)x.fillRect(R()*w,0,8+R()*20,h);}
  }));
  const FAC=[facade(1),facade(2,{bg:'#0e1220',glass:true,cols:12,rows:40,p:0.3,lit:['#7f9fd8','#a9c0e8']}),facade(3,{cols:6,rows:16,p:0.4,lit:['#d9a86a','#c98a5a']}),facade(4,{bg:'#141722',cols:10,rows:30,p:0.22})];
  const bld=(x,z,w,d,h,fi,rot=0)=>{const t=FAC[fi].clone();t.needsUpdate=true;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(Math.max(1,Math.round(w/5)),Math.max(1,Math.round(h/12)));
    const side=B({map:t}),top=B({color:'#0b0c12'});const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),[side,side,top,top,side,side]);m.position.set(x,h/2,z);m.rotation.y=rot;g.add(m);return m;};
  // 看板・スクリーン
  const neon=(w,h,draw)=>B({map:toTex(mkCanvas(w,h,draw)),transparent:true});
  const sign=(mat,w,h,x,y,z,ry=0)=>{const m=plane(w,h,mat);m.position.set(x,y,z);m.rotation.y=ry;g.add(m);return m;};
  const J='"Zen Kaku Gothic New",sans-serif', D='"Dela Gothic One",sans-serif';
  const screenFrames=[
    (x,w,h)=>{const gr=x.createLinearGradient(0,0,w,h);gr.addColorStop(0,'#2b0a4a');gr.addColorStop(1,'#0a1a4a');x.fillStyle=gr;x.fillRect(0,0,w,h);x.textAlign='center';x.textBaseline='middle';
      for(let b=24;b>0;b-=8){x.shadowColor='#ff5fa8';x.shadowBlur=b;x.fillStyle='#ffb3d6';x.font=`72px ${D}`;x.fillText('今夜、なに観る？',w/2,h*0.42);}x.shadowBlur=0;x.fillStyle='#fff';x.font=`700 30px ${J}`;x.fillText('夜更かしビデオ　深夜2時まで営業中',w/2,h*0.75);},
    (x,w,h)=>{const gr=x.createLinearGradient(0,0,0,h);gr.addColorStop(0,'#ff8a00');gr.addColorStop(1,'#ff2e63');x.fillStyle=gr;x.fillRect(0,0,w,h);x.fillStyle='#fff';x.textAlign='center';x.textBaseline='middle';
      x.font=`92px ${D}`;x.fillText('夜更かし特集',w/2,h*0.42);x.font=`700 34px Oswald,sans-serif`;x.fillText('11.20 FRI — ALL NIGHT',w/2,h*0.76);},
    (x,w,h)=>{x.fillStyle='#050510';x.fillRect(0,0,w,h);const R=rng(9);for(let k=0;k<26;k++){const r=10+R()*70;x.fillStyle=`hsla(${R()*360},90%,60%,.75)`;x.beginPath();x.arc(R()*w,R()*h,r,0,7);x.fill();}
      x.fillStyle='#fff';x.font=`700 40px Oswald,sans-serif`;x.textAlign='center';x.fillText('MIDNIGHT  MUSIC  NOW',w/2,h-40);},
  ];
  OUT_FRAMES=screenFrames;
  const screen=(w,h,x,y,z,ry,start)=>{const c=mkCanvas(512,288,()=>{}),t=toTex(c);const m=sign(B({map:t}),w,h,x,y,z,ry);outside.screens.push({c,t,i:start,n:0});screenFrames[start%3](c.getContext('2d'),512,288);t.needsUpdate=true;return m;};

  // ── 正面奥：大通りが奥へ続く
  bld(-16,Z0+34,14,10,46,0);bld(-6.5,Z0+44,8,10,30,3);bld(7,Z0+46,9,10,38,2);bld(-11,Z0+62,12,12,70,1);bld(10,Z0+64,12,12,90,1);bld(0,Z0+92,20,12,120,1);
  // 左：大型ビジョンのビル群
  const L1=bld(-18,Z0+16,10,14,34,3);
  screen(9,5.2,-12.95,14,Z0+15,Math.PI/2,0);
  screen(6.4,3.6,-12.95,7.5,Z0+20,Math.PI/2,2);
  bld(-20,Z0+4,8,10,22,2);
  screen(8,4.5,7,16,Z0+40.95,Math.PI,1);
  sign(neon(128,512,(x,w,h)=>{x.fillStyle='#0d1a3a';x.fillRect(0,0,w,h);x.fillStyle='#7fd3ff';x.textAlign='center';x.font=`900 72px ${J}`;['カ','ラ','オ','ケ'].forEach((c,i)=>x.fillText(c,w/2,90+i*110));}),1.4,5.6,-15.95,9,Z0+2,Math.PI/2);
  // 右手前：円柱ビル＋縦長の巨大看板（オリジナルのフクロウ）
  const cyl=new THREE.Mesh(new THREE.CylinderGeometry(4.5,4.5,26,28,1,true),B({map:(()=>{const t=FAC[3].clone();t.needsUpdate=true;t.wrapS=THREE.RepeatWrapping;t.repeat.set(4,2);return t;})()}));
  cyl.position.set(15,13,Z0+27);g.add(cyl);
  const owl=mkCanvas(256,768,(x,w,h)=>{const gr=x.createLinearGradient(0,0,0,h);gr.addColorStop(0,'#0c0f2e');gr.addColorStop(1,'#2a0d3a');x.fillStyle=gr;x.fillRect(0,0,w,h);
    x.fillStyle='#ffe066';x.font=`110px ${D}`;x.textAlign='center';x.fillText('11.30',w/2,120);
    x.fillStyle='#8a6cff';x.beginPath();x.ellipse(w/2,330,95,120,0,0,7);x.fill();
    for(const sx of [-42,42]){x.fillStyle='#fff';x.beginPath();x.arc(w/2+sx,300,36,0,7);x.fill();x.fillStyle='#111';x.beginPath();x.arc(w/2+sx,300,16,0,7);x.fill();}
    x.fillStyle='#ffb000';x.beginPath();x.moveTo(w/2-12,345);x.lineTo(w/2+12,345);x.lineTo(w/2,372);x.fill();
    x.fillStyle='#fff';x.font=`900 64px ${J}`;['夜','更','か','し','祭'].forEach((c,i)=>x.fillText(c,w/2,500+i*58));});
  const bb=sign(B({map:toTex(owl)}),5,15,15,16,Z0+22.4,Math.PI*0.92);
  // 右手前：低層の赤い看板の店
  bld(18,Z0+17,10,10,7,2);
  sign(neon(1024,256,(x,w,h)=>{x.fillStyle='#d90429';x.fillRect(0,0,w,h);x.strokeStyle='#fff';x.lineWidth=10;x.strokeRect(14,14,w-28,h-28);x.fillStyle='#fff';x.textAlign='center';x.textBaseline='middle';x.font=`900 130px ${J}`;x.fillText('ドラッグ ヨアケ',w/2,h/2+6);}),8,2,13.2,5.6,Z0+12.5,-Math.PI/2);
  // 右奥：高架の駅（緑の帯）
  const rail=box(60,1.6,5,B({color:'#3b4a40'}));rail.position.set(40,6.4,Z0+40);g.add(rail);
  for(let k=0;k<6;k++){const pl=box(1,5.6,1,B({color:'#2a2f2b'}));pl.position.set(14+k*9,2.8,Z0+40);g.add(pl);}
  sign(neon(1024,96,(x,w,h)=>{x.fillStyle='#1d6b3a';x.fillRect(0,0,w,h);x.fillStyle='#fff';x.font=`900 64px ${J}`;x.textAlign='center';x.textBaseline='middle';x.fillText('夜 更 坂 駅',w/2,h/2+3);}),14,1.3,22,6.4,Z0+37.45,Math.PI);
  bld(30,Z0+55,14,14,80,1);bld(24,Z0+30,8,8,24,0);
  // 小さなネオン看板
  [['居酒屋','#ff6b6b',-13.3,4,Z0+28],['24h','#4dd2ff',-13.3,3.2,Z0+24],['BAR','#ffd43b',13.3,8.5,Z0+31]].forEach(([t,c,x0,y0,z0])=>{
    sign(neon(256,128,(x,w,h)=>{x.textAlign='center';x.textBaseline='middle';x.font=`900 64px ${J}`;for(let b=20;b>0;b-=7){x.shadowColor=c;x.shadowBlur=b;x.fillStyle='#fff';x.fillText(t,w/2,h/2);}}),2,1,x0,y0,z0,x0<0?Math.PI/2:-Math.PI/2);});

  // 街灯・信号・街路樹
  const glowTex=toTex(mkCanvas(64,64,(x,w,h)=>{const gr=x.createRadialGradient(32,32,0,32,32,32);gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(.25,'rgba(255,255,255,.6)');gr.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=gr;x.fillRect(0,0,w,h);}));
  const glow=(x,y,z,c,sz)=>{const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:c,transparent:true,depthWrite:false,fog:false,blending:THREE.AdditiveBlending}));sp.position.set(x,y,z);sp.scale.set(sz,sz,1);g.add(sp);return sp;};
  const poleM=B({color:'#3a3f4a'});
  for(const [x,z] of [[-11,Z0+2],[11,Z0+2],[-11,Z0+24],[11,Z0+24]]){const pl=box(0.18,6,0.18,poleM);pl.position.set(x,3,z);g.add(pl);glow(x,6,z,'#ffd9a0',2.6);}
  outside.signals=[];
  for(const [x,z,ry] of [[-10,Z0+3,0],[10,Z0+3,0],[-10,Z0+23,Math.PI],[10,Z0+23,Math.PI]]){
    const pl=box(0.14,4.2,0.14,poleM);pl.position.set(x,2.1,z);g.add(pl);
    const hd=box(0.9,0.32,0.3,B({color:'#1b1e24'}));hd.position.set(x,4.3,z);hd.rotation.y=ry;g.add(hd);
    const red=glow(x+0.25*(ry?1:-1),4.3,z+(ry?-0.2:0.2),'#ff3344',0.9),grn=glow(x-0.25*(ry?1:-1),4.3,z+(ry?-0.2:0.2),'#33ff99',0.9);
    const ped=glow(x+(x<0?1.2:-1.2),2.6,z+(ry?-0.2:0.2),'#33ff99',0.6);outside.signals.push({red,grn,ped});
  }
  const leafM=B({color:'#10261a'});
  for(const [x,z] of [[-13.5,Z0+9],[-13.5,Z0+18],[13.5,Z0+8],[12.5,Z0+35],[-9,Z0+30],[9,Z0+30]]){const tr=box(0.25,2.6,0.25,B({color:'#2a1f18'}));tr.position.set(x,1.3,z);g.add(tr);
    for(let k=0;k<3;k++){const l=new THREE.Mesh(new THREE.IcosahedronGeometry(1.2+k*0.2,0),leafM);l.position.set(x+(k-1)*0.6,3+k*0.5,z+(k%2?0.4:-0.4));g.add(l);}}
  // 車（ゆっくり流れる）
  const carM=[B({color:'#e9b200'}),B({color:'#c9ccd6'}),B({color:'#22262e'}),B({color:'#3d7a4f'})];
  const mkCar=(len,col)=>{const c=new THREE.Group();const body=box(len,1.1,1.8,carM[col]);body.position.y=0.75;c.add(body);const cab=box(len*0.55,0.6,1.6,B({color:'#0e1118'}));cab.position.set(-len*0.05,1.5,0);c.add(cab);
    c.add(Object.assign(glow(len/2,0.8,0.6,'#fff6d8',1.2),{}));c.add(glow(len/2,0.8,-0.6,'#fff6d8',1.2));c.add(glow(-len/2,0.8,0.6,'#ff2840',0.8));c.add(glow(-len/2,0.8,-0.6,'#ff2840',0.8));g.add(c);return c;};
  [[4.2,0,8,1],[4.2,1,10.5,-1],[11,3,8,1],[4.2,2,10.5,-1],[4.2,1,8,1]].forEach(([len,col,lz,dir],k)=>{const c=mkCar(len,col);c.rotation.y=dir>0?0:Math.PI;outside.cars.push({c,z:Z0+lz+5,dir,x:-40+k*19,sp:4+(k%3)*1.5});});
  // 通行人（シルエット）
  const pedM=[B({color:'#07080c'}),B({color:'#0d0f15'}),B({color:'#14161e'})];
  const R=rng(5);
  for(let k=0;k<26;k++){const p=new THREE.Group();const b=box(0.42,1.15,0.28,pedM[k%3]);b.position.y=0.95;p.add(b);const hd=new THREE.Mesh(new THREE.SphereGeometry(0.13,8,6),pedM[k%3]);hd.position.y=1.66;p.add(hd);const lg=box(0.32,0.5,0.22,pedM[(k+1)%3]);lg.position.y=0.25;p.add(lg);
    const path=[[-7,Z0+6,7,Z0+20],[7,Z0+6,-7,Z0+20],[-8,Z0+4,8,Z0+4],[-9.2,Z0+6,-9.2,Z0+20],[9.2,Z0+6,9.2,Z0+20],[-8,Z0+22,8,Z0+22]][k%6];
    const u=R(),dir=R()<.5?1:-1;g.add(p);outside.peds.push({p,path,u,dir,sp:0.05+R()*0.04,off:(R()-.5)*1.6});}
  outside.group=g;outside.dome=dome;
}
function updateOutside(dt,now){
  if(!outside.group||outside.photo)return;
  // 正面を向いているときだけ動かす（軽量化）
  const fz=-Math.cos(P.yaw);if(S.phase==='store'&&fz<0.2&&P.z<ROOM.z1-6)return;
  for(const c of outside.cars){c.x+=c.dir*c.sp*dt;if(c.x>45)c.x=-45;if(c.x<-45)c.x=45;c.c.position.set(c.x,0,c.z);}
  const walk=(Math.floor(now/20000)%2)===0; // 20秒ごとに歩行者用信号が切り替わる
  for(const s of outside.signals){s.red.visible=walk;s.grn.visible=!walk;s.ped.visible=walk;}
  for(const q of outside.peds){if(walk)q.u+=q.dir*q.sp*dt;if(q.u>1){q.u=1;q.dir=-1;}if(q.u<0){q.u=0;q.dir=1;}
    const [x0,z0,x1,z1]=q.path,nx=-(z1-z0),nz=x1-x0,L=Math.hypot(nx,nz);q.p.position.set(x0+(x1-x0)*q.u+nx/L*q.off,0,z0+(z1-z0)*q.u+nz/L*q.off);q.p.rotation.y=Math.atan2(x1-x0,z1-z0)*(q.dir>0?1:-1);}
  outside.t+=dt;if(outside.t>7){outside.t=0;for(const sc of outside.screens){sc.i=(sc.i+1)%3;screenFrames3(sc);}}
}
function screenFrames3(sc){const x=sc.c.getContext('2d');x.clearRect(0,0,512,288);OUT_FRAMES[sc.i](x,512,288);sc.t.needsUpdate=true;}
let OUT_FRAMES=[];
function buildStaticSigns(){
const hoursC=signCanvas(512,640,(x,w,h)=>{
  x.fillStyle='#f3ead2';x.fillRect(0,0,w,h);
  x.fillStyle='#1d3f8f';x.fillRect(0,0,w,120);
  x.fillStyle='#fff';x.textAlign='center';x.textBaseline='middle';x.font='900 58px "Zen Kaku Gothic New",sans-serif';x.fillText('営業時間',w/2,62);
  x.fillStyle='#c92a2a';x.font='72px "Dela Gothic One",sans-serif';x.fillText('10:00',w/2,215);
  x.fillStyle='#333';x.font='900 40px "Zen Kaku Gothic New",sans-serif';x.fillText('〜',w/2,290);
  x.fillStyle='#c92a2a';x.font='72px "Dela Gothic One",sans-serif';x.fillText('翌 2:00',w/2,365);
  x.fillStyle='#1d3f8f';x.font='900 44px "Zen Kaku Gothic New",sans-serif';x.fillText('年中無休',w/2,470);
  x.fillStyle='#555';x.font='500 26px "Zen Kaku Gothic New",sans-serif';x.fillText('深夜0時以降の返却は',w/2,550);x.fillText('入口の返却BOXへどうぞ',w/2,588);
  x.strokeStyle='#1d3f8f';x.lineWidth=10;x.strokeRect(5,5,w-10,h-10);
});
const priceC=signCanvas(1024,560,(x,w,h)=>{
  x.fillStyle='#14213d';x.fillRect(0,0,w,h);
  x.fillStyle='#ffd43b';x.fillRect(0,0,w,110);
  x.fillStyle='#14213d';x.textAlign='center';x.textBaseline='middle';x.font='900 64px "Zen Kaku Gothic New",sans-serif';x.fillText('レンタル料金のご案内',w/2,58);
  const rows=[['新作','1泊2日','¥390'],['準新作','2泊3日','¥290'],['旧作','7泊8日','¥110']];
  rows.forEach(([a,b,c],i)=>{const y=180+i*105;x.fillStyle=['#ff6b6b','#ffa94d','#69db7c'][i];x.beginPath();x.roundRect(60,y-38,190,76,14);x.fill();
    x.fillStyle='#14213d';x.font='900 42px "Zen Kaku Gothic New",sans-serif';x.fillText(a,155,y);
    x.fillStyle='#fff';x.textAlign='left';x.font='700 44px "Zen Kaku Gothic New",sans-serif';x.fillText(b,300,y);
    x.textAlign='right';x.fillStyle='#ffd43b';x.font='70px "Dela Gothic One",sans-serif';x.fillText(c,w-70,y);x.textAlign='center';});
  x.fillStyle='rgba(255,255,255,.7)';x.font='500 28px "Zen Kaku Gothic New",sans-serif';x.fillText('※ 料金は架空のものです ／ 会員証をご提示ください',w/2,h-38);
});
const nightC=signCanvas(512,512,(x,w,h)=>{
  x.fillStyle='#1b1030';x.fillRect(0,0,w,h);
  for(let i=0;i<40;i++){x.fillStyle=`rgba(255,255,255,${Math.random()*0.6})`;x.fillRect(Math.random()*w,Math.random()*h*0.5,2,2);}
  x.fillStyle='#ffe066';x.beginPath();x.arc(w*0.75,h*0.2,48,0,7);x.fill();x.fillStyle='#1b1030';x.beginPath();x.arc(w*0.7,h*0.17,44,0,7);x.fill();
  x.textAlign='center';x.textBaseline='middle';x.fillStyle='#ff8fc0';x.font='76px "Dela Gothic One",sans-serif';x.fillText('深夜割',w/2,h*0.45);
  x.fillStyle='#fff';x.font='900 40px "Zen Kaku Gothic New",sans-serif';x.fillText('23時以降の旧作',w/2,h*0.63);
  x.fillStyle='#ffe066';x.font='86px "Dela Gothic One",sans-serif';x.fillText('半額',w/2,h*0.8);
  x.strokeStyle='#ff8fc0';x.lineWidth=8;x.strokeRect(10,10,w-20,h-20);
});
const memberC=signCanvas(512,320,(x,w,h)=>{
  x.fillStyle='#fff';x.fillRect(0,0,w,h);x.fillStyle='#e8590c';x.fillRect(0,0,w,80);
  x.fillStyle='#fff';x.textAlign='center';x.textBaseline='middle';x.font='900 42px "Zen Kaku Gothic New",sans-serif';x.fillText('会員証 新規発行',w/2,42);
  x.fillStyle='#222';x.font='700 34px "Zen Kaku Gothic New",sans-serif';x.fillText('入会金・年会費 無料',w/2,150);
  x.fillStyle='#e8590c';x.font='54px "Dela Gothic One",sans-serif';x.fillText('レジで 3分',w/2,235);
});
  wallSign(hoursC,0.62,0.78,ROOM.x1-0.02,1.75,0.5,-Math.PI/2,0.3);
  wallSign(priceC,1.5,0.82,ROOM.x1-0.02,2.3,2.7,-Math.PI/2,0.35);
  wallSign(nightC,0.7,0.7,ROOM.x1-0.02,1.6,-1.2,-Math.PI/2,0.3);
  wallSign(memberC,0.8,0.5,2.8,1.9,ROOM.z1-0.02,Math.PI,0.3);
  // ネオン
  const nc=mkCanvas(1024,200,(x,w,h)=>{x.font='900 104px "Zen Kaku Gothic New",sans-serif';x.textAlign='center';x.textBaseline='middle';
    for(let b=26;b>0;b-=8){x.shadowColor='#ff4f9a';x.shadowBlur=b;x.fillStyle='#ff9ccf';x.fillText('夜更かしビデオ',w/2,h/2);}x.shadowBlur=0;x.fillStyle='#fff3fa';x.fillText('夜更かしビデオ',w/2,h/2);});
  neonMesh=plane(4.2,0.82,new THREE.MeshBasicMaterial({map:toTex(nc),transparent:true,depthWrite:false}));neonMesh.position.set(BACK_SHELF_X,2.85,ROOM.z0+0.04);scene.add(neonMesh);
  const oc=mkCanvas(256,128,(x,w,h)=>{x.font='700 76px Oswald,sans-serif';x.textAlign='center';x.textBaseline='middle';for(let b=20;b>0;b-=6){x.shadowColor='#4dd2ff';x.shadowBlur=b;x.fillStyle='#9be7ff';x.fillText('OPEN',w/2,h/2);}});
  const open=plane(0.7,0.35,new THREE.MeshBasicMaterial({map:toTex(oc),transparent:true,depthWrite:false}));open.position.set(-1.6,2.4,ROOM.z1-0.04);open.rotation.y=Math.PI;scene.add(open);
  // 入口：ガラスの自動ドア（向こうに夜のスクランブル交差点）
  {
    const frameM=lam('#8c95a8');
    const fr=(w,h,x,y)=>{const b=box(w,h,0.06,frameM);b.position.set(x,y,ROOM.z1-0.02);scene.add(b);};
    fr(2.08,0.08,0,2.42);fr(0.06,2.44,-1.02,1.2);fr(0.06,2.44,1.02,1.2);fr(0.04,2.36,0,1.18);
    const glassM=new THREE.MeshBasicMaterial({color:'#9fc4ff',transparent:true,opacity:0.07,depthWrite:false});
    for(const x of [-0.5,0.5]){const g=plane(0.98,2.36,glassM);g.position.set(x,1.19,ROOM.z1-0.025);g.rotation.y=Math.PI;scene.add(g);}
    const st=mkCanvas(256,96,(x,w,h)=>{x.fillStyle='rgba(255,255,255,.88)';x.fillRect(0,0,w,h);x.fillStyle='#1d3557';x.textAlign='center';x.textBaseline='middle';x.font='900 40px "Zen Kaku Gothic New",sans-serif';x.fillText('自動ドア',w/2,h/2+2);});
    for(const x of [-0.5,0.5]){const d=plane(0.32,0.12,new THREE.MeshBasicMaterial({map:toTex(st),transparent:true}));d.position.set(x,1.25,ROOM.z1-0.03);d.rotation.y=Math.PI;scene.add(d);}
    buildOutside();
  }
  const mat=plane(1.8,0.9,lam('#2b2f3d'));mat.rotation.x=-Math.PI/2;mat.position.set(0,0.006,ROOM.z1-0.6);scene.add(mat);
}

/* ---------------------------------------------------------------------
   レジカウンター＆店員
   --------------------------------------------------------------------- */
const clickables=[];
const COUNTER={x:6.3,z:2.7,w:0.7,l:2.4,h:1.0};
let clerk, clerkParts={};
function tentPop(text,sub,color,x,z){
  const c=mkCanvas(256,160,(g,w,h)=>{g.fillStyle='#fff';g.fillRect(0,0,w,h);g.fillStyle=color;g.fillRect(0,0,w,34);g.fillStyle='#fff';g.font='700 22px Oswald,sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText(sub,w/2,18);
    g.fillStyle='#222';g.font='900 46px "Zen Kaku Gothic New",sans-serif';g.fillText(text,w/2,96);g.strokeStyle=color;g.lineWidth=6;g.strokeRect(3,3,w-6,h-6);});
  const t=toTex(c);const mt=lam('#fff',{map:t,side:THREE.DoubleSide});
  const grp=new THREE.Group();grp.position.set(x,COUNTER.h+0.005,z);grp.rotation.y=-Math.PI/2;
  for(const s of [1,-1]){const p=plane(0.22,0.14,mt);p.position.set(0,0.065,s*0.03);p.rotation.x=s*-0.4;if(s<0)p.rotation.y=Math.PI;grp.add(p);}
  scene.add(grp);
}
function buildCounter(){
  const g=new THREE.Group();g.position.set(COUNTER.x,0,COUNTER.z);scene.add(g);
  const front=mkCanvas(1024,256,(x,w,h)=>{const gr=x.createLinearGradient(0,0,0,h);gr.addColorStop(0,'#5a3d2b');gr.addColorStop(1,'#3a271b');x.fillStyle=gr;x.fillRect(0,0,w,h);
    for(let i=0;i<w;i+=48){x.fillStyle='rgba(0,0,0,.12)';x.fillRect(i,0,2,h);}
    x.fillStyle='#ffb547';x.fillRect(0,40,w,8);x.font='700 54px Oswald,sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillStyle='#f5e6c8';x.fillText('RENTAL  ·  RETURN  COUNTER',w/2,130);
    x.font='700 34px "Zen Kaku Gothic New",sans-serif';x.fillStyle='#ffcf87';x.fillText('レンタル・返却・ご相談はこちら',w/2,195);});
  const ft=toTex(front);const wood=lam('#4a3324');
  const body=new THREE.Mesh(new THREE.BoxGeometry(COUNTER.w,COUNTER.h-0.04,COUNTER.l),[wood,lam('#fff',{map:ft}),wood,wood,wood,wood]);
  body.rotation.y=0;body.position.y=(COUNTER.h-0.04)/2;
  // 前面(-x)にテクスチャ: BoxGeometry index1 = -x
  g.add(body);
  const top=box(COUNTER.w+0.08,0.05,COUNTER.l+0.08,lam('#9c8e78'));top.position.y=COUNTER.h-0.015;g.add(top);
  contactShadow(g,0,0,COUNTER.w+0.5,COUNTER.l+0.5);
  const y=COUNTER.h+0.01;
  // レジスター
  const reg=new THREE.Group();reg.position.set(0.05,y,-0.6);g.add(reg);
  const rb=box(0.32,0.12,0.3,lam('#2a2d36'));rb.position.y=0.06;reg.add(rb);
  const keys=box(0.24,0.02,0.12,lam('#9aa0ad'));keys.position.set(-0.02,0.13,0.05);keys.rotation.x=-0.25;reg.add(keys);
  const scr=mkCanvas(256,128,(x,w,h)=>{x.fillStyle='#0b1f12';x.fillRect(0,0,w,h);x.fillStyle='#5cff8a';x.font='700 44px Oswald,sans-serif';x.textAlign='right';x.textBaseline='middle';x.fillText('¥ 390',w-16,h*0.62);x.font='500 20px Oswald,sans-serif';x.textAlign='left';x.fillText('TOTAL',14,26);});
  const rs=new THREE.Mesh(new THREE.BoxGeometry(0.2,0.1,0.02),[lam('#222'),lam('#222'),lam('#222'),lam('#222'),new THREE.MeshBasicMaterial({map:toTex(scr)}),lam('#222')]);
  rs.position.set(0,0.22,-0.05);rs.rotation.y=-Math.PI/2;rs.rotation.order='YXZ';rs.rotation.x=-0.2;reg.add(rs);
  const pole=box(0.02,0.08,0.02,lam('#222'));pole.position.set(0,0.16,-0.05);reg.add(pole);
  // お客様向けモニター
  const mon=mkCanvas(512,320,(x,w,h)=>{const gr=x.createLinearGradient(0,0,w,h);gr.addColorStop(0,'#12244a');gr.addColorStop(1,'#2a1240');x.fillStyle=gr;x.fillRect(0,0,w,h);
    x.fillStyle='#ffb547';x.font='700 26px Oswald,sans-serif';x.fillText('YOFUKASHI VIDEO',24,44);
    x.fillStyle='#fff';x.font='900 46px "Zen Kaku Gothic New",sans-serif';x.fillText('いらっしゃいませ',24,130);
    x.font='500 26px "Zen Kaku Gothic New",sans-serif';x.fillStyle='#cfd6ff';x.fillText('会員証をスキャンしてください',24,190);
    x.fillStyle='#5cff8a';x.fillRect(24,230,w-48,6);x.fillStyle='rgba(255,255,255,.5)';x.font='500 22px Oswald,sans-serif';x.fillText('LANE 01  ·  OPEN',24,280);});
  const monM=new THREE.Group();monM.position.set(-0.05,y,0.35);g.add(monM);
  const stand=box(0.04,0.18,0.04,lam('#1d1f26'));stand.position.y=0.09;monM.add(stand);
  const sb=box(0.16,0.015,0.12,lam('#1d1f26'));sb.position.y=0.008;monM.add(sb);
  const scrM=new THREE.Mesh(new THREE.BoxGeometry(0.36,0.23,0.025),[lam('#111'),lam('#111'),lam('#111'),lam('#111'),new THREE.MeshBasicMaterial({map:toTex(mon)}),lam('#111')]);
  scrM.position.y=0.28;scrM.rotation.y=-Math.PI/2+0.25;monM.add(scrM);
  // ベル
  const bell=new THREE.Group();bell.position.set(-0.22,y,-0.15);g.add(bell);
  const bb=new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.055,0.015,20),lam('#222'));bb.position.y=0.008;bell.add(bb);
  const bd=new THREE.Mesh(new THREE.SphereGeometry(0.045,20,10,0,Math.PI*2,0,Math.PI/2),new THREE.MeshPhongMaterial({color:'#d4a63a',shininess:90,specular:'#fff3c4'}));bd.position.y=0.015;bell.add(bd);
  const bk=new THREE.Mesh(new THREE.SphereGeometry(0.008,8,6),lam('#222'));bk.position.y=0.065;bell.add(bk);
  bell.traverse(o=>{if(o.isMesh){o.userData.clerk=true;clickables.push(o);}});
  // レンタル袋
  for(let i=0;i<4;i++){const bag=box(0.22,0.012,0.3,lam(i%2?'#2b3a6b':'#ffb547'));bag.position.set(0.18,y+0.006+i*0.012,0.85);bag.rotation.y=(i-1.5)*0.06;g.add(bag);}
  // カードリーダー
  const cr=box(0.08,0.03,0.12,lam('#30333d'));cr.position.set(-0.2,y+0.015,-0.85);g.add(cr);
  // 卓上POP
  tentPop('貸出・返却','RENTAL / RETURN','#1c7ed6',COUNTER.x-0.25,COUNTER.z-0.95);
  tentPop('おすすめ相談','ASK OUR STAFF','#e8590c',COUNTER.x-0.25,COUNTER.z+0.65);
  // 返却BOX
  const rc=mkCanvas(256,384,(x,w,h)=>{x.fillStyle='#1d3f8f';x.fillRect(0,0,w,h);x.fillStyle='#fff';x.textAlign='center';x.textBaseline='middle';x.font='900 56px "Zen Kaku Gothic New",sans-serif';x.fillText('返却',w/2,150);x.fillText('BOX',w/2,215);
    x.font='700 22px Oswald,sans-serif';x.fillStyle='#ffd43b';x.fillText('RETURN',w/2,270);x.fillStyle='#0a1530';x.fillRect(40,40,w-80,30);x.fillStyle='rgba(255,255,255,.7)';x.font='500 18px "Zen Kaku Gothic New",sans-serif';x.fillText('24時間受付',w/2,330);});
  const rbm=lam('#1d3f8f');const rbox=new THREE.Mesh(new THREE.BoxGeometry(0.5,0.78,0.45),[rbm,rbm,rbm,rbm,lam('#fff',{map:toTex(rc)}),rbm]);
  rbox.position.set(4.9,0.39,4.55);scene.add(rbox);contactShadow(scene,4.9,4.55,0.8,0.8);
  rbox.rotation.y=Math.PI*0.75;
  // スタッフ用モニター（店員側を向く）と青白い照り返し
  const smc=mkCanvas(256,160,(x,w,h)=>{x.fillStyle='#0d1b33';x.fillRect(0,0,w,h);x.fillStyle='#9cc4ff';x.font='700 16px Oswald,sans-serif';x.fillText('POS  ·  RENTAL SYSTEM',12,22);x.fillStyle='rgba(156,196,255,.5)';for(let i=0;i<7;i++)x.fillRect(12,40+i*14,60+((i*37)%150),6);x.fillStyle='#e8f0ff';x.fillRect(12,142,w-24,4);});
  const smM=new THREE.Mesh(new THREE.BoxGeometry(0.34,0.22,0.03),[lam('#111'),lam('#111'),lam('#111'),lam('#111'),new THREE.MeshBasicMaterial({map:toTex(smc)}),lam('#111')]);
  smM.position.set(0.22,y+0.25,-0.62);smM.rotation.y=Math.PI/2-0.6;g.add(smM);
  const sst=box(0.04,0.14,0.04,lam('#1d1f26'));sst.position.set(0.22,y+0.07,-0.62);g.add(sst);
  const glow=new THREE.PointLight('#8fb8ff',1.0,1.6,2);glow.position.set(0.45,y+0.32,-0.3);g.add(glow);
  // 店員
  clerk=buildClerk();clerk.position.set(COUNTER.x+0.9,0,COUNTER.z);clerk.rotation.y=-Math.PI/2;scene.add(clerk);
  clerk.traverse(o=>{if(o.isMesh){o.userData.clerk=true;clickables.push(o);}});
  const bubble=new THREE.Sprite(new THREE.SpriteMaterial({map:toTex(mkCanvas(512,150,(x,w,h)=>{
    x.fillStyle='rgba(255,255,255,.96)';x.beginPath();x.roundRect(4,4,w-8,h-40,34);x.fill();x.beginPath();x.moveTo(w/2-18,h-38);x.lineTo(w/2,h-6);x.lineTo(w/2+18,h-38);x.fill();
    x.fillStyle='#1b1b1b';x.font='900 44px "Zen Kaku Gothic New",sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText('……いらっしゃいませ。',w/2,(h-36)/2);})),depthTest:false,transparent:true}));
  bubble.scale.set(1.3,0.38,1);bubble.position.set(COUNTER.x+0.85,2.18,COUNTER.z);bubble.userData.clerk=true;scene.add(bubble);clickables.push(bubble);
  clerkParts.bubble=bubble;
}
// 写実寄りの顔テクスチャ（SphereGeometryのUV：正面は u=0.25）
function faceCanvas(blink){
  return mkCanvas(512,256,(x,w,h)=>{
    x.fillStyle='#c8a089';x.fillRect(0,0,w,h);
    const cx=w*0.25, ey=h*0.485;
    let g=x.createRadialGradient(cx,h*0.5,4,cx,h*0.5,w*0.17);g.addColorStop(0,'#d8b49c');g.addColorStop(1,'rgba(200,160,137,0)');x.fillStyle=g;x.fillRect(0,0,w,h);
    g=x.createRadialGradient(cx,ey-40,2,cx,ey-40,40);g.addColorStop(0,'rgba(235,205,185,.35)');g.addColorStop(1,'rgba(235,205,185,0)');x.fillStyle=g;x.fillRect(cx-45,ey-85,90,80);
    g=x.createLinearGradient(0,h*0.66,0,h*0.92);g.addColorStop(0,'rgba(110,70,55,0)');g.addColorStop(1,'rgba(100,64,50,.5)');x.fillStyle=g;x.fillRect(0,h*0.62,w,h*0.38);
    for(const s of [-1,1]){g=x.createLinearGradient(cx+s*34,0,cx+s*80,0);g.addColorStop(0,'rgba(100,64,50,0)');g.addColorStop(1,'rgba(100,64,50,.4)');x.fillStyle=g;x.fillRect(Math.min(cx+s*34,cx+s*80),0,46,h);}
    for(const s of [-1,1]){g=x.createRadialGradient(cx+s*33,ey+32,2,cx+s*33,ey+32,22);g.addColorStop(0,'rgba(120,76,60,.25)');g.addColorStop(1,'rgba(120,76,60,0)');x.fillStyle=g;x.fillRect(cx+s*33-24,ey+8,48,48);}
    for(const s of [-1,1]){
      const ex=cx+s*26;
      g=x.createRadialGradient(ex,ey+7,1,ex,ey+7,14);g.addColorStop(0,'rgba(90,64,88,.45)');g.addColorStop(1,'rgba(90,64,88,0)');x.fillStyle=g;x.beginPath();x.ellipse(ex,ey+7,15,6.5,0,0,7);x.fill();
      g=x.createRadialGradient(ex,ey-2,2,ex,ey-2,15);g.addColorStop(0,'rgba(110,72,62,.3)');g.addColorStop(1,'rgba(110,72,62,0)');x.fillStyle=g;x.beginPath();x.ellipse(ex,ey-2,16,9,0,0,7);x.fill();
      if(blink){x.strokeStyle='#24170f';x.lineWidth=2.2;x.beginPath();x.moveTo(ex-11,ey+1);x.quadraticCurveTo(ex,ey+3.5,ex+11,ey+0.5);x.stroke();}
      else{
        x.save();x.beginPath();x.moveTo(ex-11,ey+0.5);x.quadraticCurveTo(ex-2,ey-5,ex+11,ey-0.5);x.quadraticCurveTo(ex+1,ey+4.5,ex-11,ey+0.5);x.closePath();
        x.fillStyle='#e2d8cc';x.fill();x.clip();
        x.fillStyle='#24180f';x.beginPath();x.arc(ex-s*0.6,ey,4.8,0,7);x.fill();
        x.fillStyle='#0b0807';x.beginPath();x.arc(ex-s*0.6,ey,2.1,0,7);x.fill();
        x.fillStyle='rgba(0,0,0,.4)';x.fillRect(ex-12,ey-7,24,4.2);
        x.restore();
        x.strokeStyle='#120b08';x.lineWidth=3;x.beginPath();x.moveTo(ex-11.5,ey+0.5);x.quadraticCurveTo(ex-2,ey-5.6,ex+11.5,ey-0.6);x.stroke();
        x.strokeStyle='rgba(60,38,30,.45)';x.lineWidth=1;x.beginPath();x.moveTo(ex-10,ey+1.4);x.quadraticCurveTo(ex+1,ey+5,ex+10.5,ey+0.6);x.stroke();
        x.fillStyle='rgba(255,255,255,.55)';x.fillRect(ex-s*0.6+1.2,ey-2.4,1.3,1.3);
      }
      x.strokeStyle='#160d0a';x.lineWidth=3.2;x.lineCap='round';x.beginPath();x.moveTo(ex-s*12,ey-12);x.quadraticCurveTo(ex,ey-14,ex+s*12,ey-11.5);x.stroke();
    }
    g=x.createLinearGradient(cx-6,0,cx+6,0);g.addColorStop(0,'rgba(110,70,55,.28)');g.addColorStop(.5,'rgba(255,235,215,.12)');g.addColorStop(1,'rgba(110,70,55,.28)');x.fillStyle=g;x.fillRect(cx-6,ey+3,12,27);
    x.fillStyle='rgba(84,52,42,.6)';x.beginPath();x.ellipse(cx-4,ey+31,2.6,1.5,0.2,0,7);x.fill();x.beginPath();x.ellipse(cx+4,ey+31,2.6,1.5,-0.2,0,7);x.fill();
    x.strokeStyle='rgba(100,64,50,.35)';x.lineWidth=1.2;x.beginPath();x.moveTo(cx-7,ey+29);x.quadraticCurveTo(cx,ey+34,cx+7,ey+29);x.stroke();
    x.fillStyle='rgba(100,64,50,.15)';x.fillRect(cx-1.5,ey+34,3,11);
    const my=ey+49;
    x.strokeStyle='#4e2a24';x.lineWidth=2.4;x.beginPath();x.moveTo(cx-12,my);x.quadraticCurveTo(cx,my+0.8,cx+12,my);x.stroke();
    x.fillStyle='rgba(140,84,74,.35)';x.beginPath();x.ellipse(cx,my+3.6,8,2.4,0,0,7);x.fill();
    g=x.createRadialGradient(cx,my+22,2,cx,my+22,18);g.addColorStop(0,'rgba(100,64,50,.28)');g.addColorStop(1,'rgba(100,64,50,0)');x.fillStyle=g;x.fillRect(cx-20,my+4,40,36);
    const R=rng(9);for(let i=0;i<2600;i++){x.fillStyle=`rgba(${R()<.5?255:60},${R()<.5?220:40},${R()<.5?200:30},${R()*0.05})`;x.fillRect(R()*w,R()*h,1,1);}
  });
}
// チラズアート風：7頭身・PS2風ローポリの深夜バイト店員
function buildClerk(){
  const g=new THREE.Group();
  const M=(c,o={})=>new THREE.MeshLambertMaterial({color:c,...o});
  const skin=M('#c39c84',{emissive:'#2a160c',emissiveIntensity:0.35}), navy=M('#1d2537'), navyL=M('#2a3450'), pants=M('#1e1f24'), shoe=M('#121214'), black=M('#151518');
  const hairM=new THREE.MeshPhongMaterial({color:'#0d0d10',shininess:26,specular:new THREE.Color('#2b2b34'),side:THREE.DoubleSide});
  for(const s of [-1,1]){
    const l=new THREE.Mesh(new THREE.CylinderGeometry(0.072,0.056,0.84,8),pants);l.position.set(s*0.088,0.44,0);g.add(l);
    const sh=new THREE.Mesh(new THREE.BoxGeometry(0.1,0.07,0.25),shoe);sh.position.set(s*0.088,0.035,0.04);g.add(sh);
  }
  const hip=new THREE.Mesh(new THREE.BoxGeometry(0.33,0.17,0.2),pants);hip.position.y=0.9;g.add(hip);
  // 胴体（呼吸）
  const chest=new THREE.Group();chest.position.y=0.88;g.add(chest);
  const tg=new THREE.CylinderGeometry(0.178,0.152,0.55,10);tg.scale(1,1,0.62);
  const torso=new THREE.Mesh(tg,navy);torso.position.y=0.28;chest.add(torso);
  const sg=new THREE.SphereGeometry(0.2,10,6,0,Math.PI*2,0,Math.PI/2);sg.scale(1.06,0.3,0.6);
  const shoulders=new THREE.Mesh(sg,navy);shoulders.position.y=0.53;chest.add(shoulders);
  const collar=new THREE.Mesh(new THREE.TorusGeometry(0.062,0.017,5,12),navyL);collar.rotation.x=Math.PI/2;collar.position.set(0,0.588,0.008);chest.add(collar);
  for(const s of [-1,1]){const f=new THREE.Mesh(new THREE.BoxGeometry(0.062,0.012,0.05),navyL);f.position.set(s*0.036,0.572,0.074);f.rotation.set(-0.5,0,s*0.5);chest.add(f);}
  const plk=new THREE.Mesh(new THREE.BoxGeometry(0.03,0.1,0.006),navyL);plk.position.set(0,0.51,0.107);chest.add(plk);
  // 色褪せた黒エプロン
  const ac=mkCanvas(256,384,(x,w,h)=>{x.fillStyle='#2c2c30';x.fillRect(0,0,w,h);const R=rng(77);
    for(let i=0;i<50;i++){const cx=R()*w,cy=R()*h;const gg=x.createRadialGradient(cx,cy,0,cx,cy,30+R()*50);gg.addColorStop(0,'rgba(130,130,140,.1)');gg.addColorStop(1,'rgba(130,130,140,0)');x.fillStyle=gg;x.fillRect(0,0,w,h);}
    for(let i=0;i<1600;i++){x.fillStyle=`rgba(255,255,255,${R()*0.05})`;x.fillRect(R()*w,R()*h,1,2);}
    x.strokeStyle='rgba(160,160,170,.35)';x.setLineDash([5,4]);x.lineWidth=2;x.strokeRect(10,10,w-20,h-20);x.strokeRect(40,h*0.64,w-80,h*0.2);x.setLineDash([]);
    x.fillStyle='rgba(200,200,210,.25)';x.font='700 18px Oswald,sans-serif';x.textAlign='center';x.fillText('YOFUKASHI VIDEO',w/2,h*0.57);});
  const ap=new THREE.Mesh(new THREE.BoxGeometry(0.34,0.62,0.012),[black,black,black,black,new THREE.MeshLambertMaterial({map:toTex(ac)}),black]);
  ap.position.set(0,0.21,0.112);ap.rotation.x=0.03;chest.add(ap);
  for(const s of [-1,1]){const st=new THREE.Mesh(new THREE.BoxGeometry(0.024,0.2,0.01),black);st.position.set(s*0.1,0.6,0.07);st.rotation.set(-0.55,0,-s*0.35);chest.add(st);}
  const tag=new THREE.Mesh(new THREE.PlaneGeometry(0.08,0.036),new THREE.MeshBasicMaterial({map:toTex(mkCanvas(160,72,(x,w,h)=>{x.fillStyle='#ece8de';x.fillRect(0,0,w,h);x.fillStyle='#333';x.fillRect(0,0,w,13);x.fillStyle='#ddd';x.font='700 10px Oswald,sans-serif';x.fillText('STAFF',6,10);x.fillStyle='#1a1a1a';x.font='900 34px "Zen Kaku Gothic New",sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText('ヨル',w/2,45);}))}));
  tag.position.set(0.085,0.45,0.12);tag.rotation.z=-0.04;chest.add(tag);
  const neck=new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.056,0.12,8),skin);neck.position.y=1.5;g.add(neck);
  // 頭（面長・顎と鼻筋の凹凸）
  const headPivot=new THREE.Group();headPivot.position.y=1.53;g.add(headPivot);
  const head=new THREE.Group();head.position.y=0.105;headPivot.add(head);
  const hg=new THREE.SphereGeometry(0.1,16,14);hg.scale(0.88,1.24,0.98);
  const pa=hg.attributes.position;
  for(let i=0;i<pa.count;i++){let px=pa.getX(i),py=pa.getY(i),pz=pa.getZ(i);
    if(py<-0.02){const t=Math.min(1,(-0.02-py)/0.1);px*=1-0.3*t;pz*=1-0.1*t;if(pz>0)pz+=0.006*t;}
    if(pz>0.07&&Math.abs(px)<0.022&&py>-0.05&&py<0.01)pz+=0.012*(1-Math.abs(px)/0.022)*(1-Math.abs(py+0.02)/0.03);
    if(pz>0.03&&Math.abs(px)>0.045&&py>-0.04&&py<0)px*=1.03;
    pa.setXYZ(i,px,py,pz);}
  hg.computeVertexNormals();
  const texOpen=toTex(faceCanvas(false)), texClosed=toTex(faceCanvas(true));
  const headMat=new THREE.MeshLambertMaterial({map:texOpen,emissive:'#3a2216',emissiveIntensity:0.45});
  head.add(new THREE.Mesh(hg,headMat));
  for(const s of [-1,1]){const e=new THREE.Mesh(new THREE.SphereGeometry(0.025,6,5),skin);e.scale.set(0.5,1,0.8);e.position.set(s*0.086,-0.005,-0.005);head.add(e);}
  // 重めの黒髪マッシュ
  const HS=[0.95,1.22,1.06];
  const cap=new THREE.SphereGeometry(0.106,16,10,0,Math.PI*2,0,Math.PI*0.42);cap.scale(...HS);
  const capM=new THREE.Mesh(cap,hairM);capM.position.y=0.006;head.add(capM);
  const fr=new THREE.SphereGeometry(0.109,16,5,Math.PI/2-1.05,2.1,Math.PI*0.28,Math.PI*0.19);fr.scale(...HS);
  head.add(new THREE.Mesh(fr,hairM));
  const sideH=new THREE.SphereGeometry(0.11,16,7,Math.PI/2+1.0,Math.PI*2-2.0,Math.PI*0.25,Math.PI*0.4);sideH.scale(...HS);
  head.add(new THREE.Mesh(sideH,hairM));
  // 片耳インカム（店員の右耳）
  const hs=M('#141418');
  const ear=new THREE.Mesh(new THREE.CylinderGeometry(0.024,0.024,0.022,10),hs);ear.rotation.z=Math.PI/2;ear.position.set(-0.098,-0.01,0);head.add(ear);
  {const from=new THREE.Vector3(-0.1,-0.025,0.015),to=new THREE.Vector3(-0.058,-0.082,0.082);const len=from.distanceTo(to);
   const bg=new THREE.CylinderGeometry(0.0035,0.0035,len,5);bg.translate(0,len/2,0);const boom=new THREE.Mesh(bg,hs);boom.position.copy(from);
   boom.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),to.clone().sub(from).normalize());head.add(boom);
   const mic=new THREE.Mesh(new THREE.SphereGeometry(0.008,6,5),hs);mic.position.copy(to);head.add(mic);
   const cord=new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.1,-0.03,-0.01),new THREE.Vector3(-0.105,-0.11,-0.03),new THREE.Vector3(-0.1,-0.2,-0.05)]),12,0.003,4,false);
   head.add(new THREE.Mesh(cord,hs));}
  // 腕
  function arm(s){
    const sh=new THREE.Group();sh.position.set(s*0.215,1.41,0);g.add(sh);
    const sl=new THREE.Mesh(new THREE.CylinderGeometry(0.062,0.056,0.15,8),navy);sl.position.y=-0.07;sh.add(sl);
    const up=new THREE.Mesh(new THREE.CylinderGeometry(0.046,0.042,0.17,8),skin);up.position.y=-0.215;sh.add(up);
    const el=new THREE.Group();el.position.y=-0.3;sh.add(el);
    const fo=new THREE.Mesh(new THREE.CylinderGeometry(0.04,0.033,0.25,8),skin);fo.position.y=-0.125;el.add(fo);
    const hand=new THREE.Mesh(new THREE.BoxGeometry(0.055,0.09,0.03),skin);hand.position.y=-0.29;el.add(hand);
    sh.rotation.set(-0.5,0,s*0.08);el.rotation.x=-0.8;
    return {sh,el};
  }
  const L=arm(1),Rr=arm(-1);
  clerkParts={head:headPivot,chest,L,R:Rr,headMat,texOpen,texClosed,nextBlink:0,blinkEnd:0};
  return g;
}
/* ---------------------------------------------------------------------
   棚（ゴンドラ）— 静的な構造
   --------------------------------------------------------------------- */
const pegC=mkCanvas(128,128,(x,w,h)=>{x.fillStyle='#262a35';x.fillRect(0,0,w,h);x.fillStyle='#14161d';for(let i=8;i<w;i+=16)for(let j=8;j<h;j+=16){x.beginPath();x.arc(i,j,2.2,0,7);x.fill();}});
const pegTex=toTex(pegC,{repeat:[UNIT_L/0.25,2.1/0.25]});
const shelfMetal=lam('#30343f'), plankMat=lam('#3b404d'), kickMat=lam('#191b22'), capMat=lam('#22252e');
// 棚の本体（ゴンドラ6台・奥の棚の有孔ボード）。棚を作るたびに1つのグループ（shelfBodies）として作る
// present：{units:Set(ゴンドラの番号), back:true/false}。検索結果のときは、作品が入る棚の本体だけを作る
let shelfBodies=null;
pegTex.userData.shared=true;
function buildBodies(present){
  const root=new THREE.Group();
  UNIT_X.forEach((X,ui)=>{
    if(present&&!present.units.has(ui))return;
    const g=new THREE.Group();g.position.set(X,0,UNIT_ZC);root.add(g);
    const div=box(0.08,GOND_H-0.05,UNIT_L,lam('#ffffff',{map:pegTex}));div.position.y=(GOND_H-0.05)/2;g.add(div);
    const hb=box(0.1,0.26,UNIT_L+0.06,lam('#0f1118'));hb.position.y=2.36;g.add(hb);
    const cap=box(0.9,0.04,UNIT_L+0.06,capMat);cap.position.y=GOND_H;g.add(cap);
    for(const s of [-1,1]){const end=box(0.88,GOND_H+0.04,0.04,shelfMetal);end.position.set(0,(GOND_H+0.04)/2,s*(UNIT_L/2+0.02));g.add(end);}
    contactShadow(g,0,0,1.5,UNIT_L+0.5,0);
  });
  if(!present||present.back){
    const bw=box(BACK_WALL_L+0.1,2.1,0.05,lam('#ffffff',{map:toTex(pegC,{repeat:[BACK_WALL_L/0.25,2.1/0.25]})}));bw.position.set(BACK_SHELF_X,1.05,ROOM.z0+0.03);root.add(bw);
    const bh=box(BACK_WALL_L+0.1,0.26,0.05,lam('#0f1118'));bh.position.set(BACK_SHELF_X,2.36,ROOM.z0+0.035);root.add(bh);
    contactShadow(root,BACK_SHELF_X,ROOM.z0+0.3,BACK_WALL_L+0.6,1.0);
  }
  scene.add(root);return root;
}
// コライダー
const colliders=[];
function addCollider(minX,maxX,minZ,maxZ){const c={minX,maxX,minZ,maxZ};colliders.push(c);return c;}
const UNIT_COLS=UNIT_X.map(X=>addCollider(X-0.47,X+0.47,UNIT_Z0-0.05,UNIT_Z1+0.05));
addCollider(COUNTER.x-COUNTER.w/2-0.06,ROOM.x1,COUNTER.z-COUNTER.l/2-0.06,COUNTER.z+COUNTER.l/2+0.06);
const TABLE_COL=addCollider(TABLE.x-1.02,TABLE.x+1.02,TABLE.z-0.42,TABLE.z+0.42); // 店長おすすめ台
addCollider(4.62,5.18,4.27,4.83);   // 返却BOX
const WALL_COLS=[addCollider(-8,-8+0.5,-5.55,-0.45),addCollider(8-0.5,8,-5.55,-0.45)]; // 壁の棚（左・右）
const BACK_COL=addCollider(BACK_SHELF_X-BACK_WALL_L/2-0.05,BACK_SHELF_X+BACK_WALL_L/2+0.05,ROOM.z0-0.2,ROOM.z0+0.46); // 返却棚

/* ---------------------------------------------------------------------
   ケースのマテリアル（棚用：低解像度・共有）
   --------------------------------------------------------------------- */
const CASE_GEO=new THREE.BoxGeometry(CW,CH,CD);
const edgeTexShelf=toTex(mkCanvas(32,256,drawEdge)), topTexShelf=toTex(mkCanvas(256,32,drawTop));
const M_EDGE=lam('#ffffff',{map:edgeTexShelf}), M_TOP=lam('#ffffff',{map:topTexShelf}), M_DARK=lam('#18181e');
function spineMat(item){
  if(!item._sp){const c=mkCanvas(36,320,(x,w,h)=>drawSpine(x,w,h,item,item._img));const t=toTex(c);t.userData.shared=true;const m=pkgMat(lam('#ffffff',{map:t}));m.userData.shared=true;item._sp={c,t,m};}
  return item._sp.m;
}
function frontMat(item){
  if(!item._fr){const c=mkCanvas(170,238,(x,w,h)=>drawFront(x,w,h,item,item._img));const t=toTex(c);t.userData.shared=true;const m=pkgMat(new THREE.MeshBasicMaterial({map:t}));m.userData.shared=true;item._fr={c,t,m};}
  return item._fr.m;
}
function disposeItemTex(item){for(const k of ['_sp','_fr']){if(item[k]){item[k].t.dispose();item[k].m.dispose();delete item[k];}}item.meshes=[];delete item._slot;delete item._fslot;delete item._pos;item._tinyTried=false;}
/* 背表紙は1枚の大きなテクスチャ（アトラス）にまとめ、ケースはInstancedMeshで一括描画（スマホでも1500本超を表示するため） */
const SW=28, SH=248, FW=136, FH=190, ATLAS=2048;
// 詳細画面を開いている間は、背景の店内をぼかす。パッケージ画像にぼかしをかけないよう、先に「画像が映る素材」の画像を無地に差し替える
const PLAIN_TEX=toTex(mkCanvas(4,4,(x,w,h)=>{x.fillStyle='#1d1e25';x.fillRect(0,0,w,h);}));
let plainSwap=null, plainRestoreT=0;
function pkgMat(m){m.userData.pkg=true;if(plainSwap&&m.map&&m.map!==PLAIN_TEX){plainSwap.set(m,m.map);m.map=PLAIN_TEX;}return m;}
function setPlainShelves(on){
  clearTimeout(plainRestoreT);
  if(on){
    if(plainSwap)return;
    plainSwap=new Map();
    scene.traverse(o=>{if(!o.isMesh)return;for(const m of (Array.isArray(o.material)?o.material:[o.material]))if(m&&m.userData.pkg&&m.map&&m.map!==PLAIN_TEX&&!plainSwap.has(m)){plainSwap.set(m,m.map);m.map=PLAIN_TEX;}});
  }else if(plainSwap){for(const [m,t] of plainSwap)m.map=t;plainSwap=null;}
  mainDirty=true;
}
// 差し替え中の素材を捨てるときは、元の画像のほうを捨てる
function disposePkgMat(m){const orig=plainSwap&&plainSwap.get(m);if(orig){plainSwap.delete(m);orig.dispose();}else if(m.map&&m.map!==PLAIN_TEX)m.map.dispose();m.dispose();}
function makeAtlasMat(tex,unlit=false){
  // 表紙（パッケージ画像）は照明・影の影響を受けない素材にして、画像の色をそのまま表示する
  const m=unlit?new THREE.MeshBasicMaterial({map:tex}):new THREE.MeshLambertMaterial({map:tex});
  m.onBeforeCompile=sh=>{
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nattribute vec4 instUv;')
      .replace('#include <uv_vertex>','#include <uv_vertex>\n#ifdef USE_MAP\n  vMapUv = instUv.xy + uv * instUv.zw;\n#endif');
  };
  m.customProgramCacheKey=()=>unlit?'yv-atlas-basic':'yv-atlas';
  return m;
}
class Atlas{
  static n=0;
  constructor(kind){this.kind=kind;this.w=kind==='face'?FW:SW;this.h=kind==='face'?FH:SH;this.cols=Math.floor(ATLAS/this.w);this.per=this.cols*Math.floor(ATLAS/this.h);
    this.serial=++Atlas.n;this.uploaded=false;this.c=mkCanvas(ATLAS,ATLAS,(x,w,h)=>{x.fillStyle='#16161c';x.fillRect(0,0,w,h);});this.x=this.c.getContext('2d');this.t=toTex(this.c);this.t.anisotropy=Math.min(4,MAX_ANISO);this.n=0;this.dirty=true;this.m=pkgMat(makeAtlasMat(this.t,kind==='face'));}
  pos(i){return {x:(i%this.cols)*this.w,y:Math.floor(i/this.cols)*this.h};}
  uv(i){const {x,y}=this.pos(i),pd=this.kind==='face'?2:0.5;return [(x+pd)/ATLAS,1-(y+this.h-pd)/ATLAS,(this.w-2*pd)/ATLAS,(this.h-2*pd)/ATLAS];}
}
let atlases=[];const paintQueue=[];let lastFlush=0;
function slotOf(item,kind){
  const k=kind==='face'?'_fslot':'_slot';if(item[k])return item[k];
  let a=null;for(let i=atlases.length-1;i>=0;i--)if(atlases[i].kind===kind){a=atlases[i];break;}
  if(!a||a.n>=a.per){a=new Atlas(kind);atlases.push(a);}
  item[k]={a,idx:a.n++,kind};paintQueue.push(item[k]===item._fslot?[item,'face']:[item,'spine']);return item[k];
}
const spineSlot=item=>slotOf(item,'spine');
function paintSlot(item,kind,img){
  const sl=kind==='face'?item._fslot:item._slot;if(!sl)return;const a=sl.a,{x,y}=a.pos(sl.idx),ctx=a.x;
  ctx.save();ctx.beginPath();ctx.rect(x,y,a.w,a.h);ctx.clip();ctx.translate(x,y);
  try{if(kind==='face'){ctx.fillStyle='#111';ctx.fillRect(0,0,a.w,a.h);ctx.translate(2,2);drawFront(ctx,a.w-4,a.h-4,item,img||null);}else drawSpine(ctx,a.w,a.h,item,img||null,true);}catch{}
  ctx.restore();queueSlot(a,sl.idx);
}
function pumpSpines(budget){const t0=performance.now();while(paintQueue.length&&performance.now()-t0<budget){const [it,k]=paintQueue.shift();if(k==='face'?it._fslot:it._slot)paintSlot(it,k,it._img||null);}}
const slotQueue=new Map(), _dstPos=new THREE.Vector2();
const scratch={};
function scratchFor(a){const k=a.kind;if(!scratch[k]){const c=document.createElement('canvas');c.width=a.w;c.height=a.h;scratch[k]={c,x:c.getContext('2d'),t:new THREE.CanvasTexture(c)};}return scratch[k];}
function queueSlot(a,idx){if(!a.uploaded||paintQueue.length){a.dirty=true;return;}slotQueue.set(a.kind+a.serial+':'+idx,[a,idx]);}
function flushAtlases(now){
  // まだ一度もGPUに送っていないアトラスは丸ごと（初回のみ）
  // 棚を組み直した直後（一括で描いている間）は、まとめて丸ごと送る方が速い
  if(now-lastFlush>(isTouch?600:400)){let up=0;for(const a of atlases)if(a.dirty&&up<2){a.t.needsUpdate=true;a.dirty=false;a.uploaded=true;up++;mainDirty=true;}if(up)lastFlush=now;}
  if(!slotQueue.size)return;
  if(slotQueue.size>48){ // 溜まりすぎたら丸ごと送り直す
    for(const [,[a]] of slotQueue)a.dirty=true;slotQueue.clear();return;}
  // 以降は書き換わった1枠だけ texSubImage2D で送る（1フレームあたりの時間に上限）
  const t0=performance.now(),budget=isTouch?2:3,last=new Map();
  const batch=[];
  for(const [k,v] of slotQueue){batch.push(v);slotQueue.delete(k);if(batch.length>=24)break;}
  batch.forEach(([a],i)=>last.set(a,i));
  for(let i=0;i<batch.length;i++){
    const [a,idx]=batch[i];const {x,y}=a.pos(idx);const sc=scratchFor(a);
    sc.x.clearRect(0,0,a.w,a.h);sc.x.drawImage(a.c,x,y,a.w,a.h,0,0,a.w,a.h);
    a.t.generateMipmaps=last.get(a)===i; // ミップマップの作り直しはアトラスごとに最後の1回だけ
    try{renderer.copyTextureToTexture(sc.t,a.t,null,_dstPos.set(x,ATLAS-y-a.h));}catch{a.t.needsUpdate=true;}
    a.t.generateMipmaps=true;mainDirty=true;
    if(performance.now()-t0>budget){for(const [b,j] of batch.slice(i+1))queueSlot(b,j);break;}
  }
}

const ZERO_M=new THREE.Matrix4().makeScale(0,0,0);
class InstRef{ // 棚の1本（インスタンス）を通常のメッシュのように扱うための参照
  constructor(item,matrix,kind='spine'){this.item=item;this.kind=kind;this.matrix=matrix.clone();this.userData={item,inst:true};this.rotation={y:kind==='face'?0:Math.PI/2};this._vis=true;this.mesh=null;this.index=-1;}
  getWorldPosition(v){return v.setFromMatrixPosition(this.matrix);}
  getWorldQuaternion(q){const p=new THREE.Vector3(),sc=new THREE.Vector3();this.matrix.decompose(p,q,sc);return q;}
  get visible(){return this._vis;}
  set visible(v){this._vis=v;if(!this.mesh)return;this.mesh.setMatrixAt(this.index,v?this.matrix:ZERO_M);this.mesh.instanceMatrix.needsUpdate=true;mainDirty=true;}
}
let pendingInst=[];
function buildInstances(){
  const byAtlas=new Map();
  const sl=r=>r.kind==='face'?r.item._fslot:r.item._slot;
  for(const r of pendingInst){const a=sl(r).a;(byAtlas.get(a)||byAtlas.set(a,[]).get(a)).push(r);}
  for(const [a,refs] of byAtlas){
    const geo=CASE_GEO.clone();const uvArr=new Float32Array(refs.length*4);
    refs.forEach((r,i)=>uvArr.set(a.uv(sl(r).idx),i*4));
    geo.setAttribute('instUv',new THREE.InstancedBufferAttribute(uvArr,4));
    const mats=a.kind==='face'?[M_EDGE,M_DARK,M_TOP,M_TOP,a.m,M_DARK]:[M_EDGE,a.m,M_TOP,M_TOP,M_DARK,M_DARK];
    const im=new THREE.InstancedMesh(geo,mats,refs.length);
    refs.forEach((r,i)=>{im.setMatrixAt(i,r.matrix);r.mesh=im;r.index=i;});
    im.instanceMatrix.needsUpdate=true;im.computeBoundingSphere();im.userData.refs=refs;
    storeRoot.add(im);caseMeshes.push(im);
  }
  pendingInst=[];
}
// 棚のケースの画像：表紙向き・側面向きとも、カメラに近いケースから順に読み込む（同時に読むのは8本まで）
// 表紙向きにはオモテ面、側面向きには展開図の背表紙の帯を貼る（展開図でない・未取得のケースはレトロな背表紙のまま）
const SHELF_IMG_W=360; // 棚用に読み込む画像の最大幅（展開図でもオモテ面・背表紙が粗くならない大きさ）
let tinyActive=0,lastTiny=0;
function pumpTiny(now){
  if(now-lastTiny<150||tinyActive>=8||texBlocked())return;lastTiny=now;
  const cx=camera.position.x,cz=camera.position.z,cand=[];
  for(const it of S.items){if(it._img||it._tinyTried||!it.posterSmall||!it._pos||!(it._fslot||it._slot))continue;cand.push([(it._pos.x-cx)**2+(it._pos.z-cz)**2,it]);}
  cand.sort((a,b)=>a[0]-b[0]);
  for(const [,it] of cand.slice(0,8-tinyActive)){it._tinyTried=true;tinyActive++;
    loadImg(it.posterSmall,SHELF_IMG_W).then(img=>{tinyActive--;it._tinyDone=true;if(img)applyShelfImg(it,img);});}
}
// ジャケット画像（APIの画像URL）
const imgCache=new Map(), IMG_CACHE_MAX=500;
function loadImgOnce(url){return new Promise(res=>{const im=new Image();im.crossOrigin='anonymous';im.onload=()=>res(im);im.onerror=()=>res(null);im.src=url;setTimeout(()=>res(null),9000);});}
// fetch→Blob→createImageBitmap：画像の展開をメイン処理の外で行い、使う大きさまで縮めて保持する
async function decodeImg(url,maxW){
  if(typeof createImageBitmap!=='function'||typeof fetch!=='function')return null;
  try{
    const ctl=new AbortController();const to=setTimeout(()=>ctl.abort(),9000);
    const r=await fetch(url,{mode:'cors',signal:ctl.signal});clearTimeout(to);if(!r.ok)return null;
    const bmp=await createImageBitmap(await r.blob());
    if(maxW&&bmp.width>maxW*1.25){const h=Math.round(bmp.height*maxW/bmp.width);const sm=await createImageBitmap(bmp,{resizeWidth:maxW,resizeHeight:h,resizeQuality:'medium'});bmp.close();return sm;}
    return bmp;
  }catch{return null;}
}
// 3D用の画像は、APIサーバーの /api/image-proxy 経由で読み込む（公式の画像をそのまま中継してもらい、CORSの制限を避ける）
// 中継が使えない・読めないときは null を返す（＝レトロVHS風の代わりのケースのまま）
// 最初から何枚も続けて読めない場合は、以降の読み込みを止めて通信を節約する
const texStat={ok:0,ng:0};
const texBlocked=()=>texStat.ok===0&&texStat.ng>=8;
function texUrl(url){
  const ep=API.MODE==='proxy'&&API.IMAGE_PROXY_ENDPOINT;
  if(!ep||proxyUnavailableHere(ep))return url;
  try{const u=new URL(ep,location.href);u.searchParams.set('url',url);return u.href;}catch{return url;}
}
function loadImg(url,maxW=0){
  if(!url||texBlocked())return Promise.resolve(null);
  url=texUrl(url);
  const key=url+'|'+maxW;
  if(imgCache.has(key)){const p=imgCache.get(key);imgCache.delete(key);imgCache.set(key,p);return p;}
  // 読めないときは null（呼び出し側でVHS風の自動生成ジャケットのまま）
  const p=decodeImg(url,maxW).then(b=>b||loadImgOnce(url)).then(img=>{img?texStat.ok++:texStat.ng++;return img;});
  imgCache.set(key,p);
  while(imgCache.size>IMG_CACHE_MAX)imgCache.delete(imgCache.keys().next().value);
  return p;
}

function attachPoster(item){
  // 店長おすすめ台のケースだけ先に画像を取得（棚のケースは pumpTiny が近い順に読む）。失敗時はレトロケースのまま
  if(!item.posterSmall||!item._fr)return;
  loadImg(item.posterSmall,SHELF_IMG_W).then(img=>{if(img)applyShelfImg(item,img);});
}
// 読み込めた画像を、その作品の棚のケース（オモテ面・背表紙）に反映する
function applyShelfImg(item,img){
  item._img=img;
  if(item._fslot)paintSlot(item,'face',img);
  if(item._slot&&isSpread(img))paintSlot(item,'spine',img);
  if(item._fr){try{drawFront(item._fr.c.getContext('2d'),170,238,item,img);item._fr.t.needsUpdate=true;}catch{}}
  if(item._sp&&isSpread(img)){try{drawSpine(item._sp.c.getContext('2d'),36,320,item,img);item._sp.t.needsUpdate=true;}catch{}}
  mainDirty=true;
}

/* ---------------------------------------------------------------------
   陳列（動的）
   --------------------------------------------------------------------- */
let storeRoot=new THREE.Group();scene.add(storeRoot);
let caseMeshes=[], popMeshes=[];
const SHARED_GEOS=new Set([CASE_GEO]);
function disposeTree(root){
  root.traverse(o=>{
    if(o.isMesh||o.isSprite){
      if(o.geometry&&!SHARED_GEOS.has(o.geometry))o.geometry.dispose();
      const mats=Array.isArray(o.material)?o.material:[o.material];
      for(const m of mats){if(!m||m.userData.shared)continue;if(m.map&&!m.map.userData.shared)m.map.dispose();m.dispose();}
    }
  });
}
for(const m of [M_EDGE,M_TOP,M_DARK,shadowMat,plankMat,kickMat,shelfMetal,capMat])m.userData.shared=true;
edgeTexShelf.userData.shared=topTexShelf.userData.shared=shadowTex.userData.shared=true;

function itemPri(it){return (it._pin?100:0)+(popsFor(it).length?3:0)+(it.leaving?1:0)+(it.rankNew!=null?2.5-it.rankNew/40:0)+(it.rank!=null?1.5-Math.min(1.5,it.rank/70):0)+(it.poster?0.6:0)+(hashStr(it.key+'f')%100)/100;}
/* ---- 陳列レイアウト：どの段も「表紙向き7：側面（背表紙）向き3」をランダムに混ぜる ----
   表紙向きは幅 PF（ケース幅 CW＋すき間）、側面向きは幅 PS（背幅 CD＋すき間）。左から幅を積み、
   次のケースが棚板の有効幅を超えるところでその段を確定し、段全体を棚板の中央にそろえる（めり込み・はみ出しなし） */
const FACE_RATIO=0.7;
function seededRandom(seed){let a=seed>>>0;return ()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}
// 向きの袋：表紙7枚・側面3枚をシャッフルして1枚ずつ引く（空になったら作り直す）。並びはランダムで、全体の比率はほぼ7:3に保たれる
function orientationBag(rand){
  let bag=[];
  const refill=()=>{const n=10,f=Math.round(n*FACE_RATIO);bag=Array.from({length:n},(_,i)=>i<f);for(let i=n-1;i>0;i--){const j=Math.floor(rand()*(i+1));[bag[i],bag[j]]=[bag[j],bag[i]];}};
  return {peek(){if(!bag.length)refill();return bag[bag.length-1];},take(){if(!bag.length)refill();return bag.pop();}};
}
function planRow(usable,bag,y){
  const seq=[];let w=0;
  for(;;){const face=bag.peek(),sw=face?PF:PS;if(w+sw>usable+1e-9)break;bag.take();seq.push({face,w:sw,it:null});w+=sw;} // 入らなかった向きは次の段の先頭に回す
  let x=-w/2;for(const s of seq){s.cx=x+s.w/2;x+=s.w;}  // 中央揃え
  return {y,seq,w};
}
function planShelf(def,bag){return {...def,rows:ROW_Y.slice(0,def.rows).map(y=>planRow(def.len-0.16,bag,y))};}
// 作品を入れる順番：表紙向きの枠（目線の段→上→下→最上段、左から）→ 側面向きの枠
function slotOrder(sh){const all=sh.rows.flatMap(r=>r.seq);return [...all.filter(s=>s.face),...all.filter(s=>!s.face)];}
// 割り当て：①ジャンルの棚 ②あふれた分は壁の棚 ③返却棚 ④空き枠は、まだ並んでいない作品 → 取得済みの作品をもう1本ずつ（循環）で全部埋める
const RANK_ROW_PRI=[1.38,0.78,1.98,0.18]; // 目の高さの段から
function rankSlotOrder(sh){
  const aisleX=-sh.pos.x; // 棚の中での、入口の通路（x=0）の位置
  const rowPri=r=>{const i=RANK_ROW_PRI.indexOf(r.y);return i<0?9:i;};
  const rows=[...sh.rows].sort((a,b)=>rowPri(a)-rowPri(b));
  const near=(a,b)=>Math.abs(a.cx-aisleX)-Math.abs(b.cx-aisleX);
  const faces=rows.flatMap(r=>r.seq.filter(s=>s.face).sort(near)), spines=rows.flatMap(r=>r.seq.filter(s=>!s.face).sort(near));
  return [...faces,...spines];
}
function assignSearch(shelves,data){
  const list=[...data.all];let i=0;
  const back=shelves.find(s=>s.kind==='back');
  if(back)for(const s of rankSlotOrder(back)){if(i>=list.length)break;s.it=list[i++];}
  const by={},overflow={};
  for(const it of list.slice(i))(by[it.aisle] ||= []).push(it);
  const put=(sh,arr)=>{const slots=slotOrder(sh);let k=0;for(const it of arr){if(k>=slots.length)break;slots[k++].it=it;}return arr.slice(k);};
  for(const sh of shelves.filter(s=>s.kind==='gondola'))overflow[sh.aisle]=put(sh,by[sh.aisle]||[]);
  for(const sh of shelves.filter(s=>s.kind==='wall'))put(sh,sh.from.flatMap(k=>overflow[k]||[]));
}
function assignShelves(shelves,data){
  if(data.backSearch)return assignSearch(shelves,data);
  const byPri=(a,b)=>itemPri(b)-itemPri(a)||(a.key<b.key?-1:1);
  const placed=new Set(),overflow={};
  const put=(sh,list)=>{const slots=slotOrder(sh);let i=0;for(const it of list){if(i>=slots.length)break;slots[i++].it=it;placed.add(it);}return list.slice(i);};
  for(const sh of shelves.filter(s=>s.kind==='gondola'))overflow[sh.aisle]=put(sh,[...(data.byAisle[sh.aisle]||[])].sort(byPri));
  for(const sh of shelves.filter(s=>s.kind==='wall'))put(sh,sh.from.flatMap(k=>overflow[k]||[]).filter(it=>!placed.has(it)).sort(byPri));
  const back=shelves.find(s=>s.kind==='back');
  if(back&&data.backRank){const slots=rankSlotOrder(back);data.back.forEach((it,i)=>{if(i<slots.length){slots[i].it=it;placed.add(it);}});}
  else if(back)put(back,data.back);
  const all=[...data.all].sort(byPri), spare=all.filter(it=>!placed.has(it));
  let si=0,ci=0,bi=0;
  for(const sh of shelves){
    const own=sh.kind==='back'&&data.back.length?data.back:null; // 返却棚は「今月で返却」の作品だけで埋める
    for(const s of slotOrder(sh)){
      if(s.it)continue;
      if(own){s.it=own[bi++%own.length];s.dup=true;}
      else if(si<spare.length){s.it=spare[si++];placed.add(s.it);}
      else if(all.length){s.it=all[ci++%all.length];s.dup=true;}
    }
  }
}
function makeCase(parent,item,face){
  const mats=[M_EDGE,M_DARK,M_TOP,M_TOP,face?frontMat(item):M_DARK,M_DARK];
  const m=new THREE.Mesh(CASE_GEO,mats);
  m.userData.item=item;(item.meshes ||= []).push(m);caseMeshes.push(m);parent.add(m);return m;
}
function buildFace(sh){
  const {pos,rotY,len,label,color}=sh;
  const g=new THREE.Group();g.position.copy(pos);g.rotation.y=rotY;storeRoot.add(g);
  const rail=new THREE.MeshLambertMaterial({color,emissive:color,emissiveIntensity:0.18});
  for(const {y} of sh.rows){
    const p=box(len,0.025,SHELF_D,plankMat);p.position.set(0,y-0.0125,SHELF_D/2);g.add(p);
    const r=box(len,0.036,0.012,rail);r.position.set(0,y-0.02,SHELF_D+0.004);g.add(r);
  }
  const kick=box(len,0.16,SHELF_D,kickMat);kick.position.set(0,0.08,SHELF_D/2);g.add(kick);
  // 棚トーカー
  const tc=mkCanvas(Math.round(48*len/0.22),48,(x,w,h)=>{x.fillStyle='#0f1118';x.fillRect(0,0,w,h);x.fillStyle=color;x.fillRect(0,0,10,h);x.fillRect(w-10,0,10,h);
    x.fillStyle='#fff';x.font='900 28px "Zen Kaku Gothic New",sans-serif';x.textBaseline='middle';x.fillText(label,24,h/2+1);
    const lw=x.measureText(label).width;x.fillStyle=color;x.font='500 18px Oswald,sans-serif';x.fillText((Object.values(AISLE).find(a=>a.n===label)||{e:''}).e||'',40+lw,h/2+2);});
  const tt=toTex(tc);const talk=plane(len,0.22,new THREE.MeshLambertMaterial({map:tt,emissive:'#fff',emissiveMap:tt,emissiveIntensity:0.3}));
  talk.position.set(0,sh.rows.length>=4?2.76:2.36,0.045);g.add(talk);
  const firstMesh=new Map(),unique=new Set();
  g.updateMatrixWorld(true);
  const dummy=new THREE.Object3D();
  for(const row of sh.rows){
    const y=row.y;
    if(row.seq.length){
      for(const s of [-1,1]){const be=box(0.012,0.2,0.3,lam('#9aa0ad'));be.position.set(s*(row.w/2+0.012),y+0.1,0.19);g.add(be);}
    }
    for(const s of row.seq){
      const it=s.it;if(!it)continue;
      unique.add(it);const cx=s.cx;
      if(s.face){ // 表紙向き：オモテ面を正面に
        slotOf(it,'face');
        dummy.position.set(cx,y+CH/2+0.004,SHELF_D-CD/2-0.012);dummy.rotation.set(-0.05,0,0);dummy.updateMatrix();
        const ref=new InstRef(it,new THREE.Matrix4().multiplyMatrices(g.matrixWorld,dummy.matrix),'face');
        pendingInst.push(ref);(it.meshes ||= []).push(ref);s.ref=ref;
        if(!it._pos)it._pos=new THREE.Vector3().setFromMatrixPosition(ref.matrix);
        if(!firstMesh.has(it)||!firstMesh.get(it).face)firstMesh.set(it,{m:ref,y,x:cx,face:true});
      }else{      // 側面向き：背表紙を正面に
        spineSlot(it);
        dummy.position.set(cx,y+CH/2+0.002,SHELF_D-CW/2-0.01);dummy.rotation.set(((hashStr(it.key+cx)%5)-2)*0.004,Math.PI/2,0);dummy.updateMatrix();
        const ref=new InstRef(it,new THREE.Matrix4().multiplyMatrices(g.matrixWorld,dummy.matrix));
        pendingInst.push(ref);(it.meshes ||= []).push(ref);s.ref=ref;
        if(!it._pos)it._pos=new THREE.Vector3().setFromMatrixPosition(ref.matrix);
        if(!firstMesh.has(it))firstMesh.set(it,{m:ref,y,x:cx,face:false});
      }
    }
  }
  if(!unique.size){const e=plane(1.6,0.3,new THREE.MeshBasicMaterial({map:toTex(mkCanvas(512,96,(x,w,h)=>{x.fillStyle='#1a1d27';x.fillRect(0,0,w,h);x.fillStyle='#9aa3b5';x.font='700 40px "Zen Kaku Gothic New",sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText('ただいま在庫なし',w/2,h/2);}))}));e.position.set(0,1.1,0.1);g.add(e);}
  const face={label,color,group:g,items:[...unique],firstMesh,len,rows:sh.rows,kind:sh.kind};
  S.faces.push(face);return face;
}
function popCardMesh(pop,w=0.22,seed=0){
  const c=mkCanvas(256,190,(x,ww,hh)=>drawPop(x,ww,hh,pop,seed));
  const m=new THREE.Mesh(new THREE.PlaneGeometry(w,w*190/256),new THREE.MeshLambertMaterial({map:toTex(c),transparent:true,alphaTest:0.05,side:THREE.DoubleSide}));
  return m;
}
// 棚プレート：面陳列ケースの真下、棚板の前面に付ける細い札（ケース＝パッケージ画像には重ならない高さ）
function isNewRelease(it){if(!it.date)return false;const t=Date.parse(it.date);return Number.isFinite(t)&&Date.now()-t<=30*864e5&&t<=Date.now()+864e5;}
const RANK_COLORS=[['#f6c945','#3a2a00'],['#d9dde3','#22262c'],['#e0a36b','#3a1f08']]; // 1〜3位：金・銀・銅
function plateLabel(it){
  if(it.rankNo)return {t:`人気 No.${it.rankNo}`,c:RANK_COLORS[it.rankNo-1]||['#ff6b5a','#2a0805']};
  if(popsFor(it).length)return {t:'★おすすめPOPあり',c:['#f2df4a','#2a1c0c']};
  if(it.leaving)return {t:'今月で返却',c:['#ff9bb3','#3a0f1a']};
  const g=(it.genres||[]).join(' ');
  if(isNewRelease(it))return {t:'新作入荷',c:['#ffb36b','#3a1d05']};
  if(/VR/i.test(g))return {t:'VR作品',c:['#a8e07a','#14280b']};
  if(/4K|8K/i.test(g))return {t:'4K',c:['#a8d8ff','#0b1d2c']};
  return null;
}
// 棚のプレート（人気 No.N・新作入荷など）：文字を大きな1枚の画像（アトラス）にまとめて InstancedMesh で一括描画する
// （1枚ずつ別のメッシュ・テクスチャにすると、表紙向きのケースが多い棚では描画が数百回に増えて重くなるため）
const PLATE_W=320, PLATE_H=50, PLATE_GEO=new THREE.PlaneGeometry(0.32,0.05);
let plateList=[], plateInfo=[];
function addShelfPops(face){
  face.group.updateMatrixWorld(true);
  for(const [it,{m,y,x,face:isFace}] of face.firstMesh){
    if(!isFace)continue;
    const lb=plateLabel(it);if(!lb)continue;
    const matrix=new THREE.Matrix4().multiplyMatrices(face.group.matrixWorld,new THREE.Matrix4().makeTranslation(x,y-0.037,SHELF_D+0.018));
    plateList.push({lb,ref:m,matrix});
    plateInfo.push({t:lb.t,key:it.key,rankNo:it.rankNo,y:y-0.037,h:0.05,shelfY:y});
  }
}
function buildShelfPlates(){
  const cols=Math.floor(ATLAS/PLATE_W), per=cols*Math.floor(ATLAS/PLATE_H), cells=new Map(), atl=[];
  const cellOf=lb=>{
    const k=lb.t+'|'+lb.c.join(',');if(cells.has(k))return cells.get(k);
    let a=atl[atl.length-1];
    if(!a||a.n>=per){const c=mkCanvas(ATLAS,ATLAS,(x,w,h)=>{x.fillStyle='#222';x.fillRect(0,0,w,h);});a={c,x:c.getContext('2d'),n:0,list:[]};atl.push(a);}
    const i=a.n++, px=(i%cols)*PLATE_W, py=Math.floor(i/cols)*PLATE_H, x=a.x;
    x.save();x.translate(px,py);
    x.fillStyle=lb.c[0];x.fillRect(0,0,PLATE_W,PLATE_H);x.fillStyle=lb.c[1];x.fillRect(0,0,PLATE_W,3);x.fillRect(0,PLATE_H-3,PLATE_W,3);
    x.font='900 28px "Zen Kaku Gothic New",sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText(lb.t,PLATE_W/2,PLATE_H/2+1,PLATE_W-8);
    x.restore();
    const cell={a,uv:[(px+1)/ATLAS,1-(py+PLATE_H-1)/ATLAS,(PLATE_W-2)/ATLAS,(PLATE_H-2)/ATLAS]};cells.set(k,cell);return cell;
  };
  for(const p of plateList){const cell=cellOf(p.lb);cell.a.list.push([p,cell.uv]);}
  for(const a of atl){
    const tex=toTex(a.c);tex.anisotropy=Math.min(4,MAX_ANISO);
    const geo=PLATE_GEO.clone(), uvArr=new Float32Array(a.list.length*4);
    a.list.forEach(([,uv],i)=>uvArr.set(uv,i*4));
    geo.setAttribute('instUv',new THREE.InstancedBufferAttribute(uvArr,4));
    const im=new THREE.InstancedMesh(geo,makeAtlasMat(tex),a.list.length);
    a.list.forEach(([p],i)=>im.setMatrixAt(i,p.matrix));
    im.instanceMatrix.needsUpdate=true;im.computeBoundingSphere();
    im.userData.refs=a.list.map(([p])=>p.ref);im.userData.kind='plates'; // タップしたプレートの作品を手に取る
    storeRoot.add(im);popMeshes.push(im);
  }
  plateList=[];
}
let table=null;
function buildTable(){
  if(table){for(const m of caseMeshes)if(m.userData.onTable){const it=m.userData.item;it.meshes=(it.meshes||[]).filter(x=>x!==m);}caseMeshes=caseMeshes.filter(m=>!m.userData.onTable);storeRoot.remove(table);disposeTree(table);}
  TABLE_COL.off=false;
  if(S.query&&!S.items.some(it=>popsFor(it).length)){table=null;TABLE_COL.off=true;S.faces=S.faces.filter(f=>f.label!=='店長おすすめ');return;}
  table=new THREE.Group();table.position.set(TABLE.x,0,TABLE.z);storeRoot.add(table);
  const wood=lam('#6b4a35');
  const top=box(2.0,0.06,0.8,lam('#d8c7a8'));top.position.y=0.78;table.add(top);
  const body=box(1.9,0.75,0.7,wood);body.position.y=0.375;table.add(body);
  const riser=box(1.8,0.12,0.3,lam('#2b2f3a'));riser.position.set(0,0.87,-0.18);table.add(riser);
  contactShadow(table,0,0,2.5,1.3);
  const pops=getPops();
  const userKeys=Object.entries(pops).filter(([,v])=>v.length).sort((a,b)=>b[1][0].ts-a[1][0].ts).map(([k])=>k);
  const inStore=new Map(S.items.map(i=>[i.key,i]));
  const picks=[];
  for(const k of userKeys)if(inStore.has(k)&&picks.length<5)picks.push(inStore.get(k));
  for(const it of S.items){if(picks.length>=5)break;if(!picks.includes(it)&&popsFor(it).length)picks.push(it);}
  picks.forEach((it,i)=>{
    const x=-0.76+i*0.38;
    const m=makeCase(table,it,true);m.position.set(x,0.93+CH/2-0.02,-0.18);m.rotation.x=-0.22;m.userData.onTable=true;
    m.userData.base={p:m.position.clone(),r:m.rotation.clone()};
    const p=popsFor(it)[0];
    if(p){const card=popCardMesh(p,0.3,i);card.position.set(x,0.5,0.356);card.rotation.z=((i%3)-1)*0.04;card.userData.item=it;card.userData.mesh=m;table.add(card);popMeshes.push(card);}
  });
  S.faces=S.faces.filter(f=>f.label!=='店長おすすめ');
  S.faces.push({label:'店長おすすめ',color:'#ffb547',group:table,items:picks,center:new THREE.Vector3(0,0.9,0.4)});
}
function rebuildPops(){
  for(const p of popMeshes){if(p.parent)p.parent.remove(p);p.geometry.dispose();p.material.map.dispose();p.material.dispose();}
  popMeshes=[];plateList=[];plateInfo=[];
  for(const f of S.faces)if(f.firstMesh)addShelfPops(f);
  buildShelfPlates();
  buildTable();mainDirty=true;
}
// ポスター：画像があるときは「画像（縦横比そのまま）＋下の帯」。文字は帯にだけ書き、画像には重ねない
const POSTER_LABEL={new:'新作入荷!!',push:'店長激推し'};
function drawPosterBand(ctx,x,y,w,h,kind){
  ctx.fillStyle=kind==='new'?'#e03131':'#1c7ed6';ctx.fillRect(x,y,w,h);
  ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.font=`${h*0.5}px "Dela Gothic One",sans-serif`;ctx.fillText(POSTER_LABEL[kind]||'',x+w/2,y+h*0.42);
  ctx.font=`700 ${h*0.17}px Oswald,sans-serif`;ctx.fillStyle='#ffd43b';ctx.fillText('NOW ON SHELF  ·  YOFUKASHI VIDEO',x+w/2,y+h*0.83);
}
function drawPoster(ctx,w,h,item,kind){ // 画像なし（見本・NO IMAGE）用の自動生成ポスター
  drawArt(ctx,0,0,w,h,item,kind==='new'?21:31);
  const og=ctx.createLinearGradient(0,h*0.45,0,h);og.addColorStop(0,'rgba(0,0,0,0)');og.addColorStop(1,'rgba(0,0,0,.85)');ctx.fillStyle=og;ctx.fillRect(0,0,w,h);
  const u=w/100;
  drawPosterBand(ctx,0,u*4,w,u*17,kind);
  let fs=u*(item.title.length>10?8:11);ctx.font=`${fs}px "Dela Gothic One",sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';
  const lines=wrapText(ctx,item.title,w*0.9).slice(0,3);
  lines.forEach((l,i)=>{ctx.lineWidth=fs*0.14;ctx.strokeStyle='rgba(0,0,0,.8)';ctx.strokeText(l,w/2,h*0.7+i*fs*1.1);ctx.fillStyle='#fff';ctx.fillText(l,w/2,h*0.7+i*fs*1.1);});
}
function posterMesh(item,kind,w,x,y,z,ry){
  const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=ry;g.userData.posterGroup=true;storeRoot.add(g);
  const c=mkCanvas(360,510,(ctx,ww,hh)=>drawPoster(ctx,ww,hh,item,kind));
  const t=toTex(c);
  const m=plane(w,w*510/360,new THREE.MeshLambertMaterial({map:t,emissive:'#fff',emissiveMap:t,emissiveIntensity:0.18}));g.add(m);
  const fr=box(w+0.05,w*510/360+0.05,0.02,lam('#c9ccd4'));fr.position.z=-0.012;g.add(fr);
  m.userData.item=item;caseMeshes.push(m);m.userData.poster=true;
  const src=item.poster||item.posterSmall;
  if(src)loadImg(src,720).then(img=>{
    if(!img||!m.parent)return;
    // 画像の縦横比（naturalWidth/naturalHeight）に合わせて枠とメッシュを作り直す
    const iw=img.naturalWidth||img.width, ih=img.naturalHeight||img.height;
    const ar=ih/iw, band=0.22, maxH=1.05;
    let pw=w; if(pw*(ar+band)>maxH)pw=maxH/(ar+band);
    const cw=Math.min(720,iw), chImg=Math.round(cw*ar), chBand=Math.round(cw*band);
    const pc=mkCanvas(cw,chImg+chBand,(ctx,W,H)=>{ctx.drawImage(img,0,0,W,chImg);drawPosterBand(ctx,0,chImg,W,chBand,kind);});
    const pt=toTex(pc);
    m.geometry.dispose();m.geometry=new THREE.PlaneGeometry(pw,pw*(ar+band));
    disposePkgMat(m.material);m.material=pkgMat(new THREE.MeshBasicMaterial({map:pt}));
    fr.geometry.dispose();fr.geometry=new THREE.BoxGeometry(pw+0.05,pw*(ar+band)+0.05,0.02);
    mainDirty=true;
  });
  return m;
}
function disposeBodies(g){if(g){scene.remove(g);disposeTree(g);}}
// ---- 検索時の棚の入れ替え：今の棚が床の下へ沈み、検索結果の棚が床の下から上がってくる ----
// 時間は約2.5秒：沈む 0〜1.5秒、上がる 1.0〜2.5秒（0.5秒重ねる）。床は不透明なので、床より下に入った部分は見えない
const SWAP_MS=2500, SWAP_SINK=3.1, SWAP_DOWN=[0,0.6], SWAP_UP=[0.4,1.0];
let swap=null;
function setGenY(g,y){if(g.root)g.root.position.y=y;if(g.bodies)g.bodies.position.y=y;}
// 経過の割合 t（0〜1）→ [今の棚の高さ, 新しい棚の高さ, 上がり始めたか]
function swapYs(t){
  const a=clamp((t-SWAP_DOWN[0])/(SWAP_DOWN[1]-SWAP_DOWN[0]),0,1), b=clamp((t-SWAP_UP[0])/(SWAP_UP[1]-SWAP_UP[0]),0,1);
  return [-SWAP_SINK*easeInOut(a),-SWAP_SINK*(1-easeOut(b)),b];
}
function startSwap(old,opt){
  const neu={root:storeRoot,bodies:shelfBodies};
  setGenY(neu,-SWAP_SINK); // 新しい棚は床の下で作ってから動かし始める（作る瞬間の重さと動きが重ならないように）
  swap={old,neu,t0:0,plate:opt.plate,plated:false,done:opt.done};
  spotTarget=0;canvas.style.cursor='';mainDirty=true;
}
function swapStep(now){
  if(!swap.t0)swap.t0=now;
  const t=(now-swap.t0)/SWAP_MS, [oy,ny,b]=swapYs(t);
  setGenY(swap.old,oy);setGenY(swap.neu,ny);
  if(b>0&&!swap.plated){swap.plated=true;setBackPlate(swap.plate);}
  if(DEBUG)(DEBUG.swapLog ||= []).push({t:+t.toFixed(3),oldY:swap.old.root.position.y,oldBodyY:swap.old.bodies?swap.old.bodies.position.y:null,newY:swap.neu.root.position.y,newBodyY:swap.neu.bodies?swap.neu.bodies.position.y:null});
  mainDirty=true;
  if(t>=1)finishSwap();
}
function finishSwap(){
  if(!swap)return;
  const {old,neu,done}=swap;swap=null;
  setGenY(neu,0);
  for(const g of old.posters)if(g.parent===scene)neu.root.add(g);
  scene.remove(old.root);disposeTree(old.root);disposeBodies(old.bodies);
  for(const a of old.atlases){a.t.dispose();a.m.dispose();}
  mainDirty=true;if(done)done();
}
function clearStore(){
  scene.remove(storeRoot);disposeTree(storeRoot);disposeBodies(shelfBodies);shelfBodies=null;
  for(const a of atlases){a.t.dispose();a.m.dispose();}
  atlases=[];paintQueue.length=0;pendingInst=[];
  storeRoot=new THREE.Group();scene.add(storeRoot);
  caseMeshes=[];popMeshes=[];S.faces=[];table=null;
}
// 入れ替えの演出のときは、今の棚（storeRoot・棚の本体・アトラス）を消さずに切り離して残し、新しい棚を別に作る
function detachStore(){
  const old={root:storeRoot,bodies:shelfBodies,atlases,posters:storeRoot.children.filter(c=>c.userData.posterGroup)};
  atlases=[];paintQueue.length=0;pendingInst=[];
  storeRoot=new THREE.Group();scene.add(storeRoot);shelfBodies=null;
  caseMeshes=[];popMeshes=[];S.faces=[];table=null;
  return old;
}
function buildStore(data,opt={}){
  const old=opt.swap?detachStore():(clearStore(),null);
  // 先に全部の棚の枠（向きと位置）を決め、作品を割り当ててから作る。同じ条件・同じページなら枠の並びは毎回同じ
  const bag=orientationBag(seededRandom(hashStr(`${pageKey(S.query)}#${S.page}`)));
  const shelves=FACE_DEFS.map((f,i)=>{const a=AISLES[i];return planShelf({kind:'gondola',aisle:a.k,pos:f.pos,rotY:f.rotY,len:UNIT_L,label:a.n,color:a.c,rows:4},bag);});
  for(const w of WALL_FACES)shelves.push(planShelf({kind:'wall',from:w.from,pos:w.pos,rotY:w.rotY,len:w.len,label:w.label,color:w.color,rows:4},bag)); // ゴンドラに並びきらない分・空き埋め用の壁の棚
  shelves.push(planShelf({kind:'back',pos:new THREE.Vector3(BACK_SHELF_X,0,ROOM.z0+0.06),rotY:0,len:BACK_WALL_L,label:data.backLabel,color:data.backSearch?'#4dd4c6':data.backRank?'#f6c945':'#ff8787',rows:3},bag));
  const plate=data.backSearch||!!data.backRank;
  if(old)opt.plate=plate;else setBackPlate(plate); // 入れ替えのときは、新しい棚が上がり始めてから札を替える
  assignShelves(shelves,data);
  // 検索結果のときは、作品が1本も入らない棚は作らない（棚板も本体も）
  const filled=sh=>sh.rows.some(r=>r.seq.some(s=>s.it));
  const built=data.backSearch?shelves.filter(filled):shelves;
  for(const sh of built)buildFace(sh);
  const units=new Set();FACE_DEFS.forEach((f,i)=>{if(built.includes(shelves[i]))units.add(f.unit);});
  const back=built.some(sh=>sh.kind==='back');
  shelfBodies=buildBodies({units,back});
  UNIT_COLS.forEach((c,i)=>{c.off=!units.has(i);});BACK_COL.off=!back;
  WALL_FACES.forEach((w,i)=>{WALL_COLS[i].off=!built.includes(shelves[FACE_DEFS.length+i]);});
  const slots=shelves.flatMap(sh=>sh.rows.flatMap(r=>r.seq));
  S.slotTotal=slots.length;
  S.slotNeed=shelves.filter(sh=>sh.kind!=='back').reduce((n,sh)=>n+sh.rows.reduce((m,r)=>m+r.seq.length,0),0); // 1作品1枠で埋めるのに必要な本数
  S.faceShare=slots.length?slots.filter(s=>s.face).length/slots.length:0;
  buildInstances();
  // 棚を作り直したとき（追加入荷・入店など）：読み込み済みの画像は、新しい枠にすぐ貼り直す（通信なし）
  for(const it of S.items)if(it._img&&(it._fslot||it._slot))applyShelfImg(it,it._img);
  S.onShelf=new Set(S.faces.flatMap(f=>f.firstMesh?[...f.firstMesh.keys()]:[])).size;
  // 壁ポスター（一般作品から）
  const pool=[...S.items].sort((a,b)=>((b.poster?2:0)+(b.rankNew!=null?1:0))-((a.poster?2:0)+(a.rankNew!=null?1:0))||hashStr(a.key+'pp')-hashStr(b.key+'pp'));
  const pick=i=>pool[i%Math.max(1,pool.length)];
  if(old){ // 入れ替えのとき：壁のポスターは動かさない（今のものをそのまま新しい側へ移す）
    for(const g of old.posters){scene.add(g);g.traverse(o=>{if(o.userData.poster)caseMeshes.push(o);});} // 入れ替えが終わったら新しい側へ
  }else if(pool.length){
    [0.6,1.9,3.2].forEach((z,i)=>posterMesh(pick(i),i%2?'push':'new',0.78,ROOM.x0+0.03,1.55,z,Math.PI/2));
    [0.4].forEach((z,i)=>posterMesh(pick(4+i),i%2?'new':'push',0.78,ROOM.x1-0.03,1.55,z,-Math.PI/2));
    posterMesh(pick(6),'new',0.7,-6.6,1.6,ROOM.z0+0.03,0);
    posterMesh(pick(7),'push',0.7,1.9,1.6,ROOM.z0+0.03,0);
    posterMesh(pick(8),'new',0.7,7.35,1.6,ROOM.z0+0.03,0);
    posterMesh(pick(9),'new',0.7,-3.2,1.6,ROOM.z1-0.03,Math.PI);
    posterMesh(pick(10),'push',0.7,-5.6,1.6,ROOM.z1-0.03,Math.PI);
    UNIT_X.forEach((X,i)=>posterMesh(pick(11+i),i%2?'push':'new',0.56,X,1.25,UNIT_Z1+0.065,0));
  }
  rebuildPops();
  if(old)startSwap(old,opt);
}
/* =====================================================================
   5. DATA LOADING
   ===================================================================== */
// API未接続でも店が崩れないように並べる「見本ケース」（架空。実在の作品名・画像・リンクは使わない）
function sampleItems(){
  const out=[];let n=0;
  for(const a of AISLES){
    for(let i=0;i<5;i++){
      n++;
      out.push({key:'sample:'+n,src:'sample',title:`見本ケース ${String(n).padStart(2,'0')}`,aisleHint:a.k,date:'',year:'',min:0,moods:[],
        genres:[],genreText:a.n,cast:[],directors:[],makers:[],labels:[],series:[],pid:'',poster:null,posterSmall:null,link:null});
    }
  }
  return out;
}
// 作品をどの棚に置くか（APIのジャンル・発売日・出演者数などの事実だけで決める）
function classify(it){
  if(it.aisleHint)return it.aisleHint;
  const g=(it.genres||[]).join(' ')+' '+it.title;
  const t=Date.parse(it.date||''), days=Number.isFinite(t)?(Date.now()-t)/864e5:Infinity;
  if(/VR/i.test(g))return 'anime_m';
  if(/ベスト|総集編|4時間以上/.test(g))return 'sf';
  if(days<=30)return 'new';
  if(/単体作品/.test(g))return 'anime_s';
  if(/ドラマ/.test(g))return 'jp';
  if(/企画/.test(g))return 'action';
  if((it.series||[]).length)return 'horror';
  if(/4K|8K/i.test(g))return 'drama';
  if((it.cast||[]).length>=2)return 'romance';
  if(days<=365)return 'family';
  if(days>365*3&&days!==Infinity)return 'comedy';
  return 'classic';
}
function prepare(items){
  for(const it of items){
    it.aisle=classify(it);
    it.services=[];
    if(it.leaving==null)it.leaving=it.aisle!=='new'&&hashStr(it.key+'lv')%100<6;
    it.moods=it.moods||[];
  }
  return items;
}
function organize(all,selected){
  const vis=all;
  const byAisle={};
  for(const it of vis)(byAisle[it.aisle] ||= []).push(it);
  // 人気順のときは、奥の棚（入口から正面に見える壁の棚）を「人気ランキング」棚にして、上位の作品を順位順に並べる
  // キーワード検索のときは、入口の正面の奥の棚を「検索結果：〇〇」の特設棚にして、結果を順に並べる
  if(S.query&&vis.length)return {all:vis,byAisle,back:vis.slice(0,60),backLabel:`検索結果：${S.query}`,backSearch:S.query,backRank:false};
  const ranked=curMode().rank?vis.filter(i=>i.rankNo!=null).sort((a,b)=>a.rankNo-b.rankNo):[];
  if(ranked.length)return {all:vis,byAisle,back:ranked.slice(0,60),backLabel:'人気ランキング',backRank:true};
  return {all:vis,byAisle,back:vis.filter(i=>i.leaving).sort((a,b)=>itemPri(b)-itemPri(a)).slice(0,90),backLabel:'今月で返却'};
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function fetchJSON(url,ms=9000){const ac=new AbortController();const t=setTimeout(()=>ac.abort(),ms);try{const r=await fetch(url,{signal:ac.signal});if(!r.ok)throw new Error('HTTP '+r.status);return await r.json();}finally{clearTimeout(t);}}
function countKinds(list){return {total:list.length};}
// ---- FANZA Webサービス（server.py が中継）。設定は config.js（公開してよい値だけ）/ .env（api_id など秘密の値）----
// config.js が無い場合はモック（架空データ）で動く
const APP_CONFIG=window.APP_CONFIG||null;
const API={LABEL:'FANZA',SOURCE_NAME:'FANZA',PROXY_ENDPOINT:'/api/items',IMAGE_PROXY_ENDPOINT:'',KEYWORDS:[''],HITS:100,PAGES:3,OFFSET_START:1,TIMEOUT_MS:75000,RETRIES:3,
  ...((APP_CONFIG&&APP_CONFIG.API)||{})};
// USE_MOCK: true → 架空のモックデータ / false → server.py 経由でFANZA Webサービスから取得
API.MODE=(APP_CONFIG&&APP_CONFIG.USE_MOCK===false)?'proxy':'mock';
// モック：動作確認用の架空データ（画像・リンクなし。実在の作品ではない）
const API_MOCK=Array.from({length:12},(_,i)=>{const no=String(i+1).padStart(3,'0');return {
  content_id:'mock'+no,product_id:'mock'+no,maker_product:'MOCK-'+no,title:`モック作品 ${no}（架空）`,
  date:new Date(Date.now()-i*25*864e5).toISOString().slice(0,10)+' 10:00:00',volume:String(60+i*10),affiliateURL:'',imageURL:{},
  iteminfo:{genre:[{name:['単体作品','VR','ドラマ','企画','ベスト・総集編','4K'][i%6]}],actress:[{name:'見本 出演者'}],maker:[{name:'見本メーカー'}],label:[{name:'見本レーベル'}]}};});
// GitHub Pages など server.py が動かない場所で、同じサイト内（/api/…）のプロキシを指している
function proxyUnavailableHere(base){return /^\//.test(base)&&/\.github\.io$/i.test(location.hostname);}
async function apiPage(keyword,offset,hits){
  if(API.MODE==='mock'){
    const kw=String(keyword||'').toLowerCase();
    const list=API_MOCK.filter(r=>!kw||r.title.toLowerCase().includes(kw));
    const st=offset-(API.OFFSET_START??1);await sleep(300);
    return {result:{total_count:list.length,items:list.slice(st,st+hits)}};
  }
  const base=API.PROXY_ENDPOINT;if(!base)throw new Error('API中継サーバーのURLが未設定です（store/config.js の RENDER_API_ORIGIN）');
  if(proxyUnavailableHere(base))throw new Error('この公開ページではAPI中継サーバー（server.py）が動いていません');
  const u=new URL(base,location.href);
  if(keyword)u.searchParams.set('keyword',keyword);u.searchParams.set('offset',offset);u.searchParams.set('hits',hits);
  const md=curMode();
  u.searchParams.set('sort',md.sort);
  if(md.period==='month')u.searchParams.set('period','month');
  if(S.mode.floor)u.searchParams.set('floor',S.mode.floor);
  let r;
  try{const ac=new AbortController();const t=setTimeout(()=>ac.abort(),API.TIMEOUT_MS||75000);r=await fetch(u,{signal:ac.signal,headers:{Accept:'application/json'}});clearTimeout(t);}
  catch{const e=new Error('API中継サーバー（server.py）に接続できません');e.retry=true;throw e;}
  let body=null;try{body=await r.json();}catch{}
  if(!r.ok){const msg=body&&body.error&&body.error.message;const e=new Error(`${msg||'サーバーエラー'}（HTTP ${r.status}）`);e.retry=r.status>=500&&!(body&&body.error&&body.error.code==='not_configured');throw e;}
  if(!body)throw new Error('サーバーの応答がJSONではありません');
  return body;
}
// 収録時間：分（"120"）または時:分:秒（"02:00:00"）のどちらでも読む
function parseMinutes(v){
  const s=String(v??'').trim();
  const m=/^(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if(m)return (+m[1])*60+(+m[2]);
  const n=parseInt(s,10);return Number.isFinite(n)&&n>0&&n<1000?n:0;
}
// コーナー案内：並び替え（sort / period）とフロア（floor）。rank:true のモードでは棚板に順位札を出す
const MODES=[
  {id:'rank',label:'人気ランキング',sort:'rank',period:'all',rank:true},
  {id:'new',label:'最新版・新着',sort:'date',period:'all'},
  {id:'month',label:'今月の新作TOP',sort:'rank',period:'month',rank:true},
  {id:'review',label:'高評価順',sort:'review',period:'all'},
  {id:'cheap',label:'安い順',sort:'-price',period:'all'},
];
const FLOORS=[{id:'',label:'すべて'},{id:'videoa',label:'ビデオ'},{id:'videoc',label:'素人'},{id:'anime',label:'アニメ'}];
const curMode=()=>MODES.find(m=>m.id===S.mode.id)||MODES[0];
const curFloor=()=>FLOORS.find(f=>f.id===S.mode.floor)||FLOORS[0];
const pageKey=kw=>[kw||'',S.mode.id,S.mode.floor].join('|'); // ページの開始位置はキーワード・モード・フロアごとに覚える
const httpsUrl=u=>typeof u==='string'&&/^https:\/\//i.test(u)?u:null;
// affiliateURL はAPIから受け取った文字列を1文字も変えずに使う（http(s) 以外の形だけ捨てる）
const affUrl=u=>typeof u==='string'&&/^https?:\/\/[^\s"'<>]+$/i.test(u)?u:null;
// [{id,name}]（id は数字だけ）
const idNames=a=>{const out=[],seen=new Set();for(const x of Array.isArray(a)?a:[]){if(!x||typeof x.name!=='string'||!x.name)continue;const id=/^\d{1,12}$/.test(String(x.id??''))?String(x.id):'';if(seen.has(x.name))continue;seen.add(x.name);out.push({id,name:x.name});}return out;};
// サンプル動画：DMM公式プレイヤーのURLだけを受け付ける（https で、ホストが dmm.co.jp / dmm.com かそのサブドメイン）
const MOVIE_HOSTS=['dmm.co.jp','dmm.com'];
function safeMovie(m){
  if(!m||typeof m!=='object'||typeof m.url!=='string')return null;
  let u;try{u=new URL(m.url);}catch{return null;}
  const host=u.hostname.toLowerCase();
  if(u.protocol!=='https:'||u.username||u.password||(u.port&&u.port!=='443')||!MOVIE_HOSTS.some(d=>host===d||host.endsWith('.'+d)))return null;
  const w=Number(m.width),h=Number(m.height),ok=Number.isFinite(w)&&Number.isFinite(h)&&w>0&&h>0;
  return {url:u.href,width:ok?w:16,height:ok?h:9}; // サイズが分からなければ 16:9
}
// レスポンスの1件 → 店の在庫アイテム（事実データだけを持つ。説明文・レビューは扱わない）
function apiItem(r,rank){
  if(!r||!r.title)return null;
  const info=r.iteminfo||{};
  const names=k=>[...new Set((Array.isArray(info[k])?info[k]:[]).map(x=>x&&x.name).filter(Boolean).map(String))];
  const genres=names('genre'), img=r.imageURL||{}, date=String(r.date||'').slice(0,10);
  return {key:'api:'+(r.content_id||r.product_id||r.title),src:'api',title:String(r.title),date,year:date.slice(0,4),
    min:parseMinutes(r.volume),moods:[],genres,genreText:genres.join('・'),
    cast:names('actress'),directors:names('director'),makers:names('maker'),labels:names('label'),series:names('series'),
    pid:String(r.maker_product||r.product_id||r.content_id||''),rank,
    contentId:String(r.content_id||r.product_id||''),                                    // 品番（DMMの content_id）
    dateDisplay:typeof r.date_display==='string'?r.date_display:date.replace(/-/g,'.'), // 例：2024.11.15
    price:typeof r.price==='string'&&r.price?r.price:null,                               // 例：2,480円（取得時点）
    poster:httpsUrl(img.large)||httpsUrl(img.list)||httpsUrl(img.small),      // 手に取ったとき・壁ポスター用（大）
    posterSmall:httpsUrl(img.list)||httpsUrl(img.small)||httpsUrl(img.large), // 棚・一覧用（小）
    link:affUrl(r.affiliateURL),linkName:API.SOURCE_NAME||'FANZA',                      // 無改変
    floor:['videoa','videoc','anime'].includes(r.floor_code)?r.floor_code:null,
    genreObjs:idNames(r.genres||info.genre),castObjs:idNames(r.actresses||info.actress),authorObjs:idNames(r.authors||info.author),
    makerObjs:idNames(r.makers||info.maker),seriesObjs:idNames(r.series||info.series),
    sampleL:((((r.sampleImageURL||{}).sample_l||{}).image)||[]).map(httpsUrl).filter(Boolean).slice(0,30), // 大きいサンプル場面写（無加工）
    movie:safeMovie(r.sample_movie), // DMM公式のサンプル動画プレイヤー（中継しない）
    rankNo:curMode().rank&&Number.isFinite(Number(r.position))?Number(r.position):null}; // 人気順での順位（DMM APIの並び順での位置）
}
// 棚1ページ分（HITS×PAGES件）を取得する。サーバーが返す next_offset（除外で補充した分を読み進めた位置）から続きを読むので、ページ同士で作品が重ならない
// 各ページの開始位置はキーワードごとに覚えておき、「前の棚」「次の棚」で使う
async function loadApi(status,opt={}){
  const hits=Math.max(1,API.HITS||100),pages=Math.max(1,opt.pages||API.PAGES||1),first=API.OFFSET_START??1;
  const page=Math.max(0,opt.page||0);
  const kws=opt.keyword?[opt.keyword]:(Array.isArray(API.KEYWORDS)&&API.KEYWORDS.length?API.KEYWORDS:['']);
  const single=kws.length===1, starts=single?(S.pageStarts.get(pageKey(kws[0]))||[first]):null;
  const seen=new Map();let lastErr=null,total=null,nextStart=null;
  status(`${API.LABEL||'API'}から入荷中…`);
  for(const kw of kws){
    let off=single&&Number.isFinite(starts[page])?starts[page]:first+page*hits*pages;
    let done=false;
    for(let p=0;p<pages;p++){
      let j;try{j=await apiPage(kw,off,hits);}catch(e){lastErr=e;done=true;break;}
      const res=(j&&j.result)||{};
      const raws=Array.isArray(res.items)?res.items:[];
      for(const r of raws){const it=apiItem(r,seen.size);if(it&&!seen.has(it.key))seen.set(it.key,it);}
      status(`${API.LABEL||'API'}から入荷中… ${seen.size}本`);
      const t=Number(res.total_count??res.totalCount);
      if(Number.isFinite(t))total=single?t:null;
      if('next_offset' in res){ // server.py：続きの位置（null なら結果の終わり）
        if(res.next_offset==null){done=true;break;}
        off=Math.max(off+1,Number(res.next_offset)||off+hits);
      }else{ // モックなど：hits 件ずつ進める
        off+=hits;
        if(raws.length<hits||(Number.isFinite(t)&&off-first>=t)){done=true;break;}
      }
    }
    nextStart=done?null:off;
  }
  if(single){const k=pageKey(kws[0]),list=S.pageStarts.get(k)||[first];list[page+1]=nextStart;S.pageStarts.set(k,list);}
  S.apiTotal=total;S.apiPageSize=hits*pages;
  if(!seen.size&&lastErr)throw lastErr;
  return [...seen.values()];
}
/* =====================================================================
   6. START SCREEN
   ===================================================================== */

function setStock(state,n){
  if(state!=='sample'){if(state!=='waiting'&&state!=='loading')S.notice='';return;}
  // 技術的な理由はローカルで確認するときだけ画面に出す（公開ページではコンソールのみ）
  const local=/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  console.warn('[夜更かしビデオ] 作品データを取得できませんでした:',n);
  S.notice=`ただいま作品データを取得できないため、架空の「見本ケース」を並べています。時間をおいて開き直してください。${local?`（${n}）`:''}`;
  if(S.phase==='store')showHint(S.notice,9000);
}
function updateBadge(){
  if(S.source==='sample'){$('modeBadge').textContent=S.waiting?'見本の棚（作品データ取得中…）':'見本の棚（API未接続）';return;}
  $('modeBadge').textContent=`${curMode().label} ・ ${curFloor().label} ・ 入荷 ${S.items.length}本`;
}
let buildChain=Promise.resolve();
function rebuildStore(data,opt){const p=buildChain.then(()=>openStore(data,opt));buildChain=p.catch(()=>{});return p;}
async function openStore(data,opt={}){
  for(const it of S.items)disposeItemTex(it);
  const items=[...new Set([...Object.values(data.byAisle).flat(),...data.back])];
  items.forEach((it,i)=>{it.sid='i'+i.toString(36);it.no='YF-'+String(i+1).padStart(3,'0');it.meshes=[];});
  await loadFonts(['★おすすめPOPあり今月で返却新作入荷VR作品4K見本ケース（架空）RENTAL VIDEO',...items.map(i=>i.title+(i.genres||[]).slice(0,2).join('・')+(i.genreText||'')),...Object.values(AISLE).map(a=>a.n+a.s),data.backLabel,'店長おすすめ店長イチオシおすすめ!!byお客さん新作入荷店長激推しただいま在庫なしレンタル専用',...Object.values(STAFF_POPS),...Object.values(getPops()).flat().map(p=>p.text+(p.name||''))],TITLE_FONTS);
  S.items=items;S.posterCount=0;
  const done=opt.swap?new Promise(r=>{opt.done=r;}):null;
  buildStore(data,opt);
  for(const it of items)attachPoster(it);
  S.posterCount=items.filter(i=>i.poster).length;
  if(done)await done; // 入れ替えの演出が終わるまで待つ
}
async function fetchStock(keyword,page,status){
  if(S.source==='sample'){ // API未接続中は見本ケースの中から探す
    const kw=String(keyword||'').trim();
    const got=sampleItems().filter(it=>!kw||it.title.includes(kw)||it.genreText.includes(kw));
    S.apiTotal=got.length;S.apiPageSize=Math.max(1,got.length);
    return {got,all:prepare(got)};
  }
  const got=await loadApi(status,{keyword,page});
  return {got,all:prepare(got)};
}
// 開店：まず架空の見本ケースで棚を作り（すぐ入店できる）、裏でAPIを待つ。届いたら実際の作品棚に入れ替える
async function loadStock(){
  S.source='sample';S.waiting=true;S.stockError='';
  const smp=await fetchStock('',0,()=>{});
  S.catalog=smp.all;S.apiCount=smp.got.length;S.stats=countKinds(smp.all);
  if(S.phase!=='store')await rebuildStore(organize(S.catalog));
  setStock('waiting');updateBadge();updatePager();
  S.realPromise=loadRealStock();
}
async function loadRealStock(){
  const tries=Math.max(1,API.RETRIES||1);
  // 最初の応答に3秒以上かかるとき（Render がスリープから起動中など）は、開店前の画面に控えめな注記を出す
  S.slow=false;const slowT=setTimeout(()=>{S.slow=true;},3000);
  try{return await loadRealStockInner(tries);}finally{clearTimeout(slowT);S.slow=false;}
}
async function loadRealStockInner(tries){
  for(let k=1;k<=tries;k++){
    try{
      const got=await loadApi(t=>setStock('waiting',t),{keyword:'',page:0});
      const all=prepare(got);
      if(!all.length)throw new Error('作品が0件でした');
      await switchToReal(all,got.length);
      return;
    }catch(err){
      S.stockError=err.message||'接続できません';
      if(!err.retry||k===tries)break;
      setStock('waiting',`再接続 ${k}/${tries-1}`);
      await sleep(4000*k);
    }
  }
  S.waiting=false;setStock('sample',S.stockError);updateBadge();
}
const waitNoPreview=async()=>{while(pv||S.restocking||(ld&&ld.phase==='fly'))await sleep(300);};
async function switchToReal(all,count){
  await waitNoPreview(); // 手に取っている最中・棚の入れ替え中は待つ
  const inStore=S.phase==='store';
  S.source='api';S.waiting=false;S.stockError='';S.query='';S.page=0;S.span=1;S.viewStack=[];S.fillToken++;
  S.catalog=all;S.apiCount=count;S.stats=countKinds(all);
  if(inStore){guide=null;$('sq').value='';}
  await rebuildStore(organize(all));
  setStock();updateBadge();updatePager();
  if(inStore)showHint(`作品データが届きました。棚を実際の作品（${all.length}本）に入れ替えました`,4500);
  if(LM.open)lmRender();
  fillMoreStock();
}
// 追加入荷：棚の枠（S.slotNeed）にまだ余裕があれば、次のページ（next_offset の続き）を裏で順に取得し、
// 集まった分をまとめて1回だけ棚に並べる（何度も作り直してカクつかないように。手に取っている間・開店演出の間は待ち、ブラウザが空いた瞬間に）
const FILL_MAX_LOADS=3; // 1回の表示で追加取得する最大回数（1回＝HITS×FILL_PAGES件）
const idleTick=()=>new Promise(r=>typeof requestIdleCallback==='function'?requestIdleCallback(()=>r(),{timeout:1500}):setTimeout(r,60));
async function fillMoreStock(){
  const token=++S.fillToken;S.filling=true; // 追加入荷の途中か（動作確認用）
  try{await fillMoreStockInner(token);}finally{if(token===S.fillToken)S.filling=false;}
}
async function fillMoreStockInner(token){
  if(S.query)return updatePager();
  const have=new Set(S.catalog.map(i=>i.key)), fresh=[];
  let span=S.span;
  for(let n=0;n<FILL_MAX_LOADS;n++){
    if(token!==S.fillToken||S.source!=='api')return;
    if(S.catalog.length+fresh.length>=S.slotNeed)break;
    const p=S.page+span;
    if((S.pageStarts.get(pageKey(S.query))||[])[p]===null)break; // 結果の終わり
    let got;try{got=await loadApi(()=>{},{keyword:S.query,page:p,pages:Math.max(1,API.FILL_PAGES||API.PAGES||1)});}catch{break;}
    if(token!==S.fillToken)return;
    span++;
    for(const it of prepare(got.filter(i=>!have.has(i.key)))){have.add(it.key);fresh.push(it);}
  }
  for(;;){ // 手に取っていない・開店演出中でない・ブラウザが空いている瞬間まで待つ
    while(token===S.fillToken&&(pv||S.restocking||loaderBusy()))await sleep(300);
    if(token!==S.fillToken)return;
    await idleTick();
    if(token!==S.fillToken)return;
    if(!pv&&!S.restocking&&!loaderBusy())break;
  }
  S.span=span;
  if(fresh.length){
    S.catalog=S.catalog.concat(fresh);S.apiCount=S.catalog.length;S.stats=countKinds(S.catalog);
    await rebuildStore(organize(S.catalog));
    updateBadge();if(!S.waiting)setStock(); // 店内の表示と入口の「本日の入荷 N本」を更新
    if(S.phase==='store')showHint(`追加入荷：${fresh.length}本を棚に並べました（入荷 ${S.catalog.length}本）`,2500);
  }
  updatePager();
}
// 店内の検索・ページ送り：APIを取り直して棚を入れ替える
function updatePager(){
  // 棚の1画面＝ page から span ページ分（追加入荷で増える）。「次の棚」はその続きから
  const size=(S.apiPageSize||1)*Math.max(1,S.span), view=S.viewStack.length+1, hasPrev=S.viewStack.length>0;
  const known=S.source==='api'?(S.pageStarts.get(pageKey(S.query))||[])[S.page+S.span]:undefined; // null＝結果の終わり
  const hasNext=known!==undefined?known!==null:(S.apiTotal!=null?(S.page+S.span)*(S.apiPageSize||1)<S.apiTotal:false);
  $('sPrev').disabled=S.restocking||!hasPrev;$('sNext').disabled=S.restocking||!hasNext;
  syncCorner();
  const views=known===null?view:(S.apiTotal!=null?Math.max(view,view-1+Math.ceil((S.apiTotal-S.page*(S.apiPageSize||1))/size)):null);
  $('sPage').textContent=views?`${view} / ${known!==undefined&&hasNext?'約':''}${views}`:`${view}`;
}
// nav：'next'＝次の棚 / 'prev'＝前の棚 / なし＝検索・切り替え（1ページ目から）
async function reloadShelves(keyword,page,nav,opt={}){
  if(S.restocking)return false;
  S.fillToken++;S.filling=false; // 進行中の追加入荷は止める
  S.restocking=true;updatePager();
  $('loading').classList.remove('hidden');
  try{
    const {got,all}=await fetchStock(keyword,page,()=>{});
    if(!all.length&&nav==='next'){const l=S.pageStarts.get(pageKey(keyword));if(l)l[page]=null;} // この先は無い → 「次の棚」を無効に
    if(!all.length){showNoHit(nav==='next'?'この先の棚は空っぽでした。':keyword?`「${keyword}」は棚にありません。返却待ちかも。`:'この先の棚は空っぽでした。');return false;}
    if(nav==='next')S.viewStack.push(S.page);else if(nav==='prev')S.viewStack.pop();else S.viewStack=[];
    S.query=keyword;S.page=page;S.span=1;S.catalog=all;S.apiCount=got.length;S.stats=countKinds(all);
    guide=null;
    if(opt.animate&&!LM.open&&!pv){
      $('loading').classList.add('hidden');
      if(crouch.on)setCrouch(false);setHelp(false);
      P.x=0;P.z=4.3;P.yaw=0;P.pitch=-0.1; // 入口から店全体を見渡す
      await rebuildStore(organize(all),{swap:true});updateBadge();
      const first=keyword&&S.catalog.find(it=>(it.meshes||[]).length);
      if(first)guideTo(first);
      showHint(keyword?`「${keyword}」の作品を棚に並べました（${all.length}本）。いちばん前の1本へご案内します`:'いつもの棚に戻しました',4500);
      setTimeout(fillMoreStock,0); // 検索結果のときは何もしない（いつもの棚に戻したときは裏で追加入荷）
      return true;
    }
    await rebuildStore(organize(all));updateBadge();
    if(keyword&&!LM.open)goSearchShelf();
    const where=`${curMode().label}・${curFloor().label}`;
    showHint(keyword?`「${keyword}」（${where}）で棚を入れ替えました。${all.length}本あります`:`「${where}」に棚を入れ替えました。${all.length}本あります`,3000);
    setTimeout(fillMoreStock,0); // 棚に余裕があれば裏で追加入荷
    return true;
  }catch(err){showNoHit(`入荷できませんでした。${err.message}`,'入荷待ち');return false;}
  finally{S.restocking=false;$('loading').classList.add('hidden');updatePager();}
}
// キーワード検索（棚の入れ替えの演出つき）。入れ替え中に次の検索をしたら、終わってから最後の1つを実行する
function searchShelves(kw){
  if(S.restocking){S.nextSearch=kw;showHint('棚の入れ替えが終わったら探します',2000);return;}
  reloadShelves(kw,0,undefined,{animate:true}).finally(()=>{if(S.nextSearch!=null){const k=S.nextSearch;S.nextSearch=null;searchShelves(k);}});
}
$('shelfbar').onsubmit=e=>{e.preventDefault();setSearchOpen(false);searchShelves($('sq').value.trim());};
$('sPrev').onclick=()=>reloadShelves(S.query,S.viewStack.length?S.viewStack[S.viewStack.length-1]:0,'prev');
$('sNext').onclick=()=>reloadShelves(S.query,S.page+S.span,'next');
// ---- コーナー案内（並び替え・フロア）：切り替えたら1ページ目（offset=1）から棚を入れ替える ----
function syncCorner(){
  const ok=S.source==='api'&&!S.restocking; // 作品データが届くまで（見本の棚の間）は切り替えない
  const sel=$('cbSort');sel.value=S.mode.id;sel.disabled=!ok;
  document.querySelectorAll('#cornerbar [data-floor],#lmFloors [data-floor]').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.floor===S.mode.floor));b.disabled=!ok;});
  $('cornerbar').title=ok?'':(S.source==='api'?'棚を入れ替え中…':'作品データが届くと切り替えられます');
}
async function setCorner(next){
  if(S.source!=='api'||S.restocking)return syncCorner();
  const prev=S.mode;S.mode={...S.mode,...next};
  if(prev.id===S.mode.id&&prev.floor===S.mode.floor)return syncCorner();
  const ok=await reloadShelves(S.query,0);
  if(!ok)S.mode=prev; // 入れ替えられなかったら元のモードに戻す
  syncCorner();updatePager();updateBadge();
}
$('cbSort').onchange=e=>setCorner({id:e.target.value});
document.querySelectorAll('#cornerbar [data-floor]').forEach(b=>b.onclick=()=>setCorner({floor:b.dataset.floor}));
// 検索欄に入力中は WASD などの移動キーを無効にする
$('sq').addEventListener('keydown',e=>e.stopPropagation());
$('bExit').onclick=()=>{
  stopSampleMovie();guide=null;closeList();
  P.x=0;P.z=4.3;P.yaw=0;P.pitch=-0.06; // 店の入口に戻る（奥のランキング棚が正面）
  mainDirty=true;showHint('入口に戻りました',2500);
};
// 操作ガイド [?]：開閉。外側のクリック・ESCで閉じる
function setHelp(open){$('helpPop').classList.toggle('hidden',!open);$('helpBtn').setAttribute('aria-expanded',String(open));}
$('helpBtn').onclick=e=>{e.stopPropagation();setHelp($('helpPop').classList.contains('hidden'));};
$('helpPop').addEventListener('pointerdown',e=>e.stopPropagation());
addEventListener('pointerdown',()=>{if(!$('helpPop').classList.contains('hidden'))setHelp(false);});
addEventListener('keydown',e=>{if(e.key==='Escape')setHelp(false);});
let hintT;function showHint(t,ms=6000){const h=$('hint');h.textContent=t;h.style.opacity=1;clearTimeout(hintT);hintT=setTimeout(()=>h.style.opacity=0,ms);}

// 自動巡回カメラ
const patrol=new THREE.CatmullRomCurve3([[0,3.8],[-4.4,1.1],[-6.98,-0.4],[-6.98,-4.3],[-4.4,-4.53],[0,-4.53],[4.4,-4.53],[6.98,-4.3],[6.98,-0.4],[4.4,1.1]].map(([x,z])=>new THREE.Vector3(x,1.6,z)),true,'centripetal');
const patrolLen=patrol.getLength();let patrolT=0;
const LOOK_CENTER=new THREE.Vector3(0,1.25,-2.3);
function patrolStep(dt){
  patrolT=(patrolT+dt*0.42/patrolLen)%1;
  if(!isFinite(patrolT))patrolT=0;
  const at=u=>{u=clamp(((u%1)+1)%1,0,0.9995);try{return patrol.getPointAt(u);}catch{return patrol.getPoint(u);}};
  const p=at(patrolT), a=at(patrolT+0.02);
  const look=a.clone().sub(p).normalize().multiplyScalar(2).add(p).lerp(LOOK_CENTER,0.4);
  P.x=p.x;P.z=p.z;
  const dx=look.x-p.x,dz=look.z-p.z;
  const ty=Math.atan2(-dx,-dz);P.yaw=angleLerp(P.yaw,ty,Math.min(1,dt*1.5));
  P.pitch+=(Math.atan2(look.y-1.6,Math.hypot(dx,dz))-P.pitch)*Math.min(1,dt*1.5);
}

/* =====================================================================
   7. INPUT / MOVE / GUIDE
   ===================================================================== */
const keys={};
addEventListener('keydown',e=>{if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||pv||uiBlock())return;keys[e.code]=true;});
addEventListener('keyup',e=>{keys[e.code]=false;});
let look=null,joy=null;
const joyEl=$('joy'),knob=joyEl.firstElementChild;
canvas.addEventListener('pointerdown',e=>{
  if(S.phase!=='store'||pv||S.modal)return;
  if(e.pointerType!=='mouse'&&!joy&&e.clientX<innerWidth*0.45&&e.clientY>innerHeight*0.45){
    joy={id:e.pointerId,x0:e.clientX,y0:e.clientY,dx:0,dy:0};joyEl.style.left=e.clientX+'px';joyEl.style.top=e.clientY+'px';joyEl.classList.remove('hidden');knob.style.transform='';guide=null;
  }else if(!look){look={id:e.pointerId,x:e.clientX,y:e.clientY,moved:0,t:performance.now()};}
  try{canvas.setPointerCapture(e.pointerId);}catch{}
});
canvas.addEventListener('pointermove',e=>{
  if(e.pointerType==='mouse'&&!look&&!joy)hoverAt(e.clientX,e.clientY);
  if(joy&&e.pointerId===joy.id){let dx=e.clientX-joy.x0,dy=e.clientY-joy.y0;const l=Math.hypot(dx,dy);if(l>48){dx*=48/l;dy*=48/l;}joy.dx=dx;joy.dy=dy;knob.style.transform=`translate(${dx}px,${dy}px)`;}
  else if(look&&e.pointerId===look.id){const dx=e.clientX-look.x,dy=e.clientY-look.y;look.x=e.clientX;look.y=e.clientY;look.moved+=Math.abs(dx)+Math.abs(dy);
    if(look.moved>6){const s=e.pointerType==='mouse'?0.004:0.006;P.yaw-=dx*s;P.pitch=clamp(P.pitch-dy*s,-1.2,1.2);guide=null;}}
});
function endPtr(e){
  if(joy&&e.pointerId===joy.id){joy=null;joyEl.classList.add('hidden');}
  else if(look&&e.pointerId===look.id){if(look.moved<10&&performance.now()-look.t<600)tap(e.clientX,e.clientY);look=null;}
}
canvas.addEventListener('pointerup',endPtr);canvas.addEventListener('pointercancel',endPtr);
const ray=new THREE.Raycaster();
// ---- スポットライト：マウスを乗せた／タップしたパッケージをさりげなく照らす ----
const hoverSpot=new THREE.SpotLight('#ffe9c4',0,3.4,0.34,0.65,1.1);scene.add(hoverSpot,hoverSpot.target);
let spotTarget=0,hoverT=0;
function hoverAt(x,y,force){
  if(S.phase!=='store'||pv||ld||swap)return;const now=performance.now();if(!force&&now-hoverT<60)return;hoverT=now;
  ray.setFromCamera(new THREE.Vector2(x/innerWidth*2-1,-(y/innerHeight)*2+1),camera);
  const hit=ray.intersectObjects(caseMeshes,false)[0];
  if(hit&&hit.distance<6.5){const p=hit.point;hoverSpot.target.position.copy(p);hoverSpot.position.copy(p).addScaledVector(ray.ray.direction,-1.1);hoverSpot.position.y+=0.75;
    hoverSpot.target.updateMatrixWorld();spotTarget=5.5;canvas.style.cursor='pointer';}
  else{spotTarget=0;canvas.style.cursor='';}
}
// ---- かがむ：視点を下げて下の段を見やすくする ----
const STAND_Y=1.6,CROUCH_Y=0.82;const crouch={on:false,y:STAND_Y};
function setCrouch(on){
  crouch.on=on;$('bCrouch').classList.toggle('on',on);$('bCrouch').setAttribute('aria-pressed',on);
  $('bCrouch').querySelector('span').textContent=on?'立つ':'かがむ';$('crouchBadge').classList.toggle('hidden',!on);
  P.pitch=on?Math.min(P.pitch,-0.22):Math.max(P.pitch,-0.06);guide=null;
  showHint(on?'かがみました。下の段がよく見えます（もう一回押すと立ちます）':'立ちました',2400);
}
$('bCrouch').onclick=()=>setCrouch(!crouch.on);
addEventListener('keydown',e=>{if(e.code==='KeyC'&&S.phase==='store'&&!pv&&!uiBlock()&&!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))setCrouch(!crouch.on);});
// ---- 検索ヒットなし・入荷失敗：店の張り紙で知らせる ----
let noHitT;
function showNoHit(text,stamp='貸出中'){const n=$('nohit');$('nohitStamp').textContent=stamp;$('nohitText').textContent=text;n.classList.remove('hidden');clearTimeout(noHitT);noHitT=setTimeout(()=>n.classList.add('hidden'),3200);}
$('nohit').onclick=()=>$('nohit').classList.add('hidden');
// ---- 時間帯のひとこと（夜更かしバッジ） ----
function nightInfo(d=new Date()){
  const h=d.getHours();
  if(h>=22)return{late:true,badge:'夜更かし中',msg:'22時を過ぎました。1本だけのつもりで、どうぞ。'};
  if(h<2)return{late:true,badge:'夜更かし中',msg:'日付が変わりました。ここからが本番です。'};
  if(h<5)return{late:true,badge:'深夜営業',msg:'もう'+h+'時ですよ。短めのにしときましょう。'};
  if(h<10)return{late:false,badge:'',msg:'朝帰りですか？ おはようございます。'};
  if(h<17)return{late:false,badge:'',msg:'昼間の店内です。夜になると、もうちょっと暗くなります。'};
  return{late:false,badge:'',msg:'日が暮れてきました。今夜の1本、探していってください。'};
}
function renderNight(){const n=nightInfo();const b=$('nightBadge');b.textContent=n.badge;b.classList.toggle('hidden',!n.late);}
renderNight();setInterval(renderNight,60000);
function tap(x,y){
  if(ld||swap)return; // 開店の演出中・棚の入れ替え中は手に取らない
  hoverAt(x,y,true);
  ray.setFromCamera(new THREE.Vector2(x/innerWidth*2-1,-(y/innerHeight)*2+1),camera);
  const hit=ray.intersectObjects([...caseMeshes,...popMeshes,...clickables],false)[0];
  if(!hit||hit.distance>8)return;
  let o=hit.object;
  if(o.isInstancedMesh){const ref=o.userData.refs&&o.userData.refs[hit.instanceId];if(!ref)return;
    openPreview(ref.item,ref);return;}
  if(o.userData.clerk){openChat();return;}
  if(o.userData.item){
    const it=o.userData.item;
    const mesh=o.userData.poster?(it.meshes||[])[0]:(o.userData.mesh||o);
    openPreview(it,mesh||null);
  }
}

let guide=null;
const marker=new THREE.Mesh(new THREE.ConeGeometry(0.07,0.17,16),new THREE.MeshBasicMaterial({color:'#ffb547'}));marker.rotation.x=Math.PI;marker.visible=false;scene.add(marker);
let markerUntil=0;const markerBase=new THREE.Vector3();
function worldOf(mesh,dir=new THREE.Vector3(0,0,1)){const p=new THREE.Vector3(),q=new THREE.Quaternion();mesh.getWorldPosition(p);mesh.getWorldQuaternion(q);const n=dir.clone().applyQuaternion(q);n.y=0;n.normalize();return{p,n};}
const zoneOf=z=>z<UNIT_Z0-0.1?'back':z<UNIT_Z1+0.1?'stack':'front';
const nearAisle=x=>AISLE_X.reduce((a,b)=>Math.abs(b-x)<Math.abs(a-x)?b:a);
function guideToPoint(p,n,dist,onArrive){
  const T={x:p.x+n.x*dist,z:p.z+n.z*dist};
  const pts=[];let cur={x:P.x,z:P.z};
  const push=(x,z)=>{pts.push([x,z]);cur={x,z};};
  const tz=zoneOf(T.z);let cz=zoneOf(cur.z);
  const viaBack=tz==='back';
  if(cz==='stack'){const ax=nearAisle(cur.x);push(ax,cur.z);push(ax,viaBack?BACK_Z:CROSS_Z);cz=viaBack?'back':'front';}
  if(tz==='stack'){push(T.x,cz==='back'?BACK_Z:CROSS_Z);}
  else if(tz!==cz){const ax=nearAisle(cur.x);push(ax,cz==='back'?BACK_Z:CROSS_Z);push(ax,tz==='back'?BACK_Z:CROSS_Z);}
  push(T.x,T.z);
  guide={pts,i:0,look:p.clone(),onArrive};
}
function guideTo(item){
  const m=(item.meshes||[]).find(mm=>!mm.userData.onTable)||(item.meshes||[])[0];
  if(!m){showHint('……その作品は棚に入りきらなくて、奥の倉庫です。取ってきますね。',3200);setTimeout(()=>openPreview(item,null),600);return;}
  const dir=m.rotation.y?new THREE.Vector3(-1,0,0):new THREE.Vector3(0,0,1);
  const {p,n}=worldOf(m,dir);
  guideToPoint(p,n,m.userData.onTable?1.5:1.0);
  markerBase.copy(p).add(new THREE.Vector3(0,CH/2+0.15,0)).addScaledVector(n,0.05);marker.visible=true;markerUntil=performance.now()+14000;
  showHint(`……「${item.title}」は、こちらです。`,3500);
}
// 検索結果の特設棚（奥の棚）の正面へ移動して、棚を見る
function goSearchShelf(){
  if(!S.faces.some(x=>x.kind==='back'))return;
  if(crouch.on)setCrouch(false);
  // 結果は奥の棚の、入口の通路（x=0）側から順に並ぶ。通路の奥から、その部分を斜めに見る位置へ移動して止まる
  const L=new THREE.Vector3(BACK_SHELF_X+BACK_WALL_L/2-0.9,1.2,ROOM.z0);
  P.x=0;P.z=UNIT_Z0+1.2;P.yaw=Math.atan2(-(L.x-P.x),-(L.z-P.z));P.pitch=-0.05;
  guide={pts:[[0,UNIT_Z0+0.6]],i:0,look:L,back:true};mainDirty=true;
  showHint(`「${S.query}」の検索結果は、奥の「検索結果」の棚に並べました`,4000);
}
function guideToFace(f){
  const g=f.group;const c=(f.center||new THREE.Vector3(0,1.1,0.2)).clone();g.localToWorld(c);
  const q=new THREE.Quaternion();g.getWorldQuaternion(q);const n=new THREE.Vector3(0,0,1).applyQuaternion(q);n.y=0;n.normalize();
  const zone=zoneOf(c.z+n.z*1.2);
  guideToPoint(c,n,f.label==='店長おすすめ'?1.15:zone==='stack'?1.05:2.2);
}
function angleLerp(a,b,t){const d=((b-a+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;return a+d*t;}
function collide(){
  P.x=clamp(P.x,ROOM.x0+0.35,ROOM.x1-0.35);P.z=clamp(P.z,ROOM.z0+0.3,ROOM.z1-0.35);
  for(const c of colliders){if(c.off)continue;const r=0.28;if(P.x>c.minX-r&&P.x<c.maxX+r&&P.z>c.minZ-r&&P.z<c.maxZ+r){
    const pen=[[P.x-(c.minX-r),'x',c.minX-r],[(c.maxX+r)-P.x,'x',c.maxX+r],[P.z-(c.minZ-r),'z',c.minZ-r],[(c.maxZ+r)-P.z,'z',c.maxZ+r]].sort((a,b)=>a[0]-b[0])[0];
    P[pen[1]]=pen[2];}}
}
function moveStep(dt){
  if(S.modal)return;
  if(guide){
    const [tx,tz]=guide.pts[guide.i];const dx=tx-P.x,dz=tz-P.z,d=Math.hypot(dx,dz),step=(guide.back?2.2:4.5)*dt;
    if(d>0.05&&!guide.back)P.yaw=angleLerp(P.yaw,Math.atan2(-dx,-dz),Math.min(1,dt*8));
    if(d<=step){P.x=tx;P.z=tz;guide.i++;
      if(guide.i>=guide.pts.length){const L=guide.look;const lx=L.x-P.x,lz=L.z-P.z;P.yaw=Math.atan2(-lx,-lz);P.pitch=Math.atan2(L.y-1.6,Math.hypot(lx,lz));const cb=guide.onArrive;guide=null;if(cb)cb();}}
    else{P.x+=dx/d*step;P.z+=dz/d*step;if(!guide.back)P.pitch*=0.9;}
    return;
  }
  let f=0,s=0;
  if(keys.KeyW||keys.ArrowUp)f+=1;if(keys.KeyS||keys.ArrowDown)f-=1;
  if(keys.KeyD)s+=1;if(keys.KeyA)s-=1;
  if(keys.ArrowLeft)P.yaw+=1.8*dt;if(keys.ArrowRight)P.yaw-=1.8*dt;
  if(joy){f-=joy.dy/48;s+=joy.dx/48;}
  if(f||s){const sp=2.4*dt,sy=Math.sin(P.yaw),cy=Math.cos(P.yaw);P.x+=(-sy*f+cy*s)*sp;P.z+=(-cy*f-sy*s)*sp;}
  collide();
}

/* =====================================================================
   8. 3D PREVIEW (zoom & flip)
   ===================================================================== */
const pvCanvas=$('pvc');
const pvRenderer=new THREE.WebGLRenderer({canvas:pvCanvas,antialias:true,alpha:true});
pvRenderer.setPixelRatio(Math.min(devicePixelRatio,2));pvRenderer.setClearColor(0x000000,0);
const pvScene=new THREE.Scene();
const pvRig=new THREE.Group();pvScene.add(pvRig);
pvRig.add(new THREE.HemisphereLight('#ffffff','#3a3550',1.05));
pvRig.add(new THREE.AmbientLight('#ffffff',0.35));
{const key=new THREE.DirectionalLight('#fff3e2',2.2);key.position.set(-1.2,1.6,1.6);const t=new THREE.Object3D();t.position.set(0,0,-1);pvRig.add(key,t);key.target=t;
 const rim=new THREE.DirectionalLight('#9ec5ff',1.4);rim.position.set(1.6,0.6,-0.4);const t2=new THREE.Object3D();t2.position.set(0,0,-1);pvRig.add(rim,t2);rim.target=t2;}
const pvEdge=toTex(mkCanvas(64,512,drawEdge)), pvTop=toTex(mkCanvas(512,64,drawTop));
let pv=null;
const _q=new THREE.Quaternion(),_e=new THREE.Euler(),_v=new THREE.Vector3(),_u=new THREE.Vector3(),_r=new THREE.Vector3();
// 手に取ったケースを置く範囲：詳細画面の中央の枠（#dvStage）。スマホでは縦スクロールに合わせて毎フレーム追いかける
function pvAvail(){
  const W=innerWidth,H=innerHeight,st=$('dvStage');
  if(st&&!$('pvui').classList.contains('hidden')){const rc=st.getBoundingClientRect();if(rc.width>20&&rc.height>20)return {l:rc.left,r:rc.right,t:rc.top,b:rc.bottom,W,H};}
  return {l:W*0.35,r:W*0.65,t:H*0.2,b:H*0.72,W,H};
}
function pvTarget(out){
  const th=Math.tan(THREE.MathUtils.degToRad(camera.fov)/2), asp=camera.aspect;
  const W=pv.w||CW, H=pv.h||CH, D=pv.d||CD, A=pvAvail();
  const fh=(A.b-A.t)/A.H, fw=(A.r-A.l)/A.W;
  // 枠いっぱいに収まる距離（少し回したときに見える背の分だけ、横に余裕を持たせる）
  const d=Math.max(H/(2*th*fh),(W+D*0.3)/(2*th*asp*fw));
  const cx=((A.l+A.r)/2/A.W)*2-1, cy=1-((A.t+A.b)/2/A.H)*2;
  _v.set(0,0,-1).applyQuaternion(camera.quaternion);_u.set(0,1,0).applyQuaternion(camera.quaternion);_r.set(1,0,0).applyQuaternion(camera.quaternion);
  out.p.copy(camera.position).addScaledVector(_v,d).addScaledVector(_u,cy*d*th).addScaledVector(_r,cx*d*th*asp);
  out.q.copy(camera.quaternion).multiply(_q.setFromEuler(_e.set(pv.tilt,pv.yaw,0,'XYZ')));
}
// 中央の枠の大きさ：ケースの縦横比のまま、高さ 52〜56vh を目安に、矢印・タイトルドックと重ならない範囲で最大に
function layoutDv(){
  if(!pv)return;
  const st=$('dvStage'),W=innerWidth,H=innerHeight,ar=(pv.w||CW)/(pv.h||CH);
  const sb=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sb'))||0;
  let h;
  if(W<1024)h=Math.min(H*0.5,(Math.min(W-28,560)-2*(12+40)-8)/ar);
  else{const cw=$('dvCenter').clientWidth,dock=$('dvDock').offsetHeight||120;h=Math.min(H*0.55,(cw-2*(44+40)-8)/ar,H-sb-dock-16-40);}
  h=Math.max(140,h);
  st.style.height=`${Math.round(h)}px`;st.style.width=`${Math.round(h*ar)}px`;
}
// 手に取ったケースの形：画像が読めたら naturalWidth/naturalHeight の比率に合わせて作り直す（引き伸ばし・見切れなし）
function pvDims(item){
  const img=item._imgHi;
  if(!img)return {w:CW,h:CH,d:CD,spread:false};
  const ar=imgW(img)/imgH(img);
  if(ar>=SPREAD_MIN_AR){
    // 展開図：高さを標準のケースにそろえ、オモテ面の幅と背幅は、展開図でその面に当たる部分の比率から決める
    return {w:CH*ar*(1-SPREAD_FRONT),h:CH,d:CH*ar*(SPREAD_FRONT-SPREAD_BACK),spread:true};
  }
  // 表面だけの画像：画像の縦横比のままオモテ面に貼る
  return ar>=1?{w:CH,h:CH/ar,d:CD,spread:false}:{w:CH*ar,h:CH,d:CD,spread:false};
}
// 展開図を巻き付ける箱：BoxGeometry の面の順番は +x, -x(背表紙), +y, -y, +z(オモテ面), -z(ウラ面)。各面4頂点
// 横方向のUVだけを、展開図の該当部分（ウラ 0〜0.47／背 0.47〜0.53／オモテ 0.53〜1）に付け替える。縦方向は画像の上から下まで全部
function spreadBoxGeometry(w,h,d){
  const g=new THREE.BoxGeometry(w,h,d), uv=g.attributes.uv;
  for(const [face,[a,b]] of [[1,SPREAD_PARTS.spine],[4,SPREAD_PARTS.front],[5,SPREAD_PARTS.back]]){
    for(let k=0;k<4;k++){const i=face*4+k;uv.setX(i,a+uv.getX(i)*(b-a));}
  }
  uv.needsUpdate=true;
  return g;
}
function pvGeometry(item){
  if(!item._imgHi)return CASE_GEO;
  const {w,h,d,spread}=pvDims(item);
  return spread?spreadBoxGeometry(w,h,d):new THREE.BoxGeometry(w,h,d);
}
function pvMaterials(item){
  const ph=(map)=>new THREE.MeshPhongMaterial({map,shininess:70,specular:new THREE.Color('#3c3c44')});
  const basic=(map)=>new THREE.MeshBasicMaterial({map}); // 画像の面は照明を当てず、画像の色をそのまま出す
  const edge=new THREE.MeshPhongMaterial({map:pvEdge,shininess:40,specular:new THREE.Color('#222')}); // 開き口側：黒いトールケース
  const top=new THREE.MeshPhongMaterial({map:pvTop,shininess:40,specular:new THREE.Color('#222')});   // 上下：黒いトールケース
  const img=item._imgHi;
  if(img&&isSpread(img)){
    // 展開図：1枚の画像（縮小以外の加工なし）を、背表紙・オモテ面・ウラ面の3面で共有する
    const s=Math.min(1,2048/Math.max(imgW(img),imgH(img)));
    const jacket=basic(toTex(mkCanvas(Math.round(imgW(img)*s),Math.round(imgH(img)*s),(x,w,h)=>x.drawImage(img,0,0,w,h))));
    return [edge,jacket,top,top,jacket,jacket];
  }
  let fw=512, fh=717;
  if(img){const s=Math.min(1,1024/Math.max(imgW(img),imgH(img)));fw=Math.round(imgW(img)*s);fh=Math.round(imgH(img)*s);}
  const front=toTex(mkCanvas(fw,fh,(x,w,h)=>{if(img)x.drawImage(img,0,0,w,h);else drawFront(x,w,h,item,null);}));
  const bw=img?Math.round(1024*Math.min(1,fw/fh)):512, bh=img?Math.round(bw*fh/fw):717;
  const back=toTex(mkCanvas(bw,bh,(x,w,h)=>drawBack(x,w,h,item)));     // 裏面：作品データ（レトロケースの裏面）
  const spine=toTex(mkCanvas(72,717,(x,w,h)=>drawSpine(x,w,h,item,null))); // 背表紙：レトロケースの背表紙
  return [edge,ph(spine),top,top,basic(front),basic(back)];
}
function disposePvMats(mats){const seen=new Set();for(const m of mats){if(seen.has(m))continue;seen.add(m);if(m.map&&m.map!==pvEdge&&m.map!==pvTop)m.map.dispose();m.dispose();}}
function setFrom(from,ref){
  if(ref){ref.getWorldPosition(from.p);ref.getWorldQuaternion(from.q);ref.visible=false;} // 棚の該当ケースは一時的に隠す
  else{_v.set(0,-1.2,-0.8).applyQuaternion(camera.quaternion);from.p.copy(camera.position).add(_v);from.q.copy(camera.quaternion);}
}
let blurRaf=0;
function bgBlur(on){
  cancelAnimationFrame(blurRaf);
  // 無地にした棚が描かれてから（2フレーム後）ぼかす。閉じるときはすぐ外す
  if(on)blurRaf=requestAnimationFrame(()=>{blurRaf=requestAnimationFrame(()=>canvas.classList.add('bgblur'));});
  else canvas.classList.remove('bgblur');
}
function openPreview(item,shelfMesh){
  stopSampleMovie();
  if(pv)return;
  closeList();
  guide=null;closeSheet('chat');closeSheet('map');
  if(!shelfMesh)shelfMesh=(item.meshes||[]).find(m=>m.visible)||null;
  const dims=pvDims(item);const mesh=new THREE.Mesh(pvGeometry(item),pvMaterials(item));
  const from={p:new THREE.Vector3(),q:new THREE.Quaternion()};
  setFrom(from,shelfMesh);
  pvScene.add(mesh);
  pv={item,shelfMesh,mesh,from,w:dims.w,h:dims.h,d:dims.d,spread:dims.spread,phase:'in',t:0,yaw:0.22,tilt:0.06,vel:0,velT:0,drag:null,flip:null,target:{p:new THREE.Vector3(),q:new THREE.Quaternion()}};
  pv.face=faceOf(item,shelfMesh);pv.seq=shelfSeq(pv.face,item);
  setPlainShelves(true);bgBlur(true);
  pvCanvas.classList.add('on');document.body.classList.add('pvopen');
  $('cross').classList.add('hidden');
  $('pvui').classList.remove('hidden');$('pvDrawer').classList.add('hidden');
  fillDetail();layoutDv();
  mainDirty=true;
  loadPvImage(item);
}
// 3D用の画像（大）を読み込んでケースを作り直す。読めないときは、公式の画像を <img> でそのまま中央に表示する
function loadPvImage(item){
  fbHide();
  const img=item.poster?loadImg(item.poster,1600):Promise.resolve(null);
  Promise.all([img,loadFonts(pvText(item),ALL_FONTS)]).then(([im])=>{
    if(!pv||pv.item!==item)return;
    if(im)item._imgHi=im;
    const old=pv.mesh.material;pv.mesh.material=pvMaterials(item);disposePvMats(old);
    const og=pv.mesh.geometry;pv.mesh.geometry=pvGeometry(item);if(og!==CASE_GEO&&og!==pv.mesh.geometry)og.dispose();
    const d=pvDims(item);Object.assign(pv,{w:d.w,h:d.h,d:d.d,spread:d.spread,showBack:undefined});
    layoutDv();
    if(!item._imgHi&&item.poster&&item.src==='api')fbShow(item);
  });
}
function fbShow(item){
  const im=$('dvFallback');
  im.onload=()=>{if(!pv||pv.item!==item)return;im.classList.remove('hidden');pv.mesh.visible=false;$('dvStage').classList.add('fb');$('pvFlip').disabled=true;};
  im.onerror=()=>fbHide();
  im.alt=`${item.title}（パッケージ画像）`;im.src=item.poster;
}
function fbHide(){
  const im=$('dvFallback');im.onload=im.onerror=null;im.classList.add('hidden');im.removeAttribute('src');
  $('dvStage').classList.remove('fb');$('pvFlip').disabled=false;
  if(pv)pv.mesh.visible=true;
}
// 手に取ったケースのある棚（面）と、その棚の作品の並び（上の段から、左→右。同じ作品は1回）
function faceOf(item,ref){
  const fs=S.faces.filter(f=>f.rows);
  if(ref){const f=fs.find(f=>f.rows.some(r=>r.seq.some(s=>s.ref===ref)));if(f)return f;}
  return fs.find(f=>f.rows.some(r=>r.seq.some(s=>s.it===item)))||null;
}
function shelfSeq(face,item){
  if(!face)return S.items.includes(item)?S.items:[item];
  const out=[],seen=new Set();
  for(const r of [...face.rows].sort((a,b)=>b.y-a.y))for(const s of [...r.seq].sort((a,b)=>a.cx-b.cx))if(s.it&&!seen.has(s.it)){seen.add(s.it);out.push(s.it);}
  return out.length?out:[item];
}
function refFor(item,face){
  if(face)for(const r of face.rows)for(const s of r.seq)if(s.it===item&&s.ref)return s.ref;
  return (item.meshes||[]).find(m=>m.visible)||null;
}
// 同じ棚の前・次の作品へ持ち替える（← → キー・< > ボタン）
function navPreview(dir){
  if(!pv||pv.phase!=='open')return;
  const seq=pv.seq||[];if(seq.length<2)return;
  const i=Math.max(0,seq.indexOf(pv.item)), next=seq[(i+dir+seq.length)%seq.length];
  switchPreview(next,refFor(next,pv.face),dir);
}
function switchPreview(item,ref,dir=1){
  if(!pv||pv.phase==='out'||!item||item===pv.item)return;
  stopSampleMovie(); // 前後の作品・似た作品へ移るときも、先に動画を止める
  fbHide();
  if(pv.shelfMesh)pv.shelfMesh.visible=true;
  pv.item=item;pv.shelfMesh=ref||null;setFrom(pv.from,pv.shelfMesh);
  pv.face=faceOf(item,pv.shelfMesh)||pv.face;pv.seq=shelfSeq(pv.face,item);
  const old=pv.mesh.material;pv.mesh.material=pvMaterials(item);disposePvMats(old);
  const og=pv.mesh.geometry;pv.mesh.geometry=pvGeometry(item);if(og!==CASE_GEO&&og!==pv.mesh.geometry)og.dispose();
  const d=pvDims(item);Object.assign(pv,{w:d.w,h:d.h,d:d.d,spread:d.spread,showBack:undefined,vel:0,velT:0,drag:null});
  pv.yaw=0.22-dir*1.4;pv.flip={from:pv.yaw,to:0.22,t:0,tFrom:pv.tilt,tTo:0.06}; // 横から差し替わる動き
  $('pvDrawer').classList.add('hidden');
  fillDetail();layoutDv();loadPvImage(item);mainDirty=true;
}
function closePreview(){
  stopSampleMovie(); // 「×」「ESC」「検索へ移る」のどれで閉じても、先に動画を止める
  if(!pv||pv.phase==='out')return;
  pv.phase='out';pv.t=0;pv.mesh.visible=true;
  pv.outFrom={p:pv.mesh.position.clone(),q:pv.mesh.quaternion.clone()};
  $('pvui').classList.add('hidden');fbHide();document.body.classList.remove('pvopen');
  bgBlur(false);
  plainRestoreT=setTimeout(()=>setPlainShelves(false),270); // ぼかしが消えてから、棚のパッケージ画像を元に戻す
  mainDirty=true;
}
function finishPreview(){
  stopSampleMovie();
  pvScene.remove(pv.mesh);disposePvMats(pv.mesh.material);if(pv.mesh.geometry!==CASE_GEO)pv.mesh.geometry.dispose();
  if(pv.shelfMesh)pv.shelfMesh.visible=true;
  pv=null;pvCanvas.classList.remove('on');pvRenderer.render(pvScene,camera);
  $('cross').classList.toggle('hidden',S.phase!=='store');mainDirty=true;
}
function pvUpdate(dt,now){
  if(!pv)return;
  pvRig.position.copy(camera.position);pvRig.quaternion.copy(camera.quaternion);
  if(pv.flip){const f=pv.flip;f.t=Math.min(1,f.t+dt/0.7);const e=easeInOut(f.t);pv.yaw=f.from+(f.to-f.from)*e;if(f.tFrom!=null)pv.tilt=f.tFrom+(f.tTo-f.tFrom)*e;if(f.t>=1)pv.flip=null;}
  else if(!pv.drag){pv.yaw+=pv.vel*dt;pv.vel*=Math.pow(0.04,dt);pv.tilt+=pv.velT*dt;pv.velT*=Math.pow(0.04,dt);} // 縦横とも360度。手を離すと慣性で少し回って止まる
  pvTarget(pv.target);
  const M=pv.mesh;
  if(pv.phase==='in'){
    pv.t=Math.min(1,pv.t+dt/0.7);const e=easeOut(pv.t);
    M.position.lerpVectors(pv.from.p,pv.target.p,e);_u.set(0,1,0).applyQuaternion(camera.quaternion);M.position.addScaledVector(_u,Math.sin(Math.PI*e)*0.12);
    M.quaternion.slerpQuaternions(pv.from.q,pv.target.q,e);
    if(pv.t>=1)pv.phase='open';
  }else if(pv.phase==='open'){
    M.position.copy(pv.target.p);_u.set(0,1,0).applyQuaternion(camera.quaternion);M.position.addScaledVector(_u,Math.sin(now/700)*0.006);
    M.quaternion.copy(pv.target.q);
  }else if(pv.phase==='out'){
    pv.t=Math.min(1,pv.t+dt/0.55);const e=easeInOut(pv.t);
    const to={p:pv.from.p,q:pv.from.q};
    if(pv.shelfMesh){pv.shelfMesh.getWorldPosition(_v);to.p=_v.clone();pv.shelfMesh.getWorldQuaternion(_q);to.q=_q.clone();}
    M.position.lerpVectors(pv.outFrom.p,to.p,e);M.quaternion.slerpQuaternions(pv.outFrom.q,to.q,e);
    if(pv.t>=1){finishPreview();return;}
  }
  const back=pvFacingBack();
  if(back!==pv.showBack){pv.showBack=back;$('pvFlip').textContent=back?'↻ オモテ面を見る':'↻ 裏面を見る';}
}
// いま正面に向いているのがウラ面か（ケースのオモテ面の向きがカメラと反対）
function pvFacingBack(){_q.setFromEuler(_e.set(pv.tilt,pv.yaw,0,'XYZ'));return _r.set(0,0,1).applyQuaternion(_q).z<0;}
// ドラッグ／スワイプで回転（中央の枠の上で。左右＝Y軸、上下＝X軸）
const dvStage=$('dvStage');
dvStage.addEventListener('pointerdown',e=>{if(!pv||pv.phase!=='open'||e.target.closest('.dv-arrow')||!pv.mesh.visible)return;
  pv.drag={id:e.pointerId,x:e.clientX,y:e.clientY,ts:e.timeStamp};pv.lastTs=e.timeStamp;pv.vel=0;pv.velT=0;pv.flip=null;dvStage.classList.add('grab');try{dvStage.setPointerCapture(e.pointerId);}catch{}});
dvStage.addEventListener('pointermove',e=>{if(!pv||!pv.drag||e.pointerId!==pv.drag.id)return;
  const dx=e.clientX-pv.drag.x,dy=e.clientY-pv.drag.y,dt=Math.max(1,e.timeStamp-pv.drag.ts)/1000; // イベント自身の timeStamp の差
  pv.yaw+=dx*0.011;pv.tilt+=dy*0.011;pv.vel=clamp(dx*0.011/dt*0.35,-5,5);pv.velT=clamp(dy*0.011/dt*0.35,-5,5);
  pv.drag.x=e.clientX;pv.drag.y=e.clientY;pv.drag.ts=e.timeStamp;pv.lastTs=e.timeStamp;});
const endPv=e=>{if(pv&&pv.drag&&e.pointerId===pv.drag.id){pv.drag=null;dvStage.classList.remove('grab');if(e.timeStamp-(pv.lastTs??e.timeStamp)>120){pv.vel=0;pv.velT=0;}}};
dvStage.addEventListener('pointerup',endPv);dvStage.addEventListener('pointercancel',endPv);
// 裏面／オモテ面を見る：イージングで180度回し、上下の傾きはまっすぐに戻す
$('pvFlip').onclick=()=>{if(!pv||pv.phase!=='open'||!pv.mesh.visible)return;
  const near=(v,base)=>base+Math.round((v-base)/(2*Math.PI))*2*Math.PI;
  const toBack=!pvFacingBack();
  pv.flip={from:pv.yaw,to:near(pv.yaw,toBack?Math.PI+0.22:0.22),t:0,tFrom:pv.tilt,tTo:near(pv.tilt,0.06)};pv.vel=0;pv.velT=0;};
$('pvX').onclick=closePreview;
$('dvPrev').onclick=()=>navPreview(-1);
$('dvNext').onclick=()=>navPreview(1);
$('pvPop').onclick=()=>{const d=$('pvDrawer');const open=d.classList.contains('hidden');d.classList.toggle('hidden',!open);$('pvPop').classList.toggle('on',open);if(open)renderPopDrawer();};
$('dvMore').onclick=()=>{const o=$('dvIntro').classList.toggle('open');$('dvMore').textContent=o?'閉じる':'続きを読む';};
$('dvCast').onclick=e=>{const b=e.target.closest('.dv-actor');if(b)searchFromDetail(b.dataset.name);};
$('dvCastMore').onclick=()=>{const n=pv&&(pv.item.cast||[])[0];if(n)searchFromDetail(n);};
$('dvWish').onclick=()=>{if(pv)toggleWish(pv.item);};
$('dvSim').onclick=e=>{const b=e.target.closest('.dv-sim');if(!b||!pv)return;
  const x=S.items.find(i=>i.key===b.dataset.k)||(S.catalog||[]).find(i=>i.key===b.dataset.k);
  if(x)switchPreview(x,refFor(x,faceOf(x,null)),1);};
addEventListener('resize',()=>{if(pv)layoutDv();});
const PV_STATIC='出演者監督メーカーレーベルシリーズジャンル収録時間発売日品番分見本ケース（架空）です。APIに接続すると、ここに作品データが並びます。作品データはありません。DATA : FANZA WebサービスSAMPLE CASE';
function pvText(it){return [it.title,factList(it).flat().join(''),PV_STATIC];}
// 作品紹介：DMMの説明文（あらすじ）は使わず、APIの事実データだけをつないだ文（作り話はしない）
function introText(it){
  if(it.src!=='api')return it.src==='sample'?'見本ケース（架空）のため、作品データはありません。':'作品データはありません。';
  const s=[], g=(it.genres||[]).slice(0,2).join('・'), mk=(it.makers||[])[0];
  if(mk||g)s.push(`${mk?`${mk}の`:''}${g||'映像'}作品です。`);
  const c=it.cast||[];if(c.length)s.push(`出演は${c.slice(0,3).join('、')}${c.length>3?`ほか${c.length-3}名`:''}。`);
  if((it.directors||[])[0])s.push(`監督は${it.directors[0]}。`);
  if((it.series||[])[0])s.push(`シリーズ「${it.series[0]}」の作品です。`);
  if((it.labels||[])[0])s.push(`レーベルは${it.labels[0]}。`);
  const when=it.dateDisplay?`${it.dateDisplay}から配信`:'', len=it.min?`収録時間は${it.min}分`:'';
  if(when||len)s.push(`${when}${when&&len?'、':''}${len}です。`);
  return s.join('')||'作品データはありません。';
}
function fillDetail(){
  const it=pv.item, api=it.src==='api', gs=it.genres||[];
  $('pvTitle').textContent=it.title;
  const hd=gs.some(g=>/4K|8K/i.test(g))?'4K配信':gs.some(g=>/ハイビジョン/.test(g))?'HD配信':'';
  $('dvSub').textContent=(api?[it.year&&`${it.year}年`,it.min&&`${it.min}分`,hd]:['見本ケース（架空）']).filter(Boolean).join(' ・ ');
  // 観る・購入：APIの affiliateURL（新しいタブ・sponsored）
  for(const a of [$('dvGo'),$('dvCta')]){
    if(it.link){a.href=it.link;a.classList.remove('off');a.removeAttribute('aria-disabled');a.tabIndex=0;}
    else{a.removeAttribute('href');a.classList.add('off');a.setAttribute('aria-disabled','true');a.tabIndex=-1;}
  }
  $('dvCtaSub').textContent=it.link?(it.price?`動画配信中 / ${it.price}`:'FANZA公式ページで詳細を見る'):(it.src==='sample'?'見本ケース（架空）のため、リンクはありません':'この作品はリンクなし');
  // 作品紹介（4行。長いときだけ「続きを読む」）
  const intro=$('dvIntro'),more=$('dvMore');intro.textContent=introText(it);intro.classList.remove('open');more.textContent='続きを読む';more.classList.add('hidden');
  requestAnimationFrame(()=>more.classList.toggle('hidden',intro.scrollHeight<=intro.clientHeight+2));
  // 監督・出演女優（顔写真は使わず、名前の1文字目）
  const dir=api?(it.directors||[])[0]:null;$('dvDirSec').classList.toggle('hidden',!dir);$('dvDir').textContent=dir||'';
  const cast=api?(it.cast||[]).slice(0,12):[];$('dvCastSec').classList.toggle('hidden',!cast.length);
  $('dvCast').innerHTML=cast.map((n,i)=>`<button type="button" class="dv-actor" data-name="${esc(n)}" title="「${esc(n)}」で店内を探す"><span class="dv-avatar" aria-hidden="true">${esc([...n][0]||'？')}</span><b>${esc(n)}</b><small>${i===0?'主演':i===1?'共演':'出演'}</small></button>`).join('');
  // 作品詳細
  const rows=api?[['発売日',it.dateDisplay],['メーカー',(it.makers||[])[0]],['ジャンル',gs.slice(0,3).join(', ')],['品番',it.contentId||it.pid]].filter(([,v])=>v):[];
  $('dvFacts').innerHTML=rows.length?rows.map(([k,v])=>`<div class="dv-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')
    :`<p class="dv-empty">${it.src==='sample'?'見本ケース（架空）のため、作品データはありません。':'作品データはありません。'}</p>`;
  renderSampleMovie(it);
  renderWish(it);
  renderSimilar(it);
  $('pvPopN').textContent=popsFor(it).length;
  $('pvNote').textContent=api?`作品データ・画像：FANZA Webサービス${it.price?'（価格は取得時点のものです）':''}`:'';
  const many=(pv.seq||[]).length>1;$('dvPrev').classList.toggle('hidden',!many);$('dvNext').classList.toggle('hidden',!many);
  pv.showBack=undefined;
  if(!$('pvDrawer').classList.contains('hidden'))renderPopDrawer();
}
// 女優名などで店内を探す：詳細画面を閉じてから棚を入れ替える
async function searchFromDetail(kw){
  if(!kw)return;
  closePreview();
  while(pv)await sleep(80);
  $('sq').value=kw;searchShelves(kw);
}
// 気になるリスト（このブラウザだけに保存）
const WISH_KEY='yv_wish';
function wishList(){try{const a=JSON.parse(localStorage.getItem(WISH_KEY)||'[]');return Array.isArray(a)?a:[];}catch{return [];}}
function toggleWish(it){
  const a=wishList(),i=a.indexOf(it.key),d=wishData();
  if(i>=0){a.splice(i,1);delete d[it.key];}else{a.push(it.key);if(it.src==='api')d[it.key]=wishSnap(it);}
  try{localStorage.setItem(WISH_KEY,JSON.stringify(a.slice(-500)));localStorage.setItem(WISH_DATA,JSON.stringify(d));}catch{}
  if(pv&&pv.item===it)renderWish(it);
  lmWishSync();
}
const isWished=it=>wishList().includes(it.key);
const WISH_DATA='yv_wish_items';
const SNAP_KEYS=['key','src','title','date','dateDisplay','year','min','genres','genreText','cast','directors','makers','labels','series','contentId','pid','poster','posterSmall','sampleL','link','movie','floor','price','genreObjs','castObjs','authorObjs','makerObjs','seriesObjs'];
function wishSnap(it){const o={};for(const k of SNAP_KEYS)if(it[k]!=null)o[k]=it[k];return o;}
function wishData(){try{const o=JSON.parse(localStorage.getItem(WISH_DATA)||'{}');return o&&typeof o==='object'&&!Array.isArray(o)?o:{};}catch{return {};}}
// 保存した事実データを読み戻す（URLなどは読み戻すときにも検査する）
function fromSnap(o){
  if(!o||typeof o.key!=='string'||typeof o.title!=='string')return null;
  const arr=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'):[];
  return {key:o.key,src:'api',title:o.title,date:String(o.date||''),dateDisplay:String(o.dateDisplay||''),year:String(o.year||''),min:Number(o.min)||0,moods:[],
    genres:arr(o.genres),genreText:String(o.genreText||''),cast:arr(o.cast),directors:arr(o.directors),makers:arr(o.makers),labels:arr(o.labels),series:arr(o.series),
    contentId:String(o.contentId||''),pid:String(o.pid||''),poster:httpsUrl(o.poster),posterSmall:httpsUrl(o.posterSmall),sampleL:arr(o.sampleL).map(httpsUrl).filter(Boolean),
    link:affUrl(o.link),linkName:API.SOURCE_NAME||'FANZA',movie:safeMovie(o.movie),floor:['videoa','videoc','anime'].includes(o.floor)?o.floor:null,price:typeof o.price==='string'?o.price:null,
    genreObjs:idNames(o.genreObjs),castObjs:idNames(o.castObjs),authorObjs:idNames(o.authorObjs),makerObjs:idNames(o.makerObjs),seriesObjs:idNames(o.seriesObjs),rankNo:null};
}
function renderWish(it){const on=wishList().includes(it.key),b=$('dvWish');b.textContent=on?'✓ 気になるリスト登録済み':'＋ 気になるリストに追加';b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));}
// 似た作品：取得済みの作品から、同じ出演者（重め）・同じジャンルが多い順に最大4本
function similarItems(it,n=4){
  const cast=new Set(it.cast||[]), gen=new Set(it.genres||[]), pool=new Map();
  for(const x of [...S.items,...(S.catalog||[])])if(x&&x.key!==it.key&&x.src===it.src&&!pool.has(x.key))pool.set(x.key,x);
  return [...pool.values()].map(x=>({x,s:(x.cast||[]).filter(c=>cast.has(c)).length*3+(x.genres||[]).filter(g=>gen.has(g)).length}))
    .filter(o=>o.s>0).sort((a,b)=>b.s-a.s||hashStr(a.x.key+it.key)-hashStr(b.x.key+it.key)).slice(0,n).map(o=>o.x);
}
function renderSimilar(it){
  const list=similarItems(it);$('dvSimSec').classList.toggle('hidden',!list.length);
  // サムネイルは公式画像をそのまま（object-fit:contain、切り抜き・文字の重ね描きなし）
  $('dvSim').innerHTML=list.map(x=>`<button type="button" class="dv-sim" data-k="${esc(x.key)}"><span class="dv-thumb">${x.posterSmall?`<img src="${esc(x.posterSmall)}" alt="" loading="lazy" decoding="async">`:''}</span><span class="dv-simt"><b>${esc(x.title)}</b><small>${esc([x.year,x.min&&`${x.min}分`].filter(Boolean).join(' ・ '))}</small></span></button>`).join('');
}
// ---- サンプル動画（DMM公式プレイヤーを iframe で表示。動画は中継しない。押したときだけ読み込む） ----
function renderSampleMovie(it){
  stopSampleMovie();
  const sec=$('pvMovie');sec.innerHTML='';
  sec.classList.toggle('hidden',!it.movie); // 動画がある作品だけ（見本の棚・動画なしの作品はセクションごと出さない）
  if(!it.movie)return;
  sec.innerHTML=`<h3 class="dv-h">サンプル動画</h3>
    <div class="smframe" id="smFrame"><button type="button" class="smplay" id="smToggle">▶ サンプル動画を再生</button></div>
    <a class="smtab" href="${esc(it.movie.url)}" target="_blank" rel="noopener noreferrer sponsored">別タブでサンプル動画を再生する ↗</a>`;
  $('smToggle').onclick=()=>openSampleMovie(it);
}
function openSampleMovie(it){
  const frame=$('smFrame');
  if(!frame||!it.movie||!pv||pv.item!==it)return;
  stopSampleMovie();
  frame.appendChild(playerIframe(it));
  const t=$('smToggle');if(t)t.classList.add('hidden');
}
// サンプル動画のプレイヤー（店内の詳細・リストのシアターで共通）。DMM公式プレイヤーのURLを直接読み込む（中継しない）
function playerIframe(it){
  const f=document.createElement('iframe');
  f.title=`${it.title}：サンプル動画（DMM公式プレイヤー）`;
  f.allow='autoplay; fullscreen; encrypted-media; picture-in-picture';
  f.allowFullscreen=true;
  f.referrerPolicy='strict-origin-when-cross-origin';
  // プレイヤーがこのページを書き換えたり移動させたりできないように制限（新しいタブを開くのは可）
  f.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation allow-storage-access-by-user-activation');
  f.src=it.movie.url;
  return f;
}
// 音声が裏で鳴り続けないよう、iframe の src を about:blank にしてから DOM から取り除く
function destroyPlayers(sel){document.querySelectorAll(sel).forEach(f=>{try{f.src='about:blank';}catch{}f.remove();});}
function stopSampleMovie(){
  destroyPlayers('#pvMovie iframe');
  const t=$('smToggle');if(t)t.classList.remove('hidden');
}
function stopAllPlayers(){stopSampleMovie();closeTheater();}
window.yvStopSampleMovie=stopAllPlayers; // トップページの「店を出る」から呼ぶ
addEventListener('pagehide',stopAllPlayers);
let popColor='yellow';
function popHTML(p,i){const st=popStyle(p.color);return `<div class="popc" style="--pp:${st.paper};--pf:${st.frame};--r:${(i%2?1:-1)*(0.8+(i%3)*0.4)}deg"><div class="hd">${p.staff?'★店長イチオシ!!':'★おすすめ!!'}</div>${esc(p.text)}<small>by ${esc(p.name||'お客さん')}</small></div>`;}
function renderPopDrawer(){
  const it=pv.item;const pops=popsFor(it);
  $('pvDrawer').innerHTML=`
    ${pops.length?pops.map(popHTML).join(''):'<div class="meta">まだPOPはありません。最初の1枚を書いて棚に貼りましょう。</div>'}
    <div style="margin-top:14px">
      <textarea id="popText" maxlength="40" rows="2" placeholder="この作品のおすすめを一言（40字まで）"></textarea>
      <div class="colors" id="popColors">${Object.entries(POP_STYLES).map(([k,s])=>`<button data-c="${k}" style="background:${s.paper};border-color:${s.frame}" class="${k===popColor?'on':''}" aria-label="${s.name}"></button>`).join('')}</div>
      <div class="row"><input type="text" id="popName" maxlength="12" placeholder="ペンネーム（任意）" value="${esc(store.get('rva_name',''))}"><button class="btn p" id="popSave" style="flex:none">棚に貼る</button></div>
    </div>`;
  $('popColors').onclick=e=>{const b=e.target.closest('button');if(!b)return;popColor=b.dataset.c;[...$('popColors').children].forEach(x=>x.classList.toggle('on',x===b));};
  $('popSave').onclick=async()=>{
    const text=$('popText').value.trim();if(!text){$('popText').focus();return;}
    const name=$('popName').value.trim();store.set('rva_name',name);
    addPop(it,{text,name,color:popColor});
    await loadFonts([text,name]);
    const wasTable=pv&&pv.shelfMesh&&pv.shelfMesh.userData.onTable;
    rebuildPops();
    if(pv&&wasTable){pv.shelfMesh=(it.meshes||[]).find(m=>m.userData.onTable)||(it.meshes||[])[0]||null;if(pv.shelfMesh)pv.shelfMesh.visible=false;}
    renderPopDrawer();$('pvPopN').textContent=popsFor(it).length;
    showHint('POPを棚に貼りました！「店長おすすめ」台にも並びます',3500);
  };
}

/* =====================================================================
   9. SHEETS / CLERK CHAT / MAP
   ===================================================================== */
function openSheet(id){$(id).classList.remove('hidden');}
function closeSheet(id){$(id).classList.add('hidden');}
document.addEventListener('click',e=>{const c=e.target.closest('[data-close]');if(c)closeSheet(c.dataset.close);});
for(const id of ['chat','map'])$(id).addEventListener('click',e=>{if(e.target.id===id)closeSheet(id);});
addEventListener('keydown',e=>{
  if(e.key==='Escape'){if(pv)closePreview();['chat','map'].forEach(closeSheet);}
  else if(pv&&(e.key==='ArrowLeft'||e.key==='ArrowRight')&&!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)){e.preventDefault();navPreview(e.key==='ArrowLeft'?-1:1);}
});

$('bMap').onclick=()=>{
  $('mapList').innerHTML=S.faces.map((f,i)=>`<button class="btn maprow" data-f="${i}"><span><i style="background:${f.color}"></i>${esc(f.label)}</span><span class="meta">${f.items.length}作品</span></button>`).join('')
    +`<button class="btn maprow" data-f="reg"><span><i style="background:#ffb547"></i>🛎 レジ（店員さん）</span></button>`;
  openSheet('map');
};
$('mapList').onclick=e=>{const b=e.target.closest('button');if(!b)return;closeSheet('map');
  if(b.dataset.f==='reg'){guideToPoint(new THREE.Vector3(COUNTER.x+0.9,1.6,COUNTER.z),new THREE.Vector3(-1,0,0),2.2);return;}
  guideToFace(S.faces[+b.dataset.f]);};

function clerkModeText(){$('clerkMode').textContent='かんたん店員（キーワードで棚の在庫から探します。作品の紹介文は作りません）';}
$('bClerk').onclick=openChat;
function openChat(){
  if(pv||S.modal)return;clerkModeText();closeList();
  if(!$('msgs').children.length)botMsg('……いらっしゃいませ。店員のヨルです。\n何か、お探しですか……？　気分とか、観られる時間とか……言ってもらえれば、棚から探します。',[]);
  openSheet('chat');
}
function initQuick(){
  const qs=['新作を見せて','VR作品ある？','ドラマっぽいの','短めの作品','シリーズもの','店長のイチオシは？'];
  $('qs').innerHTML=qs.map(q=>`<button>${q}</button>`).join('');
}
$('qs').onclick=e=>{const b=e.target.closest('button');if(b)ask(b.textContent);};
$('chatForm').onsubmit=e=>{e.preventDefault();const v=$('chatIn').value.trim();if(!v)return;$('chatIn').value='';ask(v);};
function userMsg(t){const d=document.createElement('div');d.className='m u';d.textContent=t;$('msgs').appendChild(d);scrollChat();}
function scrollChat(){const inn=$('chat').firstElementChild;inn.scrollTop=inn.scrollHeight;}
const thumbCache=new Map();
function thumbURL(it){if(thumbCache.has(it.key))return thumbCache.get(it.key);const c=mkCanvas(150,210,(x,w,h)=>drawFront(x,w,h,it,it._img));const u=c.toDataURL('image/jpeg',.82);thumbCache.set(it.key,u);return u;}
function botMsg(text,picks,action){
  const d=document.createElement('div');d.className='m b';d.textContent=text;
  if(picks&&picks.length){const w=document.createElement('div');w.className='picks';
    picks.forEach(it=>{const r=document.createElement('div');r.className='pk';const a=AISLE[it.aisle]||AISLE.trend;
      r.innerHTML=`<img src="${it.posterSmall?esc(it.posterSmall):thumbURL(it)}" alt=""><div><b>${esc(it.title)}</b><span class="meta">${esc(a.n)}${it.date?' ・ '+esc(it.date):''}</span></div><div class="acts"><button data-a="d">手に取る</button><button class="g" data-a="g">棚へ案内</button></div>`;
      r.querySelector('[data-a=d]').onclick=()=>{closeSheet('chat');openPreview(it,null);};
      r.querySelector('[data-a=g]').onclick=()=>{closeSheet('chat');guideTo(it);};
      w.appendChild(r);});
    d.appendChild(w);}
  if(action){const b=document.createElement('button');b.className='btn p';b.style.marginTop='10px';b.textContent=action.label;b.onclick=()=>{closeSheet('chat');action.fn();};d.appendChild(b);}
  $('msgs').appendChild(d);scrollChat();return d;
}
async function ask(q){
  userMsg(q);
  const res=askRule(q);
  botMsg(res.reply,res.picks);
}
// キーワード → 棚。作品の紹介文は作らず、タイトルと棚の名前だけを返す
const AISLE_WORDS={new:['新作','新しい','最新'],anime_s:['単体'],anime_m:['VR','ＶＲ','vr'],jp:['ドラマ','ストーリー'],action:['企画'],sf:['ベスト','総集編','長時間','長め'],horror:['シリーズ'],drama:['4K','４K','高画質'],romance:['共演','複数'],comedy:['旧作','昔'],family:['準新作'],classic:['その他']};
function askRule(q){
  const pool=S.items;
  const aisles=Object.keys(AISLE_WORDS).filter(k=>AISLE_WORDS[k].some(w=>q.includes(w)));
  const short=/短|サクッと|さくっと|手軽/.test(q);
  const staff=/店長|イチオシ|おすすめ/.test(q);
  const words=q.normalize('NFKC').split(/[\s、。！？!?,.「」『』]+/).filter(w=>w.length>=2);
  const scored=pool.map(it=>{
    let s=Math.random()*0.5;
    if(aisles.includes(it.aisle))s+=2.5;
    if(short){if(it.min&&it.min<=90)s+=2;else if(it.min>150)s-=2;}
    if(staff&&popsFor(it).length)s+=4;
    const hay=[it.title,...(it.cast||[]),...(it.genres||[]),...(it.series||[]),...(it.makers||[])].join(' ').normalize('NFKC');
    for(const w of words)if(hay.includes(w))s+=3;
    return [s,it];}).sort((a,b)=>b[0]-a[0]);
  const picks=scored.slice(0,3).map(x=>x[1]);
  let reply;
  if(!pool.length)reply='……すみません、今ちょっと棚が空で……。上の検索ワードを変えてみてもらえますか。';
  else if(aisles.length||short)reply=`……${aisles.map(a=>AISLE[a].n).join('・')||'短め'}${short&&aisles.length?'で短め':''}なら、このへんですかね。`;
  else if(staff)reply='……POPが貼ってあるのは、このへんです。';
  else reply='……棚から、近そうなものを持ってきました。';
  return {reply,picks};
}

/* ---- 📋 一覧（ポスターグリッド） ---- */
$('bList').onclick=()=>openListMode();
function closeList(){closeListMode();}

/* =====================================================================
   9b. 開店前のローディング（のれんをくぐってから、最初の棚が並ぶまで）
   暗い店内に上からの控えめなスポットライト。黒いケースが緩急をつけて回り、ランキング1位のデータが届くと
   展開図のジャケット（加工なし）に貼り替わる。ドラッグで自由に回せて、離すと慣性でゆっくり減速する。
   準備ができたら、ケースは奥のランキング棚の1位の枠へ飛んで収まり、そのまま店内の操作が始まる
   ===================================================================== */
const LD_TIPS=[
  'ドラッグでケースを回転させ、パッケージの裏面まで確認できます',
  '右上の検索窓から出演女優名やジャンルで棚を入れ替えられます',
  '気になるケースをクリックすると、サンプル動画や詳細をチェックできます',
  'WASD / 矢印キー、または画面ドラッグで店内を歩けます',
];
const LD_MIN_MS=1200, LD_MAX_MS=60000, LD_IMG_MS=5000, LD_FLY_MS=1150;
const LD_REDUCED=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
const LD_FLOOR_NAME={'':'総合',videoa:'ビデオ',videoc:'素人',anime:'アニメ'};
function cubicBezier(x1,y1,x2,y2){
  const cx=3*x1,bx=3*(x2-x1)-cx,ax=1-cx-bx,cy=3*y1,by=3*(y2-y1)-cy,ay=1-cy-by;
  const sx=t=>((ax*t+bx)*t+cx)*t, sy=t=>((ay*t+by)*t+cy)*t, dsx=t=>(3*ax*t+2*bx)*t+cx;
  return x=>{if(x<=0)return 0;if(x>=1)return 1;let t=x;for(let i=0;i<8;i++){const e=sx(t)-x,d=dsx(t);if(Math.abs(e)<1e-5||Math.abs(d)<1e-6)break;t-=e/d;}return sy(clamp(t,0,1));};
}
const LD_EASE=cubicBezier(0.22,1,0.36,1);
let ld=null, ldLast=null;
function loaderBusy(){return !!ld;}
// 照明：電球色の上からの光＋ごく弱い補助光と背面の縁取り（青白い光は使わない）。カメラに付いて動く
const ldRig=new THREE.Group();ldRig.visible=false;pvScene.add(ldRig);
{
  ldRig.add(new THREE.AmbientLight('#fff4e8',0.2));
  const dl=(c,i,pos)=>{const l=new THREE.DirectionalLight(c,i);l.position.set(...pos);const t=new THREE.Object3D();t.position.set(0,0,-1.2);ldRig.add(l,t);l.target=t;};
  dl('#ffe9cf',2.6,[0.25,2.4,1.0]);   // 上からのスポット
  dl('#d9dce2',0.3,[-1.6,0.1,0.9]);   // 補助光
  dl('#fff1e0',0.85,[0.4,1.4,-2.2]);  // 背面の縁取り
}
// マットな黒いポリプロピレンのケース：オモテ・ウラは細かいシボと背表紙側のヒンジ溝2本、背表紙は浅いリブ
let LD_MATS=null;
function ldBlackMats(){
  if(LD_MATS)return LD_MATS;
  const bump=(w,h,f)=>toTex(mkCanvas(w,h,(x,W,H)=>{const id=x.createImageData(W,H),d=id.data;for(let i=0;i<d.length;i+=4){const n=120+((Math.random()*18)|0);d[i]=d[i+1]=d[i+2]=n;d[i+3]=255;}x.putImageData(id,0,0);if(f)f(x,W,H);}));
  const groove=left=>(x,W,H)=>{for(const u of [0.045,0.078]){const gx=(left?u:1-u)*W;x.fillStyle='#2a2a2a';x.fillRect(gx-1.5,0,3,H);x.fillStyle='#b8b8b8';x.fillRect(gx+1.5,0,1,H);}};
  const ribs=(x,W,H)=>{for(let y=0;y<H;y+=12){x.fillStyle='#707070';x.fillRect(0,y,W,3);}};
  const mat=(b,s)=>new THREE.MeshStandardMaterial({color:'#101013',roughness:0.62,metalness:0,bumpMap:b,bumpScale:s});
  const top=mat(bump(256,48),0.4);
  LD_MATS=[mat(bump(48,360),0.4),mat(bump(48,360,ribs),0.7),top,top,mat(bump(256,360,groove(true)),1),mat(bump(256,360,groove(false)),1)];
  return LD_MATS;
}
// 開店前の画面で使う素材（黒いケース・ジャケットの面）のシェーダーを先に作っておく。照明の組み合わせも本番と同じにする
function ldPrecompile(){
  if(ld)return;
  const geo=new THREE.BoxGeometry(CW,CH,CD), extra=[new THREE.MeshPhongMaterial({map:pvEdge,shininess:40,specular:new THREE.Color('#222')}),new THREE.MeshBasicMaterial({map:pvEdge})];
  const meshes=[new THREE.Mesh(geo,ldBlackMats()),...extra.map(m=>new THREE.Mesh(geo,m))];
  try{pvRig.visible=false;ldRig.visible=true;pvScene.add(...meshes);pvRenderer.compile(pvScene,camera);}
  catch(e){console.warn('[夜更かしビデオ] 開店前の画面の準備に失敗:',e);}
  finally{pvScene.remove(...meshes);extra.forEach(m=>m.dispose());geo.dispose();if(!ld){ldRig.visible=false;pvRig.visible=true;}}
}
function startLoader(){
  P.x=0;P.z=4.3;P.yaw=0;P.pitch=-0.06;guide=null; // 入口に立って、奥のランキング棚のほうを向く
  S.phase='loading';
  const el=$('ld');el.classList.remove('hidden','out','grab');void el.offsetWidth;el.classList.add('on');
  pvRig.visible=false;ldRig.visible=true;
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(CW,CH,CD),ldBlackMats());pvScene.add(mesh);
  ld={t0:performance.now(),phase:'show',mesh,w:CW,h:CH,d:CD,yaw:-0.7,tilt:0.05,vy:0.3,vt:0,drag:null,item:null,imgReady:false,swapped:false,spinT:0,p:0,tb:0,paint0:0,wave:null};
  $('ldRank').classList.remove('on');$('ldPct').textContent='棚に陳列中 0%';$('ldBar').style.width='0%';
  ldDustInit();ldTips(true);
  mainDirty=true;
}
// 店頭のデータ（API）で棚ができているか
function ldReal(){return S.source==='api'&&S.items.length>0&&S.items[0].src==='api';}
// いちばん順位の高い作品（人気順でないときは最初の作品）
function ldRank1(){
  if(!ldReal())return null;
  let best=null;for(const it of S.catalog)if(it.src==='api'&&(!best||(it.rankNo??1e9)<(best.rankNo??1e9)))best=it;
  return best;
}
function ldUpdate(_dt,now){
  const L=ld, dt=Math.min(0.25,Math.max(0,(now-(L.tl||now))/1000));L.tl=now; // 実時間で動かす（フレームが遅い端末でも、減速・自動回転の時間感覚を同じに）
  ldRig.position.copy(camera.position);ldRig.quaternion.copy(camera.quaternion);
  ldDust(dt,now);
  if(L.phase==='fly'){ldFly(now);return;}
  if(!L.item){
    const r1=ldRank1();
    if(r1){
      L.item=r1;
      if(r1.rankNo!=null){const lab=$('ldRank');lab.textContent=`${LD_FLOOR_NAME[S.mode.floor]??''} ランキング${r1.rankNo}位`.trim();lab.classList.add('on');}
      Promise.all([r1._imgHi?Promise.resolve(r1._imgHi):(r1.poster?loadImg(r1.poster,1600):Promise.resolve(null)),loadFonts(pvText(r1),ALL_FONTS)]).then(([im])=>{
        if(im&&!r1._imgHi)r1._imgHi=im;
        if(ld&&ld.item===r1&&r1._imgHi)ld.imgReady=true;
      });
    }
  }
  // 1位のジャケットが届いたら、くるっと回して横向きになった瞬間に貼り替える（画像そのものは加工しない）
  if(L.imgReady&&!L.swapped&&!L.spinT){L.spinT=now;if(!L.drag)L.vy+=(L.vy>=0?1:-1)*4.2;}
  if(L.spinT&&!L.swapped&&(Math.abs(Math.cos(L.yaw))<0.3||L.drag||now-L.spinT>1200))ldSwap();
  const t=now/1000, rm=LD_REDUCED?0.5:1;
  const auto=(0.3+0.14*Math.sin(t*0.41)+0.05*Math.sin(t*1.17))*rm; // 緩急のある自動回転（一定の速さで回し続けない）
  if(!L.drag){
    L.vy+=(auto-L.vy)*(1-Math.exp(-dt*0.85)); // 手を離した後は、摩擦でゆっくり減速して元の緩やかな回転へ戻る
    L.vt*=Math.exp(-dt*1.5);
    L.yaw+=L.vy*dt;L.tilt+=L.vt*dt;
    if(Math.abs(L.vt)<0.08){const base=0.05+0.05*Math.sin(t*0.29),tgt=base+Math.round((L.tilt-base)/(2*Math.PI))*2*Math.PI;L.tilt+=(tgt-L.tilt)*(1-Math.exp(-dt*0.9));}
  }
  ldPlace(L.mesh.position,L.mesh.quaternion);
  ldProgress(now);
}
function ldSwap(){
  const L=ld,it=L.item;L.swapped=true;
  const d=pvDims(it);
  L.mesh.geometry.dispose();L.mesh.geometry=pvGeometry(it);L.mesh.material=pvMaterials(it);
  L.w=d.w;L.h=d.h;L.d=d.d;
}
// 画面の中央に置く。どの向きに回しても収まる円（ケースの外接球）の大きさで距離を決め、ラベルはその円の上に置く（ジャケットに重ならない）
function ldRect(){const W=innerWidth,H=innerHeight;return {cx:W/2,cy:H*0.53,r:Math.min(H*0.23,W*0.36),W,H};}
function ldPlace(p,q){
  const L=ld,A=ldRect(),th=Math.tan(THREE.MathUtils.degToRad(camera.fov)/2),asp=camera.aspect;
  const R=0.5*Math.hypot(L.w,L.h,L.d)*1.04, dist=R*A.H/(2*th*A.r);
  const nx=(A.cx/A.W)*2-1, ny=1-(A.cy/A.H)*2;
  _v.set(0,0,-1).applyQuaternion(camera.quaternion);_u.set(0,1,0).applyQuaternion(camera.quaternion);_r.set(1,0,0).applyQuaternion(camera.quaternion);
  p.copy(camera.position).addScaledVector(_v,dist).addScaledVector(_u,ny*dist*th).addScaledVector(_r,nx*dist*th*asp);
  q.copy(camera.quaternion).multiply(_q.setFromEuler(_e.set(L.tilt,L.yaw,0,'XYZ')));
  $('ldRank').style.top=`${Math.round(A.cy-A.r-30)}px`;
}
// 進捗：入荷待ち（〜34%）→ 棚ができる → 背表紙・表紙の描き込み → 入口近くの表紙画像（最大5秒）
function ldWave(){
  const cx=P.x,cz=P.z;
  return S.items.filter(i=>i._fslot&&i._pos&&i.posterSmall).sort((a,b)=>((a._pos.x-cx)**2+(a._pos.z-cz)**2)-((b._pos.x-cx)**2+(b._pos.z-cz)**2)).slice(0,24);
}
function ldProgress(now){
  const L=ld, real=ldReal(), fallback=!real&&((S.source==='sample'&&!S.waiting)||now-L.t0>LD_MAX_MS);
  let p,done=false;
  if(real||fallback){
    if(!L.tb){L.tb=now;L.paint0=Math.max(1,paintQueue.length);L.wave=ldWave();}
    const paint=1-Math.min(1,paintQueue.length/L.paint0);
    const imgs=L.wave.length?L.wave.filter(it=>it._img||it._tinyDone).length/L.wave.length:1;
    const imgDone=imgs>=1||now-L.tb>LD_IMG_MS;
    p=38+34*paint+28*(imgDone?1:imgs);
    done=paintQueue.length===0&&imgDone;
  }else p=34*(1-Math.exp(-(now-L.t0)/6000));
  L.p=done?100:Math.max(L.p,Math.min(99,p));
  $('ldPct').textContent=`棚に陳列中 ${Math.floor(L.p)}%`;$('ldBar').style.width=`${L.p}%`;
  $('ldSlow').classList.toggle('hidden',!(S.slow&&!real));
  if(done&&now-L.t0>=LD_MIN_MS&&!L.drag)ldStartFlight(now); // 最低1.2秒は見せる。手で持っている間は待つ
}
// 着地先：奥のランキング棚で、その作品が表紙向きに並んでいる枠
function ldTargetRef(it){
  if(!it)return null;
  const back=S.faces.find(f=>f.kind==='back'&&f.rows), faces=back?[back,...S.faces.filter(f=>f!==back&&f.rows)]:S.faces.filter(f=>f.rows);
  for(const f of faces)for(const r of f.rows)for(const s of r.seq)if(s.it===it&&s.face&&s.ref)return s.ref;
  return null;
}
function ldVisible(ref){
  scene.updateMatrixWorld(true);camera.updateMatrixWorld();
  const p=new THREE.Vector3();ref.getWorldPosition(p);
  const ndc=p.clone().project(camera);if(ndc.z>1||Math.abs(ndc.x)>0.95||Math.abs(ndc.y)>0.95)return false;
  const dir=p.clone().sub(camera.position),dist=dir.length();ray.set(camera.position,dir.normalize());ray.camera=camera;
  const meshes=[];scene.traverseVisible(o=>{if(o.isMesh&&!(o.material&&o.material.transparent))meshes.push(o);}); // 板ポリの看板・スプライトは除く
  const hit=ray.intersectObjects(meshes,false)[0];
  return !hit||hit.distance>dist-0.35;
}
function ldStartFlight(now){
  const L=ld;L.phase='fly';L.f0=now;L.drag=null;
  S.phase='store';
  camera.position.set(P.x,crouch.y,P.z);camera.rotation.set(P.pitch,P.yaw,0);camera.updateMatrixWorld();
  const ref=L.swapped?ldTargetRef(L.item):null;
  L.from={p:L.mesh.position.clone(),q:L.mesh.quaternion.clone()};
  let seen=false;try{seen=!!ref&&ldVisible(ref);}catch(e){console.warn('[夜更かしビデオ] 着地先の確認に失敗:',e);}
  if(seen){
    // 奥のランキング棚の1位の枠へ。棚のケースと同じ大きさになるよう縮めながら飛ぶ（遠近で自然に小さくなる）
    const p=new THREE.Vector3(),q=new THREE.Quaternion();ref.getWorldPosition(p);ref.getWorldQuaternion(q);
    if(!L.item._img&&L.item._imgHi)applyShelfImg(L.item,L.item._imgHi); // 着地した枠にも同じジャケットが見えるように
    ref.visible=false;
    L.to={p,q,s:new THREE.Vector3(CW/L.w,CH/L.h,CD/L.d),ref};
  }else{
    // 1位の枠が入口から見えない（またはデータが無い）ときは、店の奥へ小さくなって溶け込む
    _v.set(0,0,-1).applyQuaternion(camera.quaternion);
    L.to={p:camera.position.clone().addScaledVector(_v,9),q:L.from.q.clone(),s:new THREE.Vector3(0.001,0.001,0.001),ref:null};
  }
  ldLast={target:L.to.ref?'rank-slot':'center',key:L.item?L.item.key:null,rankNo:L.item?L.item.rankNo:null,swapped:L.swapped,t:Math.round(now-L.t0)};
  $('ld').classList.add('out');ldTips(false);
  mainDirty=true;
}
function ldFly(now){
  const L=ld,k=Math.min(1,(now-L.f0)/LD_FLY_MS),e=LD_EASE(k);
  L.mesh.position.lerpVectors(L.from.p,L.to.p,e);L.mesh.quaternion.slerpQuaternions(L.from.q,L.to.q,e);
  const s=L.to.s;L.mesh.scale.set(1+(s.x-1)*e,1+(s.y-1)*e,1+(s.z-1)*e);
  if(k>=1)ldFinish();
}
// 開店前の画面で何か失敗しても、利用者を閉じ込めない：その場で店を開く
function ldAbort(){
  if(!ld)return;
  if(!ld.to)ld.to={ref:null};
  try{ldFinish();}catch(e){console.error(e);ld=null;ldRig.visible=false;pvRig.visible=true;S.phase='store';$('ld').classList.add('hidden');['hud','dock','cross'].forEach(id=>$(id).classList.remove('hidden'));}
}
function ldFinish(){
  const L=ld;S.phase='store';
  if(L.to.ref)L.to.ref.visible=true;
  pvScene.remove(L.mesh);
  if(L.swapped){disposePvMats(L.mesh.material);if(L.mesh.geometry!==CASE_GEO)L.mesh.geometry.dispose();}else L.mesh.geometry.dispose();
  ld=null;ldRig.visible=false;pvRig.visible=true;pvRenderer.render(pvScene,camera);
  const el=$('ld');el.classList.add('hidden');el.classList.remove('on','out','grab');
  ['hud','dock','cross'].forEach(id=>$(id).classList.remove('hidden'));
  updateBadge();updatePager();
  showHint(S.notice||(isTouch?'左下をなぞって移動 ／ 右側ドラッグで見回す ／ ケースをタップ ／ ? で操作ガイド':'WASD・矢印で移動 ／ ドラッグで見回す ／ クリックで手に取る ／ ? で操作ガイド'),S.notice?9000:6000);
  initQuick();
  mainDirty=true;
  syncModeToggle(); // 開店前の画面が終わってから、リスト表示に切り替えられる
}
// 1行の操作ヒント：数秒ごとに穏やかにフェードして入れ替える
let ldTipT=0;
function ldTips(on){
  clearInterval(ldTipT);const el=$('ldTip');
  if(!on){el.classList.remove('on');return;}
  let i=0;el.textContent=LD_TIPS[0];requestAnimationFrame(()=>el.classList.add('on'));
  ldTipT=setInterval(()=>{
    el.classList.remove('on');
    setTimeout(()=>{if(!ld||ld.phase!=='show')return;i=(i+1)%LD_TIPS.length;el.textContent=LD_TIPS[i];el.classList.add('on');},700);
  },4600);
}
// 光の中にわずかに舞う埃（ごく控えめ。スポットライトの円錐の中ほど見える）
const ldDustS={parts:[]};
function ldDustInit(){
  const c=$('ldDust'),W=innerWidth,H=innerHeight;c.width=W;c.height=H;
  const n=Math.round(clamp(W*H/16000,24,80));
  ldDustS.parts=Array.from({length:n},()=>({x:Math.random()*W,y:Math.random()*H,r:0.4+Math.random()*1.0,a:0.05+Math.random()*0.18,vx:(Math.random()-0.5)*4,vy:-0.8+(Math.random()-0.5)*3,ph:Math.random()*6.283}));
}
function ldDust(dt,now){
  const c=$('ldDust');if(c.width!==innerWidth||c.height!==innerHeight)ldDustInit();
  const x=c.getContext('2d'),W=c.width,H=c.height,t=now/1000,sp=LD_REDUCED?0.15:1;
  x.clearRect(0,0,W,H);
  for(const p of ldDustS.parts){
    p.x+=(p.vx+Math.sin(t*0.37+p.ph)*2.2)*dt*sp;p.y+=p.vy*dt*sp;
    if(p.x<-4)p.x=W+4;else if(p.x>W+4)p.x=-4;if(p.y<-4)p.y=H+4;else if(p.y>H+4)p.y=-4;
    const half=W*0.08+p.y*0.3, dx=(p.x-W/2)/half, cone=Math.exp(-dx*dx*1.6)*(1-0.45*p.y/H);
    const al=p.a*(0.15+0.85*cone);if(al<0.012)continue;
    x.fillStyle=`rgba(255,240,222,${al.toFixed(3)})`;x.beginPath();x.arc(p.x,p.y,p.r,0,6.283);x.fill();
  }
}
// ドラッグ／スワイプでケースを回す（横＝Y軸、縦＝X軸。360度自由）。指を離した勢いはそのまま慣性に
{
  const el=$('ld');
  // 指の速さ・止めていた時間は、描画や処理の時刻ではなくポインターイベント自身の timeStamp の差で測る（フレームレートに左右されない）
  el.addEventListener('pointerdown',e=>{if(!ld||ld.phase!=='show')return;ld.drag={id:e.pointerId,x:e.clientX,y:e.clientY,ts:e.timeStamp};ld.lastTs=e.timeStamp;el.classList.add('grab');try{el.setPointerCapture(e.pointerId);}catch{}});
  el.addEventListener('pointermove',e=>{const L=ld;if(!L||!L.drag||e.pointerId!==L.drag.id)return;
    const dt=Math.max(8,e.timeStamp-L.drag.ts)/1000,dx=e.clientX-L.drag.x,dy=e.clientY-L.drag.y;
    L.yaw+=dx*0.0105;L.tilt+=dy*0.0105;
    L.vy=L.vy*0.4+clamp(dx*0.0105/dt,-9,9)*0.6;L.vt=L.vt*0.4+clamp(dy*0.0105/dt,-9,9)*0.6; // 指の速さを少しならして、離したときの勢いに
    L.drag.x=e.clientX;L.drag.y=e.clientY;L.drag.ts=e.timeStamp;L.lastTs=e.timeStamp;});
  const end=e=>{const L=ld;if(!L||!L.drag||e.pointerId!==L.drag.id)return;L.drag=null;el.classList.remove('grab');if(e.timeStamp-(L.lastTs??e.timeStamp)>140){L.vy*=0.2;L.vt*=0.2;}}; // 止めてから離したら勢いは弱く
  el.addEventListener('pointerup',end);el.addEventListener('pointercancel',end);
}

/* =====================================================================
   10. LOOP
   ===================================================================== */
addEventListener('resize',resize);resize();
let last=performance.now();
function updateClerk(dt,now){
  if(!clerk)return;
  const cp=clerkParts;
  const dx=P.x-clerk.position.x,dz=P.z-clerk.position.z,dist=Math.hypot(dx,dz);
  let wy=-0.35,wx=0.33; // 普段は手元のモニターを見ている
  if(S.phase==='store'&&dist<4.8&&P.z>ROOM.z0){let a=Math.atan2(dx,dz)-clerk.rotation.y;a=((a+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;wy=clamp(a,-0.95,0.95);wx=clamp(Math.atan2(1.62-1.6,dist)*-1,-0.15,0.15)+0.04;}
  cp.head.rotation.y+=(wy-cp.head.rotation.y)*Math.min(1,dt*1.2);
  cp.head.rotation.x+=(wx-cp.head.rotation.x)*Math.min(1,dt*1.2);
  const br=Math.sin(now/1150);
  cp.chest.scale.set(1,1+br*0.012,1+br*0.025);cp.head.position.y=1.53+br*0.003;
  cp.L.sh.rotation.x=-0.5+br*0.015;cp.R.sh.rotation.x=-0.5+br*0.015;
  if(now>cp.nextBlink){cp.headMat.map=cp.texClosed;cp.blinkEnd=now+110;cp.nextBlink=now+2400+Math.random()*3600;}
  if(cp.blinkEnd&&now>cp.blinkEnd){cp.headMat.map=cp.texOpen;cp.blinkEnd=0;}
  if(cp.bubble)cp.bubble.visible=S.phase==='store'&&dist<6&&P.z>ROOM.z0;
}
let rafId=0;
function frame(now){
  if(S.paused){rafId=0;return;} // リスト表示・詳細の間は店内の描画ループを止める（店内に戻ると再開）
  if(DEBUG)DEBUG.frames=(DEBUG.frames||0)+1;
  const dt=Math.min(0.05,(now-last)/1000);last=now;
  if(S.phase==='start'){patrolStep(dt);mainDirty=true;}
  else if(ld){if(ld.phase==='fly')mainDirty=true;}
  else if(swap){swapStep(now);}
  else if(!pv){moveStep(dt);mainDirty=true;}
  {const ty=crouch.on?CROUCH_Y:STAND_Y;if(Math.abs(ty-crouch.y)>0.002){crouch.y+=(ty-crouch.y)*Math.min(1,dt*6);mainDirty=true;}}
  if(Math.abs(hoverSpot.intensity-spotTarget)>0.02){hoverSpot.intensity+=(spotTarget-hoverSpot.intensity)*Math.min(1,dt*10);mainDirty=true;}
  camera.position.set(P.x,crouch.y,P.z);camera.rotation.set(P.pitch,P.yaw,0);camera.updateMatrixWorld();
  updateOutside(dt,now);
  pumpSpines(S.phase==='start'||ld?10:5);flushAtlases(now);pumpTiny(now);
  {const off=(now%9000)<450&&Math.random()<0.5;flickerMat.color.set(off?'#3b4048':'#eef6f0');flickerLight.intensity=off?0:0.7;}
  if(marker.visible){marker.position.copy(markerBase);marker.position.y+=Math.sin(now/200)*0.04;marker.rotation.y=now/500;if(now>markerUntil)marker.visible=false;mainDirty=true;}
  if(!pv||pv.phase!=='open')updateClerk(dt,now);
  // 開店前の画面（不透明）が店内を覆っている間は店内を描かない（見えない描画で端末を重くしない。飛び始めたら描く）
  if(mainDirty&&!(ld&&ld.phase==='show')){renderer.render(scene,camera);mainDirty=false;if(DEBUG){DEBUG.scene=scene;DEBUG.calls=renderer.info.render.calls;DEBUG.tris=renderer.info.render.triangles;DEBUG.n++;}}
  if(pv){pvUpdate(dt,now);if(pv){if(pv.phase!=='open')mainDirty=true;pvRenderer.render(pvScene,camera);}}
  else if(ld){try{ldUpdate(dt,now);}catch(e){console.error(e);ldAbort();}if(ld)pvRenderer.render(pvScene,camera);}
  rafId=requestAnimationFrame(frame);
}

/* =====================================================================
   12. リスト表示（全画面）とリスト用の作品詳細・シアター
   - 年齢確認と開店前の画面が終わるまで開かない（そのため女優・マスタのAPIもそれまで呼ばない）
   - 棚の一覧は取得済みの在庫（S.catalog）から作る。APIを呼ぶのは、利用者が絞り込みを押したときと「同じシリーズの作品」だけ
   - 開いている間は店内の描画ループを止め、WASD・矢印キーを無効にする
   - 公式画像は <img> のまま無加工（object-fit: contain・border-radius: 0）。画像の上に文字・ボタンを重ねない
   ===================================================================== */
const LM={open:false,view:'home',res:null,heroI:0,heroT:0,heroList:[],items:new Map(),cache:new Map(),sugT:0,sugSeq:0,sugSel:-1,sugList:[],
  detail:null,detailSeq:0,actors:new Map(),gpanel:false,gKana:'',gTimer:0,gSeq:0};
const lmCanOpen=()=>S.phase==='store'&&!ld&&!pv&&!swap;
const searchOpen=()=>!$('shelfbar').classList.contains('hidden');
const sugOpen=()=>!$('lmSug').classList.contains('hidden');
function uiBlock(){return LM.open||!!LM.detail||searchOpen()||LM.gpanel;}
function clearKeys(){for(const k in keys)keys[k]=false;joy=null;}
// 店内の描画ループ：リスト表示・詳細・検索欄の入力中は止める
function syncPause(){
  const want=LM.open||!!LM.detail||document.activeElement===$('sq');
  if(want===!!S.paused)return;
  S.paused=want;
  if(want){clearKeys();return;}
  last=performance.now();mainDirty=true;
  if(!rafId)rafId=requestAnimationFrame(frame);
}
function syncModeToggle(){
  const ok=lmCanOpen()||LM.open;
  document.querySelectorAll('.modetog [data-view]').forEach(b=>{b.setAttribute('aria-pressed',String((b.dataset.view==='list')===LM.open));b.disabled=!ok;});
  $('wishBtn').disabled=!ok;
}
document.querySelectorAll('.modetog [data-view]').forEach(b=>b.onclick=()=>{if(b.dataset.view==='list')openListMode();else closeListMode();});
$('wishBtn').onclick=()=>openListMode('wish');
$('lmWish').onclick=()=>showWish();
// ---- 店内の検索バー（［検索］で横に開く）----
function setSearchOpen(open){
  if(open&&S.phase!=='store')return;
  $('shelfbar').classList.toggle('hidden',!open);$('searchBtn').setAttribute('aria-expanded',String(open));
  if(open){clearKeys();setTimeout(()=>$('sq').focus(),0);}else if(document.activeElement===$('sq'))$('sq').blur();
  syncPause();
}
$('searchBtn').onclick=()=>setSearchOpen(!searchOpen());
$('sq').addEventListener('focus',syncPause);$('sq').addEventListener('blur',()=>setTimeout(syncPause,0));
canvas.addEventListener('pointerdown',()=>{if(searchOpen())setSearchOpen(false);},true);
// ---- Escape：最前面の層を1つだけ閉じる（シアター／拡大 → 詳細 → 全ジャンル一覧 → 検索の展開）----
function closeTopLayer(){
  if(!$('theater').classList.contains('hidden')){closeTheater();return true;}
  if(!$('zoom').classList.contains('hidden')){closeZoom();return true;}
  if(LM.detail){closeDetail();return true;}
  if(LM.gpanel){setGPanel(false);return true;}
  if(LM.open&&sugOpen()){hideSug();return true;}
  if(searchOpen()){setSearchOpen(false);return true;}
  return false;
}
addEventListener('keydown',e=>{if(e.key==='Escape'&&closeTopLayer()){e.preventDefault();e.stopImmediatePropagation();}},true);

// ---- 開く・閉じる ----
function openListMode(view){
  if(!LM.open){
    if(!lmCanOpen())return;
    closeSheet('chat');closeSheet('map');setHelp(false);if(searchOpen())setSearchOpen(false);guide=null;
    LM.open=true;$('lm').classList.remove('hidden');document.body.classList.add('lmopen');
    if(view!=='wish'){LM.view='home';LM.res=null;}
  }
  if(view==='wish')showWish();else lmRender();
  syncCorner();syncModeToggle();syncPause();
}
function closeListMode(){
  if(!LM.open)return;
  closeTheater();closeZoom();closeDetail(true);setGPanel(false);hideSug();
  LM.open=false;$('lm').classList.add('hidden');document.body.classList.remove('lmopen');heroStop();
  syncModeToggle();syncPause();
}
// ---- データ ----
const lmPool=()=>S.source==='api'?S.catalog.filter(i=>i&&i.src==='api'):[];
function reg(list){for(const it of list)if(it&&it.key)LM.items.set(it.key,it);return list;}
const GENERIC_GENRE=/^(ハイビジョン|独占配信|4K|8K|デジモ|サンプル動画|配信専用|FANZA配信限定|単品|セット商品|期間限定セール)$/;
function topBy(pool,fn,min=2,n=2){ // [{id,name,list}] 件数の多い順
  const m=new Map();
  for(const it of pool){for(const o of fn(it)||[]){if(!o||!o.id)continue;const e=m.get(o.id)||{id:o.id,name:o.name,list:[]};if(!e.list.includes(it))e.list.push(it);m.set(o.id,e);}}
  return [...m.values()].filter(e=>e.list.length>=min).sort((a,b)=>b.list.length-a.list.length||(a.name<b.name?-1:1)).slice(0,n);
}
const genreGroups=(pool,min,n)=>topBy(pool,it=>(it.genreObjs||[]).filter(g=>!GENERIC_GENRE.test(g.name)),min,n);
function rankedPool(pool){const r=pool.filter(i=>i.rankNo!=null).sort((a,b)=>a.rankNo-b.rankNo);return r.length?r:pool;}
const dayKey=()=>new Date().toISOString().slice(0,10);
function recommendPool(pool){return [...pool].map(it=>({it,s:(it.movie?400:0)+(it.sampleL&&it.sampleL.length?200:0)+hashStr(it.key+dayKey())%400})).sort((a,b)=>b.s-a.s).map(o=>o.it);}
function apiBase(path){const base=API.PROXY_ENDPOINT||'';return new URL(base.replace(/\/api\/items(\?.*)?$/,path),location.href);}
async function getJSON(u,ms){const ac=new AbortController();const t=setTimeout(()=>ac.abort(),ms||API.TIMEOUT_MS||75000);
  try{const r=await fetch(u,{signal:ac.signal,headers:{Accept:'application/json'}});let b=null;try{b=await r.json();}catch{}
    if(!r.ok){const e=new Error((b&&b.error&&b.error.message)||`HTTP ${r.status}`);throw e;}return b;}
  finally{clearTimeout(t);}}
// 絞り込みの一覧（利用者が押したときだけ呼ぶ）。同じ条件は使い回す
async function lmFetch(q){
  if(API.MODE==='mock'){const kw=String(q.keyword||'').toLowerCase();const list=API_MOCK.filter(r=>!kw||r.title.toLowerCase().includes(kw));
    return {items:reg(prepare(list.map((r,i)=>apiItem(r,i)).filter(Boolean))),next:null,total:list.length};}
  if(proxyUnavailableHere(API.PROXY_ENDPOINT||''))throw new Error('この公開ページではAPI中継サーバー（server.py）が動いていません');
  const u=apiBase('/api/items');
  for(const [k,v] of Object.entries({keyword:q.keyword,offset:q.offset||1,hits:q.hits||40,sort:q.sort||'rank',floor:q.floor,article:q.article,article_id:q.article_id}))if(v!==undefined&&v!==null&&v!=='')u.searchParams.set(k,v);
  if(LM.cache.has(u.href))return LM.cache.get(u.href);
  const j=await getJSON(u.href);
  const res=(j&&j.result)||{};
  const items=prepare((Array.isArray(res.items)?res.items:[]).map((r,i)=>{const it=apiItem(r,i);if(it)it.rankNo=null;return it;}).filter(Boolean));
  const out={items:reg(items),next:res.next_offset??null,total:Number(res.total_count)||null};
  LM.cache.set(u.href,out);if(LM.cache.size>120)LM.cache.delete(LM.cache.keys().next().value);
  return out;
}
async function masters(kind,params){
  if(API.MODE==='mock'||proxyUnavailableHere(API.PROXY_ENDPOINT||''))return [];
  const u=apiBase('/api/masters/'+kind);
  for(const [k,v] of Object.entries(params))if(v!==undefined&&v!=='')u.searchParams.set(k,v);
  const j=await getJSON(u.href,15000);
  return ((j&&j.result&&j.result.items)||[]).filter(x=>x&&/^\d+$/.test(String(x.id))&&x.name);
}
// ---- カード（縦長のパッケージ画像。画像の上には何も重ねない）----
const fmtMeta=it=>[it.dateDisplay||it.date,it.min&&`${it.min}分`].filter(Boolean).join(' ・ ');
function phHTML(it){return `<span class="lm-ph" aria-hidden="true">${esc([...(it.title||'？')][0])}</span>`;}
function imgHTML(url,alt=''){return `<img src="${esc(url)}" alt="${esc(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer-when-downgrade">`;}
function cardHTML(it,o={}){
  reg([it]);const img=it.posterSmall||it.poster;
  return `<button type="button" class="lm-card" data-k="${esc(it.key)}"><span class="lm-thumb">${img?imgHTML(img):phHTML(it)}</span>`
    +(o.rank?`<span class="lm-crank">No.${o.rank}</span>`:'')+`<span class="lm-ct">${esc(it.title)}</span><span class="lm-cm">${esc(fmtMeta(it))}</span></button>`;
}
function shelfHTML(id,title,list,o={}){
  if(!list.length)return '';
  return `<section class="lm-shelf" data-shelf="${esc(id)}"><div class="lm-shead"><h2>${o.titleHTML||esc(title)}</h2>${o.sub?`<span class="lm-ssub">${esc(o.sub)}</span>`:''}<span class="lm-sp"></span>`
    +`<button type="button" class="lm-arr" data-dir="-1" aria-label="${esc(title)}：前へ">‹</button><button type="button" class="lm-arr" data-dir="1" aria-label="${esc(title)}：次へ">›</button>`
    +`<button type="button" class="lm-more" ${o.more}>すべて見る ›</button></div>`
    +`<div class="lm-track">${list.slice(0,20).map((it,i)=>cardHTML(it,{rank:o.rank?(it.rankNo||i+1):0})).join('')}</div></section>`;
}
const artAttr=(kind,o,floor)=>`data-art="${kind}" data-id="${esc(o.id)}" data-name="${esc(o.name)}"${floor!=null?` data-floor="${esc(floor)}"`:''}`;
// ---- 描画 ----
function lmRender(){
  if(!LM.open)return;
  renderTags();
  if(LM.view==='home')renderHome();else renderResults();
}
function renderTags(){
  const pool=lmPool(), gs=genreGroups(pool,1,12), cur=LM.view==='res'&&LM.res&&LM.res.q&&LM.res.q.article==='genre'?LM.res.q.article_id:null;
  $('lmTags').innerHTML=`<button type="button" class="lm-tag" data-tag="all" aria-pressed="${LM.view==='home'}">すべて</button>`
    +gs.map(g=>`<button type="button" class="lm-tag" ${artAttr('genre',g)} aria-pressed="${cur===g.id}">${esc(g.name)}</button>`).join('');
}
function renderHome(){
  heroStop();
  const pool=lmPool(), body=$('lmBody');
  if(!pool.length){
    body.innerHTML=`<p class="lm-note">${S.source==='api'?'棚に作品がありません。':'作品データを取得できていないため、リストは表示できません。時間をおいて開き直してください。'}</p>`;return;
  }
  const md=curMode(), top=rankedPool(pool), fl=S.mode.floor;
  LM.heroList=top.slice(0,5);if(LM.heroI>=LM.heroList.length)LM.heroI=0;
  let h=`<section class="lm-hero" id="lmHero" aria-roledescription="カルーセル" aria-label="${esc(md.rank?'人気ランキング':md.label)}"></section>`;
  h+=shelfHTML('rank',md.rank?'人気ランキング':md.label,top,{rank:md.rank,more:'data-res="rank"'});
  h+=shelfHTML('new','新着作品',[...pool].sort((a,b)=>(b.date||'').localeCompare(a.date||'')),{more:'data-res="new"'});
  h+=shelfHTML('rec','おすすめ',recommendPool(pool),{more:'data-res="rec"'});
  for(const g of topBy(pool,it=>(it.makerObjs||[]).slice(0,1),2,2))
    h+=shelfHTML('maker:'+g.id,'注目メーカーの棚',g.list,{titleHTML:`注目メーカーの棚 <button type="button" class="lk" ${artAttr('maker',g,fl)}>${esc(g.name)}</button>`,more:artAttr('maker',g,fl)});
  for(const g of topBy(pool,it=>(it.seriesObjs||[]).slice(0,1),2,2))
    h+=shelfHTML('series:'+g.id,'人気シリーズの棚',g.list,{titleHTML:`人気シリーズの棚 <button type="button" class="lk" ${artAttr('series',g,fl)}>${esc(g.name)}</button>`,more:artAttr('series',g,fl)});
  if(fl==='anime'){const au=topBy(pool,it=>(it.authorObjs||[]).slice(0,1),2,2);for(const g of (au.length?au:topBy(pool,it=>(it.authorObjs||[]).slice(0,1),1,2)))
    h+=shelfHTML('author:'+g.id,'注目作家・原画家の棚',g.list,{titleHTML:`注目作家・原画家の棚 <button type="button" class="lk" ${artAttr('author',g,fl)}>${esc(g.name)}</button>`,more:artAttr('author',g,fl)});}
  for(const g of genreGroups(pool,3,4))
    h+=shelfHTML('genre:'+g.id,'ジャンル別の棚',g.list,{titleHTML:`ジャンル別の棚 <button type="button" class="lk" ${artAttr('genre',g,fl)}>${esc(g.name)}</button>`,more:artAttr('genre',g,fl)});
  body.innerHTML=h;body.scrollTop=0;
  renderHero();heroStart();
}
// ---- ヒーローバナー（上位5本。自動で切り替え・インジケーターで選べる）----
function renderHero(){
  const el=$('lmHero');if(!el)return;
  const list=LM.heroList,it=list[LM.heroI];if(!it){el.remove();return;}
  reg([it]);
  const vis=(it.sampleL||[])[0]||it.poster||it.posterSmall, g=(it.genreObjs||[])[0];
  el.innerHTML=`<div class="lm-hero-txt"><span class="lm-hero-rank">${curMode().rank?`人気 No.${it.rankNo||LM.heroI+1}`:esc(curMode().label)}</span>`
    +`<h2 class="lm-hero-title">${esc(it.title)}</h2><p class="lm-hero-sub">${esc([it.dateDisplay,it.min&&`${it.min}分`,g&&g.name].filter(Boolean).join(' ・ '))}</p>`
    +`<div class="lm-hero-act"><button type="button" class="btn-coral" data-k="${esc(it.key)}">詳細</button><button type="button" class="btn-round" data-wish="${esc(it.key)}" aria-pressed="${isWished(it)}" aria-label="気になるリストに追加">🔖</button></div></div>`
    +`<div class="lm-hero-vis">${vis?imgHTML(vis):phHTML(it)}</div>`
    +`<div class="lm-hero-ind" role="tablist" aria-label="表示する作品">${list.map((x,i)=>`<button type="button" role="tab" data-hero="${i}" aria-current="${i===LM.heroI}" aria-label="${i+1}本目"></button>`).join('')}</div>`;
}
function heroStop(){clearInterval(LM.heroT);LM.heroT=0;}
function heroStart(){heroStop();if(LM.heroList.length>1)LM.heroT=setInterval(()=>{if(!LM.open||LM.view!=='home'||LM.detail||!$('theater').classList.contains('hidden'))return;LM.heroI=(LM.heroI+1)%LM.heroList.length;renderHero();},6000);}
// ---- 絞り込みの一覧（棚一覧に戻る）----
async function showResults(title,q,opt={}){
  LM.view='res';LM.res={title,q,items:[],next:null,total:null,loading:!!q,error:'',local:opt.local||null,wish:!!opt.wish};
  if(opt.local){LM.res.items=opt.local;LM.res.loading=false;}
  setGPanel(false);hideSug();lmRender();$('lmBody').scrollTop=0;
  if(!q)return;
  const r=LM.res;
  try{const out=await lmFetch(q);if(LM.res!==r)return;r.items=out.items;r.next=out.next;r.total=out.total;}
  catch(err){if(LM.res!==r)return;r.error=err.message||'取得できませんでした';}
  r.loading=false;if(LM.open&&LM.res===r)renderResults();
}
async function moreResults(){
  const r=LM.res;if(!r||!r.q||r.next==null||r.loading)return;
  r.loading=true;renderResults();
  try{const out=await lmFetch({...r.q,offset:r.next});if(LM.res!==r)return;const have=new Set(r.items.map(i=>i.key));r.items=r.items.concat(out.items.filter(i=>!have.has(i.key)));r.next=out.next;}
  catch(err){r.error=err.message||'取得できませんでした';}
  r.loading=false;if(LM.res===r)renderResults();
}
function renderResults(){
  heroStop();
  const r=LM.res;if(!r)return renderHome();
  const n=r.total!=null?`${r.total.toLocaleString()}本`:`${r.items.length}本`;
  $('lmBody').innerHTML=`<div class="lm-rhead"><button type="button" class="lm-back" data-tag="all">← 棚一覧に戻る</button><h2>${esc(r.title)}</h2><span class="lm-ssub">${r.loading&&!r.items.length?'読み込み中…':esc(n)}</span></div>`
    +(r.error?`<p class="lm-note">${esc(r.error)}</p>`:'')
    +(!r.loading&&!r.error&&!r.items.length?`<p class="lm-note">${r.wish?'気になるリストはまだ空です。作品の 🔖 で追加できます。':'該当する作品がありません。'}</p>`:'')
    +`<div class="lm-grid">${r.items.map(it=>cardHTML(it)).join('')}</div>`
    +(r.next!=null&&r.q?`<div class="lm-pager"><button type="button" class="lm-back" data-act="more" ${r.loading?'disabled':''}>${r.loading?'読み込み中…':'もっと見る'}</button></div>`:'');
}
function goArticle(kind,id,name,floor){
  if(!/^\d+$/.test(String(id||'')))return;
  const label={genre:'ジャンル',maker:'メーカー',series:'シリーズ',author:'作家・原画家',actress:'出演'}[kind]||'';
  const fl=floor!=null&&floor!==''?floor:(S.mode.floor||'videoa');
  showResults(`${label}：${name}`,{article:kind,article_id:id,floor:fl,sort:'rank',hits:40});
}
function showWish(){
  const d=wishData(), pool=new Map(lmPool().map(i=>[i.key,i]));
  const list=wishList().slice().reverse().map(k=>pool.get(k)||fromSnap(d[k])).filter(Boolean);
  if(!LM.open)return openListMode('wish');
  showResults('気になるリスト',null,{local:reg(list),wish:true});
}
function lmWishSync(){
  document.querySelectorAll('[data-wish]').forEach(b=>{const it=LM.items.get(b.dataset.wish);if(it)b.setAttribute('aria-pressed',String(isWished(it)));});
  const w=$('lmdWish');if(w&&LM.detail){const on=isWished(LM.detail);w.setAttribute('aria-pressed',String(on));w.textContent=on?'✓ リストに追加済み':'🔖 リストに追加';}
}
// ---- クリック（リスト表示）----
$('lm').addEventListener('click',e=>{
  const t=e.target.closest('button');if(!t||t.disabled)return;
  if(t.dataset.hero!=null){LM.heroI=+t.dataset.hero;renderHero();heroStart();return;}
  if(t.dataset.wish){const it=LM.items.get(t.dataset.wish);if(it)toggleWish(it);return;}
  if(t.dataset.art){goArticle(t.dataset.art,t.dataset.id,t.dataset.name,t.dataset.floor);return;}
  if(t.dataset.tag==='all'){LM.view='home';LM.res=null;setGPanel(false);lmRender();$('lmBody').scrollTop=0;return;}
  if(t.dataset.res){const pool=lmPool();
    if(t.dataset.res==='rank')showResults(curMode().rank?'人気ランキング':curMode().label,null,{local:rankedPool(pool)});
    else if(t.dataset.res==='rec')showResults('おすすめ',null,{local:recommendPool(pool)});
    else if(t.dataset.res==='new')showResults('新着作品',{sort:'date',floor:S.mode.floor,hits:40});
    return;}
  if(t.dataset.act==='more'){moreResults();return;}
  if(t.classList.contains('lm-arr')){const tr=t.closest('.lm-shelf').querySelector('.lm-track');tr.scrollBy({left:(+t.dataset.dir)*tr.clientWidth*0.85,behavior:LD_REDUCED?'auto':'smooth'});return;}
  if(t.dataset.k){const it=LM.items.get(t.dataset.k);if(it)openDetail(it);return;}
  if(t.dataset.floor!=null&&t.closest('#lmFloors')){lmSetFloor(t.dataset.floor);return;}
  if(t.dataset.sug!=null){pickSug(+t.dataset.sug);return;}
  if(t.dataset.kana!=null){LM.gKana=LM.gKana===t.dataset.kana?'':t.dataset.kana;renderKana();loadGenres();return;}
});
async function lmSetFloor(fl){
  if(S.source!=='api'||S.restocking||fl===S.mode.floor)return syncCorner();
  LM.view='home';LM.res=null;LM.heroI=0;
  await setCorner({floor:fl}); // 店内の棚も同じフロアに入れ替える（1回だけ取得）
  if(LM.open){lmRender();$('lmBody').scrollTop=0;}
}
// 画像が読めなかったときは、枠の中に頭文字を出す（画像の上に重ねるのではなく、画像の代わり）
for(const id of ['lm','lmd'])$(id).addEventListener('error',e=>{const im=e.target;if(im&&im.tagName==='IMG'){const s=document.createElement('span');s.className='lm-ph';s.setAttribute('aria-hidden','true');s.textContent='…';im.replaceWith(s);}},true);
// ---- 検索欄：入力するとジャンル・メーカー・シリーズ（アニメは作家も）の候補。選ぶとその条件の一覧 ----
$('lmq').addEventListener('input',()=>{clearTimeout(LM.sugT);LM.sugT=setTimeout(loadSug,250);});
$('lmq').addEventListener('focus',()=>{if($('lmq').value.trim())loadSug();});
$('lmq').addEventListener('keydown',e=>{
  e.stopPropagation();
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){if(!sugOpen())return;e.preventDefault();const n=LM.sugList.length;LM.sugSel=(LM.sugSel+(e.key==='ArrowDown'?1:-1)+n)%n;markSug();}
  else if(e.key==='Enter'){e.preventDefault();if(sugOpen()&&LM.sugSel>=0)pickSug(LM.sugSel);else{const q=$('lmq').value.trim();if(q){hideSug();showResults(`「${q}」の検索結果`,{keyword:q,floor:S.mode.floor,hits:40});}}}
});
async function loadSug(){
  const q=$('lmq').value.trim(),seq=++LM.sugSeq;
  if(!q){hideSug();return;}
  const fl=S.mode.floor||'videoa';
  const kinds=[['genres','genre','ジャンル'],['makers','maker','メーカー'],['series','series','シリーズ'],...(fl==='anime'?[['authors','author','作家']]:[])];
  const got=await Promise.all(kinds.map(([k])=>masters(k,{floor:fl,keyword:q,hits:5}).catch(()=>[])));
  if(seq!==LM.sugSeq||!LM.open)return;
  LM.sugList=[{kw:q},...kinds.flatMap(([,a,l],i)=>got[i].map(x=>({art:a,label:l,id:String(x.id),name:x.name})))];
  LM.sugSel=-1;
  $('lmSug').innerHTML=LM.sugList.map((s,i)=>s.kw!=null?`<button type="button" role="option" data-sug="${i}"><span class="k">作品名</span><span>「${esc(s.kw)}」で探す</span></button>`
    :`<button type="button" role="option" data-sug="${i}"><span class="k">${esc(s.label)}</span><span>${esc(s.name)}</span></button>`).join('');
  $('lmSug').classList.remove('hidden');$('lmq').setAttribute('aria-expanded','true');
}
function markSug(){[...$('lmSug').children].forEach((b,i)=>b.setAttribute('aria-selected',String(i===LM.sugSel)));}
function hideSug(){LM.sugSeq++;$('lmSug').classList.add('hidden');$('lmq').setAttribute('aria-expanded','false');}
function pickSug(i){
  const s=LM.sugList[i];if(!s)return;hideSug();$('lmq').blur();
  if(s.kw!=null)showResults(`「${s.kw}」の検索結果`,{keyword:s.kw,floor:S.mode.floor,hits:40});
  else{$('lmq').value=s.name;goArticle(s.art,s.id,s.name,S.mode.floor||'videoa');}
}
// ---- 全ジャンル一覧（キーワード・50音で絞り込み）----
const KANA='あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわ';
function setGPanel(open){
  LM.gpanel=!!open;$('lmGenres').classList.toggle('hidden',!open);$('lmAllG').setAttribute('aria-expanded',String(!!open));
  if(open){clearKeys();renderKana();loadGenres();}
}
$('lmAllG').onclick=()=>setGPanel(!LM.gpanel);
$('lmGx').onclick=()=>setGPanel(false);
$('lmGq').addEventListener('input',()=>{clearTimeout(LM.gTimer);LM.gTimer=setTimeout(loadGenres,250);});
$('lmGq').addEventListener('keydown',e=>e.stopPropagation());
function renderKana(){$('lmKana').innerHTML=[...KANA].map(k=>`<button type="button" data-kana="${k}" aria-pressed="${LM.gKana===k}">${k}</button>`).join('');}
async function loadGenres(){
  const seq=++LM.gSeq,fl=S.mode.floor||'videoa';
  $('lmGlist').innerHTML='<p class="lm-note">読み込み中…</p>';
  let list=[];
  try{list=await masters('genres',{floor:fl,keyword:$('lmGq').value.trim(),initial:LM.gKana,hits:100});}catch{list=null;}
  if(seq!==LM.gSeq)return;
  if(list&&!list.length&&API.MODE!=='proxy')list=null;
  if(!list){ // 使えないときは取得済みの作品のジャンルから
    const kw=$('lmGq').value.trim();list=genreGroups(lmPool(),1,200).filter(g=>!kw||g.name.includes(kw));
  }
  $('lmGlist').innerHTML=list.length?list.map(g=>`<button type="button" class="lm-tag" ${artAttr('genre',g,S.mode.floor||'videoa')}>${esc(g.name)}</button>`).join(''):'<p class="lm-note">該当するジャンルがありません。</p>';
}
$('lmGenres').addEventListener('click',e=>{const b=e.target.closest('[data-art]');if(b){e.stopPropagation();setGPanel(false);goArticle(b.dataset.art,b.dataset.id,b.dataset.name,b.dataset.floor);}});

/* ---- リスト用の作品詳細（全画面） ---- */
function openDetail(it){
  if(!it)return;
  closeTheater();closeZoom();hideSug();setGPanel(false);
  LM.detail=it;const seq=++LM.detailSeq;
  $('lmdIn').innerHTML=detailHTML(it);
  $('lmd').classList.remove('hidden');$('lmd').querySelector('.lmd-scroll').scrollTop=0;
  syncPause();
  loadActors(it,seq);loadSeries(it,seq);loadSimilar(it,seq);
  setTimeout(()=>{if(LM.detail===it)$('lmdX').focus({preventScroll:true});},0);
}
function closeDetail(quiet){
  if(!LM.detail)return;
  closeTheater();closeZoom();
  LM.detail=null;LM.detailSeq++;$('lmd').classList.add('hidden');$('lmdIn').innerHTML='';
  if(!quiet)syncPause();
}
$('lmdX').onclick=()=>closeDetail();
function detailHTML(it){
  reg([it]);
  const vis=(it.sampleL||[])[0]||it.poster||it.posterSmall, fl=it.floor||S.mode.floor||'videoa';
  const gs=(it.genreObjs||[]).slice(0,4);
  const meta=[it.dateDisplay&&`<span>${esc(it.dateDisplay)}</span>`,it.min&&`<span>${it.min}分</span>`,
    gs.length&&`<span>${gs.map(g=>g.id?`<button type="button" class="lk" ${artAttr('genre',g,fl)}>${esc(g.name)}</button>`:esc(g.name)).join('、')}</span>`].filter(Boolean).join('<span class="dot" aria-hidden="true"> ・ </span>');
  const wish=isWished(it);
  const link=it.link?`<a class="lmd-go" id="lmdGo" href="${esc(it.link)}" target="_blank" rel="noopener noreferrer sponsored">FANZAで作品を見る ↗</a>`:`<span class="lmd-go off" aria-disabled="true">FANZAで作品を見る ↗</span>`;
  const links=(arr,kind)=>(arr||[]).map(o=>o.id?`<button type="button" class="lk" ${artAttr(kind,o,fl)}>${esc(o.name)}</button>`:esc(o.name)).join('、');
  const castObjs=it.castObjs||[], authors=it.authorObjs||[], maker=(it.makerObjs||[])[0], series=(it.seriesObjs||[])[0];
  const row1=[['監督',esc((it.directors||[]).join('、'))],['出演',links(castObjs.slice(0,8),'actress')],['作者・原画',links(authors,'author')]].filter(([,v])=>v);
  const row2=[['収録時間',it.min?`${it.min}分`:''],['品番',esc(it.contentId||it.pid)],['メーカー',maker?links([maker],'maker'):''],['シリーズ',series?links([series],'series'):'']].filter(([,v])=>v);
  const kv=([k,v])=>`<div class="lmd-kv"><dt>${esc(k)}</dt><dd>${v}</dd></div>`;
  const samples=(it.sampleL||[]);
  const castSec=castObjs.length?`<section class="lmd-sec" id="lmdCastSec"><h3 class="lmd-h">キャスト</h3><div class="lmd-cast">${castObjs.slice(0,12).map(o=>`<button type="button" class="lmd-actor" ${o.id?artAttr('actress',o,fl):'disabled'}><span class="lmd-face" data-aid="${esc(o.id)}"><span class="lmd-ini" aria-hidden="true">${esc([...o.name][0]||'？')}</span></span><b>${esc(o.name)}</b></button>`).join('')}</div></section>`
    :authors.length?`<section class="lmd-sec" id="lmdCastSec"><h3 class="lmd-h">作者・原画家</h3><div class="lmd-cast">${authors.slice(0,12).map(o=>`<button type="button" class="lmd-actor" ${o.id?artAttr('author',o,fl):'disabled'}><span class="lmd-face"><span class="lmd-ini" aria-hidden="true">${esc([...o.name][0]||'？')}</span></span><b>${esc(o.name)}</b></button>`).join('')}</div></section>`:'';
  return `<div class="lmd-hero"><div class="lmd-txt"><h2 class="lmd-title">${esc(it.title)}</h2><p class="lmd-meta">${meta}</p>`
    +`<div class="lmd-acts">${link}${it.movie?`<button type="button" class="lmd-btn" data-act="movie">▷ サンプル動画</button>`:''}`
    +`<button type="button" class="lmd-btn" id="lmdWish" data-act="wish" aria-pressed="${wish}">${wish?'✓ リストに追加済み':'🔖 リストに追加'}</button>`
    +`<button type="button" class="lmd-btn" data-act="shelf">🏪 棚で見る</button></div>`
    +`${it.price?`<p class="lmd-note">価格（取得時点）：${esc(it.price)}</p>`:''}</div>`
    +`<div class="lmd-vis">${vis?imgHTML(vis):phHTML(it)}</div></div>`
    +(samples.length?`<section class="lmd-sec" id="lmdSamples"><h3 class="lmd-h">サンプル画像</h3><div class="lmd-samples">${samples.map((u,i)=>`<button type="button" class="lmd-sample" data-zoom="${i}" aria-label="サンプル画像 ${i+1} を拡大">${imgHTML(u)}</button>`).join('')}</div></section>`:'')
    +`<section class="lmd-sec"><dl class="lmd-spec"><div class="lmd-srow">${row1.map(kv).join('')}</div><div class="lmd-srow">${row2.map(kv).join('')}</div></dl></section>`
    +castSec
    +(series&&series.id?`<section class="lmd-sec hidden" id="lmdSeries"><h3 class="lmd-h">同じシリーズの作品</h3><div class="lm-track" id="lmdSeriesT"></div></section>`:'')
    +`<section class="lmd-sec hidden" id="lmdSim"><h3 class="lmd-h">似た作品</h3><div class="lm-track" id="lmdSimT"></div></section>`
    +`<p class="lmd-credit">作品データ・画像：FANZA Webサービス</p>`;
}
$('lmd').addEventListener('click',e=>{
  const t=e.target.closest('button');const it=LM.detail;if(!t||!it||t.disabled)return;
  if(t.dataset.act==='movie'){openTheater(it);return;}
  if(t.dataset.act==='wish'){toggleWish(it);return;}
  if(t.dataset.act==='shelf'){showOnShelf(it);return;}
  if(t.dataset.zoom!=null){const u=(it.sampleL||[])[+t.dataset.zoom];if(u)openZoom(u,`${it.title}（サンプル画像 ${+t.dataset.zoom+1}/${it.sampleL.length}）`);return;}
  if(t.dataset.art){const {art,id,name,floor}=t.dataset;closeDetail();goArticle(art,id,name,floor);return;}
  if(t.dataset.k){const x=LM.items.get(t.dataset.k);if(x&&x!==it)openDetail(x);return;}
});
// 出演者の顔写真（公式画像・無加工。写真がなければ頭文字のまま）
async function loadActors(it,seq){
  const ids=(it.castObjs||[]).map(o=>o.id).filter(Boolean).slice(0,12);if(!ids.length||API.MODE==='mock')return;
  const need=ids.filter(i=>!LM.actors.has(i));
  if(need.length&&!proxyUnavailableHere(API.PROXY_ENDPOINT||'')){
    try{const u=apiBase('/api/actresses');u.searchParams.set('ids',need.join(','));const j=await getJSON(u.href,12000);
      for(const a of (j&&j.actresses)||[])if(a&&a.id&&(a.image_url===null||httpsUrl(a.image_url)))LM.actors.set(String(a.id),a.image_url?httpsUrl(a.image_url):null);}catch{}
  }
  if(seq!==LM.detailSeq)return;
  document.querySelectorAll('#lmd .lmd-face[data-aid]').forEach(f=>{const url=LM.actors.get(f.dataset.aid);if(url&&!f.querySelector('img'))f.innerHTML=imgHTML(url);});
}
async function loadSeries(it,seq){
  const s=(it.seriesObjs||[])[0];if(!s||!s.id)return;
  let list=[];try{list=(await lmFetch({article:'series',article_id:s.id,floor:it.floor||S.mode.floor||'videoa',sort:'date',hits:24})).items;}catch{return;}
  if(seq!==LM.detailSeq)return;
  list=list.filter(x=>x.key!==it.key);if(!list.length)return;
  $('lmdSeriesT').innerHTML=list.slice(0,20).map(x=>cardHTML(x)).join('');$('lmdSeries').classList.remove('hidden');
}
// 似た作品：取得済みの作品から（同じ出演者・同じジャンル）。3本に満たないときだけ、ジャンルで1回取得
function similarFrom(it,pool){
  const cast=new Set((it.castObjs||[]).map(o=>o.id||o.name)),gen=new Set((it.genreObjs||[]).filter(g=>!GENERIC_GENRE.test(g.name)).map(g=>g.id||g.name)),seen=new Set([it.key]),out=[];
  for(const x of pool){if(!x||seen.has(x.key)||x.src!=='api')continue;seen.add(x.key);
    const s=(x.castObjs||[]).filter(o=>cast.has(o.id||o.name)).length*3+(x.genreObjs||[]).filter(g=>gen.has(g.id||g.name)).length;if(s>0)out.push({x,s});}
  return out.sort((a,b)=>b.s-a.s||hashStr(a.x.key+it.key)-hashStr(b.x.key+it.key)).map(o=>o.x);
}
async function loadSimilar(it,seq){
  let list=similarFrom(it,[...lmPool(),...LM.items.values()]).slice(0,12);
  const g=(it.genreObjs||[]).find(x=>x.id&&!GENERIC_GENRE.test(x.name))||(it.genreObjs||[]).find(x=>x.id);
  if(list.length<3&&g){
    try{const got=(await lmFetch({article:'genre',article_id:g.id,floor:it.floor||S.mode.floor||'videoa',sort:'rank',hits:12})).items;
      const have=new Set(list.map(x=>x.key));list=list.concat(got.filter(x=>x.key!==it.key&&!have.has(x.key))).slice(0,12);}catch{}
  }
  if(seq!==LM.detailSeq||!list.length)return;
  $('lmdSimT').innerHTML=list.map(x=>cardHTML(x)).join('');$('lmdSim').classList.remove('hidden');
}
// ---- シアター（サンプル動画）・拡大（サンプル画像）。開いている間は、後ろの公式画像を隠してからぼかす ----
function syncOvMedia(){document.documentElement.classList.toggle('ovmedia',!$('theater').classList.contains('hidden')||!$('zoom').classList.contains('hidden'));}
function openTheater(it){
  if(!it||!it.movie)return;
  closeZoom();destroyPlayers('#thFrame iframe');
  $('thTitle').textContent=it.title;$('thFrame').appendChild(playerIframe(it));
  $('theater').classList.remove('hidden');syncOvMedia();$('thX').focus({preventScroll:true});
}
function closeTheater(){destroyPlayers('#thFrame iframe');$('theater').classList.add('hidden');syncOvMedia();}
function openZoom(url,title){
  closeTheater();$('zmImg').src=url;$('zmTitle').textContent=title||'';
  $('zoom').classList.remove('hidden');syncOvMedia();$('zmX').focus({preventScroll:true});
}
function closeZoom(){$('zoom').classList.add('hidden');$('zmImg').removeAttribute('src');syncOvMedia();}
$('thX').onclick=closeTheater;$('zmX').onclick=closeZoom;
$('theater').addEventListener('click',e=>{if(e.target===$('theater')||e.target.classList.contains('th-col'))closeTheater();});
$('zoom').addEventListener('click',e=>{if(e.target===$('zoom')||e.target.classList.contains('th-col')||e.target.classList.contains('zm-frame'))closeZoom();});
// ---- 棚で見る：リストと詳細を閉じて店内に戻り、その作品のケースの正面へ（3Dの詳細は開かない）----
async function showOnShelf(it){
  const key=it.key;
  closeListMode();
  if(S.source!=='api'){showHint('作品データが届くと、棚で見られます',3000);return;}
  let item=S.items.find(x=>x.key===key&&(x.meshes||[]).some(m=>!m.userData.onTable));
  if(!item){ // 棚に並んでいない → 在庫の先頭に入れて、優先して棚に並べる
    const base=S.catalog.find(x=>x.key===key)||it;
    for(const x of S.catalog)delete x._pin;
    base._pin=1;base.rankNo=S.catalog.includes(base)?base.rankNo:null;prepare([base]);
    S.catalog=[base,...S.catalog.filter(x=>x!==base&&x.key!==key)];S.apiCount=S.catalog.length;
    S.fillToken++;S.filling=false;
    await rebuildStore(organize(S.catalog));updateBadge();
    item=S.items.find(x=>x.key===key);
  }
  if(item)focusCase(item);
}
function focusCase(item){
  const refs=(item.meshes||[]).filter(m=>!m.userData.onTable);
  const m=refs.find(r=>r.kind==='face')||refs[0];if(!m)return;
  const dir=m.rotation.y?new THREE.Vector3(-1,0,0):new THREE.Vector3(0,0,1);
  const {p,n}=worldOf(m,dir);
  const D=0.95,from=D+0.3;
  if(crouch.on)setCrouch(false);
  P.x=p.x+n.x*from;P.z=p.z+n.z*from;P.yaw=Math.atan2(n.x,n.z);P.pitch=Math.atan2(p.y-STAND_Y,from);
  guide={pts:[[p.x+n.x*D,p.z+n.z*D]],i:0,look:p.clone(),back:true}; // ケースの正面ベクトルに沿って近づき、止まる
  markerBase.copy(p).add(new THREE.Vector3(0,CH/2+0.15,0)).addScaledVector(n,0.05);marker.visible=true;markerUntil=performance.now()+8000;
  mainDirty=true;
  showHint(`「${item.title}」の棚です。ケースをクリックすると手に取れます`,4000);
}

/* =====================================================================
   11. BOOT
   ===================================================================== */
const AGE_OK=(()=>{try{return sessionStorage.getItem('age_verified')==='true';}catch{return false;}})();
(async function boot(){
  if(!AGE_OK)return; // 年齢確認が済んでいない（head内のスクリプトがトップへ移動させる）
  await loadFonts(['営業時間10:00〜翌2:00年中無休深夜0時以降の返却は入口の返却BOXへどうぞレンタル料金のご案内新作準新作旧作1泊2日7泊8日¥390¥290¥110料金は架空のものです会員証をご提示ください深夜割23時以降の旧作半額会員証新規発行入会金・年会費無料レジで3分貸出・返却おすすめ相談レンタル・返却・ご相談はこちらいらっしゃいませ会員証をスキャンしてください……ヨル夜更かしビデオ今月で返却店長おすすめ',...Object.values(AISLE).map(a=>a.n)]);
  buildStaticSigns();buildPlates();buildCounter(); // 棚の本体は rebuildStore で作る
  S.catalog=[];S.source='api';
  await rebuildStore(organize([]));
  rafId=requestAnimationFrame(frame);
  S.loadPromise=loadStock();
  ldPrecompile(); // ジャケットに貼り替えるときに止まらないよう、使う素材を先に準備
  startLoader();  // 年齢確認を通ってこのページに来たら、すぐ開店前の画面（1位のケース）から始める
})();
