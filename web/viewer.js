import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Embedded GLB only. Disallow remote buffers, textures and decoder downloads.
export function validateGlb(bytes) {
  const view = new DataView(bytes);
  if (view.byteLength < 20 || view.getUint32(0,true) !== 0x46546c67 || view.getUint32(4,true) !== 2 || view.getUint32(8,true) !== bytes.byteLength) throw new Error('Invalid GLB');
  const length = view.getUint32(12,true);
  if (view.getUint32(16,true) !== 0x4e4f534a || length > bytes.byteLength - 20) throw new Error('Invalid GLB manifest');
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,length)));
  if ((json.buffers || []).some(x => x.uri) || (json.images || []).some(x => x.uri) || (json.extensionsRequired || []).length) throw new Error('Use a self-contained GLB without external resources or required extensions');
  return json;
}

export async function createViewer({ container, base64, select, play, seek, clock }) {
  const raw=Uint8Array.from(atob(base64), c=>c.charCodeAt(0)); validateGlb(raw.buffer);
  const manager=new THREE.LoadingManager();
  // GLTFLoader creates local blob URLs for embedded textures. Allow those only.
  manager.setURLModifier(url=>{ if (url.startsWith('blob:')) return url; throw new Error('External asset requests are disabled'); });
  const gltf=await new GLTFLoader(manager).parseAsync(raw.buffer,'');
  const scene=new THREE.Scene(); scene.background=new THREE.Color('#17191d'); scene.add(gltf.scene);
  scene.add(new THREE.HemisphereLight(0xe7f0ff,0x5c5361,3));
  const key=new THREE.DirectionalLight(0xffffff,4); key.position.set(3,6,4); scene.add(key);
  const rim=new THREE.DirectionalLight(0x79bdff,2); rim.position.set(-4,3,-3); scene.add(rim);
  const box=new THREE.Box3().setFromObject(gltf.scene), center=box.getCenter(new THREE.Vector3());
  const radius=Math.max(box.getSize(new THREE.Vector3()).length()/2,.1);
  const camera=new THREE.PerspectiveCamera(38,1,radius/1000,radius*100); camera.position.copy(center).add(new THREE.Vector3(1,.6,1.5).normalize().multiplyScalar(radius*3.5));
  const renderer=new THREE.WebGLRenderer({antialias:true}); renderer.setPixelRatio(Math.min(devicePixelRatio,2)); renderer.outputColorSpace=THREE.SRGBColorSpace;
  container.replaceChildren(renderer.domElement); const controls=new OrbitControls(camera,renderer.domElement); controls.target.copy(center); controls.update();
  const mixer=new THREE.AnimationMixer(gltf.scene); let action, duration=0, playing=false, disposed=false, last=performance.now();
  select.replaceChildren(); for (const [i,clip] of gltf.animations.entries()) { const option=document.createElement('option'); option.value=String(i); option.textContent=clip.name || String(i+1); select.append(option); }
  select.hidden=!gltf.animations.length; play.hidden=seek.hidden=clock.hidden=!gltf.animations.length;
  const display=()=>{ const time=action?.time || 0; seek.value=String(duration ? time/duration : 0); clock.textContent=`${time.toFixed(1)} / ${duration.toFixed(1)} s`; };
  function clip() { mixer.stopAllAction(); const item=gltf.animations[Number(select.value || 0)]; duration=item?.duration || 0; action=item ? mixer.clipAction(item) : null; action?.play(); playing=false; play.textContent='▶'; display(); mixer.update(0); }
  select.onchange=clip; clip();
  play.onclick=()=>{ playing=!playing; play.textContent=playing?'Ⅱ':'▶'; play.setAttribute('aria-pressed',String(playing)); };
  seek.oninput=()=>{ if(action){action.time=Number(seek.value)*duration; mixer.update(0); display();} };
  const resize=new ResizeObserver(()=>{const w=container.clientWidth,h=container.clientHeight; if(w && h){renderer.setSize(w,h,false); camera.aspect=w/h;camera.updateProjectionMatrix();}}); resize.observe(container);
  renderer.setAnimationLoop(now=>{ if(disposed)return; const delta=Math.min((now-last)/1000,.1); last=now; if(playing){mixer.update(delta);display();} controls.update();renderer.render(scene,camera); });
  return { clips:gltf.animations.map(c=>({name:c.name,duration:c.duration})), dispose(){disposed=true; renderer.setAnimationLoop(null);resize.disconnect();controls.dispose();mixer.stopAllAction();mixer.uncacheRoot(gltf.scene);gltf.scene.traverse(o=>{o.geometry?.dispose(); for(const mat of o.material?(Array.isArray(o.material)?o.material:[o.material]):[]){for(const v of Object.values(mat))if(v?.isTexture)v.dispose();mat.dispose();}});renderer.dispose();renderer.forceContextLoss();container.replaceChildren();play.onclick=seek.oninput=select.onchange=null;} };
}
