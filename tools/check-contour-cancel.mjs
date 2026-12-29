import assert from 'node:assert/strict';
import {runContourBrowser} from './contour-browser-runner.mjs';

await runContourBrowser('tools/check-contour-cancel.mjs',
    'Focused supplement: held real worker completion, actual cancellation and non-persisted toggle; same frozen production viewer',
    checkCancellation);

async function checkCancellation({origin,report,catalogue,targetModel,call,evaluate,wait,check,click,snapshot,capture,pause,settled,chooseModel}){
    const choose=async(short,group)=>{
        const source=catalogue.templates.find(t=>t.model===targetModel&&t.field_short_name===short);assert.ok(source,short);
        await click('#field-group-'+group);await wait("!document.getElementById('fieldMenu').hidden",'field menu');
        const selector='#fieldMenu .fieldOption[data-field='+JSON.stringify(source.field)+']';await click(selector);
        await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.field==='+JSON.stringify(source.field),'selected '+short);
        await click('#contour-group-'+group);
        await click('#contourMenu .fieldOption[data-field='+JSON.stringify(source.field)+']');
        await settled('contours '+short);return source;
    };

    await call('Page.addScriptToEvaluateOnNewDocument',{source:"{\n const Previous=window.Worker;\n window.Worker=class extends Previous{\n  constructor(url,options){super(url,options);if(!/contour-(surface-)?worker/.test(String(url)))return;\n   this.addEventListener('message',event=>{if(window.__holdContour&&event.data.type==='result'){\n    event.stopImmediatePropagation();window.__heldContour=()=>this.dispatchEvent(new MessageEvent('message',{data:event.data}));\n   }});\n  }\n };\n}"});
    await call('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await call('Page.navigate',{url:origin+'/?validation=1'});await wait('window.captureWeatherEvidence?.().ready','initial field');await settled('initial contours');
    if(!await evaluate("document.getElementById('legendPanel').open"))await click('#legendPanel>summary');
    await chooseModel(targetModel,'model');
    await choose('t','temperature');
    await evaluate('window.__holdContour=true');await click('#zoomIn');
    await wait('Boolean(window.__heldContour)','held real contour result');
    const old=(await snapshot()).displayed.selection;await capture('held-result');
    await evaluate('window.__holdContour=false');
    if(!await evaluate("document.getElementById('timelinePanel').open"))await click('#timelinePanel>summary');
    await click('#next');await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.selection!=='+JSON.stringify(old),'new immutable time');await settled('new contours');
    const before=await snapshot();await capture('before-stale-release');
    await evaluate('window.__heldContour();window.__heldContour=null');await pause(300);
    const after=await snapshot();
    assert.equal(after.contours.selection,before.contours.selection);assert.equal(after.contours.build_ms,before.contours.build_ms);
    assert.equal(after.contours.cache_entries,before.contours.cache_entries);assert.equal(after.contours.bytes,before.contours.bytes);
    assert.equal(after.contours.curves,before.contours.curves);report.checks.push('Late real worker result rejected after immutable selection change');await capture('stale-rejected');
    await click('#zoomIn');await wait('captureWeatherEvidence().contours.worker_active','active worker');await click('#contour-empty');
    await check('Toggle cancels worker and retains the raster', '(()=>{const s=captureWeatherEvidence();return s.ready&&!s.contours.enabled&&!s.contours.worker_active&&s.contours.labels.length===0&&s.displayed.selection==='+JSON.stringify(after.displayed.selection)+';})()');
    await pause(500);await capture('canceled');
    await call('Page.reload');await wait('window.captureWeatherEvidence?.().ready','reloaded field');await settled('reloaded contours');
    await check('Reload resets toggle to enabled', 'captureWeatherEvidence().contours.enabled===true');await capture('reload-default');
}
