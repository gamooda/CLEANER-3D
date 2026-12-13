import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,stat} from "node:fs/promises";
import {extname,resolve,sep} from "node:path";
import {chromium} from "playwright";

const root=process.cwd();
const catalog=JSON.parse(await readFile(resolve(root,"catalog.json"),"utf8"));
const appSource=await readFile(resolve(root,"app.js"),"utf8");
assert.ok(appSource.includes("BRUSH_WORLD_RADIUS_RATIO = .028"),"Brush world radius was not reduced");
assert.ok(appSource.includes('TOOL_GROWTH_STORAGE_KEY = "cleaner3d.toolGrowth.v1"'),"Persistent tool growth storage key is missing");
assert.ok(appSource.includes("TOOL_GROWTH_MAX_MULTIPLIER = 1.72"),"Maximum tool radius progression is missing");
assert.ok(appSource.includes("awardToolGrowth(\"water\",result.wetAdded)")&&appSource.includes("awardToolGrowth(\"brush\",result.scrubbed)"),"Water and brush growth must be earned from actual cleaned area");
assert.ok(appSource.includes("function getToolRadiusMultiplier(tool)")&&appSource.includes("refreshToolGrowthCursor()"),"Tool radius progression and cursor update are missing");
assert.ok(appSource.includes("Math.pow(1.0-distance/radius,2.0)"),"Brush radial falloff is missing");
assert.ok(appSource.includes("function smoothstepMask"),"Smooth wet/dirt mask transitions are missing");
assert.ok(appSource.includes("colorTexture.minFilter=THREE.LinearFilter"),"Color mask must use linear filtering");
assert.ok(appSource.includes("surfaceTexture.minFilter=THREE.LinearFilter"),"Surface mask must use linear filtering");
assert.ok(appSource.includes("colorTexture.generateMipmaps=false")&&appSource.includes("surfaceTexture.generateMipmaps=false"),"Mask mipmaps must be disabled");
assert.ok(!appSource.includes("NearestFilter")&&!appSource.includes("alphaTest:"),"Mask uses a hard sampling or alpha cutoff");
assert.ok(!appSource.includes("hasDryEdge"),"The artificial wet edge rim must be removed");
assert.ok(!appSource.includes("function updatePartTooltip"),"Technical mesh hover tooltip must remain removed");
assert.ok(appSource.includes("files.tonemapped?.url")&&appSource.includes("scene.backgroundBlurriness=.16"),"The softly blurred Poly Haven JPG panorama is not configured");
assert.ok(appSource.includes("function isTransparentSurfaceMaterial")&&appSource.includes("hiddenByGlass"),"Glass-occluded polygons are not excluded from dirt masks");
assert.ok(appSource.includes("material.opacity<.95")||appSource.includes("opacity<.95"),"Transparent material opacity is not considered");
assert.ok(appSource.includes("transmission>0"),"Material transmission is not considered");
assert.ok(appSource.includes("function renderDrum()")&&appSource.includes("function initDrumControls()"),"Inertial 3D part drum is missing");

const models=catalog.models||[];
const requiredStarterIds=["vintage_pocket_watch","medical_box","jug_01","metal_jug","bench_vice_01"];
assert.ok(models.length>=7,"Catalog has too few models");
assert.equal(catalog.requiresDiffuseTexture,true,"Diffuse/albedo maps must be mandatory");
assert.deepEqual(models.slice(0,5).map(model=>model.apiId),requiredStarterIds,"The first five Poly Haven models must remain first");
assert.ok(models.every(model=>model.diffuseTexture&&model.include?.[model.diffuseTexture]),"Every model must have a verified original diffuse map");
assert.ok(models.every(model=>!model.localTexturedAsset&&!model.fastAsset&&!model.fastStart),"Local and texture-free model fallbacks must be removed");
const htmlSource=await readFile(resolve(root,"index.html"),"utf8");
const styleSource=await readFile(resolve(root,"style.css"),"utf8");
assert.ok(htmlSource.includes('class="load-icon"')&&!htmlSource.includes('class="loader-ring"'),"Loading panel must use a static icon instead of a spinner");
assert.ok(styleSource.includes(".load-icon{")&&styleSource.includes(".loader-ring{display:none!important;animation:none!important}"),"Static loading icon styles or spinner removal are missing");
assert.ok(styleSource.includes(".tut-layer-up{z-index:60!important;filter:none!important}")&&!styleSource.includes(".tut-layer-up{position:relative"),"Tutorial highlighting must not alter HUD positioning");
assert.ok(styleSource.includes(".tut-focus{z-index:62;filter:none!important;")&&!styleSource.includes(".tut-focus{position:relative"),"Tutorial focus must not alter target positioning");
assert.ok(styleSource.includes("var(--cursor-diameter,36px)"),"Custom cursor must reflect tool radius upgrades");
const gameplayModel=models[0];
const completedModel=models.find(model=>model.apiId==="Barrel_02");
assert.ok(completedModel,"Barrel 02 must remain in the catalog");
const completedRecord={
  id:completedModel.id,
  title:completedModel.title,
  source:completedModel.source,
  sourceUrl:completedModel.sourceUrl,
  apiId:completedModel.apiId,
  asset:completedModel.asset,
  include:completedModel.include,
  triangles:completedModel.triangles,
  category:completedModel.category,
  thumbnail:completedModel.thumbnail
};

const watchdog=setTimeout(()=>{
  console.error("HEADLESS_TEST_WATCHDOG: browser test exceeded 55 seconds");
  process.exit(2);
},100000);
const mime={
  ".html":"text/html; charset=utf-8",
  ".js":"text/javascript; charset=utf-8",
  ".css":"text/css; charset=utf-8",
  ".json":"application/json; charset=utf-8",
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
    if (url.includes("artist_workshop_1k.hdr")) {
      warnings.push("Artist Workshop HDRI failed; studio fallback is active: "+error);
      return;
    }
    failedRequests.push(url+" ("+error+")");
  });
  page.on("response",response=>{
    const url=response.url();
    if (response.status()===404) missing.push(url);
    if (response.status()>=400) badResponses.push(url+" ("+response.status()+")");
  });
  await page.addInitScript(({record,growth})=>{
    localStorage.setItem("cleaner3d.completed.v2",JSON.stringify([record]));
    localStorage.setItem("cleaner3d.toolGrowth.v1",JSON.stringify(growth));
  },{record:completedRecord,growth:{water:60000,brush:90000}});
  await page.goto("http://127.0.0.1:"+address.port+"/",{waitUntil:"domcontentloaded",timeout:15000});
  await page.locator("#startBtn").waitFor({state:"visible",timeout:10000});
  console.log("HEADLESS_STAGE: loading the first original Poly Haven model "+gameplayModel.apiId);
  const gameplayComplete=page.waitForEvent("console",{
    predicate:message=>message.type()==="warning"&&message.text().includes("100%: loading overlay hidden"),
    timeout:25000
  });
  gameplayComplete.catch(()=>{});
  const gameplayStarted=Date.now();
  await page.locator("#startBtn").click({timeout:5000});
  await page.waitForFunction(()=>document.body.classList.contains("is-model-loading"),null,{timeout:5000,polling:50});
  await page.waitForTimeout(420);
  const loadingHud=await page.evaluate(()=>({
    loading:document.body.classList.contains("is-model-loading"),
    topbarPointerEvents:getComputedStyle(document.getElementById("topbarStage")).pointerEvents,
    captionOpacity:getComputedStyle(document.getElementById("objectCaption")).opacity,
    wheelPointerEvents:getComputedStyle(document.getElementById("wheelStage")).pointerEvents,
    instructionOpacity:getComputedStyle(document.getElementById("liveInstruction")).opacity,
    hudInlineOpacity:document.getElementById("hudLayer").style.opacity,
    hudInlinePriority:document.getElementById("hudLayer").style.getPropertyPriority("opacity")
  }));
  assert.equal(loadingHud.loading,true,"HUD was not hidden while the model loaded");
  assert.equal(loadingHud.topbarPointerEvents,"none","Topbar remained interactive during loading");
  assert.equal(loadingHud.wheelPointerEvents,"none","Tool wheel remained interactive during loading");
  assert.equal(loadingHud.captionOpacity,"0","Object caption remained visible during loading");
  assert.equal(loadingHud.hudInlineOpacity,"0","HUD opacity was not set to hidden during loading");
  assert.equal(loadingHud.hudInlinePriority,"important","HUD hide must override all styles during loading");
  await gameplayComplete;
  const gameplayElapsed=Date.now()-gameplayStarted;
  await page.waitForFunction(()=>document.getElementById("cleanCanvas")?.dataset.environmentBackgroundLoaded==="true",null,{timeout:16000,polling:100});
  await page.waitForTimeout(280);
  await page.waitForFunction(()=>document.getElementById("tutPopover")?.classList.contains("active"),null,{timeout:2000,polling:50});
  await page.locator("#tutNext").click();
  const tutorialStepTwo=await page.evaluate(()=>{
    const node=document.getElementById("wheelStage");
    const style=getComputedStyle(node);
    const rect=node.getBoundingClientRect();
    return {position:style.position,top:rect.top,bottom:style.bottom,left:rect.left,zIndex:style.zIndex,viewportHeight:window.innerHeight};
  });
  assert.equal(tutorialStepTwo.position,"absolute","Tool selector lost its absolute positioning during tutorial step 2");
  assert.ok(Number.parseFloat(tutorialStepTwo.bottom)>0&&tutorialStepTwo.top>tutorialStepTwo.viewportHeight/2,"Tool selector left the bottom-center position during tutorial step 2");
  await page.locator("#tutNext").click();
  const tutorialStepThree=await page.evaluate(()=>{
    const collection=document.getElementById("collectionStage");
    const next=document.getElementById("nextStage");
    const collectionStyle=getComputedStyle(collection);
    const nextStyle=getComputedStyle(next);
    const collectionRect=collection.getBoundingClientRect();
    const nextRect=next.getBoundingClientRect();
    return {
      collectionPosition:collectionStyle.position,
      collectionTop:collectionStyle.top,
      collectionRight:collectionStyle.right,
      collectionX:collectionRect.left,
      nextPosition:nextStyle.position,
      nextBottom:nextStyle.bottom,
      nextRight:nextStyle.right,
      nextY:nextRect.top,
      viewportHeight:window.innerHeight,
      viewportWidth:window.innerWidth
    };
  });
  assert.equal(tutorialStepThree.collectionPosition,"absolute","Collection button lost its absolute positioning during tutorial step 3");
  assert.ok(Number.parseFloat(tutorialStepThree.collectionTop)>0&&Number.parseFloat(tutorialStepThree.collectionRight)>0&&tutorialStepThree.collectionX>tutorialStepThree.viewportWidth/2,"Collection button left the upper-right corner during tutorial step 3");
  assert.equal(tutorialStepThree.nextPosition,"absolute","Next button lost its absolute positioning during tutorial step 3");
  assert.ok(Number.parseFloat(tutorialStepThree.nextBottom)>0&&Number.parseFloat(tutorialStepThree.nextRight)>0&&tutorialStepThree.nextY>tutorialStepThree.viewportHeight/2,"Next button left the bottom-right corner during tutorial step 3");
  await page.evaluate(()=>{
    document.getElementById("tutPopover")?.classList.remove("active");
    document.getElementById("tutDimmer")?.classList.remove("active");
    document.querySelectorAll(".tut-focus,.tut-layer-up").forEach(element=>element.classList.remove("tut-focus","tut-layer-up"));
    document.querySelectorAll(".stage-reveal").forEach(element=>element.classList.add("visible"));
  });
  await page.waitForFunction(()=>{
    const bar=document.getElementById("topbarStage");
    const wheel=document.getElementById("wheelStage");
    return Number(getComputedStyle(bar).opacity)>.98&&Number(getComputedStyle(wheel).opacity)>.98;
  },null,{timeout:2500,polling:50});
  const gameplay=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    const caption=document.getElementById("objectCaption");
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
      partCount:Number(canvas.dataset.modelPartCount||0),
      partRows:document.querySelectorAll("#drumStage .part-row").length,
      partNames:[...document.querySelectorAll("#drumStage .part-name")].map(node=>node.textContent),
      drumLoop:document.getElementById("drumViewport")?.dataset.loop||"",
      sourceLink:document.getElementById("sourceLink")?.href||"",
      ratioTagPresent:Boolean(document.getElementById("cursorRatioTag")),
      maskResolution:Number(canvas.dataset.modelMaskResolution||0),
      maskUploads:Number(canvas.dataset.maskUploadCount||0),
      arcToolCount:document.querySelectorAll("#toolWheel .tool-node").length,
      waterActive:document.getElementById("btnWater")?.classList.contains("active"),
      brushActive:document.getElementById("btnBrush")?.classList.contains("active"),
      toastIconPresent:Boolean(document.getElementById("toastIcon")),
      partTooltipPresent:Boolean(document.getElementById("partTooltip")),
      dirtPbr:canvas.dataset.modelDirtPbr,
      dryRoughness:Number(canvas.dataset.modelDirtRoughnessDry||0),
      wetRoughness:Number(canvas.dataset.modelDirtRoughnessWet||0),
      environment:canvas.dataset.environmentLoaded||"",
      environmentBlur:canvas.dataset.environmentBackgroundBlur||"",
      backgroundLoaded:canvas.dataset.environmentBackgroundLoaded||"",
      backgroundWidth:Number(canvas.dataset.environmentBackgroundWidth||0),
      backgroundHeight:Number(canvas.dataset.environmentBackgroundHeight||0),
      backgroundFormat:canvas.dataset.environmentBackgroundFormat||"",
      toastFontSize:Number.parseFloat(getComputedStyle(document.getElementById("softToast")).fontSize),
      instructionFontSize:Number.parseFloat(getComputedStyle(document.getElementById("liveInstruction")).fontSize),
      instructionIcon:Boolean(document.getElementById("instructionIcon")?.querySelector("svg")),
      instructionMessage:document.getElementById("liveInstructionText")?.textContent||"",
      raycastCount:Number(canvas.dataset.raycastCount||0),
      cameraFocusCount:Number(canvas.dataset.cameraFocusCount||0),
      cameraResetCount:Number(canvas.dataset.cameraResetCount||0),
      activeTool:document.getElementById("toolWheel")?.dataset.activeTool||"",
      overlayVisible:document.getElementById("loadOverlay")?.classList.contains("visible"),
      progressLabel:document.getElementById("loadLabel")?.textContent||"",
      progressPercent:document.getElementById("loadPercent")?.textContent||"",
      loadingHud:document.body.classList.contains("is-model-loading"),
      captionLeft:caption.getBoundingClientRect().left,
      captionTop:caption.getBoundingClientRect().top,
      topbarOpacity:getComputedStyle(document.getElementById("topbarStage")).opacity,
      wheelOpacity:getComputedStyle(document.getElementById("wheelStage")).opacity
    };
  });
  assert.equal(gameplay.title,gameplayModel.title,"Unexpected first gameplay model");
  assert.equal(gameplay.loaded,"true","First model did not reach the canvas");
  assert.equal(gameplay.rendered,"true","WebGL did not render the first model");
  assert.equal(gameplay.textureLoaded,"true","Original diffuse texture did not load");
  assert.ok(gameplay.textureCount>0,"No original diffuse textures were attached");
  assert.ok(gameplay.textureWidth>0&&gameplay.textureHeight>0,"Diffuse texture was not decoded");
  assert.ok(gameplay.textureWidth<=1024&&gameplay.textureHeight<=1024,"Diffuse texture was not limited to 1K");
  assert.ok(gameplay.triangles>0&&gameplay.triangles<=25000,"Runtime triangle count is outside the limit");
  assert.ok(gameplay.layers>0,"Gameplay dirt masks were not initialized");
  assert.ok(gameplay.partCount>0,"Logical model details were not created");
  assert.ok(gameplay.partRows>0,"3D detail drum was not rendered");
  assert.ok(gameplay.partNames.every(name=>!/[A-Za-z]/.test(name)),"The detail drum contains technical English mesh names: "+gameplay.partNames.join(", "));
  assert.ok(gameplay.sourceLink.includes("polyhaven.com/a/"+gameplayModel.apiId),"Current model source link does not point to Poly Haven");
  assert.equal(gameplay.ratioTagPresent,true,"Cursor percentage badge is missing");
  assert.equal(gameplay.arcToolCount,2,"The tool selector must contain exactly two arc icons");
  assert.equal(gameplay.waterActive,true,"Water icon should be active initially");
  assert.equal(gameplay.brushActive,false,"Brush icon should start inactive");
  assert.equal(gameplay.toastIconPresent,true,"Game notification icon is missing");
  assert.equal(gameplay.partTooltipPresent,false,"Technical mesh tooltip must not be rendered near the cursor");
  assert.equal(gameplay.maskResolution,512,"Dirt mask resolution is not 512x512");
  assert.ok(gameplay.maskUploads>0,"Initial dirt texture upload did not occur");
  assert.equal(gameplay.dirtPbr,"true","Dirt PBR roughness and bump maps were not attached");
  assert.equal(gameplay.dryRoughness,1,"Dry crust roughness must be 1.0");
  assert.ok(Math.abs(gameplay.wetRoughness-.1)<.001,"Wet dirt roughness must be 0.10");
  assert.ok(["true","fallback"].includes(gameplay.environment),"Artist Workshop HDRI or its fallback did not initialize");
  assert.equal(gameplay.environmentBlur,"0.16","Background blur must use the soft depth-of-field setting");
  assert.equal(gameplay.backgroundLoaded,"true","Artist Workshop tonemapped JPG background did not load");
  assert.equal(gameplay.backgroundFormat,"jpg","Workshop background must use the tonemapped JPG panorama");
  assert.ok(gameplay.backgroundWidth>=2048&&gameplay.backgroundWidth<=4096,"Workshop JPG panorama must be at least 2K and capped at 4K");
  assert.ok(gameplay.backgroundHeight>=1024,"Workshop JPG panorama height is too small");
  assert.ok(gameplay.toastFontSize>=16,"Game toast text is too small");
  assert.ok(gameplay.instructionFontSize>=16,"Top-center game instruction is too small");
  assert.equal(gameplay.instructionIcon,true,"Top-center instruction status icon is missing");
  assert.ok(gameplay.instructionMessage.length>0,"Top-center instruction message is missing");
  assert.equal(gameplay.overlayVisible,false,"Loading overlay remained visible");
  assert.equal(gameplay.loadingHud,false,"Workspace HUD was not restored after loading");
  assert.ok(Number(gameplay.topbarOpacity)>.9&&Number(gameplay.wheelOpacity)>.9,"Workspace HUD did not fade back in");
  assert.equal(gameplay.progressLabel,"Готово","Loading state did not complete");
  assert.equal(gameplay.progressPercent,"100%","Progress did not reach 100%");
  assert.ok(gameplay.captionLeft<40&&gameplay.captionTop>=50,"Object card is not in the upper-left corner");
  assert.ok(gameplayElapsed<22000,"First model failed to finish within the rendering and mask initialization budget: "+gameplayElapsed+" ms");

  console.log("HEADLESS_STAGE: dismissing the first-run tutorial");
  const tutorialCleared=await page.evaluate(()=>{
    const popover=document.getElementById("tutPopover");
    const dimmer=document.getElementById("tutDimmer");
    popover?.classList.remove("active");
    dimmer?.classList.remove("active");
    document.querySelectorAll(".tut-focus,.tut-layer-up").forEach(element=>element.classList.remove("tut-focus","tut-layer-up"));
    document.querySelectorAll(".stage-reveal").forEach(element=>element.classList.add("visible"));
    return Boolean(popover&&dimmer);
  });
  assert.equal(tutorialCleared,true,"First-run tutorial elements were not found");
  await page.waitForTimeout(320);
  console.log("HEADLESS_STAGE: testing tools, focus and camera reset");
  await page.keyboard.press("2");
  assert.equal(await page.locator("#toolWheel").getAttribute("data-active-tool"),"brush","Key 2 did not select the brush");
  assert.equal(await page.locator("#btnBrush").getAttribute("aria-pressed"),"true","Brush icon did not receive the active state");
  await page.keyboard.press("1");
  assert.equal(await page.locator("#toolWheel").getAttribute("data-active-tool"),"water","Key 1 did not select water");
  assert.equal(await page.locator("#btnWater").getAttribute("aria-pressed"),"true","Water icon did not receive the active state");
  await page.locator("#btnBrush").click();
  assert.equal(await page.locator("#toolWheel").getAttribute("data-active-tool"),"brush","Clicking the brush arc node did not select it");
  await page.locator("#btnWater").click();
  assert.equal(await page.locator("#toolWheel").getAttribute("data-active-tool"),"water","Clicking the water arc node did not select it");
  const canvasBox=await page.locator("#cleanCanvas").boundingBox();
  const centerX=canvasBox.x+canvasBox.width/2;
  const centerY=canvasBox.y+canvasBox.height/2;
  await page.mouse.click(centerX,centerY);
  await page.waitForFunction(()=>Number(document.getElementById("cleanCanvas").dataset.lastBrushRadiusWorld||0)>0,null,{timeout:2500,polling:50});
  const brushBeforeZoom=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    return {world:Number(canvas.dataset.lastBrushRadiusWorld),ratio:Number(canvas.dataset.brushWorldRatio),pixels:Number(canvas.dataset.lastBrushRadiusPixels)};
  });
  await page.mouse.wheel(0,640);
  await page.waitForTimeout(300);
  const beforeSecondStamp=await page.evaluate(()=>Number(document.getElementById("cleanCanvas").dataset.raycastCount||0));
  await page.mouse.click(centerX,centerY);
  await page.waitForFunction(count=>Number(document.getElementById("cleanCanvas").dataset.raycastCount||0)>count,beforeSecondStamp,{timeout:2500,polling:50});
  await page.waitForFunction(()=>Number(document.getElementById("cleanCanvas").dataset.lastBrushRadiusWorld||0)>0,null,{timeout:1000,polling:50});
  const brushAfterZoom=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    return {world:Number(canvas.dataset.lastBrushRadiusWorld),ratio:Number(canvas.dataset.brushWorldRatio),pixels:Number(canvas.dataset.lastBrushRadiusPixels)};
  });
  assert.equal(brushBeforeZoom.world,brushAfterZoom.world,"Brush world size changed after zooming the camera");
  assert.equal(brushBeforeZoom.ratio,.028,"Brush size was not reduced to the compact world-space ratio");
  assert.ok(brushBeforeZoom.pixels>=3.5&&brushBeforeZoom.pixels<=28,"Projected UV brush radius is outside its compact limits");
  assert.equal(await page.locator("#partTooltip").count(),0,"Technical mesh tooltip must be absent");
  await page.mouse.click(centerX,centerY,{button:"right"});
  await page.waitForFunction(()=>document.getElementById("cursorRatioTag")?.classList.contains("visible"),null,{timeout:2500,polling:50});
  const ratioText=await page.locator("#cursorRatioTag").innerText();
  assert.match(ratioText,/\d+%\s*\/\s*\d+%/,"Right-click did not show the cleaned/remaining percentage badge");
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0,120);
  await page.keyboard.up("Alt");
  assert.equal(await page.locator("#toolWheel").getAttribute("data-active-tool"),"brush","Alt+wheel did not switch tools");
  await page.mouse.dblclick(canvasBox.x+canvasBox.width/2,canvasBox.y+canvasBox.height/2,{delay:80});
  await page.waitForFunction(()=>Number(document.getElementById("cleanCanvas").dataset.cameraFocusCount||0)>0,null,{timeout:2500,polling:50});
  await page.keyboard.press("r");
  await page.waitForFunction(()=>Number(document.getElementById("cleanCanvas").dataset.cameraResetCount||0)>0,null,{timeout:1500,polling:50});
  const pointerDiagnostics=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    return {raycasts:Number(canvas.dataset.raycastCount||0),focus:Number(canvas.dataset.cameraFocusCount||0),reset:Number(canvas.dataset.cameraResetCount||0)};
  });
  assert.ok(pointerDiagnostics.raycasts>0,"RAF raycast scheduler did not run");

  console.log("HEADLESS_STAGE: verifying saved water and brush radius upgrades");
  await page.locator("#btnWater").click();
  await page.waitForTimeout(120);
  const waterGrowth=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    return {
      xp:Number(canvas.dataset.waterToolXp||0),
      multiplier:Number(canvas.dataset.waterRadiusMultiplier||1),
      diameter:Number.parseFloat(getComputedStyle(document.getElementById("customCursor")).getPropertyValue("--cursor-diameter"))
    };
  });
  assert.ok(waterGrowth.xp>=60000,"Saved water upgrade XP was not loaded");
  assert.ok(waterGrowth.multiplier>1&&waterGrowth.diameter>36,"Water upgrade did not enlarge the cursor");
  await page.locator("#btnBrush").click();
  await page.waitForTimeout(120);
  const brushGrowth=await page.evaluate(()=>{
    const canvas=document.getElementById("cleanCanvas");
    return {
      xp:Number(canvas.dataset.brushToolXp||0),
      multiplier:Number(canvas.dataset.brushRadiusMultiplier||1),
      activeMultiplier:Number(canvas.dataset.activeToolRadiusMultiplier||1),
      diameter:Number.parseFloat(getComputedStyle(document.getElementById("customCursor")).getPropertyValue("--cursor-diameter"))
    };
  });
  console.log("TOOL_GROWTH_DIAGNOSTICS",JSON.stringify({waterGrowth,brushGrowth}));
  assert.ok(brushGrowth.xp>=90000,"Saved cleaning upgrade XP was not loaded");
  assert.ok(brushGrowth.multiplier>waterGrowth.multiplier,"Cleaning tool did not keep its independent upgrade level");
  assert.ok(brushGrowth.activeMultiplier>waterGrowth.multiplier&&brushGrowth.diameter>waterGrowth.diameter,"Cursor did not follow the active cleaning radius");
  await page.evaluate(()=>window.dispatchEvent(new Event("pagehide")));
  const persistedGrowth=await page.evaluate(()=>JSON.parse(localStorage.getItem("cleaner3d.toolGrowth.v1")||"{}"));
  assert.ok(Number(persistedGrowth.water)>=60000,"Water upgrade did not persist in localStorage");
  assert.ok(Number(persistedGrowth.brush)>=90000,"Cleaning upgrade did not persist in localStorage");

  console.log("HEADLESS_STAGE: opening the collection and loading a clean preview");
  await page.locator("#collectionBtn").evaluate(button=>button.click());
  await page.locator("#collectionModal.active").waitFor({state:"visible",timeout:5000});
  await page.locator(".collection-view").first().waitFor({state:"visible",timeout:10000});
  const previewComplete=page.waitForEvent("console",{
    predicate:message=>message.type()==="warning"&&message.text().includes("100%: loading overlay hidden"),
    timeout:35000
  });
  previewComplete.catch(()=>{});
  const previewStarted=Date.now();
  const barrelCard=page.locator(".collection-card").filter({hasText:completedModel.title});
  await barrelCard.locator(".collection-view").evaluate(button=>button.click());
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
      layers:Number(canvas.dataset.modelLayerCount||0),
      maskResolution:Number(canvas.dataset.modelMaskResolution||0),
      overlayVisible:document.getElementById("loadOverlay")?.classList.contains("visible"),
      loadingHud:document.body.classList.contains("is-model-loading"),
      progressPercent:document.getElementById("loadPercent")?.textContent||""
    };
  });
  assert.equal(preview.title,completedModel.title,"Collection preview opened the wrong model");
  assert.equal(preview.loaded,"true","Collection preview did not load");
  assert.equal(preview.rendered,"true","Collection preview did not render through WebGL");
  assert.equal(preview.textureLoaded,"true","Collection preview lost its original diffuse map");
  assert.ok(preview.textureCount>0,"Collection preview has no original diffuse texture");
  assert.equal(preview.layers,0,"Clean collection preview should not create dirt masks");
  assert.equal(preview.maskResolution,0,"Clean preview unexpectedly created a dirt mask");
  assert.equal(preview.overlayVisible,false,"Collection loading overlay remained visible");
  assert.equal(preview.loadingHud,false,"Workspace HUD did not return after collection preview");
  assert.equal(preview.progressPercent,"100%","Collection preview did not reach 100%");
  assert.ok(previewElapsed<15000,"Collection preview failed to finish after its 12 second resource deadline: "+previewElapsed+" ms");

  const firstApiRequest=requests.some(url=>url.includes("/files/"+gameplayModel.apiId));
  const diffuseRequest=requests.some(url=>url.includes(gameplayModel.apiId+"_diff_1k."));
  assert.equal(firstApiRequest,true,"First model did not request the official Poly Haven API manifest");
  assert.equal(diffuseRequest,true,"First model did not request its original 1K diffuse map");
  assert.ok(!requests.some(url=>url.includes("/assets/models/")),"Obsolete local model files were requested");
  assert.ok(!requests.some(url=>url.endsWith(".hdr")&&!url.includes("artist_workshop_1k.hdr")),"Unexpected environment HDR asset was requested");
  assert.deepEqual(errors,[],"Browser console errors: "+errors.join(" | "));
  assert.deepEqual(missing,[],"Browser returned HTTP 404: "+missing.join(" | "));
  assert.deepEqual(badResponses,[],"Browser returned failed HTTP responses: "+badResponses.join(" | "));
  assert.deepEqual(failedRequests,[],"Browser requests failed: "+failedRequests.join(" | "));
  console.log(JSON.stringify({
    status:"passed",
    firstModelId:gameplayModel.apiId,
    gameplayElapsedMs:gameplayElapsed,
    gameplay,
    pointerDiagnostics,
    previewElapsedMs:previewElapsed,
    preview,
    apiManifestRequested:firstApiRequest,
    diffuseMapRequested:diffuseRequest,
    consoleErrors:errors,
    consoleWarnings:warnings,
    notFound:missing,
    badResponses,
    failedRequests,
    requestCount:requests.length
  },null,2));
} catch (error) {
  console.error("HEADLESS_BROWSER_ERROR",error?.stack||String(error));
  console.error("HEADLESS_BROWSER_DIAGNOSTICS",JSON.stringify({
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
