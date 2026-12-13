import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";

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
const DIRT_TEXTURE_SIZE = 512;
const BRUSH_WORLD_RADIUS_RATIO = .028;
const TEXTURE_UPLOAD_INTERVAL = 1000/30;
const MODEL_LOAD_TIMEOUT_MS = 18000;
const POLYHAVEN_API_ROOT = "https://api.polyhaven.com";
const COMPLETED_STORAGE_KEY = "cleaner3d.completed.v2";
const TOOL_GROWTH_STORAGE_KEY = "cleaner3d.toolGrowth.v1";
const TOOL_GROWTH_XP_CAP = 180000;
const TOOL_GROWTH_LEVEL_COUNT = 12;
const TOOL_GROWTH_LEVEL_XP = TOOL_GROWTH_XP_CAP/TOOL_GROWTH_LEVEL_COUNT;
const TOOL_GROWTH_MAX_MULTIPLIER = 1.72;
const fallbackItems = [];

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
let middlePointer = null;
let lastPointerClient = null;
let cameraFocusMotion = null;
let toolFeedbackTimer = 0;
let pendingRaycast = null;
let raycastScheduled = false;
let lastReportedPercent = 0;
let toastTimer = 0;
let ratioTimer = 0;
let highlightUntil = 0;
let highlightActive = false;
let dryToastCooldown = 0;
let partProgressRows = new Map();
let drumEntries = [];
let drumRows = [];
let drumDots = [];
let drumPosition = 0;
let drumVelocity = 0;
let drumTarget = 0;
let drumDragging = false;
let drumWasDragged = false;
let drumLastY = 0;
let drumLastMove = 0;
let drumLastWheel = 0;
let selectedDrumIndex = 0;
let completedToastForId = "";
let wetToastCooldown = 0;
let stepIdx = 0;
let loadingToken = 0;
const unavailableItems = new Set();
let targetDistance = 3.35;
let baseDistance = 3.35;
let lastFrameTime = performance.now();
const completedItems = readCompletedItems();
const toolGrowth = readToolGrowth();
let toolGrowthPendingSave = 0;
let toolGrowthLastSave = performance.now();
const activeWaves = [];
let environmentBackgroundTexture = null;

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
let environmentTexture = pmrem.fromScene(roomEnvironment,.04).texture;
let environmentSourceTexture = null;
scene.environment = environmentTexture;
scene.environmentIntensity = 1.18;
scene.background = new THREE.Color(0xeee4d5);
scene.backgroundBlurriness = .16;
scene.backgroundIntensity = .68;
canvas.dataset.environmentLoaded="fallback";
canvas.dataset.environmentBackgroundBlur="0.16";
roomEnvironment.dispose();
pmrem.dispose();

async function loadWorkshopEnvironment() {
  const fallbackHdrUrl="https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/artist_workshop_1k.hdr";
  const fallbackJpgUrl="https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/artist_workshop.jpg";
  let expired=false;
  let timeoutId=0;
  let hdrSourceTexture=null;
  let jpgSourceTexture=null;
  const timeout=new Promise((resolve,reject)=>{
    timeoutId=window.setTimeout(()=>{
      expired=true;
      reject(new Error("Artist Workshop environment timed out after 18 seconds"));
    },18000);
  });
  const loading=(async()=>{
    let hdrUrl=fallbackHdrUrl;
    let backgroundUrl=fallbackJpgUrl;
    try {
      const response=await fetch(POLYHAVEN_API_ROOT+"/files/artist_workshop",{cache:"force-cache"});
      if (response.ok) {
        const payload=await response.json();
        const files=payload.data||payload;
        hdrUrl=files.hdri?.["1k"]?.hdr?.url||fallbackHdrUrl;
        backgroundUrl=files.tonemapped?.url||fallbackJpgUrl;
      } else {
        console.warn("[CLEANER-3D] Artist Workshop API returned HTTP "+response.status+"; using official asset URLs");
      }
    } catch (error) {
      console.warn("[CLEANER-3D] Artist Workshop API unavailable; using official HDR and tonemapped JPG URLs");
    }
    const loaded=await Promise.all([
      new RGBELoader().setDataType(THREE.HalfFloatType).loadAsync(hdrUrl),
      new THREE.TextureLoader().loadAsync(backgroundUrl)
    ]);
    hdrSourceTexture=loaded[0];
    jpgSourceTexture=loaded[1];
    if (expired) {
      hdrSourceTexture.dispose();
      jpgSourceTexture.dispose();
      return false;
    }
    hdrSourceTexture.mapping=THREE.EquirectangularReflectionMapping;
    const generator=new THREE.PMREMGenerator(renderer);
    generator.compileEquirectangularShader();
    const generatedEnvironment=generator.fromEquirectangular(hdrSourceTexture).texture;
    generator.dispose();
    const sourceImage=jpgSourceTexture.image;
    const maxWidth=Math.min(2048,renderer.capabilities.maxTextureSize||2048);
    const targetWidth=Math.max(1,Math.min(sourceImage.width,maxWidth));
    const targetHeight=Math.max(1,Math.round(sourceImage.height*targetWidth/sourceImage.width));
    const backgroundCanvas=document.createElement("canvas");
    backgroundCanvas.width=targetWidth;
    backgroundCanvas.height=targetHeight;
    const backgroundContext=backgroundCanvas.getContext("2d",{alpha:false});
    if (!backgroundContext) throw new Error("Could not create the workshop panorama canvas");
    backgroundContext.drawImage(sourceImage,0,0,targetWidth,targetHeight);
    const generatedBackground=new THREE.CanvasTexture(backgroundCanvas);
    generatedBackground.colorSpace=THREE.SRGBColorSpace;
    generatedBackground.mapping=THREE.EquirectangularReflectionMapping;
    generatedBackground.minFilter=THREE.LinearFilter;
    generatedBackground.magFilter=THREE.LinearFilter;
    generatedBackground.generateMipmaps=false;
    generatedBackground.needsUpdate=true;
    const previousEnvironment=environmentTexture;
    const previousEnvironmentSource=environmentSourceTexture;
    const previousBackground=environmentBackgroundTexture;
    environmentTexture=generatedEnvironment;
    environmentSourceTexture=hdrSourceTexture;
    environmentBackgroundTexture=generatedBackground;
    scene.environment=generatedEnvironment;
    scene.environmentIntensity=1.18;
    scene.background=generatedBackground;
    scene.backgroundBlurriness=.16;
    scene.backgroundIntensity=.78;
    if (previousEnvironment&&previousEnvironment!==generatedEnvironment) previousEnvironment.dispose();
    if (previousEnvironmentSource&&previousEnvironmentSource!==hdrSourceTexture) previousEnvironmentSource.dispose();
    if (previousBackground&&previousBackground!==generatedBackground) previousBackground.dispose();
    jpgSourceTexture.dispose();
    jpgSourceTexture=null;
    canvas.dataset.environmentLoaded="true";
    canvas.dataset.environmentBackgroundLoaded="true";
    canvas.dataset.environmentBackgroundWidth=String(targetWidth);
    canvas.dataset.environmentBackgroundHeight=String(targetHeight);
    canvas.dataset.environmentBackgroundFormat="jpg";
    canvas.dataset.environmentBackgroundBlur="0.16";
    console.warn("[CLEANER-3D] Artist Workshop ready: 1K HDR PMREM lighting and sharp "+targetWidth+"px tonemapped JPG panorama");
    return true;
  })();
  try {
    return await Promise.race([loading,timeout]);
  } catch (error) {
    console.warn("[CLEANER-3D] Artist Workshop panorama unavailable; keeping the studio fallback: "+error.message);
    scene.environment=environmentTexture;
    scene.background=new THREE.Color(0xeee4d5);
    scene.backgroundBlurriness=.16;
    scene.backgroundIntensity=.68;
    canvas.dataset.environmentLoaded="fallback";
    canvas.dataset.environmentBackgroundLoaded="false";
    canvas.dataset.environmentBackgroundBlur="0.16";
    if (hdrSourceTexture&&expired) hdrSourceTexture.dispose();
    if (jpgSourceTexture) jpgSourceTexture.dispose();
    return false;
  } finally {
    window.clearTimeout(timeoutId);
    loading.catch(()=>{});
  }
}

loadWorkshopEnvironment();

modelPivot = new THREE.Group();
scene.add(modelPivot);

const controls = new OrbitControls(camera,renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = .075;
controls.enablePan = true;
controls.enableZoom = false;
controls.minPolarAngle = .08;
controls.maxPolarAngle = Math.PI - .08;
controls.rotateSpeed = .72;
controls.mouseButtons.LEFT = null;
controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
controls.target.set(0,0,0);
controls.update();

const loader = new GLTFLoader();
const raycaster = new THREE.Raycaster();
const occlusionRaycaster = new THREE.Raycaster();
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

function smoothstepMask(value,edge0=.1,edge1=.85) {
  const t=THREE.MathUtils.clamp((value-edge0)/(edge1-edge0),0,1);
  return t*t*(3-2*t);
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
  constructor(mesh,seed,label="model mesh",meshIndex=1,segmentSingleMesh=false,objectWorldSize=0) {
    this.mesh=mesh;
    this.label=label;
    this.meshIndex=meshIndex;
    this.segmentSingleMesh=segmentSingleMesh;
    this.transparentOccluders=mesh.userData.transparentOccluders||[];
    mesh.updateWorldMatrix(true,false);
    const meshWorldBounds=new THREE.Box3().setFromObject(mesh);
    const meshWorldSize=meshWorldBounds.getSize(new THREE.Vector3());
    this.worldReferenceSize=Math.max(objectWorldSize,meshWorldSize.x,meshWorldSize.y,meshWorldSize.z,.001);
    this.worldBrushRadius=this.worldReferenceSize*BRUSH_WORLD_RADIUS_RATIO;
    this.parts=[];
    this.partByName=new Map();
    this.size=DIRT_TEXTURE_SIZE;
    this.componentMap=new Uint16Array(this.size*this.size);
    const faceCount=mesh.geometry.index?mesh.geometry.index.count/3:mesh.geometry.attributes.position.count/3;
    this.facePartIds=new Uint16Array(Math.ceil(faceCount));
    this.noiseSize=256;
    this.state=new Uint8Array(this.size*this.size);
    this.dirtStrength=new Uint8Array(this.size*this.size);
    this.wetness=new Uint8Array(this.size*this.size);
    this.coverage=new Uint8Array(this.size*this.size);
    this.brushGrowthAwarded=new Uint8Array(this.size*this.size);
    this.seed=seed>>>0;
    this.dryRoughness=1;
    this.wetRoughness=.1;
    this.remaining=0;
    this.wetCount=0;
    this.lastTextureUpload=0;
    this.dirtyRect=null;
    this.noise=this.createNoiseField();
    this.total=0;
    this.highlighted=false;
    this.canvas=document.createElement("canvas");
    this.canvas.width=this.size;
    this.canvas.height=this.size;
    this.context=this.canvas.getContext("2d",{alpha:true});
    if (!this.context) throw new Error("Не удалось создать текстуру грязи 512x512");
    this.imageData=this.context.createImageData(this.size,this.size);
    this.surfaceData=new Uint8Array(this.size*this.size*4);
    this.surfaceTexture=new THREE.DataTexture(this.surfaceData,this.size,this.size,THREE.RGBAFormat,THREE.UnsignedByteType);
    this.surfaceTexture.colorSpace=THREE.NoColorSpace;
    this.surfaceTexture.flipY=true;
    this.surfaceTexture.minFilter=THREE.LinearFilter;
    this.surfaceTexture.magFilter=THREE.LinearFilter;
    this.surfaceTexture.generateMipmaps=false;
    this.surfaceTexture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    this.surfaceTexture.needsUpdate=true;
    this.colorTexture=new THREE.CanvasTexture(this.canvas);
    this.colorTexture.colorSpace=THREE.SRGBColorSpace;
    this.colorTexture.minFilter=THREE.LinearFilter;
    this.colorTexture.magFilter=THREE.LinearFilter;
    this.colorTexture.generateMipmaps=false;
    this.colorTexture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    this.material=new THREE.MeshPhysicalMaterial({
      map:this.colorTexture,
      roughnessMap:this.surfaceTexture,
      bumpMap:this.surfaceTexture,
      clearcoatRoughnessMap:this.surfaceTexture,
      roughness:1,
      metalness:.01,
      bumpScale:.12,
      clearcoat:.9,
      clearcoatRoughness:1,
      envMapIntensity:1.35,
      transparent:true,
      side:THREE.FrontSide,
      depthWrite:false,
      polygonOffset:true,
      polygonOffsetFactor:-1
    });
    this.overlay=new THREE.Mesh(mesh.geometry,this.material);
    this.overlay.name="FullSurfaceDirt";
    this.overlay.renderOrder=5;
    this.overlay.frustumCulled=mesh.frustumCulled;
    this.overlay.raycast=()=>{};
    mesh.add(this.overlay);
    const uvTriangles=this.mesh.geometry.index ? this.mesh.geometry.index.count/3 : this.mesh.geometry.attributes.position.count/3;
    console.warn("[CLEANER-3D] "+this.label+" procedural dirt PBR start; resolution=512x512; roughness dry=1.0 wet=0.10");
    const started=performance.now();
    this.buildCoverage();
    this.coverageTime=performance.now()-started;
    const drawStarted=performance.now();
    this.draw(true);
    this.drawTime=performance.now()-drawStarted;
    console.warn("[CLEANER-3D] "+this.label+" procedural dirt texture "+this.drawTime.toFixed(1)+" ms; UV mask "+this.coverageTime.toFixed(1)+" ms; triangles="+Math.round(uvTriangles));
    if (this.coverageTime+this.drawTime>200) console.warn("[CLEANER-3D] WARNING: "+this.label+" dirt preparation exceeded 200 ms");
  }

  hashNoise(x,y,salt) {
    let value=Math.imul((x+salt)|0,374761393)+Math.imul((y+salt*3)|0,668265263);
    value=Math.imul(value^(value>>>13),1274126177);
    return ((value^(value>>>16))>>>0)/4294967295;
  }

  sampleNoise(x,y,cell,salt) {
    const gx=x/cell,gy=y/cell;
    const x0=Math.floor(gx),y0=Math.floor(gy);
    const tx=gx-x0,ty=gy-y0;
    const sx=tx*tx*(3-2*tx),sy=ty*ty*(3-2*ty);
    const aa=this.hashNoise(x0,y0,salt);
    const ab=this.hashNoise(x0+1,y0,salt);
    const ba=this.hashNoise(x0,y0+1,salt);
    const bb=this.hashNoise(x0+1,y0+1,salt);
    const top=aa+(ab-aa)*sx;
    const bottom=ba+(bb-ba)*sx;
    return top+(bottom-top)*sy;
  }

  createNoiseField() {
    const size=this.noiseSize;
    const field=new Uint8Array(size*size);
    for (let y=0;y<size;y++) {
      for (let x=0;x<size;x++) {
        const broad=this.sampleNoise(x,y,42,this.seed+11);
        const medium=this.sampleNoise(x,y,17,this.seed+37);
        const fine=this.sampleNoise(x,y,6,this.seed+71);
        const grain=this.hashNoise(x*7,y*7,this.seed+103);
        field[y*size+x]=Math.max(0,Math.min(255,Math.round((broad*.48+medium*.27+fine*.17+grain*.08)*255)));
      }
    }
    return field;
  }


  ensurePart(name) {
    const key=String(name||"Корпус").trim()||"Корпус";
    if (this.partByName.has(key)) return this.partByName.get(key);
    const part={id:this.parts.length,name:key,total:0,remaining:0,wet:0,complete:false,mesh:this.mesh,layer:this,flashUntil:0};
    this.parts.push(part);
    this.partByName.set(key,part);
    return part;
  }

  readablePartName(name,index,kind="mesh") {
    const raw=String(name||"").replace(/[_.-]+/g," ").replace(/\s+/g," ").trim();
    const lower=raw.toLowerCase();
    const aliases=[
      [/dial|clock face|watch face|faceplate|meter face/,"Циферблат"],
      [/bezel|rim|ring|trim/,"Ободок"],
      [/hour hand|hour pointer/,"Часовая стрелка"],
      [/minute hand|minute pointer/,"Минутная стрелка"],
      [/second hand|second pointer/,"Секундная стрелка"],
      [/hand|pointer|needle/,"Стрелка"],
      [/crown|winding/,"Заводная головка"],
      [/door|panel|flap|drawer/,"Панель"],
      [/handle|grip|lever/,"Ручка"],
      [/cap|cover|lid|top/,"Крышка"],
      [/base|bottom|foot|stand/,"Основание"],
      [/body|case|housing|shell/,"Корпус"],
      [/knob|button|control/,"Регулятор"],
      [/wheel|roller/,"Колесо"],
      [/glass|window|lens/,"Стекло"],
      [/scale|marking|number/,"Шкала"],
      [/frame/,"Рамка"],
      [/front/,"Передняя часть"],
      [/back|rear/,"Задняя часть"],
      [/left/,"Левая сторона"],
      [/right/,"Правая сторона"],
      [/bolt|screw|fastener/,"Крепёж"],
      [/metal/,"Металлическая деталь"],
      [/wood/,"Деревянная деталь"],
      [/cylinder/,"Цилиндр"]
    ];
    for(const [pattern,label] of aliases) if(pattern.test(lower)) return label;
    if(!raw||/^(mesh|object|node|circle|cylinder|cube|plane|sphere|empty|group)\s*\d*$/i.test(raw)) return "Деталь "+index;
    if(/[a-z]/i.test(raw)) return "Деталь "+index;
    return raw.length>28?raw.slice(0,25)+"…":raw;
  }

  classifyTriangle(normal,center,boxCenter) {
    const dominant=Math.max(Math.abs(normal.x),Math.abs(normal.y),Math.abs(normal.z));
    if (dominant<.58&&this.partBoxDiagonal&&center.distanceTo(boxCenter)>this.partBoxDiagonal*.22) return "Выступающие элементы";
    if (Math.abs(normal.y)>=.64) return normal.y>0?"Верхняя часть":"Основание";
    if (Math.abs(normal.x)>=.64) return normal.x>0?"Правая сторона":"Левая сторона";
    if (Math.abs(normal.z)>=.42) return normal.z>0?"Передняя часть":"Задняя часть";
    if (center.y>boxCenter.y) return "Верхняя часть";
    if (center.y<boxCenter.y) return "Основание";
    return "Корпус";
  }

  buildCoverage() {
    const geometry=this.mesh.geometry;
    const uv=geometry.attributes.uv;
    const position=geometry.attributes.position;
    const index=geometry.index;
    const vertexCount=index?index.count:uv.count;
    const getVertex=i=>index?index.getX(i):i;
    const size=this.size;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const boxCenter=geometry.boundingBox.getCenter(new THREE.Vector3());
    this.partBoxDiagonal=geometry.boundingBox.getSize(new THREE.Vector3()).length();
    const aPos=new THREE.Vector3();
    const bPos=new THREE.Vector3();
    const cPos=new THREE.Vector3();
    const edgeA=new THREE.Vector3();
    const edgeB=new THREE.Vector3();
    const faceNormal=new THREE.Vector3();
    const center=new THREE.Vector3();
    const outward=new THREE.Vector3();
    const worldCenter=new THREE.Vector3();
    const worldNormal=new THREE.Vector3();
    const normalMatrix=new THREE.Matrix3().getNormalMatrix(this.mesh.matrixWorld);
    const occluderScratch=[];
    const groups=geometry.groups||[];
    const groupMode=groups.length>1;
    const materialList=Array.isArray(this.mesh.material)?this.mesh.material:[this.mesh.material];
    const baseName=this.readablePartName(this.mesh.name,this.meshIndex,"mesh");
    const groupParts=groupMode?groups.map((group,groupIndex)=>{
      const material=materialList[group.materialIndex];
      const materialName=material?.name&&material.name!=="Material"?this.readablePartName(material.name,groupIndex+1,"group"):"";
      return this.ensurePart(materialName||("Часть "+(groupIndex+1)));
    }):[];
    for (let i=0,triangleIndex=0;i+2<vertexCount;i+=3,triangleIndex++) {
      const ia=getVertex(i),ib=getVertex(i+1),ic=getVertex(i+2);
      if (ia>=position.count||ib>=position.count||ic>=position.count) continue;
      aPos.fromBufferAttribute(position,ia);
      bPos.fromBufferAttribute(position,ib);
      cPos.fromBufferAttribute(position,ic);
      edgeA.subVectors(bPos,aPos);
      edgeB.subVectors(cPos,aPos);
      faceNormal.crossVectors(edgeA,edgeB);
      if (faceNormal.lengthSq()<1e-12) continue;
      faceNormal.normalize();
      center.copy(aPos).add(bPos).add(cPos).multiplyScalar(1/3);
      outward.copy(center).sub(boxCenter);
      if (outward.lengthSq()>1e-10&&faceNormal.dot(outward.normalize())<-.15) continue;
      const group=groupMode?groups.find(entry=>i>=entry.start&&i<entry.start+entry.count):null;
      const groupIndex=group?groups.indexOf(group):0;
      const faceMaterial=groupMode?materialList[group?.materialIndex??0]:(Array.isArray(this.mesh.material)?materialList[0]:this.mesh.material);
      if(isTransparentSurfaceMaterial(faceMaterial)) continue;
      if(this.transparentOccluders.length) {
        worldCenter.copy(center).applyMatrix4(this.mesh.matrixWorld);
        occluderScratch.length=0;
        for(const occluder of this.transparentOccluders) if(occluder.bounds.containsPoint(worldCenter)) occluderScratch.push(occluder.mesh);
        if(occluderScratch.length) {
          worldNormal.copy(faceNormal).applyMatrix3(normalMatrix).normalize();
          const rayDistance=this.worldReferenceSize*1.5;
          const rayOrigin=worldCenter.clone().addScaledVector(worldNormal,rayDistance);
          occlusionRaycaster.set(rayOrigin,worldNormal.clone().negate());
          occlusionRaycaster.near=.001;
          occlusionRaycaster.far=rayDistance;
          const occlusionHits=occlusionRaycaster.intersectObjects(occluderScratch,false);
          const hiddenByGlass=occlusionHits.some(hit=>{
            const materials=Array.isArray(hit.object.material)?hit.object.material:[hit.object.material];
            const material=materials[hit.face?.materialIndex??0];
            return isTransparentSurfaceMaterial(material)&&hit.distance<rayDistance-.002;
          });
          if(hiddenByGlass) continue;
        }
      }
      let part;
      if (groupMode) {
        part=groupParts[Math.max(0,groupIndex)]||this.ensurePart("Часть "+(groupIndex+1));
      } else if (this.segmentSingleMesh) {
        part=this.ensurePart(this.classifyTriangle(faceNormal,center,boxCenter));
      } else {
        part=this.ensurePart(baseName);
      }
      this.facePartIds[triangleIndex]=part.id+1;
      const ax=uv.getX(ia)*size,ay=(1-uv.getY(ia))*size;
      const bx=uv.getX(ib)*size,by=(1-uv.getY(ib))*size;
      const cx=uv.getX(ic)*size,cy=(1-uv.getY(ic))*size;
      if (![ax,ay,bx,by,cx,cy].every(Number.isFinite)) continue;
      const minY=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5));
      const maxY=Math.min(size-1,Math.floor(Math.max(ay,by,cy)-.5));
      let found=false;
      for (let y=minY;y<=maxY;y++) {
        const scanY=y+.5;
        let hitA=0,hitB=0,hitCount=0;
        if ((ay<=scanY&&by>scanY)||(by<=scanY&&ay>scanY)) { hitA=ax+(scanY-ay)*(bx-ax)/(by-ay); hitCount++; }
        if ((by<=scanY&&cy>scanY)||(cy<=scanY&&by>scanY)) { const hit=bx+(scanY-by)*(cx-bx)/(cy-by); if (!hitCount) hitA=hit; else hitB=hit; hitCount++; }
        if ((cy<=scanY&&ay>scanY)||(ay<=scanY&&cy>scanY)) { const hit=cx+(scanY-cy)*(ax-cx)/(ay-cy); if (!hitCount) hitA=hit; else hitB=hit; hitCount++; }
        if (hitCount<2) continue;
        const left=Math.max(0,Math.ceil(Math.min(hitA,hitB)-.5));
        const right=Math.min(size-1,Math.floor(Math.max(hitA,hitB)-.5));
        if (right>=left) {
          const row=y*size;
          for (let x=left;x<=right;x++) {
            const pixel=row+x;
            if (!this.coverage[pixel]) {
              this.coverage[pixel]=1;
              this.componentMap[pixel]=part.id+1;
            }
          }
          found=true;
        }
      }
      if (!found) {
        const mx=Math.max(0,Math.min(size-1,Math.floor((ax+bx+cx)/3)));
        const my=Math.max(0,Math.min(size-1,Math.floor((ay+by+cy)/3)));
        const pixel=my*size+mx;
        if (!this.coverage[pixel]) {
          this.coverage[pixel]=1;
          this.componentMap[pixel]=part.id+1;
        }
      }
    }
    if (!this.parts.length) this.ensurePart(baseName);
    for (let pixel=0;pixel<this.coverage.length;pixel++) {
      if (!this.coverage[pixel]) continue;
      if (!this.componentMap[pixel]) this.componentMap[pixel]=1;
      const part=this.parts[this.componentMap[pixel]-1]||this.parts[0];
      this.state[pixel]=1;
      this.dirtStrength[pixel]=255;
      this.wetness[pixel]=0;
      this.total++;
      part.total++;
      part.remaining++;
    }
    if (!this.total) {
      console.warn("[CLEANER-3D] "+this.label+": no outward-facing UV triangles are accessible; inner/back-facing surfaces were excluded");
      this.parts.length=0;
      this.partByName.clear();
    }
    this.remaining=this.total;
    this.wetCount=0;
    this.cleanedPixels=0;
  }

  getPartForFace(faceIndex) {
    const partId=this.facePartIds[faceIndex]||0;
    return partId?this.parts[partId-1]||null:null;
  }

  getPartProgress(part) {
    if (!part||!part.total) return 100;
    return Math.min(100,Math.round((part.total-part.remaining)/part.total*100));
  }

  getBrushRadiusForHit(hit) {
    const geometry=this.mesh.geometry;
    const position=geometry.attributes.position;
    const uv=geometry.attributes.uv;
    if (!position||!uv||!hit?.face) return THREE.MathUtils.clamp(this.worldBrushRadius/this.worldReferenceSize*this.size*.5,3.5,28);
    const face=hit.face;
    const a=new THREE.Vector3().fromBufferAttribute(position,face.a).applyMatrix4(this.mesh.matrixWorld);
    const b=new THREE.Vector3().fromBufferAttribute(position,face.b).applyMatrix4(this.mesh.matrixWorld);
    const c=new THREE.Vector3().fromBufferAttribute(position,face.c).applyMatrix4(this.mesh.matrixWorld);
    const worldArea=b.clone().sub(a).cross(c.clone().sub(a)).length()*.5;
    const ax=uv.getX(face.a),ay=uv.getY(face.a);
    const bx=uv.getX(face.b),by=uv.getY(face.b);
    const cx=uv.getX(face.c),cy=uv.getY(face.c);
    const uvArea=Math.abs((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))*.5;
    if (worldArea<1e-10||uvArea<1e-12) return THREE.MathUtils.clamp(this.worldBrushRadius/this.worldReferenceSize*this.size*.5,3.5,28);
    return THREE.MathUtils.clamp(this.worldBrushRadius*Math.sqrt(uvArea/worldArea)*this.size,3.5,28);
  }

  completePart(part) {
    if (!part||part.complete) return 0;
    let cleared=0;
    let minX=this.size,minY=this.size,maxX=-1,maxY=-1;
    const partCode=part.id+1;
    part.complete=true;
    part.flashUntil=performance.now()+1000;
    for (let index=0;index<this.state.length;index++) {
      if (this.componentMap[index]!==partCode||this.state[index]===0) continue;
      const state=this.state[index];
      this.state[index]=0;
      this.dirtStrength[index]=0;
      this.wetness[index]=0;
      this.remaining--;
      part.remaining--;
      if (state===2) {
        this.wetCount--;
        part.wet--;
      }
      this.writePixel(index,0);
      const x=index%this.size;
      const y=Math.floor(index/this.size);
      minX=Math.min(minX,x);
      minY=Math.min(minY,y);
      maxX=Math.max(maxX,x);
      maxY=Math.max(maxY,y);
      cleared++;
    }
    part.remaining=0;
    if (maxX>=minX) this.markDirty(minX,minY,maxX,maxY);
    return cleared;
  }

  updatePartFlashes(now) {
    for (const part of this.parts) {
      if (!part.flashUntil||now<part.flashUntil) continue;
      part.flashUntil=0;
      let minX=this.size,minY=this.size,maxX=-1,maxY=-1;
      const partCode=part.id+1;
      for (let index=0;index<this.state.length;index++) {
        if (this.componentMap[index]!==partCode||this.state[index]!==0) continue;
        this.writePixel(index,0);
        const x=index%this.size,y=Math.floor(index/this.size);
        minX=Math.min(minX,x);
        minY=Math.min(minY,y);
        maxX=Math.max(maxX,x);
        maxY=Math.max(maxY,y);
      }
      if (maxX>=minX) this.markDirty(minX,minY,maxX,maxY);
    }
  }

  clearPartFlashes() {
    for (const part of this.parts) part.flashUntil=0;
  }

  writePixel(index,state) {
    const data=this.imageData.data;
    const offset=index*4;
    const surface=this.surfaceData;
    if (!state) {
      const part=this.parts[(this.componentMap[index]||1)-1];
      if (part?.flashUntil>performance.now()) {
        data[offset]=205;
        data[offset+1]=196;
        data[offset+2]=111;
        data[offset+3]=188;
        surface[offset]=176;
        surface[offset+1]=88;
        surface[offset+2]=142;
        surface[offset+3]=255;
      } else {
        data[offset]=0;
        data[offset+1]=0;
        data[offset+2]=0;
        data[offset+3]=0;
        surface[offset]=0;
        surface[offset+1]=255;
        surface[offset+2]=0;
        surface[offset+3]=255;
      }
      return;
    }
    const x=index&511;
    const y=index>>9;
    const noise=this.noise[(y>>1)*this.noiseSize+(x>>1)];
    const variation=(noise-128)/128;
    const dirtAlpha=smoothstepMask(this.dirtStrength[index]/255);
    const wet=smoothstepMask(this.wetness[index]/255);
    const earthy=Math.max(0,Math.min(1,(noise-35)/210));
    const dryRed=47+earthy*115+variation*13;
    const dryGreen=39+earthy*91+variation*11;
    const dryBlue=31+earthy*63+variation*9;
    const wetRed=118+variation*20;
    const wetGreen=101+variation*17;
    const wetBlue=84+variation*14;
    let red=dryRed+(wetRed-dryRed)*wet;
    let green=dryGreen+(wetGreen-dryGreen)*wet;
    let blue=dryBlue+(wetBlue-dryBlue)*wet;
    if (this.highlighted) {
      red=red*.48+255*.52;
      green=green*.48+148*.52;
      blue=blue*.48+54*.52;
    }
    const grain=((noise&15)-7.5)*.55;
    data[offset]=Math.max(0,Math.min(255,Math.round(red+grain)));
    data[offset+1]=Math.max(0,Math.min(255,Math.round(green+grain*.82)));
    data[offset+2]=Math.max(0,Math.min(255,Math.round(blue+grain*.64)));
    data[offset+3]=Math.max(0,Math.min(255,Math.round((171+noise*.22)*dirtAlpha)));
    const dryBump=112+noise*.48;
    const wetBump=78+noise*.18;
    const bump=dryBump+(wetBump-dryBump)*wet;
    const roughness=this.dryRoughness+(this.wetRoughness-this.dryRoughness)*wet;
    surface[offset]=Math.round(bump);
    surface[offset+1]=Math.round(roughness*255);
    surface[offset+2]=Math.round(bump);
    surface[offset+3]=255;
  }

  markDirty(minX,minY,maxX,maxY) {
    if (!this.dirtyRect) this.dirtyRect={minX,minY,maxX,maxY};
    else {
      this.dirtyRect.minX=Math.min(this.dirtyRect.minX,minX);
      this.dirtyRect.minY=Math.min(this.dirtyRect.minY,minY);
      this.dirtyRect.maxX=Math.max(this.dirtyRect.maxX,maxX);
      this.dirtyRect.maxY=Math.max(this.dirtyRect.maxY,maxY);
    }
  }

  flushTexture(now=performance.now(),force=false) {
    if (!this.dirtyRect) return false;
    if (!force&&now-this.lastTextureUpload<TEXTURE_UPLOAD_INTERVAL) return false;
    const rect=this.dirtyRect;
    const width=rect.maxX-rect.minX+1;
    const height=rect.maxY-rect.minY+1;
    this.context.putImageData(this.imageData,0,0,rect.minX,rect.minY,width,height);
    this.colorTexture.needsUpdate=true;
    this.surfaceTexture.needsUpdate=true;
    this.lastTextureUpload=now;
    this.dirtyRect=null;
    canvas.dataset.maskUploadCount=String(Number(canvas.dataset.maskUploadCount||0)+1);
    return true;
  }

  draw(force=false) {
    for (let i=0;i<this.state.length;i++) this.writePixel(i,this.state[i]);
    this.markDirty(0,0,this.size-1,this.size-1);
    if (force) this.flushTexture(performance.now(),true);
  }

  apply(uv,tool,radius) {
    const cx=uv.x*this.size,cy=(1-uv.y)*this.size;
    const minX=Math.max(0,Math.floor(cx-radius)),maxX=Math.min(this.size-1,Math.ceil(cx+radius));
    const minY=Math.max(0,Math.floor(cy-radius)),maxY=Math.min(this.size-1,Math.ceil(cy+radius));
    const radiusSq=radius*radius;
    let changed=false,dry=false,wetAdded=0,cleaned=0,scrubbed=0;
    let dirtyMinX=this.size,dirtyMinY=this.size,dirtyMaxX=-1,dirtyMaxY=-1;
    for (let y=minY;y<=maxY;y++) for (let x=minX;x<=maxX;x++) {
      const dx=x+.5-cx,dy=y+.5-cy;
      const distanceSq=dx*dx+dy*dy;
      if (distanceSq>=radiusSq) continue;
      const distance=Math.sqrt(distanceSq);
      const falloff=Math.pow(1.0-distance/radius,2.0);
      if (falloff<=0) continue;
      const index=y*this.size+x;
      if (!this.coverage[index]) continue;
      const value=this.state[index];
      const part=this.parts[(this.componentMap[index]||1)-1]||this.parts[0];
      let pixelChanged=false;
      if (tool==="water"&&value>0) {
        const nextWetness=Math.max(this.wetness[index],Math.round(falloff*255));
        if (nextWetness!==this.wetness[index]) {
          this.wetness[index]=nextWetness;
          pixelChanged=true;
        }
        if (value===1&&nextWetness>=26) {
          this.state[index]=2;
          wetAdded++;
          if (part) part.wet++;
          pixelChanged=true;
        }
      } else if (tool==="brush"&&value===2) {
        const previousStrength=this.dirtStrength[index];
        const nextStrength=Math.max(0,previousStrength-Math.max(1,Math.round(falloff*255)));
        if (nextStrength!==previousStrength) {
          this.dirtStrength[index]=nextStrength;
          pixelChanged=true;
          if(!this.brushGrowthAwarded[index]) {
            this.brushGrowthAwarded[index]=1;
            scrubbed++;
          }
        }
        if (nextStrength<=26) {
          this.state[index]=0;
          this.dirtStrength[index]=0;
          this.wetness[index]=0;
          this.remaining--;
          cleaned++;
          if (part) {
            part.remaining--;
            part.wet=Math.max(0,part.wet-1);
          }
          pixelChanged=true;
        }
      } else if (tool==="brush"&&value===1) {
        dry=true;
      }
      if (pixelChanged) {
        changed=true;
        this.writePixel(index,this.state[index]);
        dirtyMinX=Math.min(dirtyMinX,x);
        dirtyMinY=Math.min(dirtyMinY,y);
        dirtyMaxX=Math.max(dirtyMaxX,x);
        dirtyMaxY=Math.max(dirtyMaxY,y);
      }
    }
    if (changed) {
      this.wetCount+=wetAdded-cleaned;
      const autoCompleted=[];
      for (const part of this.parts) {
        if (part.complete||!part.total) continue;
        if (part.remaining/part.total<=.02) {
          this.completePart(part);
          part.flashUntil=performance.now()+1000;
          autoCompleted.push(part);
        }
      }
      this.markDirty(dirtyMinX,dirtyMinY,dirtyMaxX,dirtyMaxY);
      this.cleanedPixels+=cleaned;
      return {changed,dry,wetAdded,cleaned,scrubbed,completedParts:autoCompleted};
    }
    return {changed:false,dry,wetAdded:0,cleaned:0,scrubbed:0,completedParts:[]};
  }

  counts() {
    return {total:this.total,remaining:this.remaining,wet:this.wetCount};
  }

  setHighlight(value) { this.highlighted=value; this.draw(false); }
  setPulse(opacity) { this.material.opacity=opacity; }

  dispose() {
    this.mesh.remove(this.overlay);
    this.colorTexture.dispose();
    this.surfaceTexture.dispose();
    this.material.dispose();
    this.state.fill(0);
    this.coverage.fill(0);
    this.brushGrowthAwarded.fill(0);
    this.componentMap.fill(0);
    this.facePartIds.fill(0);
    this.noise.fill(0);
    this.imageData.data.fill(0);
    this.surfaceData.fill(0);
    this.canvas.width=0;
    this.canvas.height=0;
    this.state=null;
    this.coverage=null;
    this.brushGrowthAwarded=null;
    this.componentMap=null;
    this.facePartIds=null;
    this.parts.length=0;
    this.noise=null;
    this.imageData=null;
    this.surfaceData=null;
    this.dirtyRect=null;
    this.context=null;
    this.canvas=null;
  }
}

function isTransparentSurfaceMaterial(material) {
  if(!material) return true;
  const opacity=Number.isFinite(Number(material.opacity))?Number(material.opacity):1;
  const transmission=Number(material.transmission||0);
  return material.transparent===true||opacity<.95||transmission>0;
}

function createDirtLayers(root,itemIndex) {
  layers=[];
  partProgressRows.clear();
  root.updateWorldMatrix(true,true);
  const rootWorldBounds=new THREE.Box3().setFromObject(root);
  const rootWorldSize=rootWorldBounds.getSize(new THREE.Vector3());
  const objectWorldSize=Math.max(rootWorldSize.x,rootWorldSize.y,rootWorldSize.z,.001);
  const sourceMeshes=[];
  const transparentOccluders=[];
  root.traverse(node=>{
    if (!node.isMesh||!node.geometry) return;
    const materials=Array.isArray(node.material)?node.material:[node.material];
    if (materials.some(isTransparentSurfaceMaterial)) {
      const bounds=new THREE.Box3().setFromObject(node);
      bounds.expandByScalar(objectWorldSize*.12);
      transparentOccluders.push({mesh:node,bounds});
    }
    if (!node.geometry.attributes.uv||!materials.some(material=>!isTransparentSurfaceMaterial(material))) return;
    sourceMeshes.push(node);
  });
  const singleMesh=sourceMeshes.length===1;
  let meshIndex=0;
  const started=performance.now();
  console.warn("[CLEANER-3D] "+(currentItem?.apiId||"model")+" found "+sourceMeshes.length+" source meshes for component masks");
  for (const node of sourceMeshes) {
    node.castShadow=false;
    node.receiveShadow=false;
    node.userData.cleanMaterial=node.material;
    node.userData.transparentOccluders=transparentOccluders;
    const layerIndex=++meshIndex;
    const readable=node.name?String(node.name).replace(/[_.-]+/g," ").trim():"";
    const label=readable&& !/^mesh\s*\d*$/i.test(readable)?readable:"Деталь "+layerIndex;
    const layer=new DirtLayer(node,(itemIndex+1)*991+(layerIndex*317),(currentItem?.apiId||"model")+" · "+label,layerIndex,singleMesh,objectWorldSize);
    if (layer.total>0) {
      node.userData.dirtLayer=layer;
      layers.push(layer);
    } else {
      delete node.userData.dirtLayer;
      layer.dispose();
    }
  }
  const elapsed=performance.now()-started;
  console.warn("[CLEANER-3D] "+(currentItem?.apiId||"model")+" component UV masks created in "+elapsed.toFixed(1)+" ms; meshes="+layers.length+"; details="+layers.reduce((sum,layer)=>sum+layer.parts.filter(part=>part.total>0).length,0));
  canvas.dataset.modelMaskResolution=String(layers[0]?.size||0);
  canvas.dataset.modelPartCount=String(layers.reduce((sum,layer)=>sum+layer.parts.filter(part=>part.total>0).length,0));
  if (!layers.length) triggerToast("У модели не найдена UV-развёртка для слоя загрязнений","warning");
  renderPartProgress(true);
  return {elapsed,meshCount:layers.length};
}

function renderPartProgress(rebuild=false) {
  const stage=$("drumStage");
  if (!stage||currentIsPreview) {
    if (stage&&currentIsPreview) stage.replaceChildren();
    drumEntries=[];
    return;
  }
  if (rebuild) {
    stage.replaceChildren();
    $("drumDots")?.replaceChildren();
    partProgressRows.clear();
    drumEntries=[];
    for (const layer of layers) {
      for (const part of layer.parts) {
        if (!part.total) continue;
        const entry={part,layer,pct:layer.getPartProgress(part)};
        drumEntries.push(entry);
        partProgressRows.set(layer.mesh.uuid+"-"+part.id,entry);
      }
    }
    drumRows=[];
    drumDots=[];
    drumEntries.forEach((entry,index)=>{
      const row=document.createElement("button");
      row.type="button";
      row.className="part-row";
      row.innerHTML='<span class="part-top"><span class="part-name"></span><span class="part-percent"></span></span><span class="part-bar"><span class="part-fill"></span></span>';
      row.querySelector(".part-name").textContent=entry.part.name;
      row.addEventListener("click",()=>{ if(!drumWasDragged) scrollDrumToIndex(index); });
      stage.append(row);
      drumRows.push(row);
      const dot=document.createElement("button");
      dot.type="button";
      dot.className="drum-dot-btn";
      dot.title=entry.part.name;
      dot.setAttribute("aria-label","Выбрать деталь: "+entry.part.name);
      dot.innerHTML='<span class="drum-dot"></span>';
      dot.addEventListener("click",()=>scrollDrumToIndex(index));
      $("drumDots").append(dot);
      drumDots.push(dot);
    });
    drumPosition=0;
    drumVelocity=0;
    drumTarget=0;
    selectedDrumIndex=0;
  }
  for (const entry of drumEntries) entry.pct=entry.layer.getPartProgress(entry.part);
  const stats=getCleaningStats();
  const badge=$("itemTotal");
  if (badge) {
    badge.textContent=stats.pct+"%";
    badge.classList.toggle("complete",stats.pct>=100);
  }
  const viewport=$("drumViewport");
  if(viewport) {
    viewport.dataset.partCount=String(drumEntries.length);
    viewport.dataset.loop=String(drumEntries.length>5);
  }
  renderDrum();
}

function scrollDrumToIndex(index) {
  const count=drumEntries.length;
  if(!count) return;
  if(count<=5) {
    drumVelocity=0;
    drumTarget=index;
    return;
  }
  const wrapped=((drumPosition%count)+count)%count;
  let diff=index-wrapped;
  if(diff>count/2) diff-=count;
  if(diff< -count/2) diff+=count;
  drumVelocity=0;
  drumTarget=Math.round(drumPosition+diff);
}

function renderDrum() {
  const count=drumEntries.length;
  if(!count||!drumRows.length) return;
  const loop=count>5;
  if(!drumDragging) {
    if(drumTarget!==null) {
      const diff=drumTarget-drumPosition;
      drumPosition+=diff*.14;
      if(Math.abs(diff)<.002) drumPosition=drumTarget;
    } else {
      drumPosition+=drumVelocity;
      drumVelocity*=.89;
      if(!loop) {
        if(drumPosition<0) {
          drumPosition+=(0-drumPosition)*.25;
          drumVelocity*=.5;
        } else if(drumPosition>count-1) {
          drumPosition+=(count-1-drumPosition)*.25;
          drumVelocity*=.5;
        }
      }
      if(Math.abs(drumVelocity)<.008) {
        drumVelocity=0;
        drumTarget=loop?Math.round(drumPosition):Math.max(0,Math.min(count-1,Math.round(drumPosition)));
      }
    }
  }
  const tilt=Math.max(-.25,Math.min(.25,drumVelocity*.9));
  const active=loop?((Math.round(drumPosition)%count)+count)%count:Math.max(0,Math.min(count-1,Math.round(drumPosition)));
  selectedDrumIndex=active;
  const counter=$("drumCounter");
  if(counter) counter.textContent="Деталь "+(active+1)+" / "+count;
  drumDots.forEach((dot,index)=>{
    const entry=drumEntries[index];
    dot.classList.toggle("active",index===active);
    dot.classList.toggle("done",entry.pct>=100);
  });
  drumRows.forEach((row,index)=>{
    const entry=drumEntries[index];
    const pct=entry.pct??entry.layer.getPartProgress(entry.part);
    row.querySelector(".part-percent").textContent=pct>=100?"✓ 100%":pct+"%";
    row.querySelector(".part-fill").style.width=pct+"%";
    row.classList.toggle("done",pct>=100);
    row.classList.toggle("is-center",index===active);
    let offset;
    if(loop) {
      offset=(index-drumPosition)%count;
      if(offset>count/2) offset-=count;
      if(offset< -count/2) offset+=count;
    } else offset=index-drumPosition;
    const abs=Math.abs(offset);
    if(abs>3.4) {
      row.style.visibility="hidden";
      return;
    }
    row.style.visibility="visible";
    const theta=offset*.4;
    const y=Math.sin(theta)*96;
    const z=(Math.cos(theta)-1)*96;
    const rotate=(-theta*57.295779513)+(tilt*18);
    const scale=.84+.16*Math.max(0,Math.cos(theta));
    const opacity=Math.max(0,1-Math.pow(abs/3,1.7));
    row.style.transform="translate3d(0,"+y.toFixed(2)+"px,"+z.toFixed(2)+"px) rotateX("+rotate.toFixed(2)+"deg) scale("+scale.toFixed(3)+")";
    row.style.opacity=opacity.toFixed(3);
    row.style.zIndex=String(Math.round(100-abs*10));
  });
}

function initDrumControls() {
  const viewport=$("drumViewport");
  if(!viewport||viewport.dataset.controlsReady==="true") return;
  viewport.dataset.controlsReady="true";
  viewport.addEventListener("wheel",event=>{
    event.preventDefault();
    event.stopPropagation();
    const now=performance.now();
    const dt=Math.max(8,now-drumLastWheel);
    drumLastWheel=now;
    const delta=Math.sign(event.deltaY)*Math.min(Math.abs(event.deltaY),140);
    drumVelocity+=(delta/120)*.14*(dt<45?1.45:.9);
    drumTarget=null;
  },{passive:false});
  viewport.addEventListener("pointerdown",event=>{
    drumDragging=true;
    drumWasDragged=false;
    drumLastY=event.clientY;
    drumLastMove=performance.now();
    drumVelocity=0;
    drumTarget=null;
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener("pointermove",event=>{
    if(!drumDragging) return;
    const now=performance.now();
    const dy=event.clientY-drumLastY;
    if(Math.abs(dy)>3) drumWasDragged=true;
    const dt=Math.max(8,now-drumLastMove);
    const delta=-dy/36;
    drumPosition+=delta;
    drumVelocity=(delta/dt)*16;
    drumLastY=event.clientY;
    drumLastMove=now;
  });
  const end=()=>{
    if(!drumDragging) return;
    drumDragging=false;
    const count=drumEntries.length;
    if(Math.abs(drumVelocity)<.04) drumTarget=count<=5?Math.max(0,Math.min(count-1,Math.round(drumPosition))):Math.round(drumPosition);
  };
  viewport.addEventListener("pointerup",end);
  viewport.addEventListener("pointercancel",end);
}

function updatePartFlashes(now) {
  for (const layer of layers) layer.updatePartFlashes(now);
}

function clearPartFlashes() {
  for (const layer of layers) layer.clearPartFlashes();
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
        value.anisotropy = Math.min(4,renderer.capabilities.getMaxAnisotropy());
        value.generateMipmaps = true;
        value.minFilter = THREE.LinearMipmapLinearFilter;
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
  cameraFocusMotion=null;
  clearPartFlashes();
  $("drumStage")?.replaceChildren();
  $("drumDots")?.replaceChildren();
  drumEntries=[];
  drumRows=[];
  drumDots=[];
  partProgressRows.clear();
  for (const layer of layers) layer.dispose();
  layers = [];
  const oldRoots = [...modelPivot.children];
  for (const root of oldRoots) {
    modelPivot.remove(root);
    disposeModelResources(root);
  }
  currentModelRoot = null;
  canvas.dataset.modelTextureLoaded="false";
  canvas.dataset.modelTextureCount="0";
  canvas.dataset.modelMaskResolution="0";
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
  cameraFocusMotion=null;
  camera.position.set(baseDistance*.46,baseDistance*.34,baseDistance*.82);
  camera.position.setLength(baseDistance);
  controls.target.set(0,0,0);
  controls.minDistance = Math.max(.58,baseDistance*.27);
  controls.maxDistance = Math.max(8,baseDistance*3.8);
  controls.update();
}

function showLoading(visible,message="Загрузка модели…",progress=null) {
  if (visible) {
    $("loadLabel").textContent = message;
    const fill = $("loadProgressFill");
    const percent = $("loadPercent");
    if (fill) fill.style.width = progress === null ? "28%" : Math.max(0,Math.min(100,progress)) + "%";
    if (percent) percent.textContent = progress === null ? "" : Math.round(progress) + "%";
    $("loadOverlay").classList.toggle("has-progress",progress !== null);
  }
  $("loadOverlay").classList.toggle("visible",visible);
  document.body.classList.toggle("is-model-loading",visible);
  const hud=$("hudLayer");
  if(hud) {
    if(visible) {
      hud.style.setProperty("opacity","0","important");
      hud.style.setProperty("pointer-events","none","important");
    } else {
      hud.style.removeProperty("opacity");
      hud.style.removeProperty("pointer-events");
    }
  }
  const caption=$("objectCaption");
  if (caption) {
    if (visible) {
      caption.style.opacity="0";
      caption.style.pointerEvents="none";
    } else {
      caption.style.removeProperty("opacity");
      caption.style.removeProperty("pointer-events");
    }
  }
  const instruction=$("liveInstruction");
  if(instruction) {
    if(visible) {
      instruction.style.setProperty("opacity","0","important");
      instruction.style.pointerEvents="none";
    } else {
      instruction.style.removeProperty("opacity");
      instruction.style.removeProperty("pointer-events");
    }
  }
}

function updateCaption(item) {
  $("objectTitle").textContent=item.title;
  $("drumStage")?.replaceChildren();
  $("drumDots")?.replaceChildren();
  drumEntries=[];
  drumRows=[];
  drumDots=[];
  partProgressRows.clear();
  const category=String(item.category||"Коллекционный предмет").split("/")[0].trim();
  $("categoryBadge").textContent=category||"Коллекционный предмет";
  $("objectSource").textContent=item.source||"Poly Haven • CC0 1.0";
  const assetId=item.apiId||getPolyHavenId(item);
  const sourceLink=$("sourceLink");
  if(sourceLink) {
    sourceLink.href=assetId?"https://polyhaven.com/a/"+encodeURIComponent(assetId):"https://polyhaven.com";
    sourceLink.title=assetId?"Открыть "+assetId+" на Poly Haven":"Открыть Poly Haven";
  }
  const badge=$("itemTotal");
  if(badge) { badge.textContent="0%"; badge.classList.remove("complete"); }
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
    try { return new URL(item.sourceUrl).pathname.split("/").filter(Boolean).pop() || ""; }
    catch (error) { return ""; }
  }
  return "";
}

function getDiffuseTextureIndices(document) {
  const indices=new Set();
  for (const material of document.materials || []) {
    const pbr=material.pbrMetallicRoughness || {};
    const diffuse=pbr.baseColorTexture || material.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture;
    if (!diffuse || !Number.isInteger(diffuse.index)) continue;
    const texture=(document.textures || [])[diffuse.index];
    const imageIndex=texture?.extensions?.KHR_texture_basisu?.source ?? texture?.source;
    if (Number.isInteger(imageIndex)) indices.add(imageIndex);
  }
  return indices;
}

function removeTextureReferencesForImage(document,imageIndex) {
  const textureIndices=new Set();
  for (let index=0;index<(document.textures||[]).length;index++) {
    const texture=document.textures[index];
    const source=texture?.extensions?.KHR_texture_basisu?.source ?? texture?.source;
    if (source===imageIndex) textureIndices.add(index);
  }
  const visit=value=>{
    if (!value || typeof value!=="object") return;
    for (const [key,child] of Object.entries(value)) {
      if (/texture$/i.test(key) && child && Number.isInteger(child.index) && textureIndices.has(child.index)) {
        delete value[key];
      } else if (child && typeof child==="object") visit(child);
    }
  };
  for (const material of document.materials || []) visit(material);
}

function inspectDiffuseTextures(root,item) {
  const maps=new Set();
  let maxWidth=0,maxHeight=0;
  root.traverse(node=>{
    if (!node.isMesh) return;
    const materials=Array.isArray(node.material)?node.material:[node.material];
    for (const material of materials) {
      const texture=material?.map;
      if (!texture?.isTexture) continue;
      const image=texture.image||texture.source?.data;
      const width=image?.width||image?.naturalWidth||image?.videoWidth||image?.data?.width||0;
      const height=image?.height||image?.naturalHeight||image?.videoHeight||image?.data?.height||0;
      if (!width||!height) throw new Error("Не удалось декодировать оригинальную diffuse-текстуру модели "+(item.apiId||item.id));
      maps.add(texture);
      maxWidth=Math.max(maxWidth,width);
      maxHeight=Math.max(maxHeight,height);
    }
  });
  if (!maps.size) throw new Error("У модели "+(item.title||item.apiId||item.id)+" отсутствует загруженная diffuse/albedo-текстура");
  return {count:maps.size,maxWidth,maxHeight};
}

async function parsePolyHavenFiles(item,signal,onProgress,blobUrls) {
  const apiId=getPolyHavenId(item);
  if (!apiId) throw new Error("У модели отсутствует корректный ID Poly Haven");
  console.warn("[CLEANER-3D] "+apiId+": loading original model from the official Poly Haven API");
  onProgress(5);
  onProgress(8);
  const apiResponse=await fetchModelResource(POLYHAVEN_API_ROOT+"/files/"+encodeURIComponent(apiId),signal,"Poly Haven API");
  const payload=await apiResponse.json();
  const fileTree=payload.data||payload;
  console.warn("[CLEANER-3D] "+apiId+": current 1K manifest fetched from Poly Haven API");
  const oneK=(fileTree.gltf||{})["1k"]||{};
  const gltfFile=oneK.gltf,glbFile=oneK.glb,modelFile=gltfFile||glbFile;
  if (!modelFile?.url) throw new Error("Poly Haven не предоставил оригинальную модель 1K для "+apiId);
  if (!gltfFile) {
    const response=await fetchModelResource(glbFile.url,signal,"Оригинальный GLB "+apiId);
    const gltf=await loader.parseAsync(await response.arrayBuffer(),"");
    if (signal.aborted) {
      disposeModelResources(gltf.scene);
      throw new Error("Загрузка Poly Haven GLB отменена");
    }
    onProgress(86);
    inspectDiffuseTextures(gltf.scene,item);
    return gltf.scene;
  }
  onProgress(12);
  const modelResponse=await fetchModelResource(gltfFile.url,signal,"Файл модели "+apiId);
  const document=await modelResponse.json();
  const include=gltfFile.include||item.include||{};
  const entries=Object.entries(include);
  const diffuseImages=getDiffuseTextureIndices(document);
  if (!diffuseImages.size) throw new Error("В glTF модели "+apiId+" отсутствует diffuse/albedo map");
  const tasks=[];
  for (const buffer of document.buffers||[]) {
    if (!buffer?.uri||/^(data:|blob:)/i.test(buffer.uri)) continue;
    const path=normalizeAssetPath(buffer.uri);
    let found=entries.find(([key])=>normalizeAssetPath(key)===path);
    if (!found) found=entries.find(([key])=>path.endsWith("/"+normalizeAssetPath(key)));
    const url=found?(typeof found[1]==="string"?found[1]:found[1]?.url):"";
    if (!url&&!/^https?:\/\//i.test(buffer.uri)) throw new Error("Не найдена геометрическая зависимость "+buffer.uri+" для "+apiId);
    tasks.push({kind:"buffer",target:buffer,uri:buffer.uri,url:url||buffer.uri,required:true});
  }
  const images=document.images||[];
  for (let index=0;index<images.length;index++) {
    const image=images[index];
    if (!image?.uri||/^(data:|blob:)/i.test(image.uri)) continue;
    if (!diffuseImages.has(index)) {
      removeTextureReferencesForImage(document,index);
      continue;
    }
    const path=normalizeAssetPath(image.uri);
    let found=entries.find(([key])=>normalizeAssetPath(key)===path);
    if (!found) found=entries.find(([key])=>path.endsWith("/"+normalizeAssetPath(key))||normalizeAssetPath(key).endsWith("/"+path));
    const url=found?(typeof found[1]==="string"?found[1]:found[1]?.url):"";
    if (!url&&!/^https?:\/\//i.test(image.uri)) throw new Error("Не найдена обязательная diffuse-текстура "+image.uri+" для "+apiId);
    tasks.push({kind:"image",target:image,uri:image.uri,url:url||image.uri,index,required:true});
  }
  if (![...diffuseImages].some(index=>images[index]?.uri||Number.isInteger(images[index]?.bufferView))) {
    throw new Error("Diffuse/albedo image не найдена в glTF модели "+apiId);
  }
  const loadTask=async task=>{
    const taskController=new AbortController();
    task.controller=taskController;
    const abort=()=>taskController.abort();
    if (signal.aborted) abort();
    else signal.addEventListener("abort",abort,{once:true});
    try {
      const response=await fetchModelResource(task.url,taskController.signal,task.kind==="image"?"Diffuse-текстура "+task.uri:"Геометрия "+task.uri);
      if (signal.aborted||taskController.signal.aborted) throw new Error("Загрузка зависимости отменена");
      let objectUrl;
      if (task.kind==="buffer") objectUrl=URL.createObjectURL(new Blob([await response.arrayBuffer()],{type:"application/octet-stream"}));
      else {
        const blob=await response.blob();
        if (!blob.size) throw new Error("Пустая PBR-текстура "+task.uri);
        objectUrl=URL.createObjectURL(blob);
      }
      if (signal.aborted||taskController.signal.aborted) {
        URL.revokeObjectURL(objectUrl);
        throw new Error("Загрузка зависимости отменена");
      }
      if (signal.aborted||taskController.signal.aborted) {
        URL.revokeObjectURL(objectUrl);
        throw new Error("Загрузка зависимости отменена");
      }
      blobUrls.push(objectUrl);
      task.target.uri=objectUrl;
      return true;
    } finally {
      signal.removeEventListener("abort",abort);
    }
  };
  const requiredTasks=tasks.filter(task=>task.required);
  await Promise.all(requiredTasks.map(loadTask));
  onProgress(86);
  console.warn("[CLEANER-3D] "+apiId+": original diffuse maps and geometry ready; auxiliary PBR maps are excluded from the startup path");

  const started=performance.now();
  console.warn("[CLEANER-3D] "+apiId+" 86%: parsing original geometry and diffuse/PBR textures");
  const gltf=await loader.parseAsync(JSON.stringify(document),"");
  if (signal.aborted) {
    disposeModelResources(gltf.scene);
    throw new Error("Загрузка текстурированной модели отменена");
  }
  const stats=inspectDiffuseTextures(gltf.scene,item);
  console.warn("[CLEANER-3D] "+apiId+" 92%: "+stats.count+" diffuse texture maps loaded; max="+stats.maxWidth+"x"+stats.maxHeight+"; parse="+(performance.now()-started).toFixed(1)+" ms");
  onProgress(93);
  return gltf.scene;
}

async function loadPolyHavenModel(item,onProgress) {
  const controller=new AbortController();
  const blobUrls=[];
  let timeoutId=0;
  let timedOut=false;
  const timeout=new Promise((resolve,reject)=>{
    timeoutId=window.setTimeout(()=>{
      timedOut=true;
      controller.abort();
      reject(new Error("Модель не ответила за 12 секунд: "+item.title));
    },MODEL_LOAD_TIMEOUT_MS);
  });
  const loading=parsePolyHavenFiles(item,controller.signal,onProgress,blobUrls);
  try {
    return await Promise.race([loading,timeout]);
  } catch (error) {
    if (timedOut) throw new Error("Превышен лимит загрузки 12 секунд: "+item.title);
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
    canvas.dataset.modelTextureLoaded="false";
    canvas.dataset.modelTextureCount="0";
    canvas.dataset.modelDirtPbr="false";
    canvas.dataset.modelDirtRoughnessDry="0";
    canvas.dataset.modelDirtRoughnessWet="0";
    canvas.dataset.modelPartCount="0";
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
    const textureStats=inspectDiffuseTextures(loadedRoot,currentItem);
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
      showLoading(true,"Создание маски грязи и списка деталей…",97);
      const maskStarted=performance.now();
      createDirtLayers(currentModelRoot,currentIdx);
      canvas.dataset.modelDirtPbr=String(layers.length>0&&layers.every(layer=>layer.material.map===layer.colorTexture&&layer.material.roughnessMap===layer.surfaceTexture&&layer.material.bumpMap===layer.surfaceTexture&&layer.material.clearcoatRoughnessMap===layer.surfaceTexture));
      canvas.dataset.modelDirtRoughnessDry=String(layers[0]?.dryRoughness??0);
      canvas.dataset.modelDirtRoughnessWet=String(layers[0]?.wetRoughness??0);
      console.warn("[CLEANER-3D] "+currentItem.apiId+" 98%: all dirt masks finished in "+(performance.now()-maskStarted).toFixed(1)+" ms");
    }
    refreshStats(false);
    canvas.dataset.modelTriangles=String(actualTriangles);
    canvas.dataset.modelLayerCount=String(layers.length);
    canvas.dataset.modelPartCount=String(layers.reduce((sum,layer)=>sum+layer.parts.filter(part=>part.total>0).length,0));
    canvas.dataset.modelTextureLoaded="true";
    canvas.dataset.modelTextureCount=String(textureStats.count);
    canvas.dataset.modelTextureWidth=String(textureStats.maxWidth);
    canvas.dataset.modelTextureHeight=String(textureStats.maxHeight);
    canvas.dataset.modelLoaded="true";
    showLoading(true,"Готово",100);
    console.warn("[CLEANER-3D] "+currentItem.apiId+" 99%: geometry, scene and UV masks ready; total "+(performance.now()-loadStarted).toFixed(1)+" ms");
    showLoading(false);
    console.warn("[CLEANER-3D] "+currentItem.apiId+" 100%: loading overlay hidden; total "+(performance.now()-loadStarted).toFixed(1)+" ms");
    return true;
  } catch (error) {
    if (loadedRoot) disposeModelResources(loadedRoot);
    if (token !== loadingToken) return false;
    clearCurrentModel();
    canvas.dataset.modelLoaded="false";
    canvas.dataset.modelTextureLoaded="false";
    canvas.dataset.modelTextureCount="0";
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

function focusCameraAtPointer(clientX,clientY,zoom=true) {
  if (!currentModelRoot) return false;
  requestSurfaceRaycast(clientX,clientY,"focus",hit=>{
    if (hit) animateCameraFocus(hit.point,zoom);
  });
  return true;
}

function animateCameraFocus(point,zoom=true) {
  const startTarget=controls.target.clone();
  const startCamera=camera.position.clone();
  const delta=point.clone().sub(startTarget);
  const currentDistance=camera.position.distanceTo(controls.target);
  canvas.dataset.cameraFocusCount=String(Number(canvas.dataset.cameraFocusCount||0)+1);
  cameraFocusMotion={
    start:performance.now(),
    duration:620,
    fromTarget:startTarget,
    toTarget:point.clone(),
    fromCamera:startCamera,
    toCamera:startCamera.clone().add(delta)
  };
  if (zoom) targetDistance=THREE.MathUtils.clamp(currentDistance*.56,controls.minDistance,controls.maxDistance);
}

function resetCamera() {
  if (!currentModelRoot) return;
  canvas.dataset.cameraResetCount=String(Number(canvas.dataset.cameraResetCount||0)+1);
  animateCameraFocus(new THREE.Vector3(0,0,0),false);
  targetDistance=baseDistance;
  triggerToast("Общий план модели");
}

function toolFeedback() {
  const wheel=$("toolWheel");
  if(!wheel) return;
  wheel.classList.remove("is-working");
  void wheel.offsetWidth;
  wheel.classList.add("is-working");
  clearTimeout(toolFeedbackTimer);
  toolFeedbackTimer=window.setTimeout(()=>wheel.classList.remove("is-working"),260);
}

function requestSurfaceRaycast(clientX,clientY,mode,callback) {
  pendingRaycast={clientX,clientY,mode,callback};
  if (raycastScheduled) return;
  raycastScheduled=true;
  requestAnimationFrame(()=>{
    raycastScheduled=false;
    const job=pendingRaycast;
    pendingRaycast=null;
    if (!job||!currentModelRoot) { job?.callback?.(null); return; }
    const rect=canvas.getBoundingClientRect();
    if (!rect.width||!rect.height) { job.callback?.(null); return; }
    pointerNdc.x=((job.clientX-rect.left)/rect.width)*2-1;
    pointerNdc.y=-((job.clientY-rect.top)/rect.height)*2+1;
    raycaster.setFromCamera(pointerNdc,camera);
    const targets=[];
    modelPivot.traverse(node=>{
      if (!node.isMesh||!node.visible||node.name==="FullSurfaceDirt") return;
      if (job.mode==="focus"||node.userData.dirtLayer) targets.push(node);
    });
    canvas.dataset.raycastCount=String(Number(canvas.dataset.raycastCount||0)+1);
    const hits=raycaster.intersectObjects(targets,false);
    job.callback?.(hits.length?hits[0]:null);
  });
}

function readToolGrowth() {
  try {
    const stored=JSON.parse(localStorage.getItem(TOOL_GROWTH_STORAGE_KEY)||"{}");
    return {
      water:Math.max(0,Math.min(TOOL_GROWTH_XP_CAP,Number(stored.water)||0)),
      brush:Math.max(0,Math.min(TOOL_GROWTH_XP_CAP,Number(stored.brush)||0))
    };
  } catch (error) {
    console.warn("Unable to read saved tool growth:",error);
    return {water:0,brush:0};
  }
}

function persistToolGrowth() {
  try {
    localStorage.setItem(TOOL_GROWTH_STORAGE_KEY,JSON.stringify(toolGrowth));
    toolGrowthPendingSave=0;
    toolGrowthLastSave=performance.now();
  } catch (error) {
    console.warn("Unable to save tool growth:",error);
  }
}

function getToolGrowthLevel(tool) {
  return Math.min(TOOL_GROWTH_LEVEL_COUNT,Math.floor(toolGrowth[tool]/TOOL_GROWTH_LEVEL_XP));
}

function getToolRadiusMultiplier(tool) {
  const xp=Math.max(0,Math.min(TOOL_GROWTH_XP_CAP,toolGrowth[tool]||0));
  return 1+(TOOL_GROWTH_MAX_MULTIPLIER-1)*(xp/TOOL_GROWTH_XP_CAP);
}

function refreshToolGrowthCursor() {
  const multiplier=getToolRadiusMultiplier(currentTool);
  const diameter=36*multiplier;
  customCursor.style.setProperty("--cursor-diameter",diameter.toFixed(3)+"px");
  customCursor.dataset.radiusMultiplier=multiplier.toFixed(3);
  canvas.dataset.waterRadiusMultiplier=getToolRadiusMultiplier("water").toFixed(3);
  canvas.dataset.brushRadiusMultiplier=getToolRadiusMultiplier("brush").toFixed(3);
  canvas.dataset.waterToolXp=String(toolGrowth.water);
  canvas.dataset.brushToolXp=String(toolGrowth.brush);
  canvas.dataset.activeToolRadiusMultiplier=multiplier.toFixed(3);
}

function awardToolGrowth(tool,pixels) {
  const amount=Math.max(0,Math.floor(Number(pixels)||0));
  if(!amount||currentIsPreview||!Object.prototype.hasOwnProperty.call(toolGrowth,tool)) return;
  const previousLevel=getToolGrowthLevel(tool);
  const previousXp=toolGrowth[tool];
  toolGrowth[tool]=Math.min(TOOL_GROWTH_XP_CAP,previousXp+amount);
  const gained=toolGrowth[tool]-previousXp;
  if(!gained) return;
  toolGrowthPendingSave+=gained;
  refreshToolGrowthCursor();
  if(toolGrowthPendingSave>=1200||performance.now()-toolGrowthLastSave>=1800) persistToolGrowth();
  const newLevel=getToolGrowthLevel(tool);
  if(newLevel>previousLevel) {
    const percent=Math.round((getToolRadiusMultiplier(tool)-1)*100);
    triggerToast((tool==="water"?"Вода":"Чистка")+" усилена • радиус +"+percent+"%",tool==="water"?"info":"success");
  }
}

window.addEventListener("pagehide",persistToolGrowth);
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="hidden") persistToolGrowth();
});

function getBrushRadius(hit,layer,tool=currentTool) {
  const multiplier=getToolRadiusMultiplier(tool);
  const baseRadius=layer.getBrushRadiusForHit(hit);
  const radius=THREE.MathUtils.clamp(baseRadius*multiplier,3.5,48);
  canvas.dataset.lastBrushRadiusBasePixels=baseRadius.toFixed(2);
  canvas.dataset.lastBrushRadiusPixels=radius.toFixed(2);
  canvas.dataset.lastBrushRadiusWorld=layer.worldBrushRadius.toFixed(5);
  canvas.dataset.lastBrushRadiusEffectiveWorld=(layer.worldBrushRadius*multiplier).toFixed(5);
  canvas.dataset.lastBrushRadiusMultiplier=multiplier.toFixed(3);
  canvas.dataset.brushWorldRatio=String(BRUSH_WORLD_RADIUS_RATIO);
  return radius;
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
  const stats=getCleaningStats();
  if (notify&&stats.pct>lastReportedPercent) {
    lastReportedPercent=stats.pct;
    showCursorRatio(stats.pct,stats.left,3000);
  }
  if (!currentIsPreview&&currentItem&&stats.total>0&&stats.pct===100) {
    if (completedToastForId!==currentItem.id) {
      completedToastForId=currentItem.id;
      storeCompletedItem(currentItem);
    }
  }
  const hint=$("liveInstruction");
  const hintText=$("liveInstructionText");
  const hintIcon=$("instructionIcon");
  const waterIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5l4.9 4.9a6.9 6.9 0 1 1-9.8 0z"/><path d="M9 15.5c.5 1.2 1.5 1.8 3 1.8"/></svg>';
  const brushIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m18 3 3 3-9 9-3-3 9-9z"/><path d="M9 12 5 16c-1.5 1.5-2 3.5-2 5 1.5 0 3.5-.5 5-2l4-4"/></svg>';
  const completeIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/></svg>';
  hint.classList.remove("is-water","is-dry","is-complete");
  if (currentIsPreview) {
    hintText.textContent="Очищенный экспонат из коллекции • чистый вид";
    hint.classList.add("is-complete");
    if (hintIcon) hintIcon.innerHTML=completeIcon;
  } else if (stats.total&&stats.pct===100) {
    hintText.textContent="Предмет полностью очищен • 100%";
    hint.classList.add("is-complete");
    if (hintIcon) hintIcon.innerHTML=completeIcon;
  } else if (stats.wet>0&&currentTool==="water") {
    hintText.textContent="Грязь размокла — выберите «Чистку»";
    hint.classList.add("is-water");
    if (hintIcon) hintIcon.innerHTML=waterIcon;
  } else if (currentTool==="water") {
    hintText.textContent="ЛКМ — размачивать корку • ПКМ — вращать • колесо — зум";
    hint.classList.add("is-water");
    if (hintIcon) hintIcon.innerHTML=waterIcon;
  } else {
    hintText.textContent="ЛКМ — счищать размокшую грязь • ПКМ — вращать";
    if (hintIcon) hintIcon.innerHTML=brushIcon;
  }
  return stats;
}

function triggerToast(message,type="info") {
  const toast=$("softToast");
  const icon=$("toastIcon");
  const text=$("toastMessage");
  const icons={
    info:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5l4.9 4.9a6.9 6.9 0 1 1-9.8 0z"/><path d="M9 15.5c.5 1.2 1.5 1.8 3 1.8"/></svg>',
    warning:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 22 20H2L12 3z"/><path d="M12 9v5m0 3v.2"/></svg>',
    part:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/><path d="M12 2.5 14.5 5l3.5.5.5 3.5 2.5 3-2.5 3-.5 3.5-3.5.5-2.5 2.5-2.5-2.5-3.5-.5-.5-3.5L3 12l2.5-3 .5-3.5L9.5 5 12 2.5z"/></svg>',
    success:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/></svg>',
    complete:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 2 2.5 6.2L21 9l-5 4.2 1.4 6.5L12 16.3l-5.4 3.4L8 13.2 3 9l6.5-.8L12 2z"/><path d="M3 21h18"/></svg>'
  };
  toast.classList.remove("is-info","is-warning","is-part","is-success","is-complete");
  toast.classList.add("is-"+type);
  text.textContent=message;
  icon.innerHTML=icons[type]||icons.info;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  const duration=type==="complete"?3600:type==="part"?2800:type==="warning"?2500:2300;
  toastTimer=setTimeout(()=>toast.classList.remove("show"),duration);
}

function interactWithHit(hit) {
  if (currentIsPreview||!hit||!hit.uv||!hit.object.userData.dirtLayer) return;
  const layer=hit.object.userData.dirtLayer;
  const result=layer.apply(hit.uv,currentTool,getBrushRadius(hit,layer,currentTool));
  if (result.dry&&currentTool==="brush"&&performance.now()>dryToastCooldown) {
    triggerToast("Сначала размочите сухую грязь водой","warning");
    dryToastCooldown=performance.now()+1200;
  }
  if (result.wetAdded>0&&performance.now()>wetToastCooldown) {
    triggerToast("Грязь размокла — теперь её можно счищать","info");
    wetToastCooldown=performance.now()+1800;
  }
  if (result.completedParts?.length) {
    const message=result.completedParts.length===1
      ?"Деталь очищена: "+result.completedParts[0].name
      :"Очищено деталей: "+result.completedParts.length;
    triggerToast(message,"part");
  }
  if (result.changed) {
    renderPartProgress();
    toolFeedback();
    refreshStats(true);
    if(currentTool==="water") awardToolGrowth("water",result.wetAdded);
    else awardToolGrowth("brush",result.scrubbed);
  }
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
  $("btnWater").classList.toggle("active",tool==="water");
  $("btnBrush").classList.toggle("active",tool==="brush");
  $("hubActiveName").textContent=tool==="water"?"Вода":"Чистка";
  $("toolWheel").dataset.activeTool=tool;
  $("toolWheel").setAttribute("aria-label",tool==="water"?"Активный инструмент: вода":"Активный инструмент: чистка");
  $("btnWater").setAttribute("aria-pressed",String(tool==="water"));
  $("btnBrush").setAttribute("aria-pressed",String(tool==="brush"));
  customCursor.classList.toggle("tool-water",tool==="water");
  customCursor.classList.toggle("tool-brush",tool==="brush");
  $("cursorIconSlot").innerHTML=tool==="water"?iconWaterSVG:iconBrushSVG;
  refreshToolGrowthCursor();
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
  if (cameraFocusMotion) {
    const progress=Math.min(1,(now-cameraFocusMotion.start)/cameraFocusMotion.duration);
    const eased=progress*progress*(3-2*progress);
    controls.target.lerpVectors(cameraFocusMotion.fromTarget,cameraFocusMotion.toTarget,eased);
    camera.position.lerpVectors(cameraFocusMotion.fromCamera,cameraFocusMotion.toCamera,eased);
    if (progress>=1) cameraFocusMotion=null;
  }
  const viewDirection=camera.position.clone().sub(controls.target);
  const currentDistance=viewDirection.length();
  const nextDistance=THREE.MathUtils.damp(currentDistance,targetDistance,8,delta);
  if (viewDirection.lengthSq()>.0001) {
    camera.position.copy(controls.target).add(viewDirection.normalize().multiplyScalar(nextDistance));
  }
  controls.update();
  for (const layer of layers) layer.flushTexture(now);
  updatePartFlashes(now);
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
  renderDrum();
  renderer.render(scene,camera);
}
animate();

canvas.addEventListener("wheel",event=>{
  event.preventDefault();
  if (event.altKey) {
    chooseTool(event.deltaY<0?"water":"brush");
    return;
  }
  targetDistance=THREE.MathUtils.clamp(targetDistance*Math.exp(event.deltaY*.00115),controls.minDistance,controls.maxDistance);
},{passive:false});


window.addEventListener("pointerdown",event=>{
  if (event.target===canvas&&event.button===2) {
    controls.mouseButtons.RIGHT=event.shiftKey?THREE.MOUSE.PAN:THREE.MOUSE.ROTATE;
  }
},true);
window.addEventListener("pointerup",event=>{
  if (event.button===2) controls.mouseButtons.RIGHT=THREE.MOUSE.ROTATE;
},true);

canvas.addEventListener("pointerdown",event=>{
  lastPointerClient={x:event.clientX,y:event.clientY};
  if (event.button===2) {
    rightPointer={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false,pan:event.shiftKey};
    return;
  }
  if (event.button===1) {
    middlePointer={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
    return;
  }
  if (event.button!==0||event.detail>=2) return;
  painting=true;
  paintPointerId=event.pointerId;
  if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
  customCursor.classList.add("is-down");
  requestSurfaceRaycast(event.clientX,event.clientY,"paint",interactWithHit);
});

canvas.addEventListener("pointermove",event=>{
  lastPointerClient={x:event.clientX,y:event.clientY};
  if(rightPointer&&rightPointer.id===event.pointerId) {
    if(Math.hypot(event.clientX-rightPointer.x,event.clientY-rightPointer.y)>4) rightPointer.moved=true;
  }
  if(middlePointer&&middlePointer.id===event.pointerId) {
    if(Math.hypot(event.clientX-middlePointer.x,event.clientY-middlePointer.y)>4) middlePointer.moved=true;
  }
  if(painting&&paintPointerId===event.pointerId) requestSurfaceRaycast(event.clientX,event.clientY,"paint",interactWithHit);
});

canvas.addEventListener("pointerup",event=>{
  if (event.button===2&&rightPointer&&rightPointer.id===event.pointerId) {
    const click=!rightPointer.moved&&!rightPointer.pan;
    rightPointer=null;
    if (click) requestSurfaceRaycast(event.clientX,event.clientY,"focus",triggerWave);
  }
  if (event.button===1&&middlePointer&&middlePointer.id===event.pointerId) {
    const click=!middlePointer.moved;
    middlePointer=null;
    if (click) focusCameraAtPointer(event.clientX,event.clientY,true);
  }
  if (event.button===0&&paintPointerId===event.pointerId) {
    painting=false;
    paintPointerId=null;
    customCursor.classList.remove("is-down");
    if (canvas.hasPointerCapture&&canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  }
});

canvas.addEventListener("dblclick",event=>{
  event.preventDefault();
  focusCameraAtPointer(event.clientX,event.clientY,true);
});

canvas.addEventListener("pointercancel",()=>{
  painting=false;
  paintPointerId=null;
  rightPointer=null;
  middlePointer=null;
  customCursor.classList.remove("is-down");
});
canvas.addEventListener("contextmenu",event=>event.preventDefault());
canvas.addEventListener("auxclick",event=>{if(event.button===1)event.preventDefault();});

window.addEventListener("keydown",event=>{
  if (event.altKey||event.ctrlKey||event.metaKey) return;
  const tag=event.target?.tagName?.toLowerCase();
  if (tag==="input"||tag==="textarea"||event.target?.isContentEditable) return;
  if (event.key==="1") { chooseTool("water"); event.preventDefault(); }
  else if (event.key==="2") { chooseTool("brush"); event.preventDefault(); }
  else if (event.key.toLowerCase()==="f") {
    const point=lastPointerClient||{x:canvas.clientWidth/2,y:canvas.clientHeight/2};
    const x=point.x>canvas.getBoundingClientRect().left?point.x:canvas.getBoundingClientRect().left+point.x;
    const y=point.y>canvas.getBoundingClientRect().top?point.y:canvas.getBoundingClientRect().top+point.y;
    focusCameraAtPointer(x,y,true);
    event.preventDefault();
  } else if (event.key.toLowerCase()==="r") {
    resetCamera();
    event.preventDefault();
  }
});

$("resetCameraBtn")?.addEventListener("click",()=>{
  resetCamera();
  const button=$("resetCameraBtn");
  button?.classList.remove("spinning");
  if(button) { void button.offsetWidth; button.classList.add("spinning"); }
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
$("nextObjectBtn").addEventListener("click",loadNextObject);

const steps = [
  {revealIds:["objectStage","topbarStage","objectCaption"],layerUpId:"objectStage",focusId:"canvasFrame",badge:"Шаг 1 из 3",heading:"Осмотр предмета",body:"Зажмите ПКМ и двигайте мышь, чтобы осмотреть предмет со всех сторон. Колёсико приближает и отдаляет поверхность.",pos:{top:"18%",left:"calc(50% + 220px)"}},
  {revealIds:["wheelStage"],layerUpId:"wheelStage",focusId:"toolWheel",badge:"Шаг 2 из 3",heading:"Вода и чистка",body:"Сначала размочите сухую корку водой, затем уберите её щёткой. Выбирайте инструменты в дуговом селекторе или клавишами 1 и 2.",pos:{bottom:"190px",left:"calc(50% - 175px)"}},
  {revealIds:["collectionStage","resetStage","nextStage"],layerUpId:"collectionStage",focusId:"collectionBtn",badge:"Шаг 3 из 3",heading:"Коллекция и новые предметы",body:"Полностью очищенные предметы сохраняются в коллекции. Кнопка «Дальше» переключает на следующий неочищенный предмет.",pos:{top:"90px",right:"82px"}}
];

function revealAll() {
  ["objectStage","wheelStage","topbarStage","collectionStage","resetStage","nextStage"].forEach(id => $(id)?.classList.add("visible"));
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
  $(step.layerUpId).closest(".hud-layer")?.classList.add("tut-layer-up");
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
  triggerToast("Предмет отмыт на 100% и добавлен в коллекцию","complete");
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
    const category = document.createElement("div");
    category.className = "collection-category";
    category.textContent = String(item.category||"Коллекционный предмет").split("/")[0].trim();
    const title = document.createElement("div");
    title.className = "collection-title";
    title.textContent = item.title;
    const meta = document.createElement("div");
    meta.className = "collection-meta";
    meta.textContent = "✓ Очищено на 100%";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn-outline collection-view";
    button.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.5"/></svg><span>Рассмотреть</span>';
    button.addEventListener("click",() => {
      let index = items.findIndex(entry => entry.id === item.id);
      if (index < 0) {
        items.push(item);
        index = items.length - 1;
      }
      closeCollection();
      switchObject(index,true);
    });
    card.append(visual,category,title,meta,button);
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
  showLoading(true,"Загрузка каталога моделей и оригинальных текстур…");
  let catalogItems=[];
  try {
    const response=await fetch(new URL("./catalog.json",import.meta.url),{cache:"no-store"});
    if (!response.ok) throw new Error("catalog.json returned "+response.status);
    const data=await response.json();
    if (Array.isArray(data.models)) catalogItems=data.models;
  } catch (error) { console.error("Catalog unavailable:",error); }
  const unique=new Map();
  for (const entry of catalogItems) {
    const triangles=Number(entry.triangles||0);
    const include=entry.include&&typeof entry.include==="object"?entry.include:{};
    const hasDiffuse=Object.keys(include).some(path=>/(?:^|[_/])(diff|albedo|base_?color)(?:[_./]|$)/i.test(path));
    if (!entry.id||!entry.apiId||!entry.asset||!hasDiffuse||triangles<1||triangles>MAX_BASE_POLYGONS) continue;
    const item={
      id:String(entry.id),
      title:String(entry.title||entry.name||entry.id),
      source:String(entry.source||"Poly Haven • CC0 1.0"),
      sourceUrl:entry.sourceUrl||"https://polyhaven.com/a/"+entry.apiId,
      apiId:String(entry.apiId),
      asset:String(entry.asset),
      include,
      triangles,
      category:String(entry.category||""),
      thumbnail:entry.thumbnail||entry.thumbnail_url||""
    };
    if (!unique.has(item.id)) unique.set(item.id,item);
  }
  items=[...unique.values()];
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
    showLoading(false);
    revealAll();
    showEmptyWorkshop("Каталог пока недоступен","Не удалось получить список моделей. Проверьте подключение и обновите страницу.");
    return;
  }
  if (!available.length) {
    showLoading(false);
    revealAll();
    showEmptyWorkshop();
    return;
  }
  const first = available[0];
  const loaded = await switchObject(items.findIndex(item => item.id === first.id));
  if (loaded) {
    stepIdx = 0;
    setTimeout(() => runTutorialStep(0),240);
  } else {
    revealAll();
  }
});

chooseTool("water");
initDrumControls();
updateCollectionButton();
