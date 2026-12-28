import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene, measureOverviewDraws } from './verify_arch_fix4d_d3d11.mjs';

const refs = path.resolve('.research/refs');
const browser = await chromium.launch({ headless:true, args:['--use-angle=d3d11','--enable-webgl'] });
try {
  await withCityServer(path.resolve('dist'), async port => {
    const { page, errors, wait } = await openCityScene(browser, port);
    const runtime = await page.evaluate(() => {
      const gl = R.gl;
      const resources = performance.getEntriesByType('resource').map(e => new URL(e.name));
      const modules = resources.filter(u => u.pathname.startsWith('/src/') && u.pathname.endsWith('.js'));
      const css = resources.find(u => u.pathname === '/styles/main.css');
      const hash = modules.find(u => u.pathname === '/src/main.js')?.searchParams.get('v');
      return {
        gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
        resolution:[gl.drawingBufferWidth,gl.drawingBufferHeight], hash,
        cssHash:css?.searchParams.get('v'), modules:modules.length,
        terrain:modules.some(u => u.pathname.endsWith('/terrain3dMeshes.js')),
        stale:modules.filter(u => u.searchParams.get('v') !== hash).map(u => u.href)
      };
    });
    console.log(runtime);
    assert.match(runtime.gpu,/GTX 1080 Ti.*Direct3D11/);
    assert.deepEqual(runtime.resolution,[1920,1080]);
    assert.match(runtime.hash,/^[a-f0-9]{12}$/);
    assert.equal(runtime.cssHash,runtime.hash);
    assert.ok(runtime.terrain && runtime.modules > 2);
    assert.deepEqual(runtime.stale,[]);
    const draws = await measureOverviewDraws(page);
    await page.evaluate(() => window.__measureFrames(60));
    const perf = await page.evaluate(() => window.__measureFrames(120));
    const eye = () => page.evaluate(() => Array.from(R.camera.eyePos));
    const start = await eye();
    let hoverEyeDrift = 0;
    await page.evaluate(() => { window.staticWrites = 0; });
    for (const x of [618,852,1183,1520,10]) {
      await page.mouse.move(x,x === 10 ? 10 : 530);
      await wait(200);
      hoverEyeDrift = Math.max(hoverEyeDrift, Math.hypot(...(await eye()).map((v,i) => v-start[i])));
    }
    const scene = await page.evaluate(() => ({
      hoverStaticWrites:window.staticWrites, craters:R._cleanRoadsTelemetry.cratersWorld,
      trees:R._northernForestTelemetry, lights:R._trafficLightsTelemetry,
      outerLitWindowsCount:R._outerLitWindowsTelemetry.outerLitWindowsCount
    }));
    const report = { runtime, draws, staticDrawCount:draws.frontOverviewStaticDraws, hoverEyeDrift, ...perf, ...scene };
    console.log(JSON.stringify(report,null,2));

    // Keep the game running. Only unlock the framing of the four detail views.
    await page.evaluate(() => {
      const bounds = R.getOverviewZoomBounds.bind(R);
      R.getOverviewZoomBounds = () => ({ ...bounds(), minDist:3, maxDist:96 });
      R._clampBakhmutOverviewPair = (x,z,...args) => { const out=args.at(-1); out[0]=x; out[1]=z; };
      S.highlights.move = [];
    });
    const shot = async (name,x,z,d,p,yaw) => {
      await page.evaluate(([x,z,d,p,yaw]) => {
        const c = R.camera;
        c.bypassBoundsClamp = true;
        c.targetX = c.goalX = x;
        c.targetZ = c.goalZ = z;
        c.distance = c.goalDistance = c.userCameraDistance = d;
        c.pitch = c.goalPitch = p;
        c.yaw = c.goalYaw = yaw;
      },[x,z,d,p,yaw]);
      await wait(780);
      await page.screenshot({path:path.join(refs,'astra2_'+name+'_d3d11.png')});
    };
    await shot('3d_crater_tracks_manhole_and_traffic_light',1.95,23.42,10.8,.47,1.03);
    await shot('north_street_symmetry_and_curbs',18,4.1,32,1.15,0);
    await shot('panel_ruins_and_clean_ground_floors',32.6,16.82,9.1,1.08,-.31);
    await shot('second_line_buildings_and_360_forest_horizon',45,-23,51,.34,-.78);
    fs.writeFileSync(path.join(refs,'astra2_audit_d3d11.json'),JSON.stringify(report,null,2));
    assert.deepEqual(errors,[]);
    for (const n of Object.values(draws)) assert.equal(n,64);
    assert.equal(hoverEyeDrift,0);
    assert.equal(scene.hoverStaticWrites,0);
    assert.equal(scene.outerLitWindowsCount,0);
    assert.equal(scene.trees.floatingTreesCount + scene.trees.treesOnOutskirtsRoadsCount,0);
    assert.ok(scene.trees.minTreeClearance >= 1.5);
    assert.ok(perf.p95FrameMs <= 16.8);
  });
} finally {
  await browser.close();
}
