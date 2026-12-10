import { chromium } from 'playwright';
const url = process.argv[2];
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const [w,h] of [[1440,900],[390,844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, locale: 'ar-EG' });
  const p = await ctx.newPage();
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await p.waitForTimeout(6000);
  const info = await p.evaluate(() => {
    const out = { title: document.title, dir: document.documentElement.dir };
    const txt = document.body.innerText;
    const latin = [...new Set((txt.match(/[A-Za-z][A-Za-z0-9_.-]*/g)||[]))];
    out.latinCount = latin.length; out.latin = latin.slice(0,12);
    out.header = (document.querySelector('header')?.innerText || '').replace(/\n/g,' | ').slice(0,160);
    const hdr = document.querySelector('header')?.getBoundingClientRect();
    out.headerRect = hdr ? {top:Math.round(hdr.top),bottom:Math.round(hdr.bottom),h:Math.round(hdr.height)} : null;
    const els = [...document.querySelectorAll('div,section,aside')].filter(e=>{const r=e.getBoundingClientRect(); return r.height>120 && r.width>200 && getComputedStyle(e).position!=='static';});
    out.overlays = els.slice(0,6).map(e=>{const r=e.getBoundingClientRect();return {z:getComputedStyle(e).zIndex,top:Math.round(r.top),bottom:Math.round(r.bottom),h:Math.round(r.height),w:Math.round(r.width),txt:(e.innerText||'').replace(/\n/g,' | ').slice(0,50)};});
    out.docScroll = {sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight};
    return out;
  });
  await p.screenshot({ path: `/downloads/check390-${w}.png` });
  console.log(JSON.stringify({size:`${w}x${h}`, ...info}));
  await ctx.close();
}
await b.close();
