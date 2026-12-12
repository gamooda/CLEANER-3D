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

const MAX_TRIANGLES = 25000;
const MAX_BASE_POLYGONS = 12000;
const MAX_TEXTURE_SIZE = 1024;
const MODEL_LOAD_TIMEOUT_MS = 10000;
const POLYHAVEN_API_ROOT = "https://api.polyhaven.com";
const COMPLETED_STORAGE_KEY = "cleaner3d.completed.v2";
const fallbackItems = [
  {id:"jug-01",apiId:"jug_01",title:"Керамический молочник",source:"Poly Haven • CC0 1.0",sourceUrl:"https://polyhaven.com/a/jug_01",asset:"assets/models/polyhaven/jug_01.glb",fastAsset:"assets/models/polyhaven/jug_01.glb",triangles:5770,category:"Food & Kitchen"},
  {id:"metal-jug",apiId:"metal_jug",title:"Старинный металлический кувшин",source:"Poly Haven • CC0 1.0",sourceUrl:"https://polyhaven.com/a/metal_jug",asset:"assets/models/polyhaven/metal_jug.glb",fastAsset:"assets/models/polyhaven/metal_jug.glb",triangles:6040,category:"Food & Kitchen"},
  {id:"bench-vice-01",apiId:"bench_vice_01",title:"Настольные тиски",source:"Poly Haven • CC0 1.0",sourceUrl:"https://polyhaven.com/a/bench_vice_01",asset:"https://raw.githubusercontent.com/joeholloway445-maker/Periliminal.Space/main/godot/assets/models/polyhaven/bench_vice_01.glb",fastAsset:"https://raw.githubusercontent.com/joeholloway445-maker/Periliminal.Space/main/godot/assets/models/polyhaven/bench_vice_01.glb",triangles:2864,category:"Tools & Equipment"}
];

let items = [];
let currentIdx = -1;
let currentItem = null;
let currentTool = "water";
let layers = [];
let modelPivot;
let currentModelRoot = null;
let currentIsPreview = false;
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
const unavailableItems = new Set();
let targetDistance = 3.35;
let baseDistance = 3.35;
let lastFrameTime = performance.now();
const completedItems = readCompletedItems();
const activeWaves = [];

const scene = new THREE.Scene();
scene.background = null;

const camera = new THREE.PerspectiveCamera(42,1,.05,100);
camera.position.set(0,.35,3.35);

const renderer = new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:"high-performance"});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.shadowMap.enabled = false;
renderer.setClearColor(0x000000,0);

scene.add(new THREE.HemisphereLight(0xfff9f1,0x806e5b,2.15));

const keyLight = new THREE.DirectionalLight(0xfff1de,4.1);
keyLight.position.set(-3.6,5.8,4.6);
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
  constructor(mesh,seed,label="model mesh") {
    this.mesh = mesh;
    this.label = label;
    this.size = 128;
    this.canvasSize = 512;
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
    this.colorSourceCanvas = document.createElement("canvas");
    this.colorSourceCanvas.width = this.size;
    this.colorSourceCanvas.height = this.size;
    this.roughSourceCanvas = document.createElement("canvas");
    this.roughSourceCanvas.width = this.size;
    this.roughSourceCanvas.height = this.size;
    this.bumpSourceCanvas = document.createElement("canvas");
    this.bumpSourceCanvas.width = this.size;
    this.bumpSourceCanvas.height = this.size;
    this.colorTexture = new THREE.CanvasTexture(this.colorCanvas);
    this.colorTexture.colorSpace = THREE.SRGBColorSpace;
    this.colorTexture.anisotropy = 1;
    this.roughTexture = new THREE.CanvasTexture(this.roughCanvas);
    this.bumpTexture = new THREE.CanvasTexture(this.bumpCanvas);
    this.roughTexture.anisotropy = 1;
    this.bumpTexture.anisotropy = 1;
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
    const uvTriangles=this.mesh.geometry.index ? this.mesh.geometry.index.count/3 : this.mesh.geometry.attributes.position.count/3;
    console.warn("[CLEANER-3D] "+this.label+" mask start; triangles="+Math.round(uvTriangles)+"; uv="+this.mesh.geometry.attributes.uv.count);
    const coverageStarted = performance.now();
    this.buildCoverage();
    this.coverageTime = performance.now()-coverageStarted;
    const drawStarted = performance.now();
    this.draw();
    this.drawTime = performance.now()-drawStarted;
    console.warn("[CLEANER-3D] "+this.label+" UV mask "+this.coverageTime.toFixed(1)+" ms; texture generation "+this.drawTime.toFixed(1)+" ms");
    if (this.coverageTime+this.drawTime>200) {
      console.warn("[CLEANER-3D] WARNING: "+this.label+" mask preparation exceeded 200 ms");
    }
  }

  buildCoverage() {
    const uv = this.mesh.geometry.attributes.uv;
    const index = this.mesh.geometry.index;
    const vertexCount = index ? index.count : uv.count;
    const getVertex = i => index ? index.getX(i) : i;
    const size = this.size;
    for (let i=0;i+2<vertexCount;i+=3) {
      const ia = getVertex(i);
      const ib = getVertex(i+1);
      const ic = getVertex(i+2);
      const ax = uv.getX(ia)*size;
      const ay = (1-uv.getY(ia))*size;
      const bx = uv.getX(ib)*size;
      const by = (1-uv.getY(ib))*size;
      const cx = uv.getX(ic)*size;
      const cy = (1-uv.getY(ic))*size;
      if (![ax,ay,bx,by,cx,cy].every(Number.isFinite)) continue;
      const minY = Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5));
      const maxY = Math.min(size-1,Math.floor(Math.max(ay,by,cy)-.5));
      let found = false;
      for (let y=minY;y<=maxY;y++) {
        const scanY = y+.5;
        let hitA = 0;
        let hitB = 0;
        let hitCount = 0;
        if ((ay<=scanY && by>scanY)||(by<=scanY && ay>scanY)) {
          hitA = ax+(scanY-ay)*(bx-ax)/(by-ay);
          hitCount++;
        }
        if ((by<=scanY && cy>scanY)||(cy<=scanY && by>scanY)) {
          const hit = bx+(scanY-by)*(cx-bx)/(cy-by);
          if (!hitCount) hitA=hit;
          else hitB=hit;
          hitCount++;
        }
        if ((cy<=scanY && ay>scanY)||(ay<=scanY && cy>scanY)) {
          const hit = cx+(scanY-cy)*(ax-cx)/(ay-cy);
          if (!hitCount) hitA=hit;
          else hitB=hit;
          hitCount++;
        }
        if (hitCount<2) continue;
        const left = Math.max(0,Math.ceil(Math.min(hitA,hitB)-.5));
        const right = Math.min(size-1,Math.floor(Math.max(hitA,hitB)-.5));
        if (right>=left) {
          this.coverage.fill(1,y*size+left,y*size+right+1);
          found = true;
        }
      }
      if (!found) {
        const mx = Math.max(0,Math.min(size-1,Math.floor((ax+bx+cx)/3)));
        const my = Math.max(0,Math.min(size-1,Math.floor((ay+by+cy)/3)));
        this.coverage[my*size+mx] = 1;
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
    const colorSourceCtx = this.colorSourceCanvas.getContext("2d");
    const roughSourceCtx = this.roughSourceCanvas.getContext("2d");
    const bumpSourceCtx = this.bumpSourceCanvas.getContext("2d");
    const colorData = colorSourceCtx.createImageData(this.size,this.size);
    const roughData = roughSourceCtx.createImageData(this.size,this.size);
    const bumpData = bumpSourceCtx.createImageData(this.size,this.size);
    const rand = this.random;
    const highlighted = this.highlighted;
    for (let cellIndex=0;cellIndex<this.state.length;cellIndex++) {
      const state = this.state[cellIndex];
      if (!state) continue;
      const tileNoise = rand();
      const base = state===2
        ? (highlighted ? [255,174,49] : [19,40,49])
        : (highlighted ? [255,137,28] : [70,49,35]);
      const variation = state===2 ? 18 : 34;
      const heightBase = state===2 ? 76 : 172+tileNoise*46;
      const roughBase = state===2 ? 35 : 244;
      const pixelIndex = cellIndex*4;
      const noise = (rand()-.5)*variation;
      colorData.data[pixelIndex] = Math.max(0,Math.min(255,base[0]+noise));
      colorData.data[pixelIndex+1] = Math.max(0,Math.min(255,base[1]+noise*.78));
      colorData.data[pixelIndex+2] = Math.max(0,Math.min(255,base[2]+noise*.62));
      colorData.data[pixelIndex+3] = 255;
      const rough = Math.max(0,Math.min(255,roughBase+(rand()-.5)*(state===2?14:22)));
      roughData.data[pixelIndex] = rough;
      roughData.data[pixelIndex+1] = rough;
      roughData.data[pixelIndex+2] = rough;
      roughData.data[pixelIndex+3] = 255;
      const height = Math.max(0,Math.min(255,heightBase+(rand()-.5)*(state===2?16:116)));
      bumpData.data[pixelIndex] = height;
      bumpData.data[pixelIndex+1] = height;
      bumpData.data[pixelIndex+2] = height;
      bumpData.data[pixelIndex+3] = 255;
    }
    colorSourceCtx.putImageData(colorData,0,0);
    roughSourceCtx.putImageData(roughData,0,0);
    bumpSourceCtx.putImageData(bumpData,0,0);
    for (const [ctx,source] of [[colorCtx,this.colorSourceCanvas],[roughCtx,this.roughSourceCanvas],[bumpCtx,this.bumpSourceCanvas]]) {
      ctx.clearRect(0,0,this.canvasSize,this.canvasSize);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(source,0,0,this.canvasSize,this.canvasSize);
    }
    const scale = this.cellPixels;
    for (let i=0;i<Math.floor(this.total/180);i++) {
      const x = Math.floor(rand()*this.size);
      const y = Math.floor(rand()*this.size);
      const state = this.state[y*this.size+x];
      if (!state) continue;
      const cx = (x+.5)*scale;
      const cy = (y+.5)*scale;
      if (state===1) {
        colorCtx.strokeStyle = highlighted ? "rgba(255,246,194,.9)" : "rgba(28,20,16,.6)";
        colorCtx.lineWidth = highlighted ? 1.8 : 1.1;
        bumpCtx.strokeStyle = "rgba(35,25,18,.85)";
        bumpCtx.lineWidth = 1.25;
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
        colorCtx.fillStyle = "rgba(207,239,250,.7)";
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
    this.colorCanvas.width=0;
    this.colorCanvas.height=0;
    this.roughCanvas.width=0;
    this.roughCanvas.height=0;
    this.bumpCanvas.width=0;
    this.bumpCanvas.height=0;
    this.colorSourceCanvas.width=0;
    this.colorSourceCanvas.height=0;
    this.roughSourceCanvas.width=0;
    this.roughSourceCanvas.height=0;
    this.bumpSourceCanvas.width=0;
    this.bumpSourceCanvas.height=0;
  }
}

function createDirtLayers(root,itemIndex) {
  layers=[];
  const sourceMeshes=[];
  root.traverse(node=>{
    if (node.isMesh && node.geometry && node.geometry.attributes.uv) sourceMeshes.push(node);
  });
  let meshIndex=0;
  const started=performance.now();
  console.warn("[CLEANER-3D] "+(currentItem?.apiId || "model")+" found "+sourceMeshes.length+" source meshes for UV masks");
  for (const node of sourceMeshes) {
    node.castShadow=false;
    node.receiveShadow=false;
    node.userData.cleanMaterial=node.material;
    const layerIndex=++meshIndex;
    const label=(currentItem?.apiId || currentItem?.id || "model")+" mesh "+layerIndex;
    console.warn("[CLEANER-3D] "+label+" preparing UV mask");
    const layer=new DirtLayer(node,(itemIndex+1)*991+(layerIndex*317),label);
    node.userData.dirtLayer=layer;
    layers.push(layer);
  }
  const elapsed=performance.now()-started;
  console.warn("[CLEANER-3D] "+(currentItem?.apiId || "model")+" total UV mask creation: "+elapsed.toFixed(1)+" ms for "+layers.length+" source meshes");
  if (elapsed>200) console.warn("[CLEANER-3D] WARNING: total UV mask creation exceeded 200 ms");
  if (!layers.length) triggerToast("У модели не найдена UV-развёртка для слоя загрязнений");
  return {elapsed,meshCount:layers.length};
}

function disposeModelResources(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse(node => {
    if (node.geometry) geometries.add(node.geometry);
    const materialList = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materialList) {
      if (!material) continue;
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value && value.isTexture) textures.add(value);
      }
    }
  });
  for (const texture of textures) texture.dispose();
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

function optimizeModel(root) {
  let triangles = 0;
  const seenTextures = new Set();
  root.traverse(node => {
    if (!node.isMesh || !node.geometry) return;
    const position = node.geometry.attributes.position;
    if (position) {
      const count = node.geometry.index ? node.geometry.index.count : position.count;
      triangles += Math.floor(count / 3) * (node.isInstancedMesh ? Math.max(1,node.count) : 1);
    }
    node.castShadow = false;
    node.receiveShadow = false;
    const materialList = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materialList) {
      if (!material) continue;
      for (const value of Object.values(material)) {
        if (!value || !value.isTexture || seenTextures.has(value)) continue;
        seenTextures.add(value);
        const image = value.image;
        const width = image ? image.width || image.naturalWidth || image.videoWidth || 0 : 0;
        const height = image ? image.height || image.naturalHeight || image.videoHeight || 0 : 0;
        if (width > MAX_TEXTURE_SIZE || height > MAX_TEXTURE_SIZE) {
          const scale = Math.min(MAX_TEXTURE_SIZE / width,MAX_TEXTURE_SIZE / height);
          const resized = document.createElement("canvas");
          resized.width = Math.max(1,Math.round(width * scale));
          resized.height = Math.max(1,Math.round(height * scale));
          const context = resized.getContext("2d");
          if (!context) throw new Error("Не удалось уменьшить текстуру модели");
          try {
            context.drawImage(image,0,0,resized.width,resized.height);
          } catch (error) {
            throw new Error("Не удалось оптимизировать текстуру: " + error.message);
          }
          value.image = resized;
          value.needsUpdate = true;
        }
        value.anisotropy = 1;
        value.generateMipmaps = false;
        value.minFilter = THREE.LinearFilter;
        value.magFilter = THREE.LinearFilter;
      }
    }
  });
  if (triangles > MAX_TRIANGLES) {
    throw new Error("Модель превышает лимит в 25 000 треугольников: " + triangles);
  }
  return triangles;
}

function clearCurrentModel() {
  for (const layer of layers) layer.dispose();
  layers = [];
  const oldRoots = [...modelPivot.children];
  for (const root of oldRoots) {
    modelPivot.remove(root);
    disposeModelResources(root);
  }
  currentModelRoot = null;
  modelPivot.rotation.set(0,0,0);
  modelPivot.position.set(0,0,0);
  for (const wave of activeWaves) {
    scene.remove(wave.mesh);
    wave.mesh.geometry.dispose();
    wave.mesh.material.dispose();
  }
  activeWaves.length = 0;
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
  
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2*Math.atan(Math.tan(vFov*.5)*camera.aspect);
  const fitDistance = Math.max(
    scaledSize.y/(2*Math.tan(vFov*.5)),
    scaledSize.x/(2*Math.tan(hFov*.5)),
    scaledSize.z*.8
  )*1.06;
  baseDistance = THREE.MathUtils.clamp(fitDistance,1.8,5.2);
  targetDistance = baseDistance;
  camera.position.set(baseDistance*.46,baseDistance*.34,baseDistance*.82);
  camera.position.setLength(baseDistance);
  controls.target.set(0,0,0);
  controls.minDistance = Math.max(.58,baseDistance*.27);
  controls.maxDistance = Math.max(8,baseDistance*3.8);
  controls.update();
}

function showLoading(visible,message="Загрузка модели…",progress=null) {
  $("loadLabel").textContent = message;
  $("loadOverlay").classList.toggle("visible",visible);
  const fill = $("loadProgressFill");
  const percent = $("loadPercent");
  if (fill) fill.style.width = progress === null ? "28%" : Math.max(0,Math.min(100,progress)) + "%";
  if (percent) percent.textContent = progress === null ? "" : Math.round(progress) + "%";
  $("loadOverlay").classList.toggle("has-progress",progress !== null);
}

function updateCaption(item) {
  $("objectTitle").textContent=item.title;
  const source=item.source||"Открытая библиотека моделей • CC0";
  const link=item.sourceUrl?' · <a href="'+item.sourceUrl+'" target="_blank" rel="noopener noreferrer">Источник</a>':"";
  $("objectSource").innerHTML=source+link;
}

function normalizeAssetPath(value) {
  let path = String(value || "");
  try {
    path = decodeURIComponent(path);
  } catch (error) {
    path = String(value || "");
  }
  path = path.split("\\").join("/");
  while (path.startsWith("./")) path = path.slice(2);
  while (path.startsWith("/")) path = path.slice(1);
  const parts = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

async function fetchModelResource(url,signal,label) {
  const response = await fetch(url,{signal,cache:"force-cache",headers:{Accept:"application/json, model/gltf-binary, model/gltf+json, image/*, application/octet-stream"}});
  if (!response.ok) {
    const error = new Error(label + ": HTTP " + response.status);
    error.status = response.status;
    throw error;
  }
  return response;
}

function getPolyHavenId(item) {
  if (item.apiId) return item.apiId;
  if (item.sourceUrl) {
    try {
      return new URL(item.sourceUrl).pathname.split("/").filter(Boolean).pop() || "";
    } catch (error) {
      return "";
    }
  }
  return "";
}

async function parseDirectGlb(item,signal,onProgress) {
  if (!item.fastAsset && !item.asset) throw new Error("У модели отсутствует резервный GLB-файл");
  const source = item.fastAsset || item.asset;
  const url = source.startsWith("http://") || source.startsWith("https://") ? source : new URL(source,import.meta.url).href;
  const response = await fetchModelResource(url,signal,"Резервная GLB-модель");
  const buffer = await response.arrayBuffer();
  onProgress(88);
  const gltf = await loader.parseAsync(buffer,"");
  return gltf.scene;
}

async function parsePolyHavenFiles(item,signal,onProgress,blobUrls) {
  if (item.fastStart && item.fastVerified && item.fastAsset) {
    console.warn("[CLEANER-3D] "+item.apiId+": loading pre-packed texture-free local GLB");
    return parseDirectGlb(item,signal,onProgress);
  }
  const apiId = getPolyHavenId(item);
  if (!apiId) return parseDirectGlb(item,signal,onProgress);
  onProgress(5);
  let fileTree;
  const catalogInclude=item.include && typeof item.include==="object" ? item.include : {};
  if (item.asset && Object.keys(catalogInclude).length) {
    fileTree={gltf:{"1k":{gltf:{url:item.asset,include:catalogInclude}}}};
    console.warn("[CLEANER-3D] "+apiId+": using pre-verified Poly Haven API manifest from catalog.json");
  } else {
    try {
      const apiResponse=await fetchModelResource(POLYHAVEN_API_ROOT+"/files/"+encodeURIComponent(apiId),signal,"Poly Haven API");
      const payload=await apiResponse.json();
      fileTree=payload.data || payload;
    } catch (error) {
      if (error.status===404) throw new Error("Poly Haven не нашёл модель "+apiId);
      if (item.asset && Object.keys(catalogInclude).length) {
        fileTree={gltf:{"1k":{gltf:{url:item.asset,include:catalogInclude}}}};
      } else if (item.fastAsset) {
        return parseDirectGlb(item,signal,onProgress);
      } else {
        throw error;
      }
    }
  }
  const variants = fileTree.gltf || {};
  const oneK = variants["1k"] || {};
  const gltfFile = oneK.gltf;
  const glbFile = oneK.glb;
  const modelFile = gltfFile || glbFile;
  if (!modelFile || !modelFile.url) throw new Error("Poly Haven не предоставил glTF 1K для "+apiId);
  if (!gltfFile) {
    const response = await fetchModelResource(glbFile.url,signal,"GLB "+apiId);
    const buffer = await response.arrayBuffer();
    onProgress(90);
    const parseStarted=performance.now();
    console.warn("[CLEANER-3D] "+apiId+" 90%: GLB geometry parsing started");
    const gltf = await loader.parseAsync(buffer,"");
    console.warn("[CLEANER-3D] "+apiId+" 92%: GLB geometry parsed in "+(performance.now()-parseStarted).toFixed(1)+" ms");
    return gltf.scene;
  }
  onProgress(15);
  const modelResponse = await fetchModelResource(gltfFile.url,signal,"Файл модели "+apiId);
  const document = await modelResponse.json();
  const include = gltfFile.include || item.include || {};
  const includeEntries = Object.entries(include);
  const buffers = [];
  for (const entry of document.buffers || []) {
    if (!entry || !entry.uri || /^(data:|blob:)/i.test(entry.uri)) continue;
    if (!buffers.some(buffer=>buffer.uri===entry.uri)) buffers.push({uri:entry.uri});
  }
  const bufferUrls = new Map();
  for (const buffer of buffers) {
    const normalized = normalizeAssetPath(buffer.uri);
    let found = includeEntries.find(([path])=>normalizeAssetPath(path)===normalized);
    if (!found) found = includeEntries.find(([path])=>normalized.endsWith("/"+normalizeAssetPath(path)));
    let url = found ? (typeof found[1]==="string" ? found[1] : found[1]?.url) : "";
    if (!url && (buffer.uri.startsWith("http://") || buffer.uri.startsWith("https://"))) url=buffer.uri;
    if (!url) throw new Error("Poly Haven не вернул геометрическую зависимость "+buffer.uri+" для "+apiId);
    bufferUrls.set(buffer.uri,url);
  }
  let loadedBuffers=0;
  await Promise.all([...bufferUrls.entries()].map(async([uri,url])=>{
    const response=await fetchModelResource(url,signal,"Геометрия "+uri);
    const bytes=await response.arrayBuffer();
    const objectUrl=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
    blobUrls.push(objectUrl);
    const target=(document.buffers||[]).find(buffer=>buffer.uri===uri);
    if (target) target.uri=objectUrl;
    loadedBuffers++;
    onProgress(buffers.length ? 20+loadedBuffers/buffers.length*65 : 88);
  }));
  document.images=[];
  document.textures=[];
  document.samplers=[];
  for (const material of document.materials || []) {
    const pbr=material.pbrMetallicRoughness;
    if (pbr) {
      delete pbr.baseColorTexture;
      delete pbr.metallicRoughnessTexture;
      if (pbr.roughnessFactor===undefined) pbr.roughnessFactor=.82;
      if (pbr.metallicFactor===undefined) pbr.metallicFactor=.04;
    }
    delete material.normalTexture;
    delete material.occlusionTexture;
    delete material.emissiveTexture;
    if (material.extensions) {
      for (const extension of Object.values(material.extensions)) {
        if (extension && typeof extension==="object") {
          for (const key of Object.keys(extension)) {
            if (/texture$/i.test(key)) delete extension[key];
          }
        }
      }
      delete material.extensions;
    }
  }
  onProgress(90);
  const parseStarted=performance.now();
  console.warn("[CLEANER-3D] "+apiId+" 90%: parsing geometry; optional PBR textures skipped");
  const gltf=await loader.parseAsync(JSON.stringify(document),"");
  console.warn("[CLEANER-3D] "+apiId+" 92%: geometry parsed in "+(performance.now()-parseStarted).toFixed(1)+" ms");
  onProgress(93);
  return gltf.scene;
}

async function loadPolyHavenModel(item,onProgress) {
  const controller = new AbortController();
  const blobUrls = [];
  let timeoutId = 0;
  let timedOut = false;
  const timeout = new Promise((resolve,reject) => {
    timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error("Превышено время загрузки модели: 10 секунд"));
    },MODEL_LOAD_TIMEOUT_MS);
  });
  const loading = (async() => {
    try {
      return await parsePolyHavenFiles(item,controller.signal,onProgress,blobUrls);
    } catch (error) {
      if (!controller.signal.aborted && item.fastAsset) {
        console.warn("Poly Haven asset failed; using verified GLB fallback:",item.apiId || item.id,error);
        onProgress(82);
        return await parseDirectGlb(item,controller.signal,onProgress);
      }
      throw error;
    }
  })();
  try {
    return await Promise.race([loading,timeout]);
  } catch (error) {
    if (timedOut) throw new Error("Модель не загрузилась за 10 секунд: " + item.title);
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
    controller.abort();
    for (const url of blobUrls) URL.revokeObjectURL(url);
  }
}

async function switchObject(index,cleanView=false,fallbackDepth=0) {
  if (index < 0 || index >= items.length) return false;
  const token = ++loadingToken;
  currentIdx = index;
  currentItem = items[currentIdx];
  currentIsPreview = cleanView;
  updateCaption(currentItem);
  chooseTool("water");
  lastReportedPercent = 0;
  disposeHighlight();
  cursorRatioTag.classList.remove("visible");
  showLoading(true,cleanView ? "Загрузка очищенного экспоната…" : "Получение модели из Poly Haven…",2);
  clearCurrentModel();
  let loadedRoot = null;
  try {
    const loadStarted=performance.now();
    canvas.dataset.modelLoaded="false";
    canvas.dataset.modelRendered="false";
    loadedRoot = await loadPolyHavenModel(currentItem,progress => {
      if (token !== loadingToken) return;
      showLoading(true,"Загрузка геометрии модели…",Math.min(90,progress));
    });
    if (token !== loadingToken) {
      if (loadedRoot) disposeModelResources(loadedRoot);
      return false;
    }
    console.warn("[CLEANER-3D] "+currentItem.apiId+" 92%: geometry ready after "+(performance.now()-loadStarted).toFixed(1)+" ms");
    const optimizeStarted=performance.now();
    const actualTriangles=optimizeModel(loadedRoot);
    if (actualTriangles>MAX_TRIANGLES) throw new Error("Модель превышает лимит в 25 000 треугольников: "+actualTriangles);
    console.warn("[CLEANER-3D] "+currentItem.apiId+" 94%: "+actualTriangles+" triangles optimized in "+(performance.now()-optimizeStarted).toFixed(1)+" ms");
    showLoading(true,"Добавление модели в сцену…",95);
    const attachStarted=performance.now();
    fitModel(loadedRoot,currentItem);
    modelPivot.add(loadedRoot);
    currentModelRoot=loadedRoot;
    loadedRoot=null;
    modelPivot.updateMatrixWorld(true);
    const firstRenderStarted=performance.now();
    renderer.render(scene,camera);
    canvas.dataset.modelRendered="true";
    console.warn("[CLEANER-3D] "+currentItem.apiId+" 96%: base model rendered in "+(performance.now()-firstRenderStarted).toFixed(1)+" ms; attached after "+(performance.now()-attachStarted).toFixed(1)+" ms");
    if (!currentIsPreview) {
      showLoading(true,"Создание маски грязи…",97);
      const maskStarted=performance.now();
      createDirtLayers(currentModelRoot,currentIdx);
      console.warn("[CLEANER-3D] "+currentItem.apiId+" 98%: all dirt masks finished in "+(performance.now()-maskStarted).toFixed(1)+" ms");
    }
    refreshStats(false);
    canvas.dataset.modelTriangles=String(actualTriangles);
    canvas.dataset.modelLayerCount=String(layers.length);
    canvas.dataset.modelLoaded="true";
    showLoading(true,"Готово",100);
    console.warn("[CLEANER-3D] "+currentItem.apiId+" 99%: geometry, scene and UV masks ready; total "+(performance.now()-loadStarted).toFixed(1)+" ms");
    await new Promise(resolve=>setTimeout(resolve,80));
    showLoading(false);
    console.warn("[CLEANER-3D] "+currentItem.apiId+" 100%: loading overlay hidden; total "+(performance.now()-loadStarted).toFixed(1)+" ms");
    return true;
  } catch (error) {
    if (loadedRoot) disposeModelResources(loadedRoot);
    if (token !== loadingToken) return false;
    clearCurrentModel();
    canvas.dataset.modelLoaded="false";
    console.error("Model load failed:",currentItem.apiId || currentItem.asset,error);
    unavailableItems.add(currentItem.id);
    triggerToast("Модель недоступна — загружаю следующую");
    const nextIndex = findNextAvailableIndex(currentIdx);
    if (nextIndex >= 0 && fallbackDepth < items.length) {
      return switchObject(nextIndex,false,fallbackDepth + 1);
    }
    showLoading(false);
    showEmptyWorkshop("Модели временно недоступны","Не удалось загрузить оставшиеся предметы. Проверьте подключение и попробуйте ещё раз.");
    return false;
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
  if (currentIsPreview) return {pct:100,left:0,wet:0,total:1,cleaned:1};
  let total = 0;
  let remaining = 0;
  let wet = 0;
  for (const layer of layers) {
    const count = layer.counts();
    total += count.total;
    remaining += count.remaining;
    wet += count.wet;
  }
  const cleaned = Math.max(0,total-remaining);
  const pct = total ? Math.round(cleaned / total * 100) : 0;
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
  const stats = getCleaningStats();
  if (notify && stats.pct > lastReportedPercent) {
    lastReportedPercent = stats.pct;
    showCursorRatio(stats.pct,stats.left,1200);
  }
  if (!currentIsPreview && currentItem && stats.total > 0 && stats.pct === 100) storeCompletedItem(currentItem);
  const hint = $("liveInstruction");
  if (currentIsPreview) {
    hint.textContent = "Очищенный экспонат из коллекции • чистый вид";
  } else if (stats.total && stats.pct === 100) {
    hint.textContent = "Предмет полностью очищен • 100%";
  } else if (stats.wet > 0 && currentTool === "water") {
    hint.textContent = "Грязь размокла — выберите «Чистку» в колесе снизу";
  } else if (currentTool === "water") {
    hint.textContent = "ЛКМ — размачивать корку • ПКМ — искать загрязнения • колесо — зум";
  } else {
    hint.textContent = "ЛКМ — счищать размокшую грязь • ПКМ — искать загрязнения";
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
  if (currentIsPreview || !hit || !hit.uv || !hit.object.userData.dirtLayer) return;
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
$("nextObjectBtn").addEventListener("click",loadNextObject);

const steps = [
  {revealIds:["objectStage"],layerUpId:"objectStage",focusId:"canvasFrame",badge:"Шаг 1 из 3",heading:"Осмотр предмета",body:"Предмет занимает большую часть экрана. Зажмите ПКМ и двигайте мышь, чтобы осмотреть его со всех сторон. Колёсико плавно приближает и отдаляет поверхность.",pos:{top:"150px",left:"calc(50% + 225px)"}},
  {revealIds:["wheelStage"],layerUpId:"wheelStage",focusId:"toolWheel",badge:"Шаг 2 из 3",heading:"Вода и чистка",body:"Сначала размочите сухую корку водой, затем уберите её щёткой. Радиус кисти уменьшается при приближении камеры.",pos:{bottom:"238px",left:"calc(50% - 165px)"}},
  {revealIds:["topbarStage"],layerUpId:"topbarStage",focusId:"collectionBtn",badge:"Шаг 3 из 3",heading:"Следующие предметы и коллекция",body:"После очистки на 100% предмет сохраняется в вашей коллекции. Кнопка «Следующий предмет» выдаёт только ещё не очищенные модели.",pos:{top:"86px",right:"40px"}}
];

function revealAll() {
  ["objectStage","wheelStage","topbarStage"].forEach(id => $(id).classList.add("visible"));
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

function readCompletedItems() {
  try {
    const stored = JSON.parse(localStorage.getItem(COMPLETED_STORAGE_KEY) || "[]");
    if (Array.isArray(stored)) return new Map(stored.filter(item => item && item.id).map(item => [item.id,item]));
    if (stored && typeof stored === "object") return new Map(Object.values(stored).filter(item => item && item.id).map(item => [item.id,item]));
  } catch (error) {
    console.warn("Unable to read collection:",error);
  }
  return new Map();
}

function storeCompletedItem(item) {
  if (!item || completedItems.has(item.id)) return;
  const saved = {
    id:item.id,
    title:item.title,
    source:item.source,
    sourceUrl:item.sourceUrl,
    apiId:item.apiId || getPolyHavenId(item),
    asset:item.asset,
    include:item.include || {},
    fastAsset:item.fastAsset || "",
    triangles:item.triangles,
    category:item.category,
    thumbnail:item.thumbnail
  };
  completedItems.set(saved.id,saved);
  try {
    localStorage.setItem(COMPLETED_STORAGE_KEY,JSON.stringify([...completedItems.values()]));
  } catch (error) {
    console.warn("Unable to save collection:",error);
  }
  updateCollectionButton();
  triggerToast("Предмет добавлен в коллекцию");
}

function updateCollectionButton() {
  $("collectionCount").textContent = String(completedItems.size);
}

function openCollection() {
  renderCollection();
  $("collectionModal").classList.add("active");
  $("collectionModal").setAttribute("aria-hidden","false");
}

function closeCollection() {
  $("collectionModal").classList.remove("active");
  $("collectionModal").setAttribute("aria-hidden","true");
}

function renderCollection() {
  const grid = $("collectionGrid");
  const records = [...completedItems.values()].sort((a,b) => a.title.localeCompare(b.title,"ru"));
  grid.replaceChildren();
  $("collectionSummary").textContent = "Полностью очищено: " + records.length;
  if (!records.length) {
    const empty = document.createElement("div");
    empty.className = "collection-empty";
    empty.textContent = "Здесь появятся предметы, очищенные на 100%.";
    grid.append(empty);
    return;
  }
  for (const item of records) {
    const card = document.createElement("article");
    card.className = "collection-card";
    const visual = document.createElement("div");
    visual.className = "collection-visual";
    if (item.thumbnail) {
      const image = document.createElement("img");
      image.src = item.thumbnail;
      image.alt = "";
      image.loading = "lazy";
      visual.append(image);
    } else {
      visual.textContent = "✦";
    }
    const title = document.createElement("div");
    title.className = "collection-title";
    title.textContent = item.title;
    const meta = document.createElement("div");
    meta.className = "collection-meta";
    meta.textContent = "Очищено на 100%";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-outline collection-view";
    button.textContent = "Рассмотреть";
    button.addEventListener("click",() => {
      let index = items.findIndex(entry => entry.id === item.id);
      if (index < 0) {
        items.push(item);
        index = items.length - 1;
      }
      closeCollection();
      switchObject(index,true);
    });
    card.append(visual,title,meta,button);
    grid.append(card);
  }
}

function showEmptyWorkshop(title="Вся мастерская очищена",message="Все доступные предметы отмыты на 100%. Новых предметов пока нет.") {
  $("emptyHeading").textContent = title;
  $("emptyMessage").textContent = message;
  $("emptyState").classList.add("visible");
  showLoading(false);
}

function hideEmptyWorkshop() {
  $("emptyState").classList.remove("visible");
}

function findNextAvailableIndex(startIndex) {
  if (!items.length) return -1;
  for (let offset=1;offset<=items.length;offset++) {
    const index = (startIndex + offset) % items.length;
    const item = items[index];
    if (unavailableItems.has(item.id) || completedItems.has(item.id)) continue;
    return index;
  }
  return -1;
}

function loadNextObject() {
  const remaining = items.filter(item => !completedItems.has(item.id));
  const candidates = remaining.filter(item => !unavailableItems.has(item.id) && (!currentItem || item.id !== currentItem.id));
  if (candidates.length) {
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    switchObject(items.findIndex(item => item.id === chosen.id));
    return;
  }
  if (remaining.length === 1 && currentItem && remaining[0].id === currentItem.id && !unavailableItems.has(currentItem.id)) {
    triggerToast("Это последний неочищенный предмет. Завершите его очистку.");
    return;
  }
  if (remaining.length && remaining.every(item => unavailableItems.has(item.id))) {
    showEmptyWorkshop("Модели временно недоступны","Не удалось получить файлы моделей. Проверьте подключение и попробуйте ещё раз.");
    return;
  }
  showEmptyWorkshop();
}

async function loadCatalog() {
  showLoading(true,"Загрузка каталога лёгких CC0-моделей…");
  let catalogItems = fallbackItems;
  try {
    const response = await fetch(new URL("./catalog.json",import.meta.url),{cache:"no-store"});
    if (!response.ok) throw new Error("catalog.json returned " + response.status);
    const data = await response.json();
    if (Array.isArray(data.models) && data.models.length) catalogItems = data.models;
  } catch (error) {
    console.warn("Catalog fallback:",error);
  }
  const unique = new Map();
  for (const entry of catalogItems) {
    const triangles = Number(entry.triangles || 0);
    if (!entry.id || !entry.asset || triangles > MAX_BASE_POLYGONS) continue;
    const item = {
      id:String(entry.id),
      title:String(entry.title || entry.name || entry.id),
      source:String(entry.source || "Poly Haven • CC0 1.0"),
      sourceUrl:entry.sourceUrl || (entry.apiId ? "https://polyhaven.com/a/" + entry.apiId : ""),
      apiId:String(entry.apiId || ""),
      asset:String(entry.asset),
      include:entry.include && typeof entry.include === "object" ? entry.include : {},
      fastAsset:String(entry.fastAsset || ""),
      fastStart:Boolean(entry.fastStart),
      fastVerified:Boolean(entry.fastVerified),
      triangles,
      category:String(entry.category || ""),
      thumbnail:entry.thumbnail || entry.thumbnail_url || ""
    };
    if (!unique.has(item.id)) unique.set(item.id,item);
  }
  items = [...unique.values()].sort((a,b) => Number(b.fastStart) - Number(a.fastStart));
  return items.length;
}

$("collectionBtn").addEventListener("click",openCollection);
$("closeCollectionBtn").addEventListener("click",closeCollection);
$("collectionBackdrop").addEventListener("click",closeCollection);
$("emptyCollectionBtn").addEventListener("click",openCollection);

startBtn.addEventListener("click",async() => {
  if (startBtn.disabled) return;
  startBtn.disabled = true;
  startScreen.classList.add("hidden");
  $("objectStage").classList.add("visible");
  resizeRenderer();
  showLoading(true,"Подключение к каталогу моделей…");
  const count = await loadCatalog();
  const available = items.filter(item => !completedItems.has(item.id));
  if (!count) {
    revealAll();
    showEmptyWorkshop("Каталог пока недоступен","Не удалось получить список моделей. Проверьте подключение и обновите страницу.");
    return;
  }
  if (!available.length) {
    revealAll();
    showEmptyWorkshop();
    return;
  }
  const first = available.find(item => item.fastStart) || available[0];
  const loaded = await switchObject(items.findIndex(item => item.id === first.id));
  if (loaded) {
    stepIdx = 0;
    setTimeout(() => runTutorialStep(0),240);
  } else {
    revealAll();
  }
});

chooseTool("water");
updateCollectionButton();
