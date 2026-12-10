import { chromium } from 'playwright';
const url = process.argv[2]; const code = process.argv[3];
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const [w,h] of [[1440,900],[390,844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, locale: 'ar-EG' });
  const p = await ctx.newPage();
  await p.goto(`${url}access?token=${code}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await p.waitForTimeout(1500);
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await p.waitForTimeout(7000);
  const info = await p.evaluate(() => {
    const latin = [...new Set((document.body.innerText.match(/[A-Za-z][A-Za-z0-9_.-]*/g)||[]))];
    const hdr = document.querySelector('header')?.getBoundingClientRect();
    const els = [...document.querySelectorAll('div,section,aside')].filter(e=>{const r=e.getBoundingClientRect(); const s=getComputedStyle(e); return r.height>100 && r.width>150 && s.position!=='static' && s.display!=='none' && s.visibility!=='hidden';});
    return { title: document.title, dir: document.documentElement.dir,
      headerText: (document.querySelector('header')?.innerText||'').replace(/\n/g,' | ').slice(0,200),
      headerRect: hdr?{top:Math.round(hdr.top),bottom:Math.round(hdr.bottom)}:null,
      latinCount: latin.length, latin: latin.slice(0,10),
      overlays: els.slice(0,5).map(e=>{const r=e.getBoundingClientRect();return {z:getComputedStyle(e).zIndex,top:Math.round(r.top),bottom:Math.round(r.bottom),h:Math.round(r.height),w:Math.round(r.width),txt:(e.innerText||'').replace(/\n/g,' | ').slice(0,45)};}) };
  });
  await p.screenshot({ path: `/downloads/local-390fix-${w}.png` });
  console.log(JSON.stringify({size:`${w}x${h}`, ...info}));
  await ctx.close();
}
await b.close();
