import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const $ = id => document.getElementById(id);
const canvas = $("cleanCanvas");
const startBtn = $("startBtn");
const startScreen = $("startScreen");
const customCursor = $("customCursor");
const cursorRatioTag = $("cursorRatioTag");
const iconWaterSVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>';
const iconBrushSVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 3l3 3-9 9-3-3 9-9z"/><path d="M9 12l-4 4c-1.5 1.5-2 3.5-2 5 1.5 0 3.5-.5 5-2l4-4"/></svg>';

const fallbackItems = [
  {id:"mug",title:"Керамическая кружка",source:"Kenney Food Kit • CC0 1.0",asset:"assets/models/mug.glb",sourceUrl:"https://kenney.nl/assets/food-kit"},
  {id:"cup",title:"Чайная чашка",source:"Kenney Food Kit • CC0 1.0",asset:"assets/models/cup.glb",sourceUrl:"https://kenney.nl/assets/food-kit"},
  {id:"pot",title:"Кухонная кастрюля",source:"Kenney Food Kit • CC0 1.0",asset:"assets/models/pot.glb",sourceUrl:"https://kenney.nl/assets/food-kit"},
  {id:"pan",title:"Сковорода",source:"Kenney Food Kit • CC0 1.0",asset:"assets/models/pan.glb",sourceUrl:"https://kenney.nl/assets/food-kit"},
  {id:"plate",title:"Керамическая тарелка",source:"Kenney Food Kit • CC0 1.0",asset:"assets/models/plate.glb",sourceUrl:"https://kenney.nl/assets/food-kit"},
  {id:"bowl",title:"Глубокая миска",source:"Kenney Food Kit • CC0 1.0",asset:"assets/models/bowl.glb",sourceUrl:"https://kenney.nl/assets/food-kit"},
  {id:"knife",title:"Нож повара",source:"Kenney Food Kit • CC0 1.0",asset:"assets/models/cooking-knife.glb",sourceUrl:"https://kenney.nl/assets/food-kit"},
  {id:"glass",title:"Стеклянный стакан",source:"Kenney Food Kit • CC0 1.0",asset:"assets/models/glass.glb",sourceUrl:"https://kenney.nl/assets/food-kit"}
];

let items = [];
let currentIdx = 0;
let currentTool = "water";
let layers = [];
let modelCache = new Map();
let modelPivot;
let painting = false;
let rotating = false;
let pointerId = null;
let previousPointer = {x:0,y:0};
let lastReportedPercent = 0;
let toastTimer = 0;
let ratioTimer = 0;
let highlightUntil = 0;
let highlightActive = false;
let dryToastCooldown = 0;
let stepIdx = 0;
let loadingToken = 0;
const activeWaves = [];

const scene = new THREE.Scene();
scene.background = new THREE.Color("#fcfaf6");

const camera = new THREE.PerspectiveCamera(36,1,.1,100);
camera.position.set(3.25,2.15,4.35);
camera.lookAt(0,.78,0);

const renderer = new THREE.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:"high-performance"});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor("#fcfaf6",1);

scene.add(new THREE.HemisphereLight(0xfff8ee,0x8e7c68,2.15));

const keyLight = new THREE.DirectionalLight(0xfff4e5,3.2);
keyLight.position.set(-3.2,5.5,4.2);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048,2048);
keyLight.shadow.camera.left = -3;
keyLight.shadow.camera.right = 3;
keyLight.shadow.camera.top = 3;
keyLight.shadow.camera.bottom = -3;
keyLight.shadow.bias = -.00015;
keyLight.shadow.normalBias = .025;
keyLight.shadow.radius = 5;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xe2edff,1.1);
fillLight.position.set(4,2.8,-3.2);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xffd9bd,1.35);
rimLight.position.set(0,3.5,-4.5);
scene.add(rimLight);

const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(6,6),
  new THREE.ShadowMaterial({color:0x635444,opacity:.19})
);
shadowPlane.rotation.x = -Math.PI/2;
shadowPlane.position.y = -.012;
shadowPlane.receiveShadow = true;
scene.add(shadowPlane);

modelPivot = new THREE.Group();
scene.add(modelPivot);

const loader = new GLTFLoader();
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();

function resizeRenderer() {
  const box = canvas.getBoundingClientRect();
  const width = Math.max(1,Math.round(box.width));
  const height = Math.max(1,Math.round(box.height));
  renderer.setSize(width,height,false);
  camera.aspect = width/height;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize",resizeRenderer);
resizeRenderer();

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

class DirtLayer {
  constructor(mesh,seed) {
    this.mesh = mesh;
    this.size = 72;
    this.state = new Uint8Array(this.size*this.size);
    this.canvas = document.createElement("canvas");
    this.canvas.width = 512;
    this.canvas.height = 512;
    this.ctx = this.canvas.getContext("2d",{alpha:true});
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
    this.material = new THREE.MeshBasicMaterial({
      map:this.texture,
      transparent:true,
      depthWrite:false,
      side:THREE.DoubleSide,
      polygonOffset:true,
      polygonOffsetFactor:-1
    });
    this.overlay = new THREE.Mesh(mesh.geometry,this.material);
    this.overlay.name = "DirtOverlay";
    this.overlay.renderOrder = 4;
    this.overlay.frustumCulled = mesh.frustumCulled;
    this.overlay.raycast = () => {};
    mesh.add(this.overlay);
    this.highlighted = false;
    this.total = 0;
    this.random = seededRandom(seed);
    this.build();
  }

  build() {
    const rand = this.random;
    const blobs = [];
    for (let i=0;i<23;i++) {
      blobs.push({
        x:4+rand()*(this.size-8),
        y:4+rand()*(this.size-8),
        rx:3.5+rand()*9.5,
        ry:3+rand()*8.5,
        angle:rand()*Math.PI
      });
    }
    for (let y=0;y<this.size;y++) {
      for (let x=0;x<this.size;x++) {
        let influence = 0;
        for (const blob of blobs) {
          const dx=x-blob.x;
          const dy=y-blob.y;
          const ca=Math.cos(blob.angle);
          const sa=Math.sin(blob.angle);
          const rx=(dx*ca-dy*sa)/blob.rx;
          const ry=(dx*sa+dy*ca)/blob.ry;
          influence=Math.max(influence,1-Math.sqrt(rx*rx+ry*ry));
        }
        const grain=rand();
        if ((influence>.08 && grain<influence*.86+.09) || grain<.0025) {
          this.state[y*this.size+x]=1;
          this.total++;
        }
      }
    }
    if (this.total<20) {
      for (let i=0;i<180;i++) {
        const x=Math.floor(rand()*this.size);
        const y=Math.floor(rand()*this.size);
        const index=y*this.size+x;
        if (!this.state[index]) {
          this.state[index]=1;
          this.total++;
        }
      }
    }
    this.draw();
  }

  draw() {
    const ctx=this.ctx;
    const unit=this.canvas.width/this.size;
    ctx.clearRect(0,0,this.canvas.width,this.canvas.height);
    for (let y=0;y<this.size;y++) {
      for (let x=0;x<this.size;x++) {
        const value=this.state[y*this.size+x];
        if (!value) continue;
        const index=y*this.size+x;
        const jitter=((index*17)%11)/30;
        const px=x*unit;
        const py=y*unit;
        const cx=px+unit*.5;
        const cy=py+unit*.5;
        if (this.highlighted) {
          ctx.fillStyle=value===2?"rgba(255,195,93,.96)":"rgba(255,145,38,.96)";
        } else {
          ctx.fillStyle=value===2?"rgba(77,124,148,.84)":"rgba(101,77,59,.86)";
        }
        ctx.beginPath();
        ctx.ellipse(cx,cy,unit*(.53+jitter),unit*(.48+jitter*.5),((index%7)-3)*.08,0,Math.PI*2);
        ctx.fill();
        if (value===2 && index%4===0) {
          ctx.fillStyle="rgba(231,247,255,.72)";
          ctx.beginPath();
          ctx.arc(cx-unit*.12,cy-unit*.14,unit*.13,0,Math.PI*2);
          ctx.fill();
        } else if (this.highlighted) {
          ctx.strokeStyle="rgba(255,246,196,.92)";
          ctx.lineWidth=1.05;
          ctx.strokeRect(px+1.5,py+1.5,unit-3,unit-3);
        } else if (index%9===0) {
          ctx.fillStyle="rgba(52,42,34,.24)";
          ctx.beginPath();
          ctx.arc(cx+unit*.1,cy,unit*.1,0,Math.PI*2);
          ctx.fill();
        }
      }
    }
    this.texture.needsUpdate=true;
  }

  apply(uv,tool) {
    const centerX=uv.x*this.size;
    const centerY=(1-uv.y)*this.size;
    const radius=5.4;
    const xMin=Math.max(0,Math.floor(centerX-radius));
    const xMax=Math.min(this.size-1,Math.ceil(centerX+radius));
    const yMin=Math.max(0,Math.floor(centerY-radius));
    const yMax=Math.min(this.size-1,Math.ceil(centerY+radius));
    const radiusSq=radius*radius;
    let changed=false;
    let dry=false;
    for (let y=yMin;y<=yMax;y++) {
      for (let x=xMin;x<=xMax;x++) {
        const dx=x+.5-centerX;
        const dy=y+.5-centerY;
        if (dx*dx+dy*dy>radiusSq) continue;
        const index=y*this.size+x;
        const value=this.state[index];
        if (tool==="water" && value===1) {
          this.state[index]=2;
          changed=true;
        } else if (tool==="brush" && value===2) {
          this.state[index]=0;
          changed=true;
        } else if (tool==="brush" && value===1) {
          dry=true;
        }
      }
    }
    if (changed) this.draw();
    return {changed,dry};
  }

  counts() {
    let remaining=0;
    let wet=0;
    for (let i=0;i<this.state.length;i++) {
      if (this.state[i]) {
        remaining++;
        if (this.state[i]===2) wet++;
      }
    }
    return {total:this.total,remaining,wet};
  }

  setHighlight(value) {
    this.highlighted=value;
    this.draw();
    this.material.opacity = value ? 0.88 : 1;
  }

  dispose() {
    this.mesh.remove(this.overlay);
    this.texture.dispose();
    this.material.dispose();
  }
}

function createDirtLayers(root,itemIndex) {
  layers=[];
  const meshes=[];
  root.traverse(node => {
    if (node.isMesh && node.geometry && node.geometry.attributes.uv) meshes.push(node);
  });
  let meshIndex=0;
  for (const mesh of meshes) {
    mesh.castShadow=true;
    mesh.receiveShadow=true;
    const layer=new DirtLayer(mesh,(itemIndex+1)*991+(++meshIndex*317));
    mesh.userData.dirtLayer=layer;
    layers.push(layer);
  }
  if (!layers.length) triggerToast("У модели не найдена UV-развёртка для слоя загрязнений");
}

function clearCurrentModel() {
  for (const layer of layers) layer.dispose();
  layers=[];
  modelPivot.clear();
  modelPivot.rotation.set(0,0,0);
  modelPivot.position.set(0,0,0);
  for (const wave of activeWaves) {
    scene.remove(wave.mesh);
    wave.mesh.geometry.dispose();
    wave.mesh.material.dispose();
  }
  activeWaves.length=0;
}

function fitModel(root,item) {
  root.updateMatrixWorld(true);
  const bounds=new THREE.Box3().setFromObject(root);
  const size=bounds.getSize(new THREE.Vector3());
  const center=bounds.getCenter(new THREE.Vector3());
  const maxDimension=Math.max(size.x,size.y,size.z)||1;
  const scale=1.72/maxDimension;
  root.scale.setScalar(scale);
  root.position.set(-center.x*scale,-center.y*scale,-center.z*scale);
  modelPivot.position.set(0,(center.y-bounds.min.y)*scale,0);
  if (Array.isArray(item.rotation)) {
    modelPivot.rotation.set(item.rotation[0]||0,item.rotation[1]||0,item.rotation[2]||0);
  }
}

function showLoading(visible,message="Загрузка модели…") {
  $("loadLabel").textContent=message;
  $("loadOverlay").classList.toggle("visible",visible);
}

function updateCaption(item) {
  $("objectTitle").textContent=item.title;
  const source=item.source||"Открытая библиотека моделей • CC0";
  const link=item.sourceUrl?' · <a href="'+item.sourceUrl+'" target="_blank" rel="noopener noreferrer">Источник</a>':"";
  $("objectSource").innerHTML=source+link;
}

async function switchObject(index) {
  if (!items.length) return;
  const token=++loadingToken;
  currentIdx=(index+items.length)%items.length;
  const item=items[currentIdx];
  updateCaption(item);
  chooseTool("water");
  lastReportedPercent=0;
  disposeHighlight();
  cursorRatioTag.classList.remove("visible");
  showLoading(true);
  clearCurrentModel();
  try {
    let sourceRoot=modelCache.get(item.id);
    if (!sourceRoot) {
      const url=new URL(item.asset,import.meta.url).href;
      const gltf=await loader.loadAsync(url);
      sourceRoot=gltf.scene;
      modelCache.set(item.id,sourceRoot);
    }
    if (token!==loadingToken) return;
    const root=sourceRoot.clone(true);
    fitModel(root,item);
    modelPivot.add(root);
    createDirtLayers(root,currentIdx);
    refreshStats(false);
    showLoading(false);
  } catch (error) {
    console.error("Model load failed:",item.asset,error);
    if (token===loadingToken) {
      showLoading(true,"Не удалось загрузить модель. Проверьте подключение и повторите.");
      triggerToast("Не удалось загрузить 3D-модель");
    }
  }
}

function getPointerHit(event) {
  const rect=canvas.getBoundingClientRect();
  pointerNdc.x=((event.clientX-rect.left)/rect.width)*2-1;
  pointerNdc.y=-((event.clientY-rect.top)/rect.height)*2+1;
  raycaster.setFromCamera(pointerNdc,camera);
  const targets=[];
  modelPivot.traverse(node => {
    if (node.isMesh && node.userData.dirtLayer) targets.push(node);
  });
  const hits=raycaster.intersectObjects(targets,false);
  return hits.length?hits[0]:null;
}

function getCleaningStats() {
  let total=0;
  let remaining=0;
  let wet=0;
  for (const layer of layers) {
    const count=layer.counts();
    total+=count.total;
    remaining+=count.remaining;
    wet+=count.wet;
  }
  const cleaned=Math.max(0,total-remaining);
  const pct=total?Math.round(cleaned/total*100):0;
  return {pct,left:100-pct,wet,total,cleaned};
}

function showCursorRatio(pct,left,duration=1200) {
  $("ratioDone").textContent=pct+"%";
  $("ratioLeft").textContent=left+"%";
  cursorRatioTag.classList.add("visible");
  clearTimeout(ratioTimer);
  ratioTimer=setTimeout(()=>cursorRatioTag.classList.remove("visible"),duration);
}

function refreshStats(notify=true) {
  const stats=getCleaningStats();
  if (notify && stats.pct>lastReportedPercent) {
    lastReportedPercent=stats.pct;
    showCursorRatio(stats.pct,stats.left,1200);
  }
  const hint=$("liveInstruction");
  if (stats.total && stats.pct===100) {
    hint.textContent="Готово! Предмет очищен на 100%.";
  } else if (stats.wet>14 && currentTool==="water") {
    hint.textContent="Грязь размокла — выберите «Чистку» в колесе снизу";
  } else if (currentTool==="water") {
    hint.textContent="ЛКМ: смочите грязь водой • ПКМ: подсветить загрязнения";
  } else {
    hint.textContent="ЛКМ: счищайте размокшую грязь • ПКМ: подсветить загрязнения";
  }
  return stats;
}

function triggerToast(message) {
  const toast=$("softToast");
  toast.textContent=message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>toast.classList.remove("show"),1900);
}

function interactWithHit(hit) {
  if (!hit || !hit.uv || !hit.object.userData.dirtLayer) return;
  const result=hit.object.userData.dirtLayer.apply(hit.uv,currentTool);
  if (result.dry && currentTool==="brush" && performance.now()>dryToastCooldown) {
    triggerToast("Сухая грязь не счищается — сначала размочите её водой");
    dryToastCooldown=performance.now()+1200;
  }
  if (result.changed) refreshStats(true);
}

function triggerWave(hit) {
  if (!hit) return;
  const normal=hit.face?hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize():new THREE.Vector3(0,1,0);
  const material=new THREE.MeshBasicMaterial({color:0xe99a36,transparent:true,opacity:.95,side:THREE.DoubleSide,depthWrite:false});
  const geometry=new THREE.RingGeometry(.012,.023,56);
  const mesh=new THREE.Mesh(geometry,material);
  mesh.position.copy(hit.point).addScaledVector(normal,.004);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
  mesh.renderOrder=8;
  scene.add(mesh);
  activeWaves.push({mesh,started:performance.now(),duration:1050});
  highlightActive=true;
  highlightUntil=performance.now()+3000;
  for (const layer of layers) layer.setHighlight(true);
  const stats=getCleaningStats();
  showCursorRatio(stats.pct,stats.left,3000);
}

function chooseTool(tool) {
  currentTool=tool;
  $("btnWater").classList.toggle("selected",tool==="water");
  $("btnBrush").classList.toggle("selected",tool==="brush");
  $("hubActiveName").textContent=tool==="water"?"Вода":"Чистка";
  customCursor.classList.toggle("tool-water",tool==="water");
  customCursor.classList.toggle("tool-brush",tool==="brush");
  $("cursorIconSlot").innerHTML=tool==="water"?iconWaterSVG:iconBrushSVG;
  refreshStats(false);
}

function disposeHighlight() {
  highlightActive=false;
  highlightUntil=0;
  for (const layer of layers) layer.setHighlight(false);
}

function animate() {
  requestAnimationFrame(animate);
  const now=performance.now();
  for (let i=activeWaves.length-1;i>=0;i--) {
    const wave=activeWaves[i];
    const progress=Math.min(1,(now-wave.started)/wave.duration);
    const eased=1-Math.pow(1-progress,3);
    wave.mesh.scale.setScalar(.2+eased*2.7);
    wave.mesh.material.opacity=.95*(1-progress);
    if (progress>=1) {
      scene.remove(wave.mesh);
      wave.mesh.geometry.dispose();
      wave.mesh.material.dispose();
      activeWaves.splice(i,1);
    }
  }
  if (highlightActive) {
    if (now>=highlightUntil) {
      disposeHighlight();
    } else {
      const pulse=.5+.5*Math.sin(now/115);
      for (const layer of layers) layer.material.opacity=.59+pulse*.32;
    }
  }
  renderer.render(scene,camera);
}
animate();

function beginRotation(event) {
  rotating=true;
  painting=false;
  pointerId=event.pointerId;
  previousPointer.x=event.clientX;
  previousPointer.y=event.clientY;
  canvas.setPointerCapture(event.pointerId);
}

canvas.addEventListener("pointerdown",event => {
  if (event.button===2) {
    event.preventDefault();
    return;
  }
  if (event.button===1) {
    event.preventDefault();
    beginRotation(event);
    return;
  }
  if (event.button!==0) return;
  const hit=getPointerHit(event);
  if (hit && hit.uv) {
    painting=true;
    rotating=false;
    pointerId=event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    customCursor.classList.add("is-down");
    interactWithHit(hit);
  } else {
    beginRotation(event);
  }
});

canvas.addEventListener("pointermove",event => {
  if (painting) {
    interactWithHit(getPointerHit(event));
    return;
  }
  if (rotating && pointerId===event.pointerId) {
    const dx=event.clientX-previousPointer.x;
    const dy=event.clientY-previousPointer.y;
    modelPivot.rotation.y+=dx*.008;
    modelPivot.rotation.x=THREE.MathUtils.clamp(modelPivot.rotation.x+dy*.006,-1.35,1.35);
    previousPointer.x=event.clientX;
    previousPointer.y=event.clientY;
  }
});

function endPointer(event) {
  if (pointerId!==null && event.pointerId!==pointerId) return;
  painting=false;
  rotating=false;
  pointerId=null;
  customCursor.classList.remove("is-down");
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
}
canvas.addEventListener("pointerup",endPointer);
canvas.addEventListener("pointercancel",endPointer);
canvas.addEventListener("lostpointercapture",()=>{
  painting=false;
  rotating=false;
  pointerId=null;
  customCursor.classList.remove("is-down");
});
canvas.addEventListener("contextmenu",event=>{
  event.preventDefault();
  triggerWave(getPointerHit(event));
});
canvas.addEventListener("auxclick",event=>{
  if (event.button===1) event.preventDefault();
});

window.addEventListener("mousemove",event=>{
  customCursor.style.transform="translate3d("+event.clientX+"px,"+event.clientY+"px,0)";
});
window.addEventListener("mousedown",event=>{
  if (event.button===0) customCursor.classList.add("is-down");
});
window.addEventListener("mouseup",()=>customCursor.classList.remove("is-down"));

$("btnWater").addEventListener("click",()=>chooseTool("water"));
$("btnBrush").addEventListener("click",()=>chooseTool("brush"));
$("nextObjectBtn").addEventListener("click",()=>switchObject((currentIdx+1)%items.length));

const steps = [
  {revealIds:["tableStage","objectStage"],layerUpId:"objectStage",focusId:"canvasFrame",badge:"Шаг 1 из 3",heading:"3D-модель и осмотр",body:"Перетаскивайте мышь за пределами предмета, чтобы вращать его. ЛКМ по поверхности воздействует инструментом, а ПКМ запускает волну и подсвечивает грязь на 3 секунды.",pos:{top:"160px",left:"calc(50% + 225px)"}},
  {revealIds:["wheelStage"],layerUpId:"wheelStage",focusId:"toolWheel",badge:"Шаг 2 из 3",heading:"Круговое колесо инструментов",body:"Слева «Вода» для размачивания, справа «Чистка» для снятия грязи. Сухое загрязнение нельзя счищать. Цвет и значок курсора меняются под инструмент.",pos:{bottom:"238px",left:"calc(50% - 165px)"}},
  {revealIds:["topbarStage"],layerUpId:"topbarStage",focusId:"nextObjectBtn",badge:"Шаг 3 из 3",heading:"Каталог предметов",body:"Переключайтесь между найденными моделями. У каждого предмета собственная 3D-геометрия и отдельный слой загрязнений.",pos:{top:"86px",right:"40px"}}
];

function revealAll() {
  ["tableStage","objectStage","wheelStage","topbarStage"].forEach(id=>$(id).classList.add("visible"));
}

function clearFocus() {
  document.querySelectorAll(".tut-focus").forEach(node=>node.classList.remove("tut-focus"));
  document.querySelectorAll(".tut-layer-up").forEach(node=>node.classList.remove("tut-layer-up"));
}

function runTutorialStep(index) {
  clearFocus();
  const dimmer=$("tutDimmer");
  const popover=$("tutPopover");
  if (index>=steps.length) {
    revealAll();
    dimmer.classList.remove("active");
    popover.classList.remove("active");
    return;
  }
  const step=steps[index];
  step.revealIds.forEach(id=>$(id).classList.add("visible"));
  $(step.layerUpId).classList.add("tut-layer-up");
  $(step.focusId).classList.add("tut-focus");
  $("tutBadge").textContent=step.badge;
  $("tutHeading").textContent=step.heading;
  $("tutBody").textContent=step.body;
  $("tutNext").textContent=index===steps.length-1?"Начать работу":"Далее";
  popover.style.top=step.pos.top||"auto";
  popover.style.bottom=step.pos.bottom||"auto";
  popover.style.left=step.pos.left||"auto";
  popover.style.right=step.pos.right||"auto";
  dimmer.classList.add("active");
  popover.classList.add("active");
}

$("tutNext").addEventListener("click",()=>{
  stepIdx++;
  runTutorialStep(stepIdx);
});
$("tutSkip").addEventListener("click",()=>runTutorialStep(steps.length));

function renderFoundList() {
  const list=$("foundList");
  list.replaceChildren();
  for (const item of items) {
    const row=document.createElement("div");
    row.className="found-item";
    const title=document.createElement("span");
    title.textContent=item.title;
    const tag=document.createElement("span");
    tag.className="found-tag";
    tag.textContent="Найдена";
    row.append(title,tag);
    list.append(row);
  }
  $("modelCount").textContent="Найдено моделей: "+items.length;
  startBtn.disabled=!items.length;
}

async function loadCatalog() {
  try {
    const response=await fetch(new URL("./catalog.json",import.meta.url),{cache:"no-cache"});
    if (!response.ok) throw new Error("catalog.json returned "+response.status);
    const data=await response.json();
    items=Array.isArray(data.models)?data.models:fallbackItems;
    if (!items.length) items=fallbackItems;
  } catch (error) {
    console.warn("Catalog fallback:",error);
    items=fallbackItems;
  }
  renderFoundList();
}

startBtn.addEventListener("click",async()=>{
  if (!items.length) return;
  startBtn.disabled=true;
  startScreen.classList.add("hidden");
  resizeRenderer();
  await switchObject(0);
  stepIdx=0;
  setTimeout(()=>runTutorialStep(0),240);
});

loadCatalog();
chooseTool("water");
