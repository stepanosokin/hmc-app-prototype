import assert from 'node:assert/strict';
import {nativePointPixel} from './viewer-fields.mjs';
import {runContourBrowser} from './contour-browser-runner.mjs';

const focused=process.argv.includes('--focused');
const independentLayers=process.argv.includes('--independent-layers');
const pointComparison=process.argv.includes('--point-comparison');
assert.ok(!pointComparison||independentLayers,'Point comparison requires the independent layers fixture');

await runContourBrowser('tools/check-contours.mjs',
    (pointComparison?'Point comparison and isoline scale #116':independentLayers?'Independent forecast layers':'Native contours #74')+': frozen viewer and real published APIs; emulation is not physical Android',
    checkContours);

async function checkContours({origin,report,catalogue,targetModel,call,evaluate,wait,check,click,select,snapshot,capture,pause,settled,chooseModel}){
    const chooseColumn=async(short,group,kind)=>{
        const source=catalogue.templates.find(t=>t.model===targetModel&&t.field_short_name===short);assert.ok(source,short);
        await click('#'+kind+'-group-'+group);await wait(`!document.getElementById('${kind}Menu').hidden`,'field menu');
        await click('#'+kind+'Menu .fieldOption[data-field='+JSON.stringify(source.field)+']');
        return source;
    };
    const choose=async(short,group)=>{
        const source=await chooseColumn(short,group,'field');
        await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.field==='+JSON.stringify(source.field),'selected '+short);
        await chooseColumn(short,group,'contour');
        await settled('contours '+short);return source;
    };
    const pickPoint=async()=>{
        const pixel=await nativePointPixel(evaluate);assert.ok(pixel);
        for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...pixel});
    };
    const pointReading=(host,layer,unit)=>`document.querySelector('${host} [data-point-layer="${layer}"] .pointValue')?.textContent.includes(${JSON.stringify(unit)})`;
    const bothReadings=host=>`${pointReading(host,'background','°C')}&&${pointReading(host,'isolines','гПа')}`;
    for(const [width,height] of focused?[[1440,900]]:[[1440,900],[360,740],[640,360]]){
        await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
        await call('Page.navigate',{url:origin+'/?validation=1'+(independentLayers?'&fixtures=1':'')});await wait('window.captureWeatherEvidence?.().ready','initial field');
        await settled('initial contours');
        if(independentLayers){
            await check('map has matching field columns with background on the left',`(()=>{
                const a=document.querySelector('#contourButtons'),b=document.querySelector('#fieldButtons');
                return Boolean(a&&b&&b.getBoundingClientRect().left<a.getBoundingClientRect().left&&a.innerText===b.innerText);
            })()`);
            await check('initial temperature selected for both layers',"['contour','field'].every(kind=>document.getElementById(kind+'-group-temperature').ariaPressed==='true')");
            await check('separate legend without the old switch',"!document.getElementById('contourToggle')&&!document.getElementById('contourPanel').hidden");
            await chooseModel(targetModel,'pressure model');
            const before=await snapshot();
            const source=await chooseColumn('sp','pressure','contour');
            await wait("document.querySelector('#contourLegend').textContent.includes('Изобары проведены через')&&!document.querySelector('#contourScale').hidden",'pressure lines beside original background');
            assert.equal((await snapshot()).displayed.selection,before.displayed.selection,'Choosing isolines preserves the background selection and time');
            await check('isoline legend has field name, visible levels and pressure interval',`(()=>{
                const title=document.querySelector('#contourTitle').textContent;
                const ticks=[...document.querySelectorAll('#contourTicks .contourTick')];
                const values=ticks.map(tick=>Number(tick.dataset.level));
                const positions=ticks.map(tick=>parseFloat(tick.style.left));
                const levels=captureWeatherEvidence().contours.visible_levels;
                const min=values[0],max=values.at(-1);
                const labels=ticks.map(tick=>tick.firstElementChild).filter(label=>getComputedStyle(label).visibility==='visible');
                const bounds=labels.map(label=>label.getBoundingClientRect());
                return title.includes('Давление')&&title.includes('гПа')&&values.length>1&&
                    JSON.stringify(values)===JSON.stringify(levels)&&positions.every((p,i)=>Math.abs(p-(values[i]-min)/(max-min)*100)<.001)&&
                    ticks.every(tick=>tick.getBoundingClientRect().height>=3)&&bounds.length>0&&bounds.every((box,i)=>!i||box.left>=bounds[i-1].right);
            })()`);
            await capture(width+'-independent-layers');
            if(width===1440){
                const elevated=await chooseColumn('2t','temperature','field');
                await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.field==='+JSON.stringify(elevated.field),'background vertical level');
                await check('background level changes without replacing the pressure isolines',"document.getElementById('contour-group-pressure').ariaPressed==='true'&&!document.getElementById('contourScale').hidden");
                await chooseColumn('t','temperature','field');await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.field==='+JSON.stringify(before.displayed.field),'surface background');
                await pickPoint();
                const apiField=field=>`(()=>{const link=document.querySelector('#apiLink');return link.href&&new URL(link.href).searchParams.get('layer')===${JSON.stringify(field)};})()`;
                await wait(apiField(before.displayed.field),'point API uses background');
                const pointAndSeries=(field,unit)=>`(()=>{
                    const s=captureWeatherEvidence(),card=document.querySelector('#pointContent');
                    return s.point?.field===${JSON.stringify(field)}&&Number.isFinite(s.point.value)&&
                        card.querySelector('.pointValue').textContent.includes(${JSON.stringify(unit)})&&
                        Boolean(card.querySelector('.realPointChart .selectedValue'));
                })()`;
                const temperaturePoint=pointAndSeries(before.displayed.field,'°C');
                const pressurePoint=pointAndSeries(source.field,'гПа');
                await wait(temperaturePoint,'temperature point and chart');
                if(pointComparison){
                    const row=(layer,unit)=>pointReading('#pointContent',layer,unit);
                    const bothRows=bothReadings('#pointContent');
                    await wait(bothRows,'both point values and units');
                    await check('point shows background then isolines with separate colours and scales',`(()=>{
                        const card=document.querySelector('#pointContent');
                        const [background,isolines]=card.querySelectorAll('.pointReading');
                        const b=card.querySelector('g[data-point-layer="background"]'),c=card.querySelector('g[data-point-layer="isolines"]');
                        const spread=group=>{const y=[...group.querySelectorAll('circle')].map(node=>Number(node.getAttribute('cy')));return Math.max(...y)-Math.min(...y);};
                        return background.dataset.pointLayer==='background'&&isolines.dataset.pointLayer==='isolines'&&
                            background.getBoundingClientRect().left<isolines.getBoundingClientRect().left&&
                            background.innerText.includes('Температур')&&isolines.innerText.includes('Давление')&&
                            getComputedStyle(b.querySelector('.forecastLine')).stroke!==getComputedStyle(c.querySelector('.forecastLine')).stroke&&
                            Math.abs(spread(b)-68)<.01&&Math.abs(spread(c)-68)<.01&&
                            card.querySelectorAll('.pointProvenance').length===2;
                    })()`);
                    await check('both readings match canonical native samples for the same point',`(async()=>{
                        const state=captureWeatherEvidence(),base=new URL(document.querySelector('#apiLink').href),pressure=new URL(base);
                        pressure.searchParams.set('layer',${JSON.stringify(source.field)});
                        pressure.searchParams.set('selection',state.contours.selection);
                        const results=await Promise.all([base,pressure].map(async url=>{
                            const response=await fetch(url);if(!response.ok)throw Error('Point reference: '+response.status);return response.json();
                        }));
                        const value=layer=>parseFloat(document.querySelector('#pointContent [data-point-layer="'+layer+'"] .pointValue').textContent.replace(',','.'));
                        return results.every(result=>result.spatial_selection==='nearest-native-cell'&&result.temporal_selection==='exact'&&
                            result.revision===state.selected.revision&&result.valid_time===state.selected.valid_time)&&
                            Math.abs(value('background')-(results[0].value-273.15))<=.0051&&
                            Math.abs(value('isolines')-results[1].value/100)<=.0051;
                    })()`);
                    await wait("document.querySelectorAll('#pointContent .windBarb').length===2",'published wind symbols on both sides of the gap');
                    await check('one wind strip shares the time axis',`(()=>{
                        const chart=document.querySelector('#pointContent .realPointChart');
                        return [...chart.querySelectorAll('.windBarb')].every(node=>!node.closest('g[data-point-layer]'))&&
                            chart.querySelector('text:last-child').textContent.endsWith('UTC')&&chart.querySelectorAll('small').length===1;
                    })()`);
                    await capture(width+'-two-point-series');
                    await chooseColumn('t','temperature','contour');
                    await wait("document.querySelectorAll('#pointContent .pointReading').length===1",'identical fields are combined');
                    await check('same field shows one background graph',`(()=>{const svg=document.querySelector('#pointContent svg');
                        return svg.querySelector('g[data-point-layer="background"]')&&!svg.querySelector('g[data-point-layer="isolines"]');
                    })()`);
                    await chooseColumn('2t','temperature','contour');
                    await wait(`${row('isolines','°C')}&&document.querySelector('#pointContent .pointReading[data-point-layer="isolines"]').innerText.includes('2 м')`,'different levels remain separate');
                    await chooseColumn('sp','pressure','contour');
                    await wait(bothRows,'restore pressure for shared chart');
                    await wait("document.querySelectorAll('#pointContent svg g[data-point-layer=\"isolines\"] circle').length===3",'pressure values on either side of the gap');
                    const plot=await evaluate(`(()=>{const svg=document.querySelector('#pointContent svg'),rect=svg.getBoundingClientRect();
                        const second=svg.querySelectorAll('g[data-point-layer="background"] circle')[1];
                        return {x:rect.left+rect.width*Number(second.getAttribute('cx'))/svg.viewBox.baseVal.width,y:rect.top+rect.height*.6};
                    })()`);
                    await call('Input.dispatchMouseEvent',{type:'mouseMoved',...plot});
                    await wait("document.querySelector('#pointContent output').textContent.includes('Нет данных')",'hover shows the isoline gap');
                    await check('hover describes UTC and both fields without changing time',`(()=>{
                        const output=document.querySelector('#pointContent output').textContent;
                        return output.includes('UTC')&&output.includes('°C')&&output.includes('Давление')&&
                            document.querySelector('#pointContent .pointReading[data-point-layer="isolines"] .pointValue').textContent.includes('гПа');
                    })()`);
                    for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...plot});
                    await wait(row('isolines','Нет данных'),'explicit chart click selects the published middle slot');
                    await check('gap preserves the other row and both distant pressure values',`(()=>{
                        const path=document.querySelector('#pointContent svg g[data-point-layer="isolines"]');
                        const circles=path.querySelectorAll('circle'),segments=path.querySelectorAll('.forecastLine');
                        return ${row('background','°C')}&&circles.length===3&&segments.length===1&&
                            segments[0].getAttribute('d').startsWith('M'+circles[1].getAttribute('cx')+',');
                    })()`);
                    await click('#previous');await wait(bothRows,'return to the first published slot');
                    await click('#contour-group-wind');
                    await check('wind at 100 m remains visible and disabled in the isoline column',`
                        [...document.querySelectorAll('#contourMenu .fieldOption')].some(button=>button.disabled&&button.innerText.includes('100 м')&&
                            button.innerText.includes('Изолинии для этого показателя не настроены'))`);
                    await click('#contourMenu .fieldMenuClose');
                }
                await click('#field-empty');
                await wait(apiField(source.field),'point API switches to isolines');
                await wait(pressurePoint,'pressure point and chart');
                await wait("!document.getElementById('contourScale').hidden",'pressure legend settles after turning off the background');
                await check('isolines supply point value and graph after disabling the background',pressurePoint);
                await check('isolines remain visible with no background',"document.getElementById('legendPanel').hidden&&!document.getElementById('contourScale').hidden");
                await capture(width+'-isolines-only');
                await click('#contour-empty');
                await check('both empty leaves no forecast legend, point or API link',`['legendPanel','contourPanel','pointCard','apiLink'].every(id=>document.getElementById(id).hidden)`);
                await check('empty selections preserve the model and wind controls',"document.getElementById('model').value!==''&&!document.getElementById('windPanel').hidden");
                await chooseColumn('t','temperature','field');
                await wait('captureWeatherEvidence().ready','restore background');
                await chooseColumn('sp','pressure','contour');
                await settled('restore pressure lines');
                const nextDisabled=await evaluate("document.getElementById('next').disabled");
                if(!focused)assert.equal(nextDisabled,false,'Acceptance fixture must publish a second forecast time');
                if(!nextDisabled){
                    await click('#next');
                    await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.valid_time!=='+JSON.stringify(before.displayed.valid_time),'next published time');
                    await check('missing isolines preserve the background',"!document.getElementById('legendPanel').hidden&&document.getElementById('contourLegend').textContent.includes('Нет данных на выбранный срок')");
                    await chooseColumn('t','temperature','contour');await settled('temperature lines at the next time');
                    await chooseColumn('sp','pressure','field');
                    await check('missing background preserves the time and isolines',"document.getElementById('legendSource').textContent.includes('Нет данных на выбранный срок')&&!document.getElementById('contourScale').hidden");
                    await chooseColumn('sp','pressure','contour');
                    await check('current missing time is retained and offered times require data',`(()=>{
                        const time=document.getElementById('time');return time.selectedOptions[0].disabled&&[...time.options].some(option=>!option.disabled);
                    })()`);
                    await click('#field-empty');await click('#contour-empty');
                    await check('empty choices offer all published times',"[...document.getElementById('time').options].filter(option=>!option.disabled).length>=2");
                }
                const secondModel=catalogue.templates.find(t=>t.model!==targetModel&&t.field==='T_G:surface:0')?.model;
                if(!focused)assert.ok(secondModel,'Acceptance fixture must publish a second model');
                if(secondModel){
                    await chooseColumn('t','temperature','field');await wait('captureWeatherEvidence().ready','restore temperature');
                    await chooseColumn('sp','pressure','contour');
                    await chooseModel(secondModel,'temperature retained across models');
                    await check('model change clears unmatched pressure only',"document.getElementById('contourPanel').hidden&&document.getElementById('contour-empty').ariaPressed==='true'&&!document.getElementById('legendPanel').hidden");
                    const anotherRun=await evaluate(`(()=>{const run=document.getElementById('run');
                        return [...run.options].map(option=>option.value).find(value=>JSON.parse(value)[1]!==JSON.parse(run.value)[1]);})()`);
                    if(!focused)assert.ok(anotherRun,'Acceptance fixture must publish a second run');
                    if(anotherRun){
                        await select('#run',anotherRun);
                        await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.run==='+JSON.stringify(JSON.parse(anotherRun)[1]),'other model run');
                        await check('run change retains background selection and disabled contours',"document.getElementById('field-group-temperature').ariaPressed==='true'&&document.getElementById('contourPanel').hidden");
                    }
                    await chooseModel(targetModel,'restore pressure model');
                    await chooseColumn('sp','pressure','contour');await settled('recover pressure contours');
                    await select('#projection','orthographic');await settled('orthographic contours');
                    await click('#fit');await settled('center globe at forecast coverage');
                    for(let i=0;i<9;i++)await click('#east');
                    await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:720,y:740});
                    await call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:720,y:200});
                    await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:720,y:200});
                    await wait("document.getElementById('contourLegend').textContent.includes('Нет изолиний в видимой области')",'weather field behind the horizon');
                    await check('empty viewport hides the scale and retains the interval',"document.getElementById('contourScale').hidden&&document.getElementById('contourLegend').textContent.includes('Изобары проведены через')");
                }
            }
            if(pointComparison&&width!==1440){
                await pickPoint();
                await wait(bothReadings('#mobilePoint'),'two native values in the mobile drawer');
                await check('mobile drawer renders two labelled rows and a fitted chart',`(()=>{
                    const card=document.querySelector('#mobilePoint'),plot=card.querySelector('.pointPlot');
                    const [left,right]=card.querySelectorAll('.pointReading');
                    return card.checkVisibility()&&left.getBoundingClientRect().left<right.getBoundingClientRect().left&&
                        plot.clientWidth>0&&plot.scrollWidth<=plot.clientWidth&&plot.querySelectorAll('g[data-point-layer]').length===2;
                })()`);
                await capture(width+'-mobile-point-comparison');
                await evaluate("document.querySelector('#mobilePoint .pointPlot').scrollIntoView({block:'center'})");
                await check('both curves fit the scrolled mobile drawer',`(()=>{
                    const plot=document.querySelector('#mobilePoint .pointPlot'),drawer=document.querySelector('#drawer');
                    const a=plot.getBoundingClientRect(),b=drawer.getBoundingClientRect();
                    return Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>80&&
                        plot.querySelectorAll('g[data-point-layer]:has(.forecastLine)').length===2;
                })()`);
                await capture(width+'-mobile-point-chart');
            }
            continue;
        }
        if(!await evaluate("document.getElementById('legendPanel').open"))await click('#legendPanel>summary');
        await check('default enabled '+width,"document.getElementById('contour-empty').getAttribute('aria-pressed')==='false'");
        await capture(width+'-initial');
        const before=await snapshot();await click('#contour-empty');
        await check('toggle retains field '+width,'(()=>{const s=captureWeatherEvidence();return !s.contours.enabled&&s.contours.labels.length===0&&s.displayed.selection==='+JSON.stringify(before.displayed.selection)+';})()');
        await chooseColumn(before.displayed.field_short_name,'temperature','contour');await settled('toggle on');
        await chooseModel(targetModel,'actual multiple fields');
        await choose('sp','pressure');
        await check('pressure hPa '+width,"document.querySelector('.unit').textContent==='гПа'");
        await capture(width+'-surface-pressure');
        if(width===1440&&!process.argv.includes('--skip-tour')){
            // Enumerate the actual field controls, including all cloud layers and both diagnostics.
            for(const model of [...new Set(catalogue.templates.map(t=>t.model))]){
                await chooseModel(model,'tour model '+model);
                const buttons=await evaluate("[...document.querySelectorAll('[id^=field-group-]')].filter(e=>!e.hidden).map(e=>e.id)");
                for(const button of buttons){
                    await click('#'+button);await wait("!document.getElementById('fieldMenu').hidden",'tour menu');
                    const fields=await evaluate("[...document.querySelectorAll('#fieldMenu .fieldOption')].map(e=>({field:e.dataset.field,label:e.textContent}))");
                    await click('#'+button);
                    for(const entry of fields){
                        const source=catalogue.templates.find(t=>t.model===model&&t.field===entry.field);
                        if(!source||['10u','10v'].includes(source.field_short_name))continue;
                        if(process.argv.includes('--diagnostics')&&!['unknown','lsrr','crr'].includes(source.field_short_name))continue;
                        await click('#'+button);await click('#fieldMenu .fieldOption[data-field='+JSON.stringify(entry.field)+']');
                        await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.field==='+JSON.stringify(entry.field),'tour '+entry.label);
                        await click('#contour-group-'+button.slice('field-group-'.length));
                        const contourTile='#contourMenu .fieldOption[data-field='+JSON.stringify(entry.field)+']';
                        if(await evaluate(`document.querySelector(${JSON.stringify(contourTile)}).disabled`)){await click('#contourMenu .fieldMenuClose');continue;}
                        await click(contourTile);await settled('tour contours');
                        const state=await snapshot();assert.ok(state.contours.profile?.step||state.contours.state==='empty');
                        assert.ok(state.managed_bytes<=state.managed_budget_bytes);await capture('tour-'+model.replace(/[^a-z0-9-]/gi,'_')+'-'+report.states.length);
                    }
                }
            }
            await chooseModel(targetModel,'restore model');
            await choose('sp','pressure');
        }
        if(focused){
            await select('#projection','mercator');await pause(200);
            for(let i=0;i<5;i++){await click('#zoomIn');await pause(500);await settled('pressure scale '+i);await capture('pressure-scale-'+i);}
            break;
        }
        if(width===1440){
            const p=await nativePointPixel(evaluate);
            await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});
            await wait('captureWeatherEvidence().point?.value!==undefined','pressure point');
            await check('pressure point is hPa',"[...document.querySelectorAll('.pointValue')].some(e=>e.textContent.includes('гПа'))");await capture('pressure-point');
            if(await evaluate("!document.getElementById('drawer').hidden"))await click('#closeDrawer');
            await evaluate('window.__contourFail=true');await click('#zoomIn');
            await wait("captureWeatherEvidence().contours.state==='error'",'worker allocation fault');
            await check('error keeps raster and hides stale labels',"(()=>{const s=captureWeatherEvidence();return s.ready&&s.contours.labels.length===0&&!document.getElementById('contourRetry').hidden;})()");await capture('worker-error');
            await evaluate('window.__contourFail=false');await click('#contourRetry');await wait("captureWeatherEvidence().contours.state==='ready'",'worker retry');await capture('worker-recovered');
            await click('#zoomOut');await pause(500);await settled('restore scale');
        }
        for(const mode of ['mercator','orthographic','laea','laea-rf']){
            await select('#projection',mode);await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().mode==='+JSON.stringify(mode),'projection '+mode);await settled('contours '+mode);
            const built=await snapshot();
            for(const theme of ['dark','light']){
                await select('#basemap',theme);await pause(200);
                for(const font of ['system','courier']){
                    await select('#font',font);await pause(100);
                    const s=await snapshot();assert.equal(s.contours.color,theme==='light'?'#707070':'#000000');
                    assert.ok(s.contours.curves>0,'Actual pressure contours visible in '+mode);
                    assert.equal(s.contours.build_ms,built.contours.build_ms,'Theme/font reuse geometry');assert.equal(s.contours.worker_active,false);
                    assert.ok(s.contours.labels.length<=7);assert.ok(s.managed_bytes<=s.managed_budget_bytes,JSON.stringify({bytes:s.managed_bytes,contours:s.contours}));
                    await capture(width+'-'+mode+'-'+theme+'-'+font);
                }
            }
            if(width===1440){
                const scales=new Set([built.contours.profile.scale]);
                for(let i=0;i<8;i++){
                    await click('#zoomIn');await pause(500);await settled('scale '+mode+' '+i);
                    scales.add((await snapshot()).contours.profile.scale);await capture('scale-'+mode+'-'+i);
                    if(scales.size===3)break;
                }
                assert.deepEqual([...scales].sort(),[0,1,2],'All scale classes in '+mode);
                await click('#fit');await pause(500);await settled('fit '+mode);
            }
        }
        const beforePalette=await snapshot();await select('#palette','contrast');await pause(100);
        const afterPalette=await snapshot();assert.equal(afterPalette.contours.build_ms,beforePalette.contours.build_ms);assert.equal(afterPalette.contours.curves,beforePalette.contours.curves);
        await select('#palette','temperature');
        await select('#font','courier');await capture(width+'-courier');
        await choose('2sh','humidity');await check('specific humidity display '+width,"document.querySelector('.unit').textContent==='г/кг'");await capture(width+'-humidity');
        await choose('2t','temperature');await settled('temperature');await capture(width+'-temperature');
        const beforeUnits=await snapshot();await select('#units','K');await pause(100);
        assert.equal((await snapshot()).contours.build_ms,beforeUnits.contours.build_ms);await capture(width+'-kelvin');await select('#units','C');
        const p=nativePointPixel?await nativePointPixel(evaluate):undefined;
        if(p){await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...p});await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...p});await wait('captureWeatherEvidence().point?.value!==undefined','point value');await capture(width+'-point');}
        if(await evaluate("!document.getElementById('drawer').hidden"))await click('#closeDrawer');
        for(let i=0;i<2;i++)await click('#zoomIn');await pause(500);await settled('scale change');await capture(width+'-zoom');
        if(!await evaluate("document.getElementById('timelinePanel').open"))await click('#timelinePanel>summary');
        const previousTime=(await snapshot()).displayed.valid_time;
        await click('#next');await wait('captureWeatherEvidence().ready&&captureWeatherEvidence().displayed.valid_time!=='+JSON.stringify(previousTime),'next time');await settled('next-time contour');
        const s=await snapshot();assert.equal(s.contours.selection,s.displayed.selection);await capture(width+'-next');
        assert.ok(await evaluate('window.__contourProbe.peak_managed_bytes<=captureWeatherEvidence().managed_budget_bytes'));
    }
}
