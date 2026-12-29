// Isolated frozen viewer, read-only proxy to immutable real publications.
// Does not rebuild or modify the user's running viewer, database or volumes.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import {readFile,writeFile,readdir,mkdir,rm} from 'node:fs/promises';
import {resolve,join,dirname,sep,extname} from 'node:path';
import {createHash} from 'node:crypto';
import {restrictRuntimeNetwork} from './viewer-network.mjs';
import {selectViewerOption} from './viewer-select-option.mjs';

export async function runContourBrowser(entry,scope,scenario){
    const started=performance.now();
    const directory=resolve(process.argv[2]),browser=process.argv[3]??'chrome';
    assert.ok(['chrome','edge'].includes(browser));
    let browserStarted,checksStarted;
    assert.ok(directory.startsWith(resolve('data/reports/contours74')+sep));
    const gateway=process.env.HMC_WIND_GATEWAY??'http://127.0.0.1:8140';
    assert.match(gateway,/^http:\/\/127\.0\.0\.1:\d+$/);
    const executable=browser==='edge'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'C:/Program Files/Google/Chrome/Application/chrome.exe';
    await mkdir(directory,{recursive:false});
    const report={scope,
        browser,gateway,starting_commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),checks:[],inputs:{},errors:[],screenshots:[],states:[],requests:[],cleanup:{}};
    const sha=b=>createHash('sha256').update(b).digest('hex');
    const freeze=async(source,target,bytes)=>{
        bytes??=await readFile(source);
        report.inputs[source]=sha(bytes);
        await mkdir(dirname(target),{recursive:true});
        await writeFile(target,bytes);
    };
    const build=join(directory,'site/build');
    const profile=join(directory,'profile'),pause=ms=>new Promise(r=>setTimeout(r,ms));
    let child,socket,call,server;
    try{
        for(const input of await readdir('viewer',{withFileTypes:true})){
            if(input.isFile()&&/\.(?:ts|js|json|css|html|mjs)$/.test(input.name))
                await freeze('viewer/'+input.name,join(directory,'inputs/viewer',input.name));
        }
        for(const path of [entry,'tools/contour-browser-runner.mjs','tools/viewer-fields.mjs','tools/viewer-network.mjs','tools/viewer-select-option.mjs','tools/check-contour-reference.py','tools/check-contour-reference.mjs'])
            await freeze(path,join(directory,'inputs',path));
        await freeze('tests/fixtures/wind/rotated-reference.json',join(directory,'inputs/tests/fixtures/wind/rotated-reference.json'));
        const result=execFileSync(process.execPath,['viewer/node_modules/typescript/bin/tsc','-p',join(directory,'inputs/viewer/tsconfig.json'),'--outDir',build],{encoding:'utf8',windowsHide:true});
        await writeFile(join(directory,'compile.log'),result);
        const catalogueBytes=Buffer.from(await(await fetch(gateway+'/api/v1/catalogue?view=compact')).arrayBuffer());
        const catalogue=JSON.parse(catalogueBytes);await writeFile(join(directory,'catalogue.json'),catalogueBytes);
        const targetModel=catalogue.templates.find(t=>t.field_short_name==='sp')?.model;assert.ok(targetModel,'Actual publication includes pressure');
        const served=new Map(),apiCache=new Map(),apiPending=new Map();let nextRead=0,upstream=Promise.resolve();
        report.test_cache={scope:'Immutable successful GET responses, per attempt; no production cache or policy changes',minimum_upstream_interval_ms:150,maximum_upstream_concurrency:1};
        server=createServer(async(req,res)=>{try{
            if(req.method!=='GET'){res.writeHead(405);res.end();return;}
            const url=new URL(req.url,'http://127.0.0.1');
            if(url.pathname==='/api/v1/catalogue'){res.setHeader('Content-Type','application/json');res.end(catalogueBytes);return;}
            if(/^\/(?:api\/v1|ogc)\//.test(url.pathname)){
                let value=apiCache.get(req.url),cacheHit=Boolean(value);
                if(!value){
                    let pending=apiPending.get(req.url);
                    if(pending)cacheHit=true;
                    else{
                        pending=upstream.then(async()=>{
                            const delay=Math.max(0,nextRead-performance.now());if(delay)await pause(delay);nextRead=performance.now()+150;
                            const response=await fetch(gateway+req.url,{signal:AbortSignal.timeout(20000)}),bytes=Buffer.from(await response.arrayBuffer());
                            const item={status:response.status,type:response.headers.get('Content-Type')??'application/octet-stream',bytes};
                            if(response.status===200)apiCache.set(req.url,item);return item;
                        });
                        upstream=pending.then(()=>{},()=>{});apiPending.set(req.url,pending);
                    }
                    try{value=await pending;}finally{apiPending.delete(req.url);}
                }
                report.requests.push({path:req.url,status:value.status,bytes:value.bytes.length,sha256:sha(value.bytes),cache_hit:cacheHit,...(value.status!==200?{error:value.bytes.toString('utf8').slice(0,512)}:{})});
                res.writeHead(value.status,{'Content-Type':value.type});res.end(value.bytes);return;
            }
            let path=url.pathname==='/wind-reference.json'?join(directory,'inputs/tests/fixtures/wind/rotated-reference.json'):
                url.pathname==='/'?join(directory,'inputs/viewer/index.html'):url.pathname==='/style.css'?join(directory,'inputs/viewer/style.css'):
                /^\/[a-z-]+\.mjs$/.test(url.pathname)?join(directory,'inputs/viewer',url.pathname.slice(1)):
                url.pathname==='/land.js'?resolve('docs/prototypes/assets/land.js'):url.pathname.startsWith('/build/')?resolve(build,'.'+url.pathname.slice(6)):
                url.pathname.startsWith('/vendor/')?resolve('data/viewer','.'+url.pathname):undefined;
            if(!path||![directory+sep,resolve('data/viewer')+sep,resolve('docs/prototypes/assets')+sep].some(root=>path.startsWith(root))){res.writeHead(404);res.end();return;}
            let bytes=served.get(path);
            if(!bytes){bytes=await readFile(path);served.set(path,bytes);if(!path.startsWith(directory+sep))await freeze(path,join(directory,'served-inputs',path.slice(resolve('.').length+1)),bytes);}
            res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.png':'image/png','.json':'application/json'})[extname(path)]??'application/octet-stream');res.end(bytes);
        }catch(error){res.writeHead(502);res.end('Ошибка тестового прокси');report.errors.push(String(error));}});
        await new Promise((resolve,reject)=>{
            server.once('error',reject);
            server.listen(0,'127.0.0.1',resolve);
        });
        const origin='http://127.0.0.1:'+server.address().port;
        report.test_origin=origin;
        browserStarted=performance.now();
        child=spawn(executable,['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
        let launchError;
        child.once('error',error=>{launchError=error;});
        let port;
        for(let i=0;i<100;i++){
            if(launchError)throw launchError;
            if(child.exitCode!==null)throw Error('Browser exited before CDP startup: '+child.exitCode);
            try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];if(port)break;}catch{}
            await pause(100);
        }
        assert.ok(port,'CDP started');
        const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
        await new Promise((res,rej)=>{socket.onopen=res;socket.onerror=rej;});let id=0;const pending=new Map();
        socket.onclose=()=>{
            for(const {timer,reject} of pending.values()){
                clearTimeout(timer);
                reject(Error('CDP connection closed'));
            }
            pending.clear();
        };
        let network;
        socket.onmessage=e=>{const m=JSON.parse(e.data);network?.event(m);if(pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')report.errors.push(m.params.exceptionDetails);};
        call=(method,params={})=>new Promise((res,rej)=>{assert.equal(socket.readyState,WebSocket.OPEN,'CDP connection is open');const n=++id;socket.send(JSON.stringify({id:n,method,params}));const timer=setTimeout(()=>{pending.delete(n);rej(Error('CDP timeout '+method));},20000);pending.set(n,{resolve:res,reject:rej,timer});});
        const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
        const wait=async(expression,name)=>{console.log(JSON.stringify({phase:name}));for(let i=0;i<450;i++){if(await evaluate(expression))return;await pause(100);}throw Error('Timeout: '+name);};
        const check=async(name,expression)=>{assert.equal(await evaluate(expression),true,name);report.checks.push(name);};
        const click=async selector=>{const b=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...b});await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...b});};
        const select=(selector,value)=>selectViewerOption(evaluate,selector,value);
        const snapshot=()=>evaluate('captureWeatherEvidence()');
        const capture=async name=>{const r=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(directory,name+'.png'),Buffer.from(r.data,'base64'));report.screenshots.push(name+'.png');
            const state=await snapshot(),metrics=await call('Performance.getMetrics');
            report.states.push({name,...state,performance:Object.fromEntries(metrics.metrics.filter(m=>['JSHeapUsedSize','JSHeapTotalSize','TaskDuration'].includes(m.name)).map(m=>[m.name,m.value])),
                ui:await evaluate("({legend:document.getElementById('legendPanel').innerText,points:[...document.querySelectorAll('.pointValue,.realPointChart output')].map(e=>e.textContent),probe:window.__contourProbe})")});};
        await call('Page.enable');await call('Runtime.enable');report.version=await call('Browser.getVersion');
        network=await restrictRuntimeNetwork(call,origin,report);await network.start();
        report.network.probes=await evaluate(`(async()=>{
            const page=await fetch('https://hmc-runtime-check.invalid/page').then(()=>false,()=>true);
            const worker=await new Promise((resolve,reject)=>{
                const url=URL.createObjectURL(new Blob([\`(async()=>{
                    const direct=await fetch('https://hmc-runtime-check.invalid/worker').then(()=>false,()=>true);
                    const url=URL.createObjectURL(new Blob(["fetch('https://hmc-runtime-check.invalid/nested-worker').then(()=>postMessage(false),()=>postMessage(true))"],{type:'text/javascript'}));
                    const nested=new Worker(url);nested.onmessage=e=>{nested.terminate();URL.revokeObjectURL(url);postMessage(direct&&e.data);};
                })()\`],{type:'text/javascript'}));
                const worker=new Worker(url);worker.onmessage=e=>{worker.terminate();URL.revokeObjectURL(url);resolve(e.data);};worker.onerror=reject;
            });return {page,worker};})()`);
        assert.deepEqual(report.network.probes,{page:true,worker:true});
        checksStarted=performance.now();
        await call('Performance.enable');
        await call('Page.addScriptToEvaluateOnNewDocument',{source:`{
            window.__contourProbe={gap:0,peak_managed_bytes:0,worker_frames:0};let last,sampled=0;
            function frame(t){if(last!==undefined)window.__contourProbe.gap=Math.max(window.__contourProbe.gap,t-last);last=t;
                if(t-sampled>100){sampled=t;const s=window.captureWeatherEvidence?.();if(s){window.__contourProbe.peak_managed_bytes=Math.max(window.__contourProbe.peak_managed_bytes,s.managed_bytes||0);if(s.contours.worker_active)window.__contourProbe.worker_frames++;}}
                requestAnimationFrame(frame);}requestAnimationFrame(frame);
            const Original=window.Worker;window.Worker=class extends Original{constructor(url,options){if(window.__contourFail&&/contour-(surface-)?worker/.test(String(url)))throw Error('Test worker allocation fault');super(url,options);}};
        }`});

        const settled=async(name)=>{
            await wait("(()=>{const s=captureWeatherEvidence(),c=s.contours,mode={mercator:'mercator',orthographic:'hmc:orthographic',laea:'EPSG:3576','laea-rf':'hmc:laea-rf'}[s.mode];return c.view?.mode===mode&&(c.state==='error'||['ready','empty'].includes(c.state)&&!c.worker_active&&c.curves!==undefined);})()",name);
            const s=await snapshot();assert.ok(['ready','empty'].includes(s.contours.state),JSON.stringify({state:s.contours.state,message:s.contours.message,selection:s.contours.selection}));
        };
        const chooseModel=async(model,name)=>{
            const state=await snapshot();
            if(state.selected.model!==model)await select('#model',model);
            else if(state.ready&&state.displayed?.model===model)return;
            await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.model==='+JSON.stringify(model),name);
        };
        await scenario({origin,report,catalogue,targetModel,call,evaluate,wait,check,click,select,snapshot,capture,pause,settled,chooseModel});
        await network.finish();assert.deepEqual(report.errors,[]);report.status='passed';
    }catch(error){report.status='failed';report.failure=String(error.stack??error);process.exitCode=1;
        if(call)try{report.failure_state=(await call('Runtime.evaluate',{expression:'window.captureWeatherEvidence?.()',returnByValue:true})).result.value;report.failure_dom=(await call('Runtime.evaluate',{expression:'document.body.innerText',returnByValue:true})).result.value;const r=await call('Page.captureScreenshot',{format:'png'});await writeFile(join(directory,'failure.png'),Buffer.from(r.data,'base64'));}catch{}
    }finally{
        const checksEnded=performance.now();
        checksStarted??=checksEnded;
        browserStarted??=checksStarted;
        report.cleanup={compose_resources_created:0,live_services_modified:false,live_data_modified:false};
        try{
            try{
                if(call)try{await call('Page.navigate',{url:'about:blank'});await call('Browser.close');}catch{}
                socket?.close();
                if(child?.pid){
                    for(let i=0;i<50&&child.exitCode===null&&child.signalCode===null;i++)await pause(100);
                    if(child.exitCode===null&&child.signalCode===null)execFileSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'pipe'});
                }
                const remaining=execFileSync('powershell',['-NoProfile','-Command',"@(Get-CimInstance Win32_Process -Filter \"Name='chrome.exe' OR Name='msedge.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:HMC_WIND_PROFILE) }).Count"],{encoding:'utf8',windowsHide:true,env:{...process.env,HMC_WIND_PROFILE:profile}}).trim();
                report.cleanup.browser_processes_remaining=Number(remaining);
                assert.equal(remaining,'0');
                await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
                report.cleanup.profile_removed=true;
            }finally{
                if(server?.listening){
                    await new Promise((resolve,reject)=>{
                        server.close(error=>error?reject(error):resolve());
                        server.closeAllConnections();
                    });
                }
                report.cleanup.test_proxy_closed=true;
            }
        }catch(error){report.status='failed';report.cleanup.error=String(error);process.exitCode=1;}
        report.timing_ms={preparation:browserStarted-started,browser_startup:checksStarted-browserStarted,checks:checksEnded-checksStarted,cleanup:performance.now()-checksEnded,total:performance.now()-started};
        await writeFile(join(directory,'validation.json'),JSON.stringify(report,null,2)+'\n');
        console.log(JSON.stringify({directory,status:report.status,checks:report.checks.length,screenshots:report.screenshots.length,cleanup:report.cleanup,failure:report.failure}));
    }
}
