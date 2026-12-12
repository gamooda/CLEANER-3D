import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,stat} from "node:fs/promises";
import {extname,resolve,sep} from "node:path";
import {chromium} from "playwright";

const root=process.cwd();
const watchdog=setTimeout(()=>{
  console.error("HEADLESS_TEST_WATCHDOG: browser test exceeded 30 seconds");
  process.exit(2);
},30000);
const mime={
  ".html":"text/html; charset=utf-8",
  ".js":"text/javascript; charset=utf-8",
  ".css":"text/css; charset=utf-8",
  ".json":"application/json; charset=utf-8",
  ".glb":"model/gltf-binary",
  ".txt":"text/plain; charset=utf-8",
};

const server=createServer(async(request,response)=>{
  try {
    let pathname=decodeURIComponent(new URL(request.url,"http://127.0.0.1").pathname);
    if (pathname==="/") pathname="/index.html";
    if (pathname==="/favicon.ico") {
      response.writeHead(204);
      response.end();
      return;
    }
    const file=resolve(root,"."+pathname);
    if (file!==root && !file.startsWith(root+sep)) {
      response.writeHead(403);
      response.end();
      return;
    }
    const info=await stat(file);
    if (!info.isFile()) {
      response.writeHead(404);
      response.end();
      return;
    }
    const data=await readFile(file);
    response.writeHead(200,{"Content-Type":mime[extname(file)] || "application/octet-stream","Cache-Control":"no-store"});
    response.end(data);
  } catch (error) {
    response.writeHead(404);
    response.end();
  }
});

await new Promise(resolveServer=>server.listen(0,"127.0.0.1",resolveServer));
const address=server.address();
const browser=await chromium.launch({
  headless:true,
  args:[
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader"
  ]
});

try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];
  const warnings=[];
  const missing=[];
  const failedRequests=[];
  const requests=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("console",message=>{
    if (message.type()==="error") errors.push(message.text());
    if (message.type()==="warning") {
      warnings.push(message.text());
      console.log("BROWSER_WARNING "+message.text());
    }
    if (message.type()==="log") console.log("BROWSER_LOG "+message.text());
  });
  page.on("request",request=>requests.push(request.url()));
  page.on("requestfailed",request=>{
    failedRequests.push(request.url()+" ("+(request.failure()?.errorText || "failed")+")");
    console.log("BROWSER_REQUEST_FAILED "+request.url()+" "+(request.failure()?.errorText || "failed"));
  });
  page.on("response",response=>{
    if (response.status()===404) missing.push(response.url()+" ("+response.status()+")");
  });
  page.on("requestfailed",request=>{
    failedRequests.push(request.url()+" ("+(request.failure()?.errorText || "failed")+")");
  });
  console.log("HEADLESS_STAGE: opening local game page");
  await page.goto("http://127.0.0.1:"+address.port+"/",{waitUntil:"domcontentloaded",timeout:15000});
  console.log("HEADLESS_STAGE: page DOM ready");
  try {
    await page.locator("#startBtn").waitFor({state:"visible",timeout:10000});
    console.log("HEADLESS_STAGE: start button visible");
    const completed=page.waitForEvent("console",{
      predicate:message=>message.type()==="warning" && message.text().includes("100%: loading overlay hidden"),
      timeout:3000
    });
    const started=Date.now();
    await page.locator("#startBtn").click({timeout:5000});
    console.log("HEADLESS_STAGE: start button clicked");
    await completed;
    const elapsed=Date.now()-started;
    const canvas=document.getElementById("cleanCanvas");
    const overlay=document.getElementById("loadOverlay");
    return canvas?.dataset.modelLoaded==="true" && overlay && !overlay.classList.contains("visible");

  const result=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    const gl=canvas.getContext("webgl2") || canvas.getContext("webgl");
    return {
      title:document.getElementById("objectTitle")?.textContent || "",
      loaded:canvas.dataset.modelLoaded,
      rendered:canvas.dataset.modelRendered,
      triangles:Number(canvas.dataset.modelTriangles || 0),
      layers:Number(canvas.dataset.modelLayerCount || 0),
      width:canvas.width,
      height:canvas.height,
      webgl:gl ? gl.getParameter(gl.VERSION) : null,
      overlayVisible:document.getElementById("loadOverlay")?.classList.contains("visible"),
      progressLabel:document.getElementById("loadLabel")?.textContent || "",
      progressPercent:document.getElementById("loadPercent")?.textContent || ""
    };
  });
    assert.equal(result.title,"Vintage Pocket Watch","Unexpected first model was selected");
    assert.equal(result.loaded,"true","3D model did not reach the canvas");
    assert.equal(result.rendered,"true","WebGL render was not completed");
    assert.equal(result.overlayVisible,false,"Loading overlay remained visible");
    assert.equal(result.progressLabel,"Готово","Loading state did not reach the completed label");
    assert.equal(result.progressPercent,"100%","Progress did not reach 100% before hiding");
    assert.ok(result.webgl,"WebGL context was not initialized");
    assert.ok(result.width>0 && result.height>0,"Canvas has no drawable size");
    assert.ok(result.triangles>0 && result.triangles<=25000,"Runtime triangle count is outside the limit");
    assert.ok(result.layers>0,"Dirt masks were not initialized");
    assert.ok(result.layers<=32,"Dirt mask creation recursively included overlay meshes: "+result.layers);
    assert.ok(elapsed<=3000,"First verified model took "+elapsed+" ms; expected at most 3,000 ms");
    assert.deepEqual(errors,[],"Browser console contains errors: "+errors.join(" | "));
    assert.deepEqual(missing,[],"Browser received 404 responses: "+missing.join(" | "));
    assert.ok(!requests.some(url=>url.includes("api.polyhaven.com")), "Fast-start model unexpectedly made a live Poly Haven API request");
    console.log(JSON.stringify({status:"passed",elapsedMs:elapsed,...result,consoleErrors:errors,consoleWarnings:warnings,notFound:missing,failedRequests,requests},null,2));
  } catch (error) {
    console.error("HEADLESS_BROWSER_DIAGNOSTICS",JSON.stringify({errors,warnings,missing,failedRequests,requests,pageErrors:await page.locator("body").innerText().catch(()=> "")},null,2));
    throw error;
  }
} finally {
  await browser.close();
  await new Promise(resolveServer=>server.close(resolveServer));
  clearTimeout(watchdog);
}
