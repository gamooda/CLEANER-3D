import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,stat} from "node:fs/promises";
import {extname,resolve,sep} from "node:path";
import {chromium} from "playwright";

const root=process.cwd();
const catalog=JSON.parse(await readFile(resolve(root,"catalog.json"),"utf8"));
const models=catalog.models||[];
assert.ok(models.length>=7,"Catalog has too few models");
const requiredStarterIds=["vintage_pocket_watch","medical_box","jug_01","metal_jug","bench_vice_01"];
const gameplayModel=models[0];
const completedModel=models.find(model=>model.apiId==="Barrel_02");
assert.equal(gameplayModel?.apiId,"vintage_pocket_watch","Vintage Pocket Watch must be the first startup model");
for (let index=0;index<requiredStarterIds.length;index++) {
  assert.equal(models[index]?.apiId,requiredStarterIds[index],"Starter model order changed at index "+index);
  assert.ok(models[index]?.localTexturedAsset,"Missing local original-texture GLB for "+requiredStarterIds[index]);
}
assert.ok(completedModel?.localTexturedAsset,"Barrel 02 must have a local GLB with original textures");
const completedRecords=[completedModel].map(model=>({
  id:model.id,
  title:model.title,
  source:model.source,
  sourceUrl:model.sourceUrl,
  apiId:model.apiId,
  asset:model.asset,
  localTexturedAsset:model.localTexturedAsset||"",
  include:model.include,
  triangles:model.triangles,
  category:model.category,
  thumbnail:model.thumbnail
}));
async function validateTexturedGlb(assetPath) {
  const bytes=await readFile(resolve(root,assetPath));
  assert.equal(bytes.toString("ascii",0,4),"glTF","Local original-texture cache is not a GLB");
  const jsonLength=bytes.readUInt32LE(12);
  const document=JSON.parse(bytes.subarray(20,20+jsonLength).toString("utf8").trim());
  assert.ok((document.images||[]).length>0,"Textured GLB has no embedded images");
  assert.ok((document.textures||[]).length>0,"Textured GLB has no glTF textures");
  assert.ok((document.materials||[]).some(material=>material.pbrMetallicRoughness?.baseColorTexture),"Textured GLB has no original baseColorTexture");
  assert.ok(document.images.some(image=>Number.isInteger(image.bufferView)&&String(image.mimeType||"").startsWith("image/")),"Diffuse images are not embedded into the GLB");
  assert.ok(!(document.images||[]).some(image=>image.uri),"Textured GLB still has external image dependencies");
  return {asset:assetPath,images:document.images.length,textures:document.textures.length};
}
const embeddedTextureChecks=await Promise.all([
  ...models.slice(0,5).map(model=>validateTexturedGlb(model.localTexturedAsset)),
  validateTexturedGlb(completedModel.localTexturedAsset)
]);
const watchdog=setTimeout(()=>{
  console.error("HEADLESS_TEST_WATCHDOG: browser test exceeded 45 seconds");
  process.exit(2);
},45000);
const mime={
  ".html":"text/html; charset=utf-8",
  ".js":"text/javascript; charset=utf-8",
  ".css":"text/css; charset=utf-8",
  ".json":"application/json; charset=utf-8",
  ".glb":"model/gltf-binary",
  ".gltf":"model/gltf+json",
  ".jpg":"image/jpeg",
  ".jpeg":"image/jpeg",
  ".png":"image/png",
  ".webp":"image/webp",
  ".txt":"text/plain; charset=utf-8"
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
    if (file!==root&&!file.startsWith(root+sep)) {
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
    response.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream","Cache-Control":"no-store"});
    response.end(await readFile(file));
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

let page=null;
const errors=[];
const warnings=[];
const missing=[];
const badResponses=[];
const failedRequests=[];
const requests=[];
const successfulResponses=[];

try {
  page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on("pageerror",error=>errors.push(error.message));
  page.on("console",message=>{
    if (message.type()==="error") errors.push(message.text());
    if (message.type()==="warning") {
      warnings.push(message.text());
      console.log("BROWSER_WARNING "+message.text());
    }
  });
  page.on("request",request=>requests.push(request.url()));
  page.on("requestfailed",request=>{
    const url=request.url();
    const error=request.failure()?.errorText||"failed";
    if (/_(?:arm|nor_gl|rough|metal|ao|disp|bump)_1k\.(?:jpg|jpeg|png|webp)$/i.test(url)) {
      warnings.push("Optional PBR texture request failed; diffuse map remains required: "+url+" ("+error+")");
      return;
    }
    failedRequests.push(url+" ("+error+")");
  });
  page.on("response",response=>{
    const url=response.url();
    const optionalMap=/_(?:arm|nor_gl|rough|metal|ao|disp|bump)_1k\.(?:jpg|jpeg|png|webp)$/i.test(url);
    successfulResponses.push({url,status:response.status()});
    if (response.status()===404&&!optionalMap) missing.push(url);
    if (response.status()>=400&&!optionalMap) badResponses.push(url+" ("+response.status()+")");
    if (response.status()>=400&&optionalMap) warnings.push("Optional PBR texture HTTP "+response.status()+": "+url);
  });
  await page.addInitScript(records=>{
    localStorage.setItem("cleaner3d.completed.v2",JSON.stringify(records));
  },completedRecords);
  console.log("HEADLESS_STAGE: opening local game page and testing first catalog model");
  await page.goto("http://127.0.0.1:"+address.port+"/",{waitUntil:"domcontentloaded",timeout:15000});
  await page.locator("#startBtn").waitFor({state:"visible",timeout:10000});
  const gameplayComplete=page.waitForEvent("console",{
    predicate:message=>message.type()==="warning"&&message.text().includes("100%: loading overlay hidden"),
    timeout:5000
  });
  const gameplayStarted=Date.now();
  await page.locator("#startBtn").click({timeout:5000});
  await gameplayComplete;
  const gameplayElapsed=Date.now()-gameplayStarted;
  const gameplay=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    return {
      title:document.getElementById("objectTitle")?.textContent||"",
      loaded:canvas.dataset.modelLoaded,
      rendered:canvas.dataset.modelRendered,
      textureLoaded:canvas.dataset.modelTextureLoaded,
      textureCount:Number(canvas.dataset.modelTextureCount||0),
      textureWidth:Number(canvas.dataset.modelTextureWidth||0),
      textureHeight:Number(canvas.dataset.modelTextureHeight||0),
      triangles:Number(canvas.dataset.modelTriangles||0),
      layers:Number(canvas.dataset.modelLayerCount||0),
      maskResolution:Number(canvas.dataset.modelMaskResolution||0),
      dirtPbr:canvas.dataset.modelDirtPbr,
      dryRoughness:Number(canvas.dataset.modelDirtRoughnessDry||0),
      wetRoughness:Number(canvas.dataset.modelDirtRoughnessWet||0),
      cameraFocusCount:Number(canvas.dataset.cameraFocusCount||0),
      cameraResetCount:Number(canvas.dataset.cameraResetCount||0),
      activeTool:document.getElementById("toolWheel")?.dataset.activeTool||"",
      overlayVisible:document.getElementById("loadOverlay")?.classList.contains("visible"),
      progressLabel:document.getElementById("loadLabel")?.textContent||"",
      progressPercent:document.getElementById("loadPercent")?.textContent||""
    };
  });
  assert.equal(gameplay.title,gameplayModel.title,"Unexpected gameplay model selected");
  assert.equal(gameplay.loaded,"true","Gameplay model did not reach the canvas");
  assert.equal(gameplay.rendered,"true","WebGL did not render the gameplay model");
  assert.equal(gameplay.textureLoaded,"true","Original diffuse map was not verified");
  assert.ok(gameplay.textureCount>0,"No original diffuse textures were attached");
  assert.ok(gameplay.textureWidth>0&&gameplay.textureHeight>0,"Diffuse texture image has no decoded dimensions");
  assert.ok(gameplay.textureWidth<=1024&&gameplay.textureHeight<=1024,"Diffuse texture was not limited to 1K");
  assert.ok(gameplay.triangles>0&&gameplay.triangles<=25000,"Runtime triangle count is outside the limit");
  assert.ok(gameplay.layers>0,"Gameplay dirt masks were not initialized");
  assert.equal(gameplay.maskResolution,1024,"Dirt mask resolution is not 1024x1024");
  assert.equal(gameplay.dirtPbr,"true","Dirt PBR roughness and bump maps were not attached");
  assert.equal(gameplay.dryRoughness,1,"Dry crust roughness must be 1.0");
  assert.ok(Math.abs(gameplay.wetRoughness-.15)<.001,"Wet dirt roughness must be 0.15");
  assert.equal(gameplay.overlayVisible,false,"Gameplay loading overlay remained visible");
  assert.equal(gameplay.progressLabel,"Готово","Gameplay loading state did not complete");
  assert.equal(gameplay.progressPercent,"100%","Gameplay progress did not reach 100%");
  assert.ok(gameplayElapsed<2000,"First model did not open within two seconds: "+gameplayElapsed+" ms");

  console.log("HEADLESS_STAGE: clearing first-run tutorial overlay");
  const tutorialCleared=await page.evaluate(()=>{
    const popover=document.getElementById("tutPopover");
    const dimmer=document.getElementById("tutDimmer");
    popover?.classList.remove("active");
    dimmer?.classList.remove("active");
    document.querySelectorAll(".tut-focus,.tut-layer-up").forEach(element=>{
      element.classList.remove("tut-focus","tut-layer-up");
    });
    document.querySelectorAll(".stage-reveal").forEach(element=>element.classList.add("visible"));
    return Boolean(popover&&dimmer);
  });
  assert.equal(tutorialCleared,true,"Tutorial overlay elements were not found");
  console.log("HEADLESS_STAGE: testing tool and camera shortcuts");
  await page.keyboard.press("2");
  assert.equal(await page.locator("#toolWheel").getAttribute("data-active-tool"),"brush","Key 2 did not select the brush");
  await page.keyboard.press("1");
  assert.equal(await page.locator("#toolWheel").getAttribute("data-active-tool"),"water","Key 1 did not select water");
  const canvasBox=await page.locator("#cleanCanvas").boundingBox();
  await page.mouse.move(canvasBox.x+canvasBox.width/2,canvasBox.y+canvasBox.height/2);
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0,120);
  await page.keyboard.up("Alt");
  assert.equal(await page.locator("#toolWheel").getAttribute("data-active-tool"),"brush","Alt+wheel did not switch tools");
  await page.mouse.dblclick(canvasBox.x+canvasBox.width/2,canvasBox.y+canvasBox.height/2,{delay:80});
  await page.waitForTimeout(100);
  const focusCount=Number(await page.locator("#cleanCanvas").getAttribute("data-camera-focus-count")||0);
  assert.ok(focusCount>0,"Double-click did not focus the clicked model surface");
  await page.keyboard.press("r");
  await page.waitForTimeout(80);
  const resetCount=Number(await page.locator("#cleanCanvas").getAttribute("data-camera-reset-count")||0);
  assert.ok(resetCount>0,"R did not reset the camera");
  await page.locator("#resetCameraBtn").evaluate(button=>button.click());
  console.log("HEADLESS_STAGE: opening collection");
  await page.locator("#collectionBtn").evaluate(button=>button.click());
  await page.locator("#collectionModal.active").waitFor({state:"visible",timeout:5000});
  await page.locator(".collection-view").first().waitFor({state:"visible",timeout:10000});
  const previewComplete=page.waitForEvent("console",{
    predicate:message=>message.type()==="warning"&&message.text().includes("100%: loading overlay hidden"),
    timeout:5000
  });
  const previewStarted=Date.now();
  const barrelCard=page.locator(".collection-card").filter({hasText:completedModel.title});
  await barrelCard.locator(".collection-view").evaluate(button=>button.click());
  console.log("HEADLESS_STAGE: waiting for original-texture Barrel collection preview");
  await previewComplete;
  const previewElapsed=Date.now()-previewStarted;
  const preview=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    return {
      title:document.getElementById("objectTitle")?.textContent||"",
      loaded:canvas.dataset.modelLoaded,
      rendered:canvas.dataset.modelRendered,
      textureLoaded:canvas.dataset.modelTextureLoaded,
      textureCount:Number(canvas.dataset.modelTextureCount||0),
      textureWidth:Number(canvas.dataset.modelTextureWidth||0),
      textureHeight:Number(canvas.dataset.modelTextureHeight||0),
      layers:Number(canvas.dataset.modelLayerCount||0),
      maskResolution:Number(canvas.dataset.modelMaskResolution||0),
      overlayVisible:document.getElementById("loadOverlay")?.classList.contains("visible"),
      progressPercent:document.getElementById("loadPercent")?.textContent||""
    };
  });
  assert.equal(preview.title,completedModel.title,"Collection preview opened the wrong item");
  assert.equal(preview.loaded,"true","Collection preview did not render");
  assert.equal(preview.rendered,"true","Collection preview did not render through WebGL");
  assert.equal(preview.textureLoaded,"true","Collection preview lost original diffuse textures");
  assert.ok(preview.textureCount>0,"Collection preview has no diffuse texture maps");
  assert.ok(preview.textureWidth>0&&preview.textureHeight>0,"Collection preview texture was not decoded");
  assert.ok(preview.textureWidth<=1024&&preview.textureHeight<=1024,"Collection preview texture exceeds 1K");
  assert.equal(preview.layers,0,"Clean collection preview should not create dirt masks");
  assert.equal(preview.maskResolution,0,"Clean collection preview unexpectedly created a dirt mask");
  assert.equal(preview.overlayVisible,false,"Collection preview loading overlay remained visible");
  assert.equal(preview.progressPercent,"100%","Collection preview did not reach 100%");
  assert.ok(previewElapsed<2000,"Collection preview took too long to load: "+previewElapsed+" ms");

  const texturedCacheRequests=requests.filter(url=>url.includes("/assets/models/textured-cache/"));
  assert.ok(texturedCacheRequests.some(url=>url.endsWith(gameplayModel.localTexturedAsset)),"The first Vintage Pocket Watch did not load its local original-texture GLB");
  assert.ok(texturedCacheRequests.some(url=>url.endsWith(completedModel.localTexturedAsset)),"Collection did not load the original textured Barrel GLB");
  assert.deepEqual(errors,[],"Browser console contains errors: "+errors.join(" | "));
  assert.deepEqual(missing,[],"Browser received 404 responses: "+missing.join(" | "));
  assert.deepEqual(badResponses,[],"Browser received failed HTTP responses: "+badResponses.join(" | "));
  assert.deepEqual(failedRequests,[],"Browser requests failed: "+failedRequests.join(" | "));
  assert.ok(!requests.some(url=>url.includes("assets/models/fast-start")),"Obsolete texture-free GLB was still requested");
  assert.ok(!requests.some(url=>url.includes("api.polyhaven.com")),"Verified local startup and collection caches should not need a live API request");
  console.log(JSON.stringify({
    status:"passed",
    firstModelId:gameplayModel.apiId,
    starterCacheCount:models.slice(0,5).filter(model=>model.localTexturedAsset).length,
    gameplayElapsedMs:gameplayElapsed,
    gameplay,
    previewElapsedMs:previewElapsed,
    preview,
    embeddedTextureChecks,
    texturedCacheRequests,
    consoleErrors:errors,
    consoleWarnings:warnings,
    notFound:missing,
    badResponses,
    failedRequests,
    requestCount:requests.length
  },null,2));
} catch (error) {
  console.error("HEADLESS_BROWSER_DIAGNOSTICS",JSON.stringify({
    models:models.map(model=>model.apiId),
    errors,
    failedRequests,
    missing,
    badResponses,
    requests,
    body:await page?.locator("body").innerText().catch(()=>"")
  },null,2));
  throw error;
} finally {
  clearTimeout(watchdog);
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolveServer=>server.close(resolveServer));
}
