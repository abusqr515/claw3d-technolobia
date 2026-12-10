import WebSocket from 'ws';
const t=setTimeout(()=>{console.log('TIMEOUT 12s');process.exit(0)},12000);
const ws=new WebSocket('wss://technolobia-demo-gateway.onrender.com', {handshakeTimeout:10000});
ws.on('open',()=>{console.log('OPEN');ws.send(JSON.stringify({type:'connect',id:'t1',client:{id:'probe'}}));});
ws.on('message',m=>{console.log('MSG',String(m).slice(0,160));clearTimeout(t);ws.close();setTimeout(()=>process.exit(0),300);});
ws.on('error',e=>{console.log('ERR',e.message);clearTimeout(t);process.exit(0)});
ws.on('close',(c,r)=>{console.log('CLOSE',c,String(r).slice(0,80));});
