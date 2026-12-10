import { chromium } from 'playwright';
const base='http://127.0.0.1:3104';
const code=process.argv[2];
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
const ctx=await b.newContext({viewport:{width:1440,height:900},locale:'ar-EG'});
const p=await ctx.newPage();
await p.goto(`${base}/login`,{waitUntil:'domcontentloaded'});
await p.fill('input[name=code]', code).catch(()=>{});
await p.click('button[type=submit]').catch(()=>{});
await p.waitForTimeout(6000);
const collect = async (label)=>{
  const r = await p.evaluate(()=>{
    const txt=document.body.innerText||'';
    const words=[...new Set((txt.match(/[A-Za-z][A-Za-z0-9_.\-]*/g)||[]))];
    const attrs=[];
    for(const a of ['aria-label','title','placeholder'])for(const el of document.querySelectorAll('['+a+']')){const v=el.getAttribute(a)||'';if(/[A-Za-z]/.test(v))attrs.push(a+'='+v.slice(0,40));}
    return {path:location.pathname,words,attrs:[...new Set(attrs)]};
  });
  console.log(JSON.stringify({label,...r}));
};
await collect('office');
for (const btn of ['فتح لوحة المقر','فتح السوق','فتح التحليلات','لوحة المهام','إضافة']) {
  try {
    const el = await p.getByRole('button',{name:btn}).first();
    await el.click({timeout:3000});
    await p.waitForTimeout(2500);
    await collect('panel:'+btn);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(800);
  } catch(e){ console.log(JSON.stringify({label:'panel:'+btn,error:String(e.message).slice(0,60)})); }
}
await b.close();
