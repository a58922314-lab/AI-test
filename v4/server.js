"use strict";
// Local-only bridge: no provider logins, no cloud model calls, no third-party packages.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomBytes}=require('node:crypto');
const {spawn}=require('node:child_process');
const ROOT=path.resolve(__dirname,'..'),PORT=18796,HOST='127.0.0.1';
const ASSETS=new Map([['/','index.html'],['/index.html','index.html'],['/styles.css','styles.css'],['/app.js','app.js'],['/v4/','v4/index.html'],['/v4/index.html','v4/index.html'],['/v4/auto.css','v4/auto.css'],['/v4/auto.js','v4/auto.js']]);
const TYPES={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'};
function json(res,status,value){if(res.destroyed||res.writableEnded)return;res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value))}
const isLocalModel=m=>m&&typeof m.name==='string'&&m.name.length<=180&&Number(m.size)>0&&!/(?:^|[:/_-])cloud(?:$|[:/_-])/i.test(m.name)&&!m.remote_model&&!m.remote_host;
async function body(req){let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>65536)throw Error('Request body too large');chunks.push(c)}return JSON.parse(Buffer.concat(chunks).toString('utf8'))}
function createServer({ollamaBase='http://127.0.0.1:11434'}={}){
 const token=randomBytes(32).toString('hex');let busy=false;
 async function tags(){const r=await fetch(ollamaBase+'/api/tags',{signal:AbortSignal.timeout(4000),redirect:'error'});if(!r.ok)throw Error('Ollama HTTP '+r.status);const data=await r.json();if(!Array.isArray(data.models))throw Error('Invalid Ollama model list');return data.models.filter(isLocalModel).map(m=>({name:m.name,size:m.size,parameter_size:m.details?.parameter_size||''}))}
 const server=http.createServer(async(req,res)=>{
  const port=server.address()?.port,allowedHosts=new Set([`127.0.0.1:${port}`,`localhost:${port}`]);
  if(!allowedHosts.has(req.headers.host||'')){json(res,403,{error:'Local host only'});return}
  const url=new URL(req.url,'http://127.0.0.1');
  if(req.method==='GET'&&ASSETS.has(url.pathname)){
   const file=path.join(ROOT,ASSETS.get(url.pathname));try{const data=await fs.promises.readFile(file);res.writeHead(200,{'Content-Type':TYPES[path.extname(file)],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});res.end(data)}catch{json(res,404,{error:'Asset not found'})}return;
  }
  if(req.method==='GET'&&url.pathname==='/api/status'){
   const hardware={cpu:os.cpus()[0]?.model||'Unknown',threads:os.cpus().length,totalRAM:os.totalmem(),freeRAM:os.freemem()};
   try{json(res,200,{engine:'aicc-v4',token,available:true,busy,models:await tags(),hardware})}catch(e){json(res,200,{engine:'aicc-v4',token,available:false,busy,models:[],hardware,error:'Ollama is not running or reachable on port 11434.'})}return;
  }
  if(req.method==='POST'&&url.pathname==='/api/generate'){
   if(req.headers.origin!==`http://${req.headers.host}`||req.headers['x-aicc-token']!==token||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')){json(res,403,{error:'Local session authorization failed'});return}
   if(busy){json(res,409,{error:'已有推論進行中，請稍後再試。'});return}busy=true;
   const abort=new AbortController();const timeout=setTimeout(()=>abort.abort(),12*60*1000);let disconnected=false;
   res.on('close',()=>{if(!res.writableEnded){disconnected=true;abort.abort()}});
   try{
    const b=await body(req);if(!b||typeof b.model!=='string'||typeof b.prompt!=='string'||!b.prompt.trim()||b.prompt.length>16000||!['plan','research','review','final'].includes(b.stage)){json(res,400,{error:'模型、指令或階段格式不正確。'});return}
    const installed=await tags();if(!installed.some(m=>m.name===b.model)){json(res,400,{error:'只允許清單中的已安裝本機模型；不允許雲端模型。'});return}
    const r=await fetch(ollamaBase+'/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},signal:abort.signal,redirect:'error',body:JSON.stringify({model:b.model,prompt:b.prompt,stream:false,keep_alive:'2m',options:{num_ctx:4096,num_predict:b.stage==='final'?850:500,temperature:0.4}})});
    if(!r.ok){const detail=(await r.text()).slice(0,400);json(res,502,{error:'Ollama HTTP '+r.status+': '+detail});return}
    const data=await r.json();if(typeof data.response!=='string'||!data.response.trim()||data.done!==true){json(res,502,{error:'本機模型未回傳完整文字結果。'});return}
    json(res,200,{model:b.model,text:data.response.slice(0,40000),truncated:data.done_reason==='length',seconds:Math.round(Number(data.total_duration||0)/1e8)/10});
   }catch(e){if(!disconnected)json(res,502,{error:abort.signal.aborted?'推論已停止或逾時。':'本機推論失敗：'+String(e.message||e).slice(0,250)})}finally{clearTimeout(timeout);busy=false}return;
  }
  json(res,404,{error:'Not found'});
 });return server;
}
if(require.main===module){const server=createServer();server.on('error',e=>{console.error('Cannot start local engine: '+e.message);process.exitCode=1});server.listen(PORT,HOST,()=>{console.log('AI Command Center V4.0: http://'+HOST+':'+PORT+'/v4/');console.log('Press Ctrl+C to stop. Local-only; no credentials or cloud requests.');if(process.argv.includes('--open')&&process.platform==='win32'){const child=spawn('cmd.exe',['/d','/c','start','','http://127.0.0.1:18796/v4/'],{windowsHide:true,stdio:'ignore',detached:true});child.on('error',()=>{});child.unref()}})}
module.exports={createServer,isLocalModel};
