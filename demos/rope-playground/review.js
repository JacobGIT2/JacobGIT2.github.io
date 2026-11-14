import { publicPhysicsPost, startPhysicsStream, updatePhysicsStreamTarget, pausePhysicsStream } from './api_client.js?v=native30-v7-20261114';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SparkRenderer, SplatMesh, utils } from '@sparkjsdev/spark';
import { installRopeOrientation } from './rope_orientation.js?v=native30-v7-20261114';
import { PREVIEW_RENDER_POLICY, previewRenderBudget } from './preview_render_budget.js?v=preview-only-r4';
import { worldLinkTransforms } from './env/kinematics.js';
import { solvePoseIK } from './env/cartesian_ik.js';

// Asset reads are static same-origin; only /api/rope reset/step call the isolated
// virtual physics worker. No hardware address, SDK, or robot control backend.
const ENV_BASE=new URL('./env/',import.meta.url);
const ids=['contact-shell','rope-orientation','simulation-mode','simulation-reset','simulation-play','simulation-pause','simulation-time','simulation-note','simulation-error','replay-timeline','rope-visible','particles-visible','gripper-mesh','viewport','loading','display-group','group-badge','render-mode','navigation','rope-closeup','overview','frames-overview','zed-view','environment','environment-label','unknown','axes','bbox','static-reference','candidate','candidate-label','binding-candidate','binding-badge','binding-note','virtual-state','initial','stop','speed','speed-label','joint-step','joint-controls','cartesian-frame','translation-step','rotation-step','cartesian-controls','cartesian-message','gripper','gripper-value','gripper-less','gripper-more','gripper-note','runtime-scope','teleop-hint','flange-pose','tcp-pose','reference-note','scene-stats','view-label','scope-note','touch-pad'];
const ui=Object.fromEntries(ids.map(id=>[id,document.getElementById(id)]));
const status={state:'initializing',offlineOnly:false,hardwareControl:false,SDK:false,physicalSimulation:true,frameCount:0,colorMode:'gain_v2',SHdegree:3,errors:[],ready:false};
window.virtualWorkcell={status};
let sparkRenderer,ropeOrientation,replayRotation,contactShell=null,contactBufferMask=null;
const contactShellMatrix=new THREE.Matrix4(),contactShellScale=new THREE.Vector3(),contactShellPosition=new THREE.Vector3(),contactShellQuaternion=new THREE.Quaternion();
let simulationMode='physics',ropeReady=false,ropeGS=null,physicalPoints=null,ropeConfig=null,ropeMotion=null,replayObject=null,replayGS=null,replayClock=0,replayFrame=0,replayPlaying=false;
let simulationRunning=false,simulationGeneration=null,simulationRevision=0,simulationStep=0,simulationTime=0,apiTail=Promise.resolve(),apiBusy=false,pumpToken=0,resetPending=false;
let manifest,model,renderer,scene,camera,orbit,environmentGS,unknownGS,meshRig,gsRig,axesRig,bboxRig;
const staticCache=new Map();let staticPolicy='author_bbox',policySequence=0;
let bindingRegistry,bindingBusy=false,displayGroup='full';
let q=[],targetQ=[],drive=0,targetDrive=0,lastTime=0,stopped=false,staticReference=false;
let controlMode='joint',targetCartesianPose=null,goalRevision=0,stopGoalRevision=null,reachedCartesianGoalRevision=null;
let capabilities={gripper_contact:false,release_regrasp:false},activeJogHold=null,autoJogGoal=false,autoSettleSteps=0;
const HOLD_DELAY_MS=250,HOLD_REPEAT_MS=80,AUTO_SETTLE_STEPS=3;
let normalUp=new THREE.Vector3(0,0,-1),virtualFov=50,focusDistance=1,captureFraming=false,virtualView=true,drag=null;
const jointWidgets=[],cartesianWidgets=new Map(),linkGroups=new Map(),meshGroups=new Map(),keys=new Set();
let nativeProxyRig=null;const nativeProxyGroups=new Map();
const gripperMeshLinks=new Set(['xarm_gripper_base_link','left_outer_knuckle','left_finger','left_inner_knuckle','right_outer_knuckle','right_finger','right_inner_knuckle']);
const look=new THREE.Vector3(),right=new THREE.Vector3(),motion=new THREE.Vector3();
const yaw=new THREE.Quaternion(),pitch=new THREE.Quaternion();
let renderArea={width:1,height:1,left:0,top:0};
let previewMotionUntil=0,previewBudget=null,viewportResizePending=true;

function markPreviewCameraMotion(){previewMotionUntil=performance.now()+PREVIEW_RENDER_POLICY.settleMs;}
function applyPreviewRenderBudget(time=performance.now()){
  if(!renderer)return;
  const moving=time<previewMotionUntil,tier=moving?'motion':'idle';
  if(previewBudget?.tier===tier&&previewBudget.cssWidth===renderArea.width&&previewBudget.cssHeight===renderArea.height&&previewBudget.nativeDpr===devicePixelRatio)return;
  const next=previewRenderBudget(renderArea.width,renderArea.height,devicePixelRatio,moving);
  if(!next)return;
  const resized=!previewBudget||next.cssWidth!==previewBudget.cssWidth||next.cssHeight!==previewBudget.cssHeight||Math.abs(next.pixelRatio-previewBudget.pixelRatio)>1e-6;
  if(resized)renderer.setDrawingBufferSize(next.cssWidth,next.cssHeight,next.pixelRatio);
  if(resized||next.tier!==previewBudget?.tier||next.nativeDpr!==previewBudget?.nativeDpr){
    previewBudget=next;
    status.previewRenderBudget={...next,scope:'web_playground_preview_only',settleMs:PREVIEW_RENDER_POLICY.settleMs};
    renderer.domElement.dataset.previewQuality=next.tier;
    renderer.domElement.dataset.previewPixelRatio=String(next.pixelRatio);
    renderer.domElement.dataset.previewMaxWidth=String(next.maxWidth);
    renderer.domElement.dataset.previewMaxHeight=String(next.maxHeight);
  }
}

function fail(error){
  console.error(error);const message=error instanceof Error?error.message:String(error);
  status.errors.push(message);status.state='error';ui.loading.hidden=false;ui.loading.classList.add('error');ui.loading.textContent=`离线资产未能完成加载：${message}`;
}
window.addEventListener('error',e=>fail(e.error||e.message));
window.addEventListener('unhandledrejection',e=>fail(e.reason));
function localUrl(path,sha){
  if(typeof path!=='string'||!path)throw Error('Missing immutable asset URL');
  const url=new URL(path,ENV_BASE);
  if(url.origin!==location.origin||!['http:','https:'].includes(url.protocol))throw Error('Only same-origin immutable asset URLs are allowed');
  if(sha)url.searchParams.set('sha256',sha);return url.href;
}
async function jsonAsset(path,sha){const response=await fetch(localUrl(path,sha),{cache:'no-cache'});if(!response.ok)throw Error(`${path}: HTTP ${response.status}`);return response.json();}
function matrix(T){return new THREE.Matrix4().set(...(Array.isArray(T[0])?T.flat():T));}
function setViewLabel(text){ui['view-label'].textContent=text;status.viewLabel=text;}
function markVirtualView(){if(!virtualView){virtualView=true;setViewLabel('虚拟观察视角 · 沿用相机内参');}status.virtualCamera=true;updateSelfCameraFrameVisibility();}
function updateSelfCameraFrameVisibility(){
  const zed=axesRig?.userData.zed;if(!zed||!camera||!manifest)return;
  const T=manifest.camera.c2w,distance=Math.hypot(camera.position.x-T[0][3],camera.position.y-T[1][3],camera.position.z-T[2][3]);
  // A world-sized sprite at its own observing camera projects without a finite
  // size. Hide only this child glyph; never change the user's axes checkbox.
  zed.visible=virtualView&&distance>.20;
  status.zedFrameVisible=axesRig.visible&&zed.visible;status.zedFrameHiddenReason=!virtualView?'own ZED capture view':distance<=.20?'camera within 0.20m of ZED glyph':null;
}

function resize(){
  if(!renderer||!manifest)return;
  const w=ui.viewport.clientWidth,h=ui.viewport.clientHeight,p=manifest.camera;
  if(w<=0||h<=0)return;
  viewportResizePending=false;
  const s=captureFraming?Math.min(w/p.width,h/p.height):1;
  const rw=captureFraming?p.width*s:w,rh=captureFraming?p.height*s:h;
  renderArea={width:rw,height:rh,left:(w-rw)/2,top:(h-rh)/2};
  applyPreviewRenderBudget();
  Object.assign(renderer.domElement.style,{width:`${rw}px`,height:`${rh}px`,left:`${renderArea.left}px`,top:`${renderArea.top}px`});
  camera.aspect=rw/rh;
  if(captureFraming){
    const fx=p.K[0][0]*s,fy=p.K[1][1]*s,cx=p.K[0][2]*s,cy=p.K[1][2]*s;
    camera.projectionMatrix.makePerspective(-cx*camera.near/fx,(rw-cx)*camera.near/fx,cy*camera.near/fy,-(rh-cy)*camera.near/fy,camera.near,camera.far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }else{camera.fov=virtualFov;camera.updateProjectionMatrix();}
  status.renderArea={...renderArea,captureFraming};
}
function rebuildOrbit(target){
  orbit?.dispose();orbit=new OrbitControls(camera,renderer.domElement);
  orbit.enableDamping=true;orbit.dampingFactor=.1;orbit.screenSpacePanning=true;orbit.target.copy(target);
  orbit.enabled=false;focusDistance=camera.position.distanceTo(target);
  orbit.addEventListener('start',()=>markVirtualView());
  orbit.update();
}
function showZED(){
  if(!status.ready)return;
  captureFraming=true;camera.near=.002;camera.far=500;
  const cv=manifest.camera.c2w,m=matrix(cv).multiply(new THREE.Matrix4().makeScale(1,-1,-1));
  m.decompose(camera.position,camera.quaternion,new THREE.Vector3());
  const sourceQ=camera.quaternion.clone();camera.up.set(-cv[0][1],-cv[1][1],-cv[2][1]).normalize();
  const center=robotBounds().getCenter(new THREE.Vector3());
  camera.getWorldDirection(look);focusDistance=Math.max(.2,center.sub(camera.position).dot(look));
  rebuildOrbit(camera.position.clone().addScaledVector(look,focusDistance));camera.quaternion.copy(sourceQ);
  keys.clear();drag=null;virtualView=false;status.virtualCamera=false;status.cameraSource=manifest.camera.source;
  resize();updateSelfCameraFrameVisibility();setViewLabel('ZED实测视角 · 环境已校色／绳子扫描原色');
}
function robotBounds(){
  scene.updateMatrixWorld(true);
  const b=new THREE.Box3().setFromObject(meshRig);
  if(b.isEmpty())throw Error('Pinned URDF robot bounds are empty');if(physicalPoints)b.union(new THREE.Box3().setFromObject(physicalPoints));return b;
}
function overview(includeFrames=false){
  if(!status.ready)return;
  keys.clear();drag=null;updateRobot();scene.updateMatrixWorld(true);
  captureFraming=false;virtualFov=50;camera.up.copy(normalUp);camera.fov=virtualFov;resize();
  const bounds=robotBounds();
  if(includeFrames){
    ui.axes.checked=true;axesRig.visible=true;scene.updateMatrixWorld(true);
    for(const frame of axesRig.children){
      const length=frame.userData.axisLength;
      if(!length)continue;
      for(const p of [[0,0,0],[length,0,0],[0,length,0],[0,0,length]])bounds.expandByPoint(new THREE.Vector3(...p).applyMatrix4(frame.matrixWorld));
    }
  }
  const center=bounds.getCenter(new THREE.Vector3()),radius=bounds.getSize(new THREE.Vector3()).length()*.5*1.1;
  const half=Math.atan(Math.min(Math.tan(THREE.MathUtils.degToRad(camera.fov/2)),Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*camera.aspect));
  const distance=radius/Math.sin(half)*1.08;
  const c=manifest.camera.c2w;
  look.set(c[0][2],c[1][2],c[2][2]);
  if(includeFrames)look.addScaledVector(new THREE.Vector3(c[0][0],c[1][0],c[2][0]),.85);
  look.normalize();camera.position.copy(center).addScaledVector(look,-distance);
  camera.up.copy(normalUp);camera.lookAt(center);camera.near=.002;camera.far=500;
  rebuildOrbit(center);orbit.target.copy(center);camera.lookAt(center);camera.updateMatrixWorld(true);
  keys.clear();drag=null;virtualView=true;status.virtualCamera=true;status.cameraSource='virtual robot-and-rope-bounds overview';
  resize();camera.updateMatrixWorld(true);updateSelfCameraFrameVisibility();
  const projected=[];for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z]){const p=new THREE.Vector3(x,y,z).project(camera);projected.push([p.x,p.y,p.z]);}
  status.overviewFit={min:bounds.min.toArray(),max:bounds.max.toArray(),target:center.toArray(),distance,aspect:camera.aspect,fov:camera.fov,maxAbsNDC:Math.max(...projected.flatMap(p=>[Math.abs(p[0]),Math.abs(p[1])]))};
  updateCameraDebug();
  setViewLabel(includeFrames?'坐标系总览 · 扫描外可能遮挡／缺面':'全机器人总览 · 扫描外可能遮挡／缺面');
}
function setNavigation(){
  if(!orbit)return;orbit.enabled=false;keys.clear();drag=null;
  if(orbit.enabled){camera.getWorldDirection(look);orbit.target.copy(camera.position).addScaledVector(look,focusDistance);orbit.update();}
  ui.navigation.blur();
}
function leaveStaticReference(){
  if(staticReference||ui.unknown.checked){
    staticReference=false;ui.unknown.checked=false;if(unknownGS)unknownGS.visible=false;
    ui['static-reference'].textContent='完整静态参考';
    ui['scope-note'].textContent=staticPolicy==='author_bbox'?'作者 bbox 候选：ROI 外按规则保持静态，未补影，仍可能存在静态阴影或误分。':'虚拟关节运动已隐藏 unknown；仅显示旧 SAM 支持的 ROI 外环境。';
  }
  status.staticReference=false;
  applyGroupVisibility();
}
function requestJoint(index,value){
  if(!status.ready||!ropeReady||resetPending||simulationMode!=='physics')return false;
  const range=model.arm_limits[index],v=Math.min(range[1],Math.max(range[0],Number(value)));
  if(!Number.isFinite(v))throw Error('Invalid virtual joint angle');
  clearCartesianGoal();stopGoalRevision=null;leaveStaticReference();targetQ[index]=v;stopped=false;syncControls();
  startJogGoal('关节目标已设置');return true;
}
function requestGripper(value){
  if(!status.ready||!ropeReady||resetPending||simulationMode!=='physics')return false;
  if(!gripperContactEnabled()){simulationNote('当前后端只支持固定夹持；未开放夹爪接触／松手。');return false;}
  targetDrive=Math.min(gripperMaximum(),Math.max(0,Number(value)));
  if(!Number.isFinite(targetDrive))throw Error('Invalid virtual gripper drive');
  goalRevision++;stopGoalRevision=null;reachedCartesianGoalRevision=null;
  leaveStaticReference();stopped=false;syncControls();startJogGoal('夹爪目标已设置');return true;
}
function clearCartesianGoal(){controlMode='joint';targetCartesianPose=null;reachedCartesianGoalRevision=null;goalRevision++;}
function discardJogGoal(message){pauseSimulation();clearCartesianGoal();stopGoalRevision=goalRevision;targetQ=q.slice();targetDrive=drive;stopped=true;syncControls();simulationNote(message);}
function stop(){discardJogGoal('已取消待执行目标；已计算并在途的状态到达后停稳。');keys.clear();drag=null;status.state='virtual_stopped';}
function gripperContactEnabled(){return capabilities.gripper_contact===true;}
function gripperMaximum(){return Number.isFinite(capabilities.gripper_drive_max_rad)?capabilities.gripper_drive_max_rad:.85;}
function startJogGoal(message){
  autoJogGoal=true;autoSettleSteps=0;
  simulationNote(`${message}，自动推进。短按连续3个模型步达标后暂停；长按连续点动，松手取消积压目标并暂停。`);
  if(!simulationRunning)runPhysics().catch(simulationFail);
}
function releaseJogHold({cancel=false,discard=true}={}){
  const held=activeJogHold;if(!held)return;
  activeJogHold=null;clearTimeout(held.delayTimer);clearInterval(held.repeatTimer);held.button.classList.remove('is-held');
  if(held.pointerId!==undefined&&held.button.hasPointerCapture?.(held.pointerId))held.button.releasePointerCapture(held.pointerId);
  const long=held.repeated||performance.now()-held.started>=HOLD_DELAY_MS;
  if(discard&&(cancel||long))discardJogGoal('长按已结束：取消尚未执行的目标并暂停；已计算并在途的状态仍会到达。');
}
function bindJogHold(button,action){
  button.classList.add('jog-button');button.title='短按执行一次；长按250 ms后连续点动，松手停止';
  let suppressClickUntil=0;
  const begin=(event,source)=>{
    if(button.disabled)return;
    if(source==='pointer'&&(event.button!==0||event.isPrimary===false))return;
    if(source==='keyboard'&&event.repeat){event.preventDefault();return;}
    event.preventDefault();event.stopPropagation();
    if(activeJogHold)releaseJogHold({cancel:true});
    suppressClickUntil=performance.now()+1000;button.focus({preventScroll:true});
    const held={button,source,pointerId:source==='pointer'?event.pointerId:undefined,code:source==='keyboard'?event.code:undefined,started:performance.now(),repeated:false,delayTimer:null,repeatTimer:null};
    activeJogHold=held;button.classList.add('is-held');
    if(source==='pointer')button.setPointerCapture?.(event.pointerId);
    if(action()!==true){releaseJogHold({discard:false});return;}
    held.delayTimer=setTimeout(()=>{
      if(activeJogHold!==held)return;
      held.repeated=true;action();held.repeatTimer=setInterval(()=>{if(activeJogHold===held&&!button.disabled)action();else releaseJogHold({cancel:true});},HOLD_REPEAT_MS);
    },HOLD_DELAY_MS);
  };
  button.addEventListener('pointerdown',event=>begin(event,'pointer'));
  button.addEventListener('pointerup',event=>{if(activeJogHold?.button===button&&activeJogHold.pointerId===event.pointerId){event.preventDefault();suppressClickUntil=performance.now()+1000;releaseJogHold();}});
  for(const name of ['pointercancel','lostpointercapture','pointerleave'])button.addEventListener(name,event=>{if(activeJogHold?.button===button&&activeJogHold.pointerId===event.pointerId){suppressClickUntil=performance.now()+1000;releaseJogHold({cancel:true});}});
  button.addEventListener('keydown',event=>{if(['Enter','Space'].includes(event.code))begin(event,'keyboard');});
  button.addEventListener('keyup',event=>{if(['Enter','Space'].includes(event.code)){event.preventDefault();if(activeJogHold?.button===button&&activeJogHold.code===event.code){suppressClickUntil=performance.now()+1000;releaseJogHold();}}});
  button.addEventListener('blur',()=>{if(activeJogHold?.button===button)releaseJogHold({cancel:true});});
  // Pointer/keyboard activation is handled above; suppress the browser's extra
  // click, while preserving a standalone assistive/programmatic click.
  button.addEventListener('click',event=>{event.preventDefault();if(button.disabled||performance.now()<suppressClickUntil)return;action();});
}
function initial(){
  if(ropeReady){resetSimulation().catch(simulationFail);return;}
  if(!status.ready)return;leaveStaticReference();targetQ=manifest.reference.q6_rad.slice();targetDrive=manifest.reference.gripper_drive_rad;stopped=false;syncControls();
}
async function loadUnknown(){
  if(unknownGS)return unknownGS;
  const a=manifest.static_assets.unknown;if(!a||a.rows===0)return null;
  unknownGS=await loadSplats(a,'unknown');unknownGS.visible=false;scene.add(unknownGS);return unknownGS;
}
async function showStaticReference(){
  if(ropeReady){simulationNote('静态扫描参考不改变物理姿态；请使用重置物理初态。');return;}
  if(!status.ready)return;
  q=manifest.reference.q6_rad.slice();targetQ=q.slice();drive=manifest.reference.gripper_drive_rad;targetDrive=drive;stopped=true;
  updateRobot();syncControls();
  ui['scope-note'].textContent='完整静态参考恢复冻结 reference；不是干净背景或运动补影。';
  const unknown=staticPolicy==='conservative_support'?await loadUnknown():null;
  // A new joint request while the optional asset downloaded wins the race.
  if(q.some((v,i)=>Math.abs(v-manifest.reference.q6_rad[i])>1e-8)||targetQ.some((v,i)=>Math.abs(v-q[i])>1e-8)||Math.abs(targetDrive-drive)>1e-8)return;
  staticReference=true;ui.unknown.checked=Boolean(unknown);if(unknown)unknown.visible=true;
  ui['static-reference'].textContent='完整静态参考 ✓';
  ui['scope-note'].textContent=staticPolicy==='author_bbox'?'作者 bbox 完整静态参考：所有源行保留，ROI 外静态为规则候选，未做补影。':'完整静态参考：unknown 含未确定表面；任何关节／夹爪更改立即隐藏未知行。';
  status.staticReference=true;
  applyGroupVisibility();
}
async function setStaticPolicy(policy){
  if(!['author_bbox','conservative_support'].includes(policy))throw Error('Unknown static grouping policy');
  const sequence=++policySequence;leaveStaticReference();staticPolicy=policy;ui.candidate.value=policy;
  if(environmentGS)environmentGS.visible=false;
  if(!staticCache.has(policy)){
    ui.loading.hidden=false;const a=policy==='author_bbox'?manifest.static_assets.environment:manifest.static_assets.conservative_environment;
    const object=await loadSplats(a,policy==='author_bbox'?'ROI外静态（作者规则）':'保守SAM环境');object.visible=false;scene.add(object);staticCache.set(policy,object);
  }
  if(sequence!==policySequence)return;
  environmentGS=staticCache.get(policy);environmentGS.visible=ui.environment.checked;ui.loading.hidden=true;
  ui.unknown.disabled=policy==='author_bbox';ui.unknown.checked=false;
  ui['environment-label'].textContent=policy==='author_bbox'?'ROI 外静态 · bbox 候选':'ROI 外环境 · SAM 支持';
  ui['scope-note'].textContent=policy==='author_bbox'?'作者 bbox 候选：ROI 外按规则保持静态，未补影，仍可能存在静态阴影或误分。':'保守对照：旧 SAM 支持环境可见；剩余 unknown 默认隐藏，仅可在完整静态参考查看。';
  status.staticPolicy=policy;status.visibleStaticGaussians=environmentGS.numSplats;
  applyGroupVisibility();
}
function applyGroupVisibility(){
  updateContactShellVisibility();
  const robotVisible=displayGroup!=='environment',staticVisible=displayGroup!=='robot';
  const mode=ui['render-mode'].value;
  const nativeProxy=simulationMode==='physics'&&capabilities.native_physics===true&&mode!=='mesh';
  if(nativeProxyRig)nativeProxyRig.visible=nativeProxy&&robotVisible&&ui['gripper-mesh'].checked;
  status.nativeCollisionProxyShown=Boolean(nativeProxyRig?.visible);
  status.gripperMeshSemantics=nativeProxy?'native44 collision proxy at displayed FK':'original full URDF metal visual CAD';
  ui['gripper-mesh'].title=status.gripperMeshSemantics;
  if(gsRig)gsRig.visible=robotVisible&&mode!=='mesh';
  if(meshRig)meshRig.visible=robotVisible&&(mode!=='gs'||ui['gripper-mesh'].checked);
  for(const [name,group] of meshGroups){
    group.visible=gripperMeshLinks.has(name)?ui['gripper-mesh'].checked&&!nativeProxy:mode!=='gs';
    const overlay=mode!=='mesh';
    group.traverse(node=>{if(node.isMesh){node.material.wireframe=overlay;node.material.transparent=overlay;node.material.opacity=overlay?(mode==='gs'?.8:.45):1;node.material.depthWrite=!overlay;node.material.color.set(overlay?0x6cc8ff:0xdce4ec);node.material.needsUpdate=true;}});
  }
  ui['gripper-mesh'].disabled=!status.ready||!robotVisible;
  status.gripperMeshVisible=robotVisible&&ui['gripper-mesh'].checked&&meshGroups.size>0;
  if(environmentGS)environmentGS.visible=staticVisible&&ui.environment.checked;
  if(unknownGS)unknownGS.visible=staticVisible&&staticPolicy==='conservative_support'&&staticReference&&ui.unknown.checked;
  ui.environment.disabled=displayGroup!=='full';
  ui.unknown.disabled=ropeReady||staticPolicy==='author_bbox'||!staticVisible;
  if(ropeGS)ropeGS.visible=ui['rope-visible'].checked;
  if(physicalPoints)physicalPoints.visible=ui['particles-visible'].checked;
  ui['display-group'].value=displayGroup;
  const labels={full:'完整',robot:'机械臂（含静态基座／安装区）',environment:'环境（静态区域候选）'};
  ui['group-badge'].textContent=labels[displayGroup];
  status.displayGroup=displayGroup;status.environmentVisible=Boolean(environmentGS?.visible);
}
function setDisplayGroup(group){
  if(!['full','robot','environment'].includes(group))throw Error('Unknown display group');
  displayGroup=group;ui.environment.checked=group!=='robot';
  applyGroupVisibility();ui['display-group'].blur();
}
function setRenderMode(mode,preserveGripper=false){
  ui['render-mode'].value=mode;
  if(!preserveGripper)ui['gripper-mesh'].checked=mode!=='gs';
  applyGroupVisibility();
  status.renderMode=mode;
}
function updateCounts(){
  status.robotGaussians=manifest.parts.reduce((n,p)=>n+p.gaussians.rows,0);status.environmentGaussians=manifest.static_assets.environment.rows;status.unknownGaussians=manifest.static_assets.unknown.rows;
  if(status.robotGaussians+status.environmentGaussians!==499999)throw Error('Native row partition no longer complete');
  ui['scene-stats'].textContent=`机器人+静态基座/安装区域 ${status.robotGaussians.toLocaleString()} GS · ROI外静态 ${status.environmentGaussians.toLocaleString()} GS · 完整 499,999 行`;
  if(ropeReady)ui['scene-stats'].textContent+=' · 绳子 21,625 GS · 物理点 2,608';
  status.bindingId=manifest.binding_id||'author_bbox_baseline';
  const entry=bindingRegistry.candidates.find(x=>x.id===status.bindingId);ui['binding-candidate'].value=status.bindingId;
  ui['binding-badge'].textContent=entry.label;ui['binding-note'].textContent=entry.description;
}
function disposeSplats(group){group.traverse(node=>{if(node instanceof SplatMesh)node.dispose();});}
async function switchBindingCandidate(id){
  if(bindingBusy||!status.ready||id===status.bindingId)return;
  const entry=bindingRegistry.candidates.find(x=>x.id===id);if(!entry)throw Error('Unknown frozen binding candidate');
  bindingBusy=true;ui['binding-candidate'].disabled=true;stop();leaveStaticReference();
  let nextRig=null,nextEnv=null;
  try{
    const next=await jsonAsset(entry.manifest_url);
    if(next.frame_id!==manifest.frame_id||next.color_mode!=='gain_v2'||next.parts.length!==14||next.reference.q6_rad.some((v,i)=>Math.abs(v-manifest.reference.q6_rad[i])>1e-14)||Math.abs(next.reference.gripper_drive_rad-manifest.reference.gripper_drive_rad)>1e-14)throw Error('Binding comparison must use the same frozen q/drive/W and gain_v2');
    if(next.parts.some(part=>part.mesh.sha256!==manifest.parts.find(p=>p.link_name===part.link_name)?.mesh.sha256))throw Error('Binding comparison changed pinned official meshes');
    ui.loading.hidden=false;nextRig=new THREE.Group();const nextGroups=new Map();
    nextEnv=await loadSplats(next.static_assets.environment,'新候选ROI外静态');
    for(const part of next.parts){const node=new THREE.Group();node.matrixAutoUpdate=false;nextRig.add(node);nextGroups.set(part.link_name,node);if(part.gaussians.rows>0)node.add(await loadSplats(part.gaussians,part.display_name||part.link_name));}
    scene.remove(gsRig);disposeSplats(gsRig);gsRig=nextRig;nextRig=null;scene.add(gsRig);linkGroups.clear();for(const [name,node] of nextGroups)linkGroups.set(name,node);
    for(const object of staticCache.values()){scene.remove(object);object.dispose();}staticCache.clear();if(unknownGS){scene.remove(unknownGS);unknownGS.dispose();unknownGS=null;}
    environmentGS=nextEnv;nextEnv=null;environmentGS.visible=ui.environment.checked;scene.add(environmentGS);staticCache.set('author_bbox',environmentGS);
    manifest=next;staticPolicy='author_bbox';ui.candidate.value='author_bbox';ui.unknown.checked=false;ui.unknown.disabled=true;ui['environment-label'].textContent='ROI 外静态 · bbox 候选';
    updateRobot();updateCounts();setRenderMode(ui['render-mode'].value,true);window.virtualWorkcell.manifest=manifest;
    ui['scope-note'].textContent='分组候选已切换；保持虚拟当前关节和观察视角。ROI外静态仍是可审查规则，未补影。';
    status.staticPolicy='author_bbox';ui.loading.hidden=true;
  }catch(error){ui['binding-candidate'].value=status.bindingId;throw error;}
  finally{if(nextRig)disposeSplats(nextRig);if(nextEnv)nextEnv.dispose();bindingBusy=false;ui['binding-candidate'].disabled=false;}
}
function syncControls(){
  for(let i=0;i<jointWidgets.length;i++){
    jointWidgets[i].slider.value=String(THREE.MathUtils.radToDeg(targetQ[i]));
    const current=THREE.MathUtils.radToDeg(q[i]),target=THREE.MathUtils.radToDeg(targetQ[i]),pending=Math.abs(current-target)>.05;
    jointWidgets[i].output.textContent=pending?`当前 ${current.toFixed(1)}°\n目标 ${target.toFixed(1)}°`:`${current.toFixed(1)}°`;
    jointWidgets[i].output.classList.toggle('pending-target',pending);
    jointWidgets[i].output.title=`虚拟当前 ${THREE.MathUtils.radToDeg(q[i]).toFixed(3)}°；目标 ${THREE.MathUtils.radToDeg(targetQ[i]).toFixed(3)}°`;
  }
  ui.gripper.value=String(targetDrive);ui['gripper-value'].textContent=`${drive.toFixed(3)} rad`;
  const moving=q.some((v,i)=>Math.abs(v-targetQ[i])>1e-7)||Math.abs(drive-targetDrive)>1e-7;
  ui['virtual-state'].textContent=moving?'虚拟 Moving':stopped?'虚拟 Stop':'虚拟 Ready';
  ui['virtual-state'].className=`state ${moving?'moving':stopped?'stopped':''}`;
  if(ropeReady)syncSimulationControls();
  status.controlMode=controlMode;status.targetCartesianPoseW=targetCartesianPose?.slice()||null;
  status.q6_rad=q.slice();status.targetQ6_rad=targetQ.slice();status.gripperDriveRad=drive;status.targetGripperDriveRad=targetDrive;status.virtualMoving=moving;
}
function buildControls(){
  ui['joint-controls'].replaceChildren();
  for(let i=0;i<6;i++){
    const row=document.createElement('div');row.className='joint-row';
    const label=document.createElement('span');label.className='joint-name';label.textContent=`J${i+1}`;
    const slider=document.createElement('input');slider.type='range';slider.min=THREE.MathUtils.radToDeg(model.arm_limits[i][0]);slider.max=THREE.MathUtils.radToDeg(model.arm_limits[i][1]);slider.step='.05';slider.setAttribute('aria-label',`虚拟 J${i+1} 角度`);
    const output=document.createElement('output'),minus=document.createElement('button'),plus=document.createElement('button');
    minus.textContent='−';plus.textContent='＋';minus.setAttribute('aria-label',`虚拟 J${i+1} 减少`);plus.setAttribute('aria-label',`虚拟 J${i+1} 增加`);
    slider.addEventListener('input',()=>requestJoint(i,THREE.MathUtils.degToRad(Number(slider.value))));
    bindJogHold(minus,()=>requestJoint(i,targetQ[i]-THREE.MathUtils.degToRad(Number(ui['joint-step'].value))));
    bindJogHold(plus,()=>requestJoint(i,targetQ[i]+THREE.MathUtils.degToRad(Number(ui['joint-step'].value))));
    row.append(label,slider,output,minus,plus);ui['joint-controls'].append(row);jointWidgets.push({slider,output});
  }
  ui.gripper.min=model.gripper_limit[0];ui.gripper.max=Math.min(model.gripper_limit[1],gripperMaximum());
  for(const name of ['X','Y','Z','RX','RY','RZ']){
    const row=document.createElement('div');row.className='cartesian-row';
    const label=document.createElement('span');label.textContent=name;
    const output=document.createElement('output');output.setAttribute('aria-label',`虚拟 TCP ${name} 读数`);
    const minus=document.createElement('button'),plus=document.createElement('button');minus.textContent='−';plus.textContent='＋';
    minus.setAttribute('aria-label',`虚拟 ${name} 减少`);plus.setAttribute('aria-label',`虚拟 ${name} 增加`);
    bindJogHold(minus,()=>requestCartesian(name,-1));bindJogHold(plus,()=>requestCartesian(name,1));
    row.append(label,output,minus,plus);ui['cartesian-controls'].append(row);cartesianWidgets.set(name,output);
  }
}
function updateCartesianReadout(tcpWorld){
  if(!tcpWorld)return;
  const pose=matrix(tcpWorld);
  if(ui['cartesian-frame'].value==='base')pose.premultiply(matrix(manifest.T_world_from_base).invert());
  const position=new THREE.Vector3().setFromMatrixPosition(pose),angles=new THREE.Euler().setFromRotationMatrix(pose,'ZYX');
  const values=[position.x,position.y,position.z,angles.x,angles.y,angles.z];
  ['X','Y','Z','RX','RY','RZ'].forEach((name,i)=>{
    const value=i<3?values[i]*1000:THREE.MathUtils.radToDeg(values[i]);
    cartesianWidgets.get(name).textContent=`${value.toFixed(2)} ${i<3?'mm':'°'}`;
  });
}
function requestCartesian(name,sign){
  if(!status.ready||!ropeReady||resetPending||bindingBusy||simulationMode!=='physics')return false;
  const axisIndex=['X','Y','Z'].indexOf(name.replace('R',''));
  if(axisIndex<0||![1,-1].includes(sign))throw Error('Invalid virtual Cartesian axis');
  const seed=targetQ.slice(),reference=controlMode==='cartesian'&&targetCartesianPose?targetCartesianPose:worldLinkTransforms(model,manifest.T_world_from_base,seed,targetDrive).link_tcp;
  const goal=matrix(reference),origin=new THREE.Vector3().setFromMatrixPosition(goal);
  const axis=new THREE.Vector3();axis.setComponent(axisIndex,1);
  const coordinateFrame=ui['cartesian-frame'].value;
  if(coordinateFrame==='base')axis.transformDirection(matrix(manifest.T_world_from_base));
  const rotation=name.startsWith('R'),step=Number(ui[rotation?'rotation-step':'translation-step'].value)*sign;
  if(rotation){
    const delta=new THREE.Matrix4().makeRotationAxis(axis,THREE.MathUtils.degToRad(step));
    goal.setPosition(0,0,0);goal.premultiply(delta);goal.setPosition(origin);
  }else goal.setPosition(origin.addScaledVector(axis,step/1000));
  const goalRowMajor=goal.clone().transpose().toArray();
  const result=solvePoseIK({model,T_world_from_base:manifest.T_world_from_base,q6_rad:seed,
    gripper_drive_rad:targetDrive,target_world_from_tcp:goalRowMajor});
  status.cartesian={axis:name,sign,frame:coordinateFrame,step,...result};
  const message=ui['cartesian-message'];message.classList.toggle('error',!result.success);
  if(!result.success){message.textContent=`未设置目标：逆运动学未找到限位内解（位置差 ${(result.positionErrorM*1000).toFixed(2)} mm，角度差 ${THREE.MathUtils.radToDeg(result.rotationErrorRad).toFixed(2)}°）。`;return false;}
  controlMode='cartesian';targetCartesianPose=goalRowMajor.slice();goalRevision++;stopGoalRevision=null;reachedCartesianGoalRevision=null;
  leaveStaticReference();targetQ=result.q6_rad.slice();stopped=false;syncControls();
  message.textContent=`已设置 ${coordinateFrame==='base'?'B':'W'} 系 ${name}${sign>0?'+':'−'}${Math.abs(step)}${rotation?'°':' mm'} · ${rotation?'固定TCP旋转':'TCP直线平移'}；自动推进。终点IK残差 ${(result.positionErrorM*1000).toFixed(3)} mm／${THREE.MathUtils.radToDeg(result.rotationErrorRad).toFixed(3)}°。`;
  startJogGoal(`${rotation?'固定TCP旋转':'TCP直线平移'}目标已设置`);return true;
}
function updateRobot(){
  const transforms=worldLinkTransforms(model,manifest.T_world_from_base,q,drive);
  for(const [name,group] of linkGroups){group.matrix.copy(matrix(transforms[name]));group.matrixWorldNeedsUpdate=true;}
  for(const [name,group] of meshGroups){group.matrix.copy(matrix(transforms[name]));group.matrixWorldNeedsUpdate=true;}
  for(const [name,group] of nativeProxyGroups){group.matrix.copy(matrix(transforms[name]));group.matrixWorldNeedsUpdate=true;}
  const flange=transforms.link6;
  ui['flange-pose'].innerHTML=[['X',flange[3]],['Y',flange[7]],['Z',flange[11]]].map(([n,v])=>`<span><small>${n} / mm</small>${(v*1000).toFixed(1)}</span>`).join('');
  const tcp=transforms.link_tcp;
  ui['tcp-pose'].innerHTML=[['X',tcp[3]],['Y',tcp[7]],['Z',tcp[11]]].map(([n,v])=>`<span><small>${n} / mm</small>${(v*1000).toFixed(1)}</span>`).join('');
  status.flangePositionW_m=[flange[3],flange[7],flange[11]];status.tcpPositionW_m=[tcp[3],tcp[7],tcp[11]];
  axesRig.userData.flange.matrix.copy(matrix(flange));axesRig.userData.flange.matrixWorldNeedsUpdate=true;
  status.linkWorldTransforms=transforms;
  updateCartesianReadout(tcp);
}
function animateRobot(dt){
  if(!status.ready)return;
  const speed=Number(ui.speed.value)/100,armStep=THREE.MathUtils.degToRad(60)*speed*dt,gripStep=.8*speed*dt;
  let changed=false;
  for(let i=0;i<6;i++){const d=targetQ[i]-q[i];if(Math.abs(d)>1e-8){q[i]+=Math.sign(d)*Math.min(Math.abs(d),armStep);changed=true;}}
  const d=targetDrive-drive;if(Math.abs(d)>1e-8){drive+=Math.sign(d)*Math.min(Math.abs(d),gripStep);changed=true;}
  if(changed){updateRobot();syncControls();}status.state=status.virtualMoving?'virtual_moving':stopped?'virtual_stopped':'ready';
}
function moveCamera(dt){
  if(!keys.size)return;camera.getWorldDirection(look);right.set(1,0,0).applyQuaternion(camera.quaternion);motion.set(0,0,0);
  if(keys.has('KeyW'))motion.add(look);if(keys.has('KeyS'))motion.sub(look);if(keys.has('KeyD'))motion.add(right);if(keys.has('KeyA'))motion.sub(right);if(keys.has('KeyQ'))motion.add(normalUp);if(keys.has('KeyE'))motion.sub(normalUp);
  if(motion.lengthSq()){const amount=dt*(manifest.move_speed_m_s||.6)*(keys.has('ShiftLeft')||keys.has('ShiftRight')?3:1);motion.normalize().multiplyScalar(amount);camera.position.add(motion);orbit.target.add(motion);markVirtualView();markPreviewCameraMotion();}
}
function frame(time){
  const dt=Math.min(.05,lastTime?(time-lastTime)/1000:0);lastTime=time;
  if(viewportResizePending)resize();
  if(status.ready){if(!ropeReady)animateRobot(dt);else tickReplay(dt);moveCamera(dt);if(orbit.enabled)orbit.update();updateSelfCameraFrameVisibility();}
  applyPreviewRenderBudget(time);
  renderer.render(scene,camera);status.frameCount++;
  // Count distinct real states submitted for drawing separately from idle RAF.
  if(simulationMode==='physics'&&status.lastPhysicsStep!==undefined&&(status.lastPhysicsStep!==status.lastDrawnPhysicsStep||status.lastPhysicsGeneration!==status.lastDrawnPhysicsGeneration)){
    status.lastDrawnPhysicsStep=status.lastPhysicsStep;
    status.lastDrawnPhysicsGeneration=status.lastPhysicsGeneration;
    const rows=status.nativeStateDrawHistory||(status.nativeStateDrawHistory=[]);
    rows.push({step:status.lastPhysicsStep,generation:status.lastPhysicsGeneration,wall_ms:time,model_s:simulationTime});if(rows.length>300)rows.shift();
  }
  status.cameraPosition=camera.position.toArray();status.cameraQuaternion=camera.quaternion.toArray();if(status.frameCount%20===0){
    updateCameraDebug();
    let diagnostic=document.getElementById('native-runtime-diagnostics');
    if(!diagnostic){diagnostic=document.createElement('output');diagnostic.id='native-runtime-diagnostics';diagnostic.hidden=true;document.body.append(diagnostic);}
    diagnostic.textContent=JSON.stringify({schema:'web_native_state_draw_diagnostics.v1',frameCount:status.frameCount,wall_ms:time,generation:status.lastPhysicsGeneration,step:status.lastPhysicsStep,model_s:simulationTime,commitHistory:status.nativeStateCommitHistory||[],drawHistory:status.nativeStateDrawHistory||[],motion:status.serverMotion,orientation:status.ropeOrientation,liveBindingKind:status.liveBindingKind,contactRevision:status.contactRevision,contactBufferAvailable:status.contactBufferAvailable,renderArea:status.renderArea,previewRenderBudget:status.previewRenderBudget,physicsError:status.simulationError||null,hardwareControl:false,metricsScope:'actual new state commits and distinct states submitted to renderer; frameCount alone includes idle RAF; not a GPU-completion fence'});
  }
}
function frameAxes(length){
  const axes=new THREE.AxesHelper(length);axes.userData.axisLength=length;
  axes.material.transparent=true;axes.material.depthTest=false;axes.material.depthWrite=false;axes.renderOrder=10000;
  return axes;
}
function initializeRenderer(){
  renderer=new THREE.WebGLRenderer({antialias:false,alpha:false});renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;renderer.setClearColor(0xf4f0e8,1);
  ui.viewport.append(renderer.domElement);renderer.domElement.setAttribute('aria-label','离线 Gaussian 与 URDF 三维场景');
  scene=new THREE.Scene();nativeProxyRig=new THREE.Group();nativeProxyRig.visible=false;scene.add(nativeProxyRig);camera=new THREE.PerspectiveCamera(50,1,.002,500);sparkRenderer=new SparkRenderer({renderer});scene.add(sparkRenderer);
  scene.add(new THREE.HemisphereLight(0xffffff,0x66748a,2.6));const sun=new THREE.DirectionalLight(0xffffff,2.2);sun.position.set(0,-2,-4);scene.add(sun);
  meshRig=new THREE.Group();gsRig=new THREE.Group();axesRig=new THREE.Group();bboxRig=new THREE.Group();bboxRig.matrixAutoUpdate=false;bboxRig.matrix.copy(matrix(manifest.T_world_from_base));bboxRig.visible=false;scene.add(meshRig,gsRig,axesRig,bboxRig);
  if(manifest.bbox){bboxRig.add(new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(...manifest.bbox.min),new THREE.Vector3(...manifest.bbox.max)),0xffb04c));bboxRig.add(new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(...manifest.bbox.static_base_bbox_min),new THREE.Vector3(...manifest.bbox.static_base_bbox_max)),0x6ea9ff));}
  const wa=frameAxes(.18),ba=frameAxes(.13),fa=frameAxes(.10),za=frameAxes(.15);
  ba.matrixAutoUpdate=false;ba.matrix.copy(matrix(manifest.T_world_from_base));fa.matrixAutoUpdate=false;
  // Saved camera-to-W is the CV optical frame: +X right, +Y down, +Z forward.
  // The renderer-only OpenGL flip in showZED() must not be applied to these axes.
  za.matrixAutoUpdate=false;za.matrix.copy(matrix(manifest.camera.c2w));
  axesRig.add(wa,ba,fa,za);axesRig.userData.flange=fa;axesRig.userData.zed=za;
  renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());
  renderer.domElement.addEventListener('pointerdown',e=>{
    document.activeElement?.blur();ui.viewport.focus({preventScroll:true});
    if(orbit.enabled)return;markVirtualView();drag={x:e.clientX,y:e.clientY,id:e.pointerId};renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove',e=>{
    if(orbit.enabled||!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;
    if(dx||dy)markPreviewCameraMotion();
    yaw.setFromAxisAngle(normalUp,-dx*.003);pitch.setFromAxisAngle(new THREE.Vector3(1,0,0),-dy*.003);camera.quaternion.premultiply(yaw).multiply(pitch).normalize();
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])renderer.domElement.addEventListener(event,()=>drag=null);
  new ResizeObserver(()=>{viewportResizePending=true;}).observe(ui.viewport);renderer.setAnimationLoop(frame);
}
async function loadSplats(asset,label){
  if(asset.color_mode!=='gain_v2'||asset.SH_degree!==3)throw Error(`${label} is not the gain_v2 SH3 derivative`);
  const object=new SplatMesh({url:localUrl(asset.url,asset.sha256),maxSh:3,lod:false,enableLod:false,
    onProgress:event=>{ui.loading.textContent=`加载 ${label} · ${event.total?Math.round(100*event.loaded/event.total)+'%':(event.loaded/1048576).toFixed(1)+' MB'}`;}});
  // Spark fetches directional SH in local coordinates before applying the
  // complete matrixWorld Gaussian transform. Camera→object must update on FK.
  object.enableViewToObject=true;await object.initialized;
  const count=object.splats?.getNumSplats()??object.numSplats;
  if(count!==asset.rows)throw Error(`${label} Gaussian row count mismatch: ${count}/${asset.rows}`);
  return object;
}
async function loadMesh(asset){
  const response=await fetch(localUrl(asset.url,asset.sha256),{cache:'force-cache'});if(!response.ok)throw Error(`${asset.url}: HTTP ${response.status}`);
  const buffer=await response.arrayBuffer();if(buffer.byteLength!==asset.vertices*3*4)throw Error('Canonical mesh byte length mismatch');
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(buffer),3));geometry.computeVertexNormals();
  const material=new THREE.MeshStandardMaterial({color:0xdce4ec,metalness:.15,roughness:.55,side:THREE.DoubleSide});
  const mesh=new THREE.Mesh(geometry,material);mesh.matrixAutoUpdate=false;mesh.matrix.copy(matrix(asset.T_link_from_visual));return mesh;
}
async function loadNativeCollisionProxy(){
  const url=new URL('./native_proxy/manifest.json',import.meta.url);
  const response=await fetch(url,{cache:'no-cache'});if(!response.ok)throw Error('Native44 debug mesh manifest missing');
  const proxy=await response.json();
  if(proxy.schema!=='native44.collision_debug_mesh.v1'||proxy.meshes?.length!==2)throw Error('Wrong native44 debug geometry');
  for(const asset of proxy.meshes){
    if(!['left_finger','right_finger'].includes(asset.link_name)||asset.triangles!==44)throw Error('Native44 mesh identity mismatch');
    const group=new THREE.Group();group.matrixAutoUpdate=false;
    const mesh=await loadMesh(asset);mesh.material.wireframe=true;mesh.material.transparent=true;
    mesh.material.opacity=.95;mesh.material.depthWrite=false;mesh.material.color.set(0x00b8cf);
    group.add(mesh);nativeProxyRig.add(group);nativeProxyGroups.set(asset.link_name,group);
  }
  status.nativeCollisionProxyMetadata=proxy;
}
function bindEvents(){
  ui['display-group'].addEventListener('change',()=>setDisplayGroup(ui['display-group'].value));
  ui['gripper-mesh'].addEventListener('change',applyGroupVisibility);
  ui['cartesian-frame'].addEventListener('change',()=>updateCartesianReadout(status.linkWorldTransforms?.link_tcp));
  ui['render-mode'].addEventListener('change',()=>{setRenderMode(ui['render-mode'].value);ui['render-mode'].blur();});
  ui.navigation.addEventListener('change',setNavigation);ui.overview.addEventListener('click',()=>overview());ui['rope-closeup'].addEventListener('click',ropeCloseup);ui['frames-overview'].addEventListener('click',()=>overview(true));ui['zed-view'].addEventListener('click',showZED);
  ui.environment.addEventListener('change',()=>setDisplayGroup(ui.environment.checked?'full':'robot'));
  ui.axes.addEventListener('change',()=>axesRig.visible=ui.axes.checked);
  ui.bbox.addEventListener('change',()=>{bboxRig.visible=ui.bbox.checked;status.bboxVisible=ui.bbox.checked;});
  ui.candidate.addEventListener('change',()=>setStaticPolicy(ui.candidate.value).catch(fail));
  ui['binding-candidate'].addEventListener('change',()=>switchBindingCandidate(ui['binding-candidate'].value).catch(fail));
  ui.unknown.addEventListener('change',()=>{if(ui.unknown.checked)showStaticReference().catch(fail);else{if(unknownGS)unknownGS.visible=false;staticReference=false;status.staticReference=false;ui['static-reference'].textContent='完整静态参考';}});
  ui['static-reference'].addEventListener('click',()=>{if(staticReference){leaveStaticReference();}else showStaticReference().catch(fail);});
  ui.initial.addEventListener('click',initial);ui.stop.addEventListener('click',stop);
  ui.speed.addEventListener('input',()=>{ui['speed-label'].textContent=`${ui.speed.value}%`;status.virtualSpeedPercent=Number(ui.speed.value);});
  ui.gripper.addEventListener('input',()=>requestGripper(ui.gripper.value));bindJogHold(ui['gripper-less'],()=>requestGripper(targetDrive-.01));bindJogHold(ui['gripper-more'],()=>requestGripper(targetDrive+.01));
  document.addEventListener('keydown',event=>{if(event.target.closest('input,select,textarea,button'))return;if(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ShiftLeft','ShiftRight'].includes(event.code)){keys.add(event.code);event.preventDefault();}});
  document.addEventListener('keyup',event=>keys.delete(event.code));window.addEventListener('blur',()=>{keys.clear();drag=null;previewMotionUntil=0;if(activeJogHold)releaseJogHold({cancel:true});});document.addEventListener('visibilitychange',()=>{keys.clear();drag=null;previewMotionUntil=0;if(document.hidden&&activeJogHold)releaseJogHold({cancel:true});});
  for(const button of ui['touch-pad'].querySelectorAll('button')){button.addEventListener('pointerdown',event=>{event.preventDefault();keys.add(button.dataset.key);button.setPointerCapture(event.pointerId);});for(const name of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(name,()=>keys.delete(button.dataset.key));}
}
async function boot(){
  ui.navigation.value='walk';status.navigation='walk';
  // Apply this review's defaults once, even after browser form restoration.
  ui.speed.value=ui.speed.defaultValue;
  for(const id of ['translation-step','rotation-step'])ui[id].value=Array.from(ui[id].options).find(option=>option.defaultSelected).value;
  ui['speed-label'].textContent=`${ui.speed.value}%`;status.virtualSpeedPercent=Number(ui.speed.value);
  manifest=await jsonAsset('./manifest.json');
  bindingRegistry=await jsonAsset('./binding_candidates.json');
  if(bindingRegistry.schema!=='offline_binding_comparison_registry.v1')throw Error('Wrong frozen binding registry');
  const chosen=bindingRegistry.candidates.find(x=>x.id===bindingRegistry.default_id);if(!chosen)throw Error('Missing explicit default binding candidate');
  if(chosen.manifest_url!=='./manifest.json')manifest=await jsonAsset(chosen.manifest_url);
  if(manifest.schema!=='offline_visual_acceptance_player.v1'||manifest.offline_only!==true||manifest.color_mode!=='gain_v2'||manifest.frame_id!=='workcell_20261112T212614Z/W')throw Error('Wrong offline/color/frame manifest');
  model=await jsonAsset(manifest.kinematics.url,manifest.kinematics.sha256);
  q=manifest.reference.q6_rad.slice();targetQ=q.slice();drive=manifest.reference.gripper_drive_rad;targetDrive=drive;
  initializeRenderer();buildControls();bindEvents();
  ui['binding-candidate'].replaceChildren(...bindingRegistry.candidates.map(x=>new Option(x.label,x.id)));
  let partIndex=0;
  async function loadPartWorker(){
    for(;;){
      const i=partIndex++;if(i>=manifest.parts.length)return;const part=manifest.parts[i];
      const node=new THREE.Group();node.matrixAutoUpdate=false;gsRig.add(node);linkGroups.set(part.link_name,node);
      const meshNode=new THREE.Group();meshNode.matrixAutoUpdate=false;meshRig.add(meshNode);meshGroups.set(part.link_name,meshNode);
      const [object,mesh]=await Promise.all([part.gaussians.rows>0?loadSplats(part.gaussians,part.display_name||part.link_name):null,loadMesh(part.mesh)]);
      if(object)node.add(object);meshNode.add(mesh);
    }
  }
  await Promise.all([(async()=>{environmentGS=await loadSplats(manifest.static_assets.environment,'已校色ROI外静态');scene.add(environmentGS);staticCache.set('author_bbox',environmentGS);})(),...Array.from({length:3},()=>loadPartWorker())]);
  await loadNativeCollisionProxy();
  ui.unknown.disabled=true;applyGroupVisibility();
  status.ready=true;status.state='ready';status.frameId=manifest.frame_id;status.robotGaussians=manifest.parts.reduce((n,p)=>n+p.gaussians.rows,0);status.environmentGaussians=manifest.static_assets.environment.rows;status.unknownGaussians=manifest.static_assets.unknown.rows;status.linkCount=manifest.parts.length;status.reference=manifest.reference;
  updateRobot();syncControls();setRenderMode('gs');showZED();ui.loading.hidden=true;
  updateCounts();
  ui['reference-note'].textContent=manifest.reference.description;
  ui['touch-pad'].hidden=!matchMedia('(pointer:coarse)').matches;
  status.staticPolicy='author_bbox';
  Object.assign(window.virtualWorkcell,{manifest,model,setJoint:requestJoint,setGripper:requestGripper,stop,initial,overview,showZED,setRenderMode,setDisplayGroup,setStaticPolicy,switchBindingCandidate,showStaticReference,leaveStaticReference,ropeCloseup,getLinkWorldTransforms:()=>worldLinkTransforms(model,manifest.T_world_from_base,q,drive)});
  await initializeRope();
  console.info('virtual_rope_playground_ready',JSON.stringify(status));
}
boot().catch(fail);

// Rope is a separate world-frame full-SH3 asset. Its appearance has no env05
// gain, and the packed-center update happens before Spark's SH fetchSplat path.
function simulationNote(text){ui['simulation-note'].textContent=text;}
function simulationFail(error){
  void pausePhysicsStream().catch(()=>{});
  releaseJogHold({discard:false});autoJogGoal=false;simulationRunning=false;replayPlaying=false;pumpToken++;
  const message=error instanceof Error?error.message:String(error);
  ui['simulation-error'].hidden=false;ui['simulation-error'].textContent=`物理／回放未继续：${message}`;
  status.simulationError=message;syncSimulationControls();console.error(error);
}
function clearSimulationError(){ui['simulation-error'].hidden=true;ui['simulation-error'].textContent='';status.simulationError=null;}
function syncSimulationControls(){
  const free=simulationMode==='physics';
  ui['simulation-reset'].textContent=free?'重置接触初态':'回到保存帧0';
  ui['simulation-reset'].disabled=!ropeReady||resetPending||replayLoading;
  const pendingTarget=controlMode==='cartesian'&&targetCartesianPose!==null&&reachedCartesianGoalRevision!==goalRevision||q.some((value,i)=>Math.abs(value-targetQ[i])>1e-7)||Math.abs(drive-targetDrive)>1e-5;
  ui['simulation-play'].textContent=free?(simulationRunning?'运行中':pendingTarget?'执行目标':'开始'):'播放';
  ui['simulation-play'].disabled=!ropeReady||resetPending||replayLoading||(free&&(apiBusy||simulationRunning))||(!free&&replayPlaying);
  ui['simulation-pause'].disabled=!(simulationRunning||replayPlaying);
  ui['replay-timeline'].disabled=free||!ropeReady||replayLoading;
  ui['simulation-mode'].disabled=!ropeReady||replayLoading;
  for(const row of jointWidgets){row.slider.disabled=!free||resetPending;}
  for(const button of ui['joint-controls'].querySelectorAll('button'))button.disabled=!free||resetPending;
  for(const button of ui['cartesian-controls'].querySelectorAll('button'))button.disabled=!free||resetPending;
  const grip=free&&gripperContactEnabled();
  ui['contact-shell'].disabled=!grip||!Number.isFinite(status.contactSkinM)||status.contactBufferAvailable===false;
  ui.gripper.max=String(gripperMaximum());
  updateContactShellVisibility();
  for(const id of ['gripper','gripper-less','gripper-more'])ui[id].disabled=!grip||resetPending;
  for(const id of ['static-reference','unknown'])ui[id].disabled=true;
  ui['gripper-value'].textContent=`${drive.toFixed(3)} rad${Math.abs(drive-targetDrive)>1e-5?` → ${targetDrive.toFixed(3)}`:''}${free&&status.serverMotion?.blocked_by_contact?' · 上次闭合被接触约束拦截':!grip?' · 固定夹持':''}`;
  const skin=Number.isFinite(status.contactSkinM)?`接触skin ${(status.contactSkinM*1000).toFixed(1)} mm；`:'接触skin待服务端读回；';
  ui['gripper-note'].textContent=grip?skin+'虚拟 mesh 接触／摩擦（0–0.85 rad）；读数是实际角。“上次闭合被拦截”描述上一闭合请求，不表示当前表面相交。物理点以2mm点标记显示；橙色“接触缓冲球”仅标记最近查询接近指面的粒子；半径等于skin，是数值缓冲，不是实测粒子半径。松手后不固定绑定，重抓取决于接触。':'当前模式／后端仅支持固定夹持：保存回放开度0.732 rad；能力未开放时禁用开合。';
  ui['runtime-scope'].textContent=!free?'保存预测回放固定夹持，不使用当前接触后端重新推演。':grip?`当前虚拟后端：机器人 mesh 接触／摩擦${capabilities.release_regrasp?'，可尝试松手和重新夹持':''}；自由模式从重新闭合的接触初态开始（${Number(status.initialGripperDriveRad??.732).toFixed(3)} rad），保存回放保持独立。原采集回放另列；尚未验收任意动作泛化。`:'当前后端为固定夹持模型；不支持松手、重抓或完整URDF／环境碰撞。';
  ui['teleop-hint'].textContent=free?'短按：目标自动执行后停。长按：250 ms 后每80 ms追加；松手／移开／失焦取消积压目标并暂停（已计算并在途的状态仍会到达）。暂停键保留目标，开始键可持续运行。':'保存预测回放：关节／TCP／夹爪点动锁定，切回自由物理控制可操作。';
  if(grip&&status.contactBufferAvailable===false)ui['gripper-note'].textContent=skin+'原生夹爪0–'+gripperMaximum().toFixed(2)+'rad。接触诊断为非零受力三角面数，非粒子接触数；原生接口没有粒子接触范围，缓冲球关闭。';
  const active=simulationRunning||replayPlaying;
  ui['virtual-state'].textContent=free?(resetPending?'物理 Reset…':apiBusy?'物理计算中':active?'物理 Running':pendingTarget?'目标待执行':'物理 Paused'):(active?'预测 Playback':'预测 Paused');
  ui['virtual-state'].className=`state ${active?'moving':'stopped'}`;
  status.simulationMode=simulationMode;status.simulationRunning=simulationRunning;status.replayPlaying=replayPlaying;
  status.simulationGeneration=simulationGeneration;status.simulationStep=simulationStep;status.simulationTimeS=simulationTime;
  status.inFlight=apiBusy;status.capabilities={...capabilities};status.fixedGraspDriveRad=gripperContactEnabled()?null:.732;status.noReleaseOrRegrasp=!(capabilities.gripper_contact&&capabilities.release_regrasp);status.activeJogHold=activeJogHold?{source:activeJogHold.source,repeated:activeJogHold.repeated}:null;
  if(free)ui['simulation-time'].textContent=`模型时间 ${simulationTime.toFixed(3)} s · 步 ${simulationStep} · ${apiBusy?'正在计算':'停稳'}`;
}
function pauseSimulation(){
  void pausePhysicsStream().catch(simulationFail);
  releaseJogHold({discard:false});autoJogGoal=false;autoSettleSteps=0;
  simulationRunning=false;replayPlaying=false;pumpToken++;
  if(ropeReady)syncSimulationControls();
}
function apiSerial(task){
  const work=apiTail.catch(()=>{}).then(async()=>{apiBusy=true;syncSimulationControls();try{return await task();}finally{apiBusy=false;syncSimulationControls();}});
  apiTail=work.catch(()=>{});return work;
}
async function apiPost(endpoint,body){
  return publicPhysicsPost(endpoint,body);
}
function finiteFloats(values,count,name){
  if(!(values instanceof Float32Array)||values.length!==count*3||!values.every(Number.isFinite))throw Error(`${name} 的点数／有限性不符合冻结资产`);
  return values;
}
function base64Float32(encoded,count,name,components=3){
  if(encoded instanceof Float32Array){if(encoded.length!==count*components||!encoded.every(Number.isFinite))throw Error(`${name} 二进制数组不符`);return encoded;}
  if(typeof encoded!=='string')throw Error(`${name} 缺少float32LE响应`);
  const raw=atob(encoded);if(raw.length!==count*components*4)throw Error(`${name} 响应字节数不符`);
  const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const little=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
  let values;if(little)values=new Float32Array(bytes.buffer);else{values=new Float32Array(count*components);const data=new DataView(bytes.buffer);for(let i=0;i<values.length;i++)values[i]=data.getFloat32(i*4,true);}
  if(components===3)return finiteFloats(values,count,name);
  if(!values.every(Number.isFinite))throw Error(`${name} 非有限`);return values;
}
function commitRopeGeometry(objects,gaussians,rotations){
  finiteFloats(objects,ropeConfig.object_count,'物理点');finiteFloats(gaussians,ropeConfig.gaussian_count,'Gaussian中心');
  const packed=ropeGS.packedSplats;
  if(!packed?.packedArray||typeof utils.setPackedSplatCenter!=='function')throw Error('固定Spark缺少packed中心更新接口');
  for(let i=0;i<ropeConfig.gaussian_count;i++)utils.setPackedSplatCenter(packed.packedArray,i,gaussians[i*3],gaussians[i*3+1],gaussians[i*3+2]);
  packed.needsUpdate=true;ropeOrientation.update(rotations);ropeGS.updateVersion();
  updateContactShell(objects);
  const attribute=physicalPoints.geometry.getAttribute('position');attribute.array.set(objects);attribute.needsUpdate=true;physicalPoints.geometry.computeBoundingSphere();
  status.ropeGaussianCount=ropeConfig.gaussian_count;status.physicalPointCount=ropeConfig.object_count;status.ropeUpdateCount=(status.ropeUpdateCount||0)+1;
  status.ropeOrientation=ropeOrientation.metadata();status.ropeGeometry=simulationMode==='physics'?(status.liveBindingKind==='original_PhysTwin_incremental_all_particle_native'?'original PhysTwin incremental native centres/quaternions; reference SH direction retained':status.liveBindingKind==='surface_reference_ARAP'?'historical custom surface-reference ARAP; covariance/material rotation':'server-provided live GS transport; inspect packet provenance'):'historical saved custom local-R means/covariance/material SH transport';
}
function updateContactShellVisibility(){
  if(contactShell)contactShell.visible=simulationMode==='physics'&&gripperContactEnabled()&&ui['contact-shell'].checked&&displayGroup!=='environment';
}
function updateContactShell(objects){
  if(!contactShell)return;
  const radius=Number.isFinite(status.contactSkinM)?status.contactSkinM:0;
  contactShellScale.setScalar(radius);
  let drawn=0;
  for(let i=0;i<ropeConfig.object_count;i++){
    if(!contactBufferMask||!contactBufferMask[i])continue;
    contactShellPosition.fromArray(objects,i*3);
    contactShellMatrix.compose(contactShellPosition,contactShellQuaternion,contactShellScale);
    contactShell.setMatrixAt(drawn++,contactShellMatrix);
  }
  contactShell.count=drawn;status.contactBufferBallCount=drawn;
  contactShell.instanceMatrix.needsUpdate=true;contactShell.computeBoundingSphere();
  updateContactShellVisibility();
}
function commitRobotState(nextQ,nextDrive=.732){
  if(!Array.isArray(nextQ)||nextQ.length!==6||!nextQ.every(Number.isFinite))throw Error('六个有效关节角缺失');
  if(!Number.isFinite(nextDrive)||nextDrive<0||nextDrive>.85)throw Error('夹爪实际角必须在0–0.85rad');
  q=nextQ.slice();drive=nextDrive;updateRobot();syncControls();
}
function applyPhysicsResponse(result,reset=false,responseGoalRevision=null){
  if(typeof result.material_SH_rotation==='boolean')ropeOrientation.setRotateMaterialSH(result.material_SH_rotation);
  if(result.object_count!==ropeConfig.object_count)throw Error('响应物理粒子数改变');
  if(!reset&&result.generation!==simulationGeneration)throw Error('响应generation与当前模型不符');
  if(result.generation===undefined||!Number.isFinite(result.t_s)||!Number.isInteger(result.step))throw Error('模型响应缺少generation／时间／步');
  const objects=base64Float32(result.object_positions_b64,ropeConfig.object_count,'物理点');
  const gaussians=base64Float32(result.gaussian_centres_b64,ropeConfig.gaussian_count,'Gaussian中心');
  const rotations=base64Float32(result.gaussian_rotation_xyzw_b64,ropeConfig.gaussian_count,'Gaussian旋转',4);
  // Validate both arrays and q before a single visible state commit.
  if(!Array.isArray(result.q6_rad)||result.q6_rad.length!==6||!result.q6_rad.every(Number.isFinite)||!Number.isFinite(result.gripper_drive_rad)||result.gripper_drive_rad<0||result.gripper_drive_rad>.85)throw Error('模型机器人姿态／夹爪实际角无效');
  const wasNative=capabilities.native_physics===true;
  if(result.capabilities&&typeof result.capabilities==='object')capabilities={...capabilities,...result.capabilities};
  if(wasNative!==(capabilities.native_physics===true))applyGroupVisibility();
  simulationGeneration=result.generation;simulationStep=result.step;simulationTime=result.t_s;
  if(reset){clearCartesianGoal();stopGoalRevision=null;targetQ=result.q6_rad.slice();targetDrive=result.gripper_drive_rad;}
  else if(stopGoalRevision===goalRevision){targetQ=result.q6_rad.slice();targetDrive=result.gripper_drive_rad;stopGoalRevision=null;}
  else if(controlMode==='cartesian'&&responseGoalRevision===goalRevision&&result.motion?.mode==='cartesian'&&result.motion.at_target){
    targetQ=result.q6_rad.slice();reachedCartesianGoalRevision=goalRevision;
  }
  const mask=result.contact_buffer_mask_b64;
  if(!(mask instanceof Uint8Array)||mask.length!==ropeConfig.object_count)throw Error('接触缓冲范围查询缺失');
  contactBufferMask=mask;
  status.contactBufferAvailable=result.contact_buffer_available;status.serverMotion=result.motion||null;status.contactSkinM=result.contact_skin_m;status.serverContact=result.contact||null;status.initialGripperDriveRad=result.initial_gripper_drive_rad;status.liveBindingKind=result.live_binding_kind;status.contactRevision=result.contact_revision;status.exactLocalRBinding=result.live_binding_kind!=='surface_reference_ARAP';
  if(!reset&&responseGoalRevision===goalRevision&&(result.motion?.gripper_at_target||result.motion?.blocked_by_contact))targetDrive=result.gripper_drive_rad;
  if(!reset&&controlMode==='cartesian'&&responseGoalRevision===goalRevision&&result.motion?.mode==='cartesian'){
    const motion=result.motion,finite=Number.isFinite;
    const remaining=finite(motion.remaining_m)&&finite(motion.remaining_rad)?`剩余 ${(motion.remaining_m*1000).toFixed(3)} mm／${THREE.MathUtils.radToDeg(motion.remaining_rad).toFixed(3)}°`:'';
    const error=finite(motion.IK_position_error_m)&&finite(motion.IK_rotation_error_rad)?`；逐步IK误差 ${(motion.IK_position_error_m*1000).toFixed(5)} mm／${THREE.MathUtils.radToDeg(motion.IK_rotation_error_rad).toFixed(5)}°`:'';
    ui['cartesian-message'].textContent=`${motion.at_target?'笛卡尔目标已到达':'笛卡尔路径推进'} · ${remaining}${error}`;
  }
  commitRopeGeometry(objects,gaussians,rotations);commitRobotState(result.q6_rad,result.gripper_drive_rad);
  status.lastPhysicsGeneration=result.generation;status.lastPhysicsStep=result.step;
  const commits=status.nativeStateCommitHistory||(status.nativeStateCommitHistory=[]);
  commits.push({step:result.step,generation:result.generation,wall_ms:performance.now(),model_s:result.t_s});if(commits.length>300)commits.shift();
  if(!reset&&responseGoalRevision===goalRevision&&result.motion?.blocked_by_table){
    releaseJogHold({discard:false});
    discardJogGoal('夹爪运动已被桌面约束拦截，取消剩余目标并暂停。可向远离桌面的方向点动。');
    ui['cartesian-message'].textContent='桌面约束已拦截该目标；当前关节姿态保留。';
  }
}
async function resetPhysics(){
  pauseSimulation();clearCartesianGoal();stopGoalRevision=null;const revision=++simulationRevision;resetPending=true;clearSimulationError();syncSimulationControls();
  simulationNote('正在恢复接触一致的运行初态；夹爪与绳子同步重置。原采集回放保持独立。');
  try{
    await apiSerial(async()=>{
      if(revision!==simulationRevision||simulationMode!=='physics')return;
      const result=await apiPost('/api/rope/reset',{generation:revision});
      if(revision!==simulationRevision||simulationMode!=='physics')return;
      applyPhysicsResponse(result,true);
      simulationNote(`已就绪。短按或长按 J1–6／XYZ／RXYZ 自动推进；长按松手停止。${gripperContactEnabled()?'虚拟夹爪 mesh 接触已开放，可开合。':'当前后端固定夹持，开合锁定。'}`);
    });
  }finally{if(revision===simulationRevision){resetPending=false;syncSimulationControls();}}
}
function physicsStepPayload(){
  const body={generation:simulationGeneration,speed_percent:Number(ui.speed.value)};
  if(gripperContactEnabled())body.gripper_target_drive_rad=THREE.MathUtils.clamp(targetDrive,0,gripperMaximum());
  if(controlMode==='cartesian'){
    if(!Array.isArray(targetCartesianPose)||targetCartesianPose.length!==16||!targetCartesianPose.every(Number.isFinite))throw Error('笛卡尔目标必须为16个有限row-major数值');
    return {...body,motion_mode:'cartesian',tcp_target_W:targetCartesianPose.slice()};
  }
  return {...body,q_target_rad:targetQ.slice()};
}
async function runPhysics(){
  if(!ropeReady||simulationMode!=='physics'||simulationRunning||resetPending)return;
  clearSimulationError();if(simulationGeneration===null)await resetPhysics();
  if(simulationMode!=='physics'||resetPending||simulationGeneration===null)return;
  simulationRunning=true;const token=++pumpToken,revision=simulationRevision;syncSimulationControls();
  simulationNote('正在推进真实物理状态流；30 Hz为目标上限，实际速度由计算与传输决定。');
  let timer=null,lastTarget='';
  const payload=()=>({...physicsStepPayload(),_client_goal_revision:goalRevision});
  try{
    const handle=await startPhysicsStream(payload(),async result=>{
      if(revision!==simulationRevision||simulationMode!=='physics')return;
      // Pause drains already sent states and at most one active runtime step.
      applyPhysicsResponse(result,false,result.stream_goal_revision);
      finishAutomaticJog(result,result.stream_goal_revision);
      syncSimulationControls();
    });
    if(!simulationRunning||token!==pumpToken||revision!==simulationRevision)await pausePhysicsStream();
    else timer=setInterval(()=>{
      if(!simulationRunning||token!==pumpToken||revision!==simulationRevision)return;
      const body=payload(),signature=JSON.stringify(body);
      if(signature===lastTarget)return;
      lastTarget=signature;void updatePhysicsStreamTarget(body).catch(simulationFail);
    },20);
    await handle.done;
  }finally{
    if(timer!==null)clearInterval(timer);
    if(token===pumpToken){simulationRunning=false;syncSimulationControls();}
  }
}
function finishAutomaticJog(result,responseGoalRevision){
  if(!autoJogGoal||activeJogHold||!simulationRunning||responseGoalRevision!==goalRevision)return;
  const armDone=typeof result.motion?.at_target==='boolean'?result.motion.at_target:q.every((value,i)=>Math.abs(value-targetQ[i])<1e-5);
  const gripDone=!gripperContactEnabled()||result.motion?.gripper_at_target===true||result.motion?.blocked_by_contact===true||Math.abs(drive-targetDrive)<1e-5;
  autoSettleSteps=armDone&&gripDone?autoSettleSteps+1:0;
  if(autoSettleSteps>=AUTO_SETTLE_STEPS){pauseSimulation();syncControls();simulationNote(`点动目标连续3个模型步已达标${result.motion?.blocked_by_contact?'（上次夹爪闭合被接触约束拦截）':''}，现已暂停。可继续点动，或按“开始”持续推演。`);}
}
function replayIndexAt(t){let low=0,high=ropeMotion.frames.length-1;while(low<high){const mid=Math.ceil((low+high)/2);if(ropeMotion.frames[mid].time_s<=t)low=mid;else high=mid-1;}return low;}
function showReplay(index){
  ropeOrientation?.setRotateMaterialSH(true); // Historical saved custom visual derivative only.
  if(!ropeReady||!replayObject||!replayGS)return;
  const i=Math.max(0,Math.min(ropeMotion.frames.length-1,index)),row=ropeMotion.frames[i];
  const n=ropeConfig.object_count*3,g=ropeConfig.gaussian_count*3;
  const objects=replayObject.subarray(i*n,(i+1)*n),gaussians=replayGS.subarray(i*g,(i+1)*g);
  const rotationSize=ropeConfig.gaussian_count*4,rotations=replayRotation.subarray(i*rotationSize,(i+1)*rotationSize);
  targetQ=row.q_rad.slice();targetDrive=row.drive_joint_rad;commitRopeGeometry(objects,gaussians,rotations);commitRobotState(row.q_rad,row.drive_joint_rad);
  replayFrame=i;ui['replay-timeline'].value=i;
  ui['simulation-time'].textContent=`保存预测 ${row.time_s.toFixed(3)} s · 帧 ${i}/${ropeMotion.frames.length-1} · 源 ${row.source_index}`;
  status.replayFrame=i;status.replaySourceIndex=row.source_index;status.replayImageTimestampNs=row.image_timestamp_ns;
}
function tickReplay(dt){
  if(simulationMode!=='replay'||!replayPlaying||!ropeMotion)return;
  replayClock=Math.min(replayClock+dt,ropeMotion.frames.at(-1).time_s);
  const index=replayIndexAt(replayClock);if(index!==replayFrame)showReplay(index);
  if(replayClock>=ropeMotion.frames.at(-1).time_s){replayPlaying=false;syncSimulationControls();}
}
async function resetSimulation(){
  if(!ropeReady)return;
  if(simulationMode==='physics')await resetPhysics();
  else{pauseSimulation();replayClock=0;showReplay(0);simulationNote('回放的是已保存模型预测及原关节序列；虚拟点动不可更改此轨迹。');}
}
async function changeSimulationMode(){
  pauseSimulation();clearCartesianGoal();stopGoalRevision=null;simulationRevision++;resetPending=false;simulationMode=ui['simulation-mode'].value;applyGroupVisibility();clearSimulationError();syncSimulationControls();
  if(simulationMode==='physics'){simulationGeneration=null;await resetPhysics();}
  else{await ensureReplayLoaded();replayClock=0;showReplay(0);simulationNote('保存预测回放：151帧真实已存模型结果，夹爪／原记录关节同步；不是当前点动的新响应。');}
}
async function ropeBinary(entry,base){
  if(!entry||typeof entry.url!=='string')throw Error('绳子资产描述缺失');
  const url=new URL(entry.url,base);if(url.origin!==location.origin)throw Error('绳子资产必须同源');
  const response=await fetch(url);if(!response.ok)throw Error(`绳子资产HTTP ${response.status}: ${entry.url}`);
  const buffer=await response.arrayBuffer();if(entry.bytes!==undefined&&buffer.byteLength!==entry.bytes)throw Error(`绳子资产长度不符: ${entry.url}`);
  if(entry.sha256&&crypto.subtle){const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');if(hash!==entry.sha256)throw Error(`绳子资产SHA不符: ${entry.url}`);}
  return buffer;
}

let replayLoadPromise=null,replayLoading=false;
async function ensureReplayLoaded(){
  if(replayObject?.length===151*2608*3&&replayGS?.length===151*21625*3&&replayRotation?.length===151*21625*4)return;
  if(!replayLoadPromise)replayLoadPromise=(async()=>{
    const base=new URL('./rope/',import.meta.url),orientationBase=new URL('./rope/orientation/',import.meta.url);
    replayLoading=true;if(ropeReady)syncSimulationControls();
    simulationNote('正在按需下载完整151帧保存预测；自由物理模式不需要这次下载。');
    const orientation=await (await fetch(new URL('manifest.json',orientationBase))).json();
    const entry=orientation.assets.rotations;
    const buffers=await Promise.all([ropeBinary(ropeConfig.assets.object_sequence,base),ropeBinary(ropeConfig.assets.gs_sequence,base),ropeBinary({...entry,url:entry.filename},orientationBase)]);
    const [objects,centres,rotations]=buffers.map(buffer=>new Float32Array(buffer));
    if(objects.length!==151*2608*3||centres.length!==151*21625*3||rotations.length!==151*21625*4)throw Error('完整保存序列长度不符');
    replayObject=objects;replayGS=centres;replayRotation=rotations;status.savedReplayFullyLoaded=true;
  })().catch(error=>{replayLoadPromise=null;throw error;}).finally(()=>{replayLoading=false;if(ropeReady)syncSimulationControls();});
  await replayLoadPromise;
}

async function initializeRope(){
  const base=new URL('./rope/',import.meta.url),response=await fetch(new URL('rope.json',base),{cache:'no-store'});
  if(!response.ok)throw Error(`绳子资产尚未就绪 HTTP ${response.status}`);ropeConfig=await response.json();
  if(ropeConfig.frame_id!=='workcell_20261112T212614Z/W'||ropeConfig.units!=='metre'||ropeConfig.object_count!==2608||ropeConfig.gaussian_count!==21625||ropeConfig.frames!==151)throw Error('绳子资产坐标／身份数量不匹配');
  ui.loading.hidden=false;ui.loading.textContent='加载完整SH3绳子与保存预测…';
  const a=ropeConfig.assets;
  const [objectBuffer,gsBuffer,motionBuffer,xBuffer]=await Promise.all([ropeBinary(a.object_sequence_frame0,base),ropeBinary(a.gs_sequence_frame0,base),ropeBinary(a.motion,base),ropeBinary(a.x_ref,base)]);
  replayObject=new Float32Array(objectBuffer);replayGS=new Float32Array(gsBuffer);ropeMotion=JSON.parse(new TextDecoder().decode(motionBuffer));
  if(replayObject.length!==2608*3||replayGS.length!==21625*3||ropeMotion.frames.length!==151)throw Error('保存首帧长度不符');
  for(let i=0;i<151;i++){const row=ropeMotion.frames[i];if(row.frame!==i||!Number.isFinite(row.time_s)||i&&row.time_s<=ropeMotion.frames[i-1].time_s||!Array.isArray(row.q_rad)||row.q_rad.length!==6||!row.q_rad.every(Number.isFinite)||Math.abs(row.drive_joint_rad-.732)>1e-7)throw Error('保存时钟／关节／夹持序列不符');}
  const plyUrl=new URL(a.ply.url,base);if(plyUrl.origin!==location.origin)throw Error('绳子PLY必须同源');if(a.ply.sha256)plyUrl.searchParams.set('sha256',a.ply.sha256);
  ropeGS=new SplatMesh({url:plyUrl.href,maxSh:3,lod:false,enableLod:false});ropeGS.enableViewToObject=true;ropeGS.frustumCulled=false;await ropeGS.initialized;
  if(ropeGS.splats.getNumSplats()!==ropeConfig.gaussian_count||!ropeGS.packedSplats?.packedArray)throw Error('绳子完整PLY计数／packed接口不符');
  ropeOrientation=installRopeOrientation(ropeGS,ropeConfig.gaussian_count);
  const orientationBase=new URL('./rope/orientation/',import.meta.url);
  const orientationResponse=await fetch(new URL('manifest.json',orientationBase),{cache:'no-store'});
  if(!orientationResponse.ok)throw Error('旋转派生数据清单缺失');
  const orientationManifest=await orientationResponse.json(),rotationAsset=orientationManifest.assets.rotations;
  if(orientationManifest.frames!==151||orientationManifest.gaussians!==21625||rotationAsset.sha256!=='fc77b446f4e4c0b9eafaab38a6b670b1fe53606ffdd03b22467d784e528cb780')throw Error('旋转派生数据身份不匹配');
  const rotationFrame0=orientationManifest.assets.rotations_frame0;
  replayRotation=new Float32Array(await ropeBinary({...rotationFrame0,url:rotationFrame0.filename},orientationBase));
  if(replayRotation.length!==21625*4)throw Error('旋转派生首帧不匹配');
  ui['rope-orientation'].addEventListener('change',()=>{ropeOrientation.setEnabled(ui['rope-orientation'].value==='rotation');status.ropeOrientation=ropeOrientation.metadata();});
  scene.add(ropeGS);
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(xBuffer),3));
  physicalPoints=new THREE.Points(geometry,new THREE.PointsMaterial({color:0x69e8b3,size:.002,transparent:true,opacity:.9,depthTest:true}));scene.add(physicalPoints);
  contactShell=new THREE.InstancedMesh(new THREE.SphereGeometry(1,12,8),new THREE.MeshBasicMaterial({color:0xffc063,wireframe:true,transparent:true,opacity:.12,depthWrite:false}),ropeConfig.object_count);
  contactShell.instanceMatrix.setUsage(THREE.DynamicDrawUsage);contactShell.visible=false;contactShell.frustumCulled=false;scene.add(contactShell);
  ui['contact-shell'].addEventListener('change',updateContactShellVisibility);
  if(new URLSearchParams(location.search).get('mode')==='replay'){await ensureReplayLoaded();simulationMode='replay';ui['simulation-mode'].value='replay';}
  ropeReady=true;ui['replay-timeline'].max=150;status.ropeColour='original scan SH3; no accepted rope colour mapping; no env05 gain';status.ropeSHWorldBaked=true;status.ropeRuntimeColourMapping=false;status.exactLocalRBinding=true;
  applyGroupVisibility();showReplay(0);syncSimulationControls();updateCounts();showZED();ui.loading.hidden=true;
  ui['simulation-play'].addEventListener('click',()=>{if(simulationMode==='physics'){autoJogGoal=false;runPhysics().catch(simulationFail);}else{if(replayFrame===150){replayClock=0;showReplay(0);}replayPlaying=true;syncSimulationControls();}});
  ui['simulation-pause'].addEventListener('click',pauseSimulation);
  ui['simulation-reset'].addEventListener('click',()=>resetSimulation().catch(simulationFail));
  ui['simulation-mode'].addEventListener('change',()=>changeSimulationMode().catch(simulationFail));
  ui['replay-timeline'].addEventListener('input',()=>{pauseSimulation();const index=Number(ui['replay-timeline'].value);replayClock=ropeMotion.frames[index].time_s;showReplay(index);});
  for(const id of ['rope-visible','particles-visible'])ui[id].addEventListener('change',applyGroupVisibility);
  Object.assign(window.virtualWorkcell,{resetSimulation,startSimulation:runPhysics,pauseSimulation,setSimulationMode:async mode=>{if(!['physics','replay'].includes(mode))throw Error('Unsupported simulation mode');ui['simulation-mode'].value=mode;await changeSimulationMode();},seekReplayFrame:index=>{if(simulationMode!=='replay'||!Number.isInteger(index)||index<0||index>=ropeMotion.frames.length)throw Error('Select replay and a valid saved frame first');pauseSimulation();replayClock=ropeMotion.frames[index].time_s;showReplay(index);},ropeConfig});
  // A model-service issue leaves the static world and explicit replay usable.
  if(simulationMode==='physics'){try{await resetPhysics();}catch(error){simulationFail(error);}}else{simulationNote('保存预测回放；只读取静态资产，没有重置或推进物理服务。');}
}

function updateCameraDebug(){
 const panel=document.getElementById('camera-debug');if(!panel||!panel.closest('details')?.open||!camera||!orbit)return;
 camera.updateMatrixWorld(true);const forward=camera.getWorldDirection(new THREE.Vector3());
 const targetNDC=orbit.target.clone().project(camera);
 panel.textContent=JSON.stringify({view:status.viewLabel,overview:status.overviewFit,position:camera.position.toArray(),quaternion:camera.quaternion.toArray(),lookDirection:forward.toArray(),orbitTarget:orbit.target.toArray(),orbitTargetNDC:targetNDC.toArray(),q6_rad:q,controlMode,targetCartesianPose,serverMotion:status.serverMotion,viewport:{...renderArea},previewRenderBudget:status.previewRenderBudget,projectionMatrix:camera.projectionMatrix.toArray(),ZEDglyph:{visible:status.zedFrameVisible,hiddenReason:status.zedFrameHiddenReason},environmentVisible:environmentGS?.visible,robotGSVisible:gsRig?.visible,URDFVisible:meshRig?.visible},null,2);
}

function ropeCloseup(){
 if(!ropeReady||!physicalPoints)return;
 keys.clear();drag=null;updateRobot();scene.updateMatrixWorld(true);physicalPoints.geometry.computeBoundingBox();
 const bounds=new THREE.Box3().setFromObject(physicalPoints);
 for(const [name,group]of meshGroups)if(/gripper|finger|knuckle/.test(name))bounds.union(new THREE.Box3().setFromObject(group));
 const center=bounds.getCenter(new THREE.Vector3()),T=manifest.camera.c2w;
 camera.position.set(T[0][3],T[1][3],T[2][3]);camera.up.copy(normalUp);camera.lookAt(center);camera.near=.002;camera.far=500;camera.updateMatrixWorld(true);
 captureFraming=false;virtualFov=50;resize();
 let tangent=0;for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z]){
  const p=new THREE.Vector3(x,y,z).applyMatrix4(camera.matrixWorldInverse),depth=-p.z;
  if(depth>.02)tangent=Math.max(tangent,Math.abs(p.y)/depth,Math.abs(p.x)/(depth*camera.aspect));
 }
 virtualFov=THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2*Math.atan(tangent*1.12)),20,95);camera.fov=virtualFov;camera.updateProjectionMatrix();
 rebuildOrbit(center);camera.lookAt(center);camera.updateMatrixWorld(true);virtualView=true;status.virtualCamera=true;status.cameraSource='virtual rope/gripper closeup near measured ZED origin';
 updateSelfCameraFrameVisibility();updateCameraDebug();setViewLabel('绳子与夹爪近景 · ZED附近虚拟视角');
}
