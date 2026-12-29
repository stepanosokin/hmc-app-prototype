import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {test} from 'node:test';
import {runContourBrowser} from './contour-browser-runner.mjs';
import {promisify} from 'node:util';

const run = promisify(execFile);

if (process.argv.includes('--model-fixture')) {
    await runContourBrowser('tools/test-contour-browser-runner.mjs', 'Contour model selection fixture', async ({
        origin, call, evaluate, wait, chooseModel, check
    }) => {
        const url = origin + '/wind-reference.json';
        await call('Page.navigate', {url});
        await wait(`location.href === ${JSON.stringify(url)} && !!document.body`, 'model fixture');
        await evaluate(`(() => {
            document.body.innerHTML = '<select id="model"><option>initial</option><option>target</option><option>rejected</option></select>';
            const control = document.querySelector('#model');
            const state = {ready: true, selected: {model: 'initial'}, displayed: {model: 'initial'}, contours: {worker_active: false}};
            window.captureWeatherEvidence = () => state;
            control.addEventListener('change', () => {
                state.selected = {model: control.value};
                setTimeout(() => { state.displayed = {model: control.value}; }, 250);
            });
        })()`);
        await assert.rejects(chooseModel('missing', 'unavailable model'), /Недоступное значение селектора #model: missing/);
        await check('Missing model does not change the selection', "captureWeatherEvidence().selected.model === 'initial'");
        await chooseModel('target', 'loaded model');
        await check('Model switch waits for the displayed selection', "captureWeatherEvidence().displayed.model === 'target'");
        await evaluate(`(() => {
            const control = document.querySelector('#model');
            const value = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
            Object.defineProperty(control, 'value', {
                get() { return value.get.call(this); },
                set(next) { if (next !== 'rejected') value.set.call(this, next); }
            });
        })()`);
        await chooseModel('rejected', 'rejected model');
    });
} else {
    test('model diagnostics and cleanup after a browser has started', modelFailure);
}

async function modelFailure() {
    const root = process.env.HMC_CONTOUR_TEST_REPORT;
    assert.ok(root, 'Set HMC_CONTOUR_TEST_REPORT to a fresh child of data/reports/contours74');
    const server = createServer((request, response) => {
        assert.equal(request.url, '/api/v1/catalogue?view=compact');
        response.end(JSON.stringify({templates: [{model: 'target', field_short_name: 'sp'}]}));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        await assert.rejects(run(process.execPath, ['tools/test-contour-browser-runner.mjs', root, 'chrome', '--model-fixture'], {
            env: {...process.env, HMC_WIND_GATEWAY: 'http://127.0.0.1:' + server.address().port}
        }), {code: 1});
        const report = JSON.parse(await readFile(join(root, 'validation.json'), 'utf8'));
        assert.equal(report.status, 'failed');
        assert.match(report.failure, /Селектор не принял значение #model/);
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.checks, ['Missing model does not change the selection', 'Model switch waits for the displayed selection']);
        assert.equal(report.failure_state.selected.model, 'target');
        assert.equal(report.cleanup.browser_processes_remaining, 0);
        assert.equal(report.cleanup.profile_removed, true);
        assert.equal(report.cleanup.test_proxy_closed, true);
        await assert.rejects(access(join(root, 'profile')), {code: 'ENOENT'});
        await assert.rejects(fetch(report.test_origin, {signal: AbortSignal.timeout(2000)}),
            error => error.cause?.code === 'ECONNREFUSED');
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
}
