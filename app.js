import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const $ = id => document.getElementById(id);
const canvas = $("cleanCanvas");
const startBtn = $("startBtn");
const startScreen = $("startScreen");
const customCursor = $("customCursor");
const cursorRatioTag = $("cursorRatioTag");
const iconWaterSVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>';
const iconBrushSVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 3l3 3-9 9-3-3 9-9z"/><path d="M9 12l-4 4c-1.5 1.5-2 3.5-2 5 1.5 0 3.5-.5 5-2l4-4"/></svg>';

const fallbackItems = [
  {id:"tea-set-01",title:"Викторианский чайный сервиз",source:"Poly Haven • CC0",sourceUrl:"https://polyhaven.com/a/tea_set_01",asset:"assets/models/polyhaven/tea_set_01.glb",triangles:9993},
  {id:"diffuse-teacup",title:"Фарфоровая чашка и блюдце",source:"Khronos / Poly Haven • CC0",sourceUrl:"https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/DiffuseTransmissionTeacup",asset:"https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/DiffuseTransmissionTeacup/glTF-Binary/DiffuseTransmissionTeacup.glb",triangles:28184},
  {id:"jug-01",title:"Керамический молочник",source:"Poly Haven • CC0",sourceUrl:"https://polyhaven.com/a/jug_01",asset:"assets/models/polyhaven/jug_01.glb",triangles:5770},
  {id:"metal-jug",title:"Старинный металлический кувшин",source:"Poly Haven • CC0",sourceUrl:"https://polyhaven.com/a/metal_jug",asset:"assets/models/polyhaven/metal_jug.glb",triangles:6040},
  {id:"pipe-wrench",title:"Слесарный трубный ключ",source:"Poly Haven • CC0",sourceUrl:"https://polyhaven.com/a/pipe_wrench",asset:"https://raw.githubusercontent.com/joeholloway445-maker/Periliminal.Space/main/godot/assets/models/polyhaven/pipe_wrench.glb",triangles:10746},
  {id:"bench-vice",title:"Настольные тиски",source:"Poly Haven • CC0",sourceUrl:"https://polyhaven.com/a/bench_vice_01",asset:"https://raw.githubusercontent.com/joeholloway445-maker/Periliminal.Space/main/godot/assets/models/polyhaven/bench_vice_01.glb",triangles:2864},
  {id:"metal-toolbox",title:"Старинный металлический ящик для инструментов",source:"Poly Haven • CC0",sourceUrl:"https://polyhaven.com/a/metal_toolbox",asset:"https://raw.githubusercontent.com/joeholloway445-maker/Periliminal.Space/main/godot/assets/models/polyhaven/metal_toolbox.glb",triangles:14228}
];

let items = [];
let currentIdx = 0;
let currentTool = "water";
let layers = [];
let modelCache = new Map();
let modelPivot;
let painting = false;
let paintPointerId = null;
let rightPointer = null;
let lastReportedPercent = 0;
let toastTimer = 0;
let ratioTimer = 0;
let highlightUntil = 0;
let highlightActive = false;
let dryToastCooldown = 0;
let stepIdx = 0;
let loadingToken = 0;
let targetDistance = 3.35;
let baseDistance = 3.35;
let lastFrameTime = performance.now();
const activeWaves = [];

const scene = new THREE.Scene();
scene.background = null;

const camera = new THREE.PerspectiveCamera(42,1,.05,100);
camera.position.set(0,.35,3.35);

const renderer = new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:"high-performance"});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor(0x000000,0);

scene.add(new THREE.HemisphereLight(0xfff9f1,0x806e5b,2.15));

const keyLight = new THREE.DirectionalLight(0xfff1de,4.1);
keyLight.position.set(-3.6,5.8,4.6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048,2048);
keyLight.shadow.camera.left = -4;
keyLight.shadow.camera.right = 4;
keyLight.shadow.camera.top = 4;
keyLight.shadow.camera.bottom = -4;
keyLight.shadow.bias = -.00012;
keyLight.shadow.normalBias = .018;
keyLight.shadow.radius = 5;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xe4efff,1.65);
fillLight.position.set(4.5,2.6,-3.8);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xffd5b5,2.0);
rimLight.position.set(0,4.5,-4.5);
scene.add(rimLight);

const frontSoftbox = new THREE.DirectionalLight(0xffffff,.85);
frontSoftbox.position.set(1,1.2,5);
scene.add(frontSoftbox);

const pmrem = new THREE.PMREMGenerator(renderer);
const roomEnvironment = new RoomEnvironment(renderer);
const environmentTexture = pmrem.fromScene(roomEnvironment,.04).texture;
scene.environment = environmentTexture;
scene.environmentIntensity = 1.18;
roomEnvironment.dispose();
pmrem.dispose();

const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(10,10),
  new THREE.ShadowMaterial({color:0x594b3d,opacity:.22})
);
shadowPlane.rotation.x = -Math.PI/2;
shadowPlane.position.y = -1.08;
shadowPlane.receiveShadow = true;
scene.add(shadowPlane);

modelPivot = new THREE.Group();
scene.add(modelPivot);

const controls = new OrbitControls(camera,renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = .075;
controls.enablePan = false;
controls.enableZoom = false;
controls.minPolarAngle = .08;
controls.maxPolarAngle = Math.PI - .08;
controls.rotateSpeed = .72;
controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
controls.mouseButtons.MIDDLE = THREE.MOUSE.DOLLY;
controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
controls.target.set(0,0,0);
controls.update();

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

function pointInTriangle(px,py,ax,ay,bx,by,cx,cy) {
  const d1 = (px-bx)*(ay-by)-(ax-bx)*(py-by);
  const d2 = (px-cx)*(by-cy)-(bx-cx)*(py-cy);
  const d3 = (px-ax)*(cy-ay)-(cx-ax)*(py-ay);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

class DirtLayer {
  constructor(mesh,seed) {
    this.mesh = mesh;
    this.size = 128;
    this.canvasSize = 1024;
    this.cellPixels = this.canvasSize/this.size;
    this.state = new Uint8Array(this.size*this.size);
    this.coverage = new Uint8Array(this.size*this.size);
    this.total = 0;
    this.highlighted = false;
    this.random = seededRandom(seed);
    this.colorCanvas = document.createElement("canvas");
    this.colorCanvas.width = this.canvasSize;
    this.colorCanvas.height = this.canvasSize;
    this.roughCanvas = document.createElement("canvas");
    this.roughCanvas.width = this.canvasSize;
    this.roughCanvas.height = this.canvasSize;
    this.bumpCanvas = document.createElement("canvas");
    this.bumpCanvas.width = this.canvasSize;
    this.bumpCanvas.height = this.canvasSize;
    this.colorTexture = new THREE.CanvasTexture(this.colorCanvas);
    this.colorTexture.colorSpace = THREE.SRGBColorSpace;
    this.colorTexture.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
    this.roughTexture = new THREE.CanvasTexture(this.roughCanvas);
    this.bumpTexture = new THREE.CanvasTexture(this.bumpCanvas);
    this.roughTexture.anisotropy = this.colorTexture.anisotropy;
    this.bumpTexture.anisotropy = this.colorTexture.anisotropy;
    this.material = new THREE.MeshStandardMaterial({
      map:this.colorTexture,
      roughnessMap:this.roughTexture,
      bumpMap:this.bumpTexture,
      bumpScale:.055,
      roughness:.88,
      metalness:.025,
      transparent:true,
      alphaTest:.02,
      side:THREE.DoubleSide,
      depthWrite:false,
      polygonOffset:true,
      polygonOffsetFactor:-1
    });
    this.overlay = new THREE.Mesh(mesh.geometry,this.material);
    this.overlay.name = "FullSurfaceDirt";
    this.overlay.renderOrder = 5;
    this.overlay.frustumCulled = mesh.frustumCulled;
    this.overlay.raycast = () => {};
    mesh.add(this.overlay);
    this.buildCoverage();
    this.draw();
  }

  buildCoverage() {
    const uv = this.mesh.geometry.attributes.uv;
    const index = this.mesh.geometry.index;
    const vertexCount = index ? index.count : uv.count;
    const getVertex = i => index ? index.getX(i) : i;
    for (let i=0;i+2<vertexCount;i+=3) {
      const ia = getVertex(i);
      const ib = getVertex(i+1);
      const ic = getVertex(i+2);
      const ax = uv.getX(ia)*this.size;
      const ay = (1-uv.getY(ia))*this.size;
      const bx = uv.getX(ib)*this.size;
      const by = (1-uv.getY(ib))*this.size;
      const cx = uv.getX(ic)*this.size;
      const cy = (1-uv.getY(ic))*this.size;
      const minX = Math.max(0,Math.floor(Math.min(ax,bx,cx)-1));
      const maxX = Math.min(this.size-1,Math.ceil(Math.max(ax,bx,cx)+1));
      const minY = Math.max(0,Math.floor(Math.min(ay,by,cy)-1));
      const maxY = Math.min(this.size-1,Math.ceil(Math.max(ay,by,cy)+1));
      let found = false;
      for (let y=minY;y<=maxY;y++) {
        for (let x=minX;x<=maxX;x++) {
          const samples = [[.25,.25],[.75,.25],[.25,.75],[.75,.75],[.5,.5]];
          let inside = false;
          for (const sample of samples) {
            if (pointInTriangle(x+sample[0],y+sample[1],ax,ay,bx,by,cx,cy)) {
              inside = true;
              break;
            }
          }
          if (inside) {
            this.coverage[y*this.size+x] = 1;
            found = true;
          }
        }
      }
      if (!found) {
        const mx = Math.max(0,Math.min(this.size-1,Math.floor((ax+bx+cx)/3)));
        const my = Math.max(0,Math.min(this.size-1,Math.floor((ay+by+cy)/3)));
        this.coverage[my*this.size+mx] = 1;
      }
    }
    for (let i=0;i<this.coverage.length;i++) {
      if (this.coverage[i]) {
        this.state[i] = 1;
        this.total++;
      }
    }
    if (!this.total) {
      this.coverage.fill(1);
      this.state.fill(1);
      this.total = this.state.length;
    }
  }

  draw() {
    const colorCtx = this.colorCanvas.getContext("2d");
    const roughCtx = this.roughCanvas.getContext("2d");
    const bumpCtx = this.bumpCanvas.getContext("2d");
    const colorData = colorCtx.createImageData(this.canvasSize,this.canvasSize);
    const roughData = roughCtx.createImageData(this.canvasSize,this.canvasSize);
    const bumpData = bumpCtx.createImageData(this.canvasSize,this.canvasSize);
    const rand = this.random;
    const cell = this.cellPixels;
    for (let y=0;y<this.size;y++) {
      for (let x=0;x<this.size;x++) {
        const cellIndex = y*this.size+x;
        const state = this.state[cellIndex];
        if (!state) continue;
        const tileNoise = rand();
        const isHighlighted = this.highlighted;
        const dryBase = isHighlighted ? [255,137,28] : [70,49,35];
        const wetBase = isHighlighted ? [255,174,49] : [19,40,49];
        const base = state===2 ? wetBase : dryBase;
        const variation = state===2 ? 18 : 34;
        const heightBase = state===2 ? 76 : 172 + tileNoise*46;
        const roughBase = state===2 ? 35 : 244;
        for (let py=0;py<cell;py++) {
          for (let px=0;px<cell;px++) {
            const pixelIndex = ((y*cell+py)*this.canvasSize+(x*cell+px))*4;
            const noise = (rand()-.5)*variation;
            colorData.data[pixelIndex] = Math.max(0,Math.min(255,base[0]+noise));
            colorData.data[pixelIndex+1] = Math.max(0,Math.min(255,base[1]+noise*.78));
            colorData.data[pixelIndex+2] = Math.max(0,Math.min(255,base[2]+noise*.62));
            colorData.data[pixelIndex+3] = 255;
            const roughNoise = (rand()-.5)*(state===2?14:22);
            const rough = Math.max(0,Math.min(255,roughBase+roughNoise));
            roughData.data[pixelIndex] = rough;
            roughData.data[pixelIndex+1] = rough;
            roughData.data[pixelIndex+2] = rough;
            roughData.data[pixelIndex+3] = 255;
            const bumpNoise = (rand()-.5)*(state===2?16:116);
            const height = Math.max(0,Math.min(255,heightBase+bumpNoise));
            bumpData.data[pixelIndex] = height;
            bumpData.data[pixelIndex+1] = height;
            bumpData.data[pixelIndex+2] = height;
            bumpData.data[pixelIndex+3] = 255;
          }
        }
      }
    }
    colorCtx.putImageData(colorData,0,0);
    roughCtx.putImageData(roughData,0,0);
    bumpCtx.putImageData(bumpData,0,0);
    const scale = this.cellPixels;
    for (let i=0;i<Math.floor(this.total/180);i++) {
      const x = Math.floor(rand()*this.size);
      const y = Math.floor(rand()*this.size);
      if (!this.state[y*this.size+x]) continue;
      const cx = (x+.5)*scale;
      const cy = (y+.5)*scale;
      if (this.state[y*this.size+x]===1) {
        colorCtx.strokeStyle = this.highlighted ? "rgba(255,246,194,.9)" : "rgba(28,20,16,.6)";
        colorCtx.lineWidth = this.highlighted ? 1.8 : 1.1;
        bumpCtx.strokeStyle = "rgba(35,25,18,.85)";
        bumpCtx.lineWidth = 1.25;
      } else {
        colorCtx.fillStyle = "rgba(207,239,250,.7)";
      }
      if (this.state[y*this.size+x]===1) {
        colorCtx.beginPath();
        colorCtx.moveTo(cx-scale*.55,cy-scale*.12);
        colorCtx.lineTo(cx-scale*.18,cy-scale*.24);
        colorCtx.lineTo(cx+scale*.1,cy+scale*.12);
        colorCtx.lineTo(cx+scale*.48,cy+scale*.04);
        colorCtx.stroke();
        bumpCtx.beginPath();
        bumpCtx.moveTo(cx-scale*.55,cy-scale*.12);
        bumpCtx.lineTo(cx-scale*.18,cy-scale*.24);
        bumpCtx.lineTo(cx+scale*.1,cy+scale*.12);
        bumpCtx.lineTo(cx+scale*.48,cy+scale*.04);
        bumpCtx.stroke();
      } else {
        colorCtx.beginPath();
        colorCtx.arc(cx,cy,scale*.12,0,Math.PI*2);
        colorCtx.fill();
      }
    }
    this.colorTexture.needsUpdate = true;
    this.roughTexture.needsUpdate = true;
    this.bumpTexture.needsUpdate = true;
  }

  apply(uv,tool,radius) {
    const centerX = uv.x*this.size;
    const centerY = (1-uv.y)*this.size;
    const minX = Math.max(0,Math.floor(centerX-radius));
    const maxX = Math.min(this.size-1,Math.ceil(centerX+radius));
    const minY = Math.max(0,Math.floor(centerY-radius));
    const maxY = Math.min(this.size-1,Math.ceil(centerY+radius));
    const radiusSq = radius*radius;
    let changed = false;
    let dry = false;
    for (let y=minY;y<=maxY;y++) {
      for (let x=minX;x<=maxX;x++) {
        const dx = x+.5-centerX;
        const dy = y+.5-centerY;
        if (dx*dx+dy*dy>radiusSq) continue;
        const index = y*this.size+x;
        if (!this.coverage[index]) continue;
        const value = this.state[index];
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
  }

  setPulse(opacity) {
    this.material.opacity=opacity;
  }

  dispose() {
    this.mesh.remove(this.overlay);
    this.colorTexture.dispose();
    this.roughTexture.dispose();
    this.bumpTexture.dispose();
    this.material.dispose();
  }
}

function createDirtLayers(root,itemIndex) {
  layers=[];
  let meshIndex=0;
  root.traverse(node => {
    if (!node.isMesh || !node.geometry || !node.geometry.attributes.uv) return;
    node.castShadow=true;
    node.receiveShadow=true;
    node.userData.cleanMaterial=node.material;
    const layer=new DirtLayer(node,(itemIndex+1)*991+(++meshIndex*317));
    node.userData.dirtLayer=layer;
    layers.push(layer);
  });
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
  const bounds = new THREE.Box3().setFromObject(root);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const maxDimension = Math.max(size.x,size.y,size.z)||1;
  const scale = 2.2/maxDimension;
  root.scale.setScalar(scale);
  root.position.set(-center.x*scale,-center.y*scale,-center.z*scale);
  if (Array.isArray(item.rotation)) modelPivot.rotation.set(...item.rotation);
  const scaledSize = size.multiplyScalar(scale);
  shadowPlane.position.y = -scaledSize.y*.5-.035;
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2*Math.atan(Math.tan(vFov*.5)*camera.aspect);
  const fitDistance = Math.max(
    scaledSize.y/(2*Math.tan(vFov*.5)),
    scaledSize.x/(2*Math.tan(hFov*.5)),
    scaledSize.z*.62
  )*1.14;
  baseDistance = THREE.MathUtils.clamp(fitDistance,2.15,4.6);
  targetDistance = baseDistance;
  camera.position.set(baseDistance*.46,baseDistance*.34,baseDistance*.82);
  camera.position.setLength(baseDistance);
  controls.target.set(0,0,0);
  controls.minDistance = Math.max(.58,baseDistance*.27);
  controls.maxDistance = Math.max(8,baseDistance*3.8);
  controls.update();
}

function showLoading(visible,message="Загрузка детализированной модели…") {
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
    root.updateMatrixWorld(true);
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
  modelPivot.traverse(node=>{
    if (node.isMesh && node.userData.dirtLayer) targets.push(node);
  });
  const hits=raycaster.intersectObjects(targets,false);
  return hits.length?hits[0]:null;
}

function getBrushRadius() {
  const distance=camera.position.distanceTo(controls.target);
  return THREE.MathUtils.clamp(5.2*(distance/Math.max(baseDistance,1)),2.1,10.8);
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
    hint.textContent="Предмет полностью очищен • 100%";
  } else if (stats.wet>0 && currentTool==="water") {
    hint.textContent="Грязь размокла — выберите «Чистку» в колесе снизу";
  } else if (currentTool==="water") {
    hint.textContent="ЛКМ — размачивать корку • ПКМ — искать загрязнения • колесо — зум";
  } else {
    hint.textContent="ЛКМ — счищать размокшую грязь • ПКМ — искать загрязнения";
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
  const result=hit.object.userData.dirtLayer.apply(hit.uv,currentTool,getBrushRadius());
  if (result.dry && currentTool==="brush" && performance.now()>dryToastCooldown) {
    triggerToast("Сухая грязь не счищается — сначала размочите её водой");
    dryToastCooldown=performance.now()+1200;
  }
  if (result.changed) refreshStats(true);
}

function triggerWave(hit) {
  if (!hit) return;
  const normal=hit.face?hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize():new THREE.Vector3(0,1,0);
  const material=new THREE.MeshBasicMaterial({color:0xf0a33b,transparent:true,opacity:.95,side:THREE.DoubleSide,depthWrite:false});
  const geometry=new THREE.RingGeometry(.018,.035,72);
  const mesh=new THREE.Mesh(geometry,material);
  mesh.position.copy(hit.point).addScaledVector(normal,.006);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
  mesh.renderOrder=9;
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
  for (const layer of layers) {
    layer.setHighlight(false);
    layer.setPulse(1);
  }
}

function animate() {
  requestAnimationFrame(animate);
  const now=performance.now();
  const delta=Math.min(.05,(now-lastFrameTime)/1000);
  lastFrameTime=now;
  const viewDirection=camera.position.clone().sub(controls.target);
  const currentDistance=viewDirection.length();
  const nextDistance=THREE.MathUtils.damp(currentDistance,targetDistance,8,delta);
  if (viewDirection.lengthSq()>.0001) {
    camera.position.copy(controls.target).add(viewDirection.normalize().multiplyScalar(nextDistance));
  }
  controls.update();
  for (let i=activeWaves.length-1;i>=0;i--) {
    const wave=activeWaves[i];
    const progress=Math.min(1,(now-wave.started)/wave.duration);
    const eased=1-Math.pow(1-progress,3);
    wave.mesh.scale.setScalar(.2+eased*3.1);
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
      for (const layer of layers) layer.setPulse(.64+pulse*.32);
    }
  }
  renderer.render(scene,camera);
}
animate();

canvas.addEventListener("wheel",event=>{
  event.preventDefault();
  targetDistance=THREE.MathUtils.clamp(targetDistance*Math.exp(event.deltaY*.00115),controls.minDistance,controls.maxDistance);
},{passive:false});

canvas.addEventListener("pointerdown",event=>{
  if (event.button===2) {
    rightPointer={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
    return;
  }
  if (event.button!==0) return;
  const hit=getPointerHit(event);
  if (!hit || !hit.uv) return;
  painting=true;
  paintPointerId=event.pointerId;
  if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
  customCursor.classList.add("is-down");
  interactWithHit(hit);
});

canvas.addEventListener("pointermove",event=>{
  if (rightPointer && rightPointer.id===event.pointerId) {
    if (Math.hypot(event.clientX-rightPointer.x,event.clientY-rightPointer.y)>4) rightPointer.moved=true;
  }
  if (painting && paintPointerId===event.pointerId) interactWithHit(getPointerHit(event));
});

canvas.addEventListener("pointerup",event=>{
  if (event.button===2 && rightPointer && rightPointer.id===event.pointerId) {
    const click=!rightPointer.moved;
    rightPointer=null;
    if (click) triggerWave(getPointerHit(event));
  }
  if (event.button===0 && paintPointerId===event.pointerId) {
    painting=false;
    paintPointerId=null;
    customCursor.classList.remove("is-down");
    if (canvas.hasPointerCapture && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  }
});

canvas.addEventListener("pointercancel",()=>{
  painting=false;
  paintPointerId=null;
  rightPointer=null;
  customCursor.classList.remove("is-down");
});
canvas.addEventListener("contextmenu",event=>event.preventDefault());
canvas.addEventListener("auxclick",event=>{if(event.button===1)event.preventDefault();});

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
  {revealIds:["tableStage","objectStage"],layerUpId:"objectStage",focusId:"canvasFrame",badge:"Шаг 1 из 3",heading:"Модель, масштаб и вращение",body:"Предмет занимает почти всю сцену. Зажмите ПКМ и двигайте мышь, чтобы осмотреть его со всех сторон. Колёсико плавно приближает и отдаляет поверхность.",pos:{top:"150px",left:"calc(50% + 225px)"}},
  {revealIds:["wheelStage"],layerUpId:"wheelStage",focusId:"toolWheel",badge:"Шаг 2 из 3",heading:"Вода и чистка",body:"Вся поверхность покрыта сухой коркой. Сначала размочите её водой, затем уберите щёткой. Радиус кисти уменьшается при приближении камеры.",pos:{bottom:"238px",left:"calc(50% - 165px)"}},
  {revealIds:["topbarStage"],layerUpId:"topbarStage",focusId:"nextObjectBtn",badge:"Шаг 3 из 3",heading:"Каталог детализированных моделей",body:"Переключайтесь между предметами из Poly Haven и Khronos. Счётчик очистки и поиск грязи доступны в любой момент.",pos:{top:"86px",right:"40px"}}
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
    tag.textContent=item.triangles ? Math.round(item.triangles/1000)+"K tris" : "CC0";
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
  } catch(error) {
    console.warn("Catalog fallback:",error);
    items=fallbackItems;
  }
  renderFoundList();
}

startBtn.addEventListener("click",async()=>{
  if (!items.length) return;
  startBtn.disabled=true;
  startScreen.classList.add("hidden");
  $("tableStage").classList.add("visible");
  $("objectStage").classList.add("visible");
  resizeRenderer();
  await switchObject(0);
  stepIdx=0;
  setTimeout(()=>runTutorialStep(0),240);
});

loadCatalog();
chooseTool("water");
