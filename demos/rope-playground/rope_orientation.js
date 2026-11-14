import * as THREE from 'three';
import { dyno } from '@sparkjsdev/spark';

// Explicit visual derivative: transport covariance AND the material SH frame.
// Original packed scales/quaternion/SH stay intact. Only the instance fetch is
// wrapped; environment/robot splats and the pinned vendor are not changed.
export function installRopeOrientation(mesh, count, {rotateMaterialSH=true}={}) {
  const packed=mesh.packedSplats;
  if(!packed||packed!==mesh.splats||typeof packed.fetchSplat!=='function')throw Error('Pinned packed-splat orientation interface missing');
  const width=256,height=Math.ceil(count/width),data=new Float32Array(width*height*4);
  for(let i=0;i<width*height;i++)data[i*4+3]=1;
  const texture=new THREE.DataTexture(data,width,height,THREE.RGBAFormat,THREE.FloatType);
  texture.internalFormat='RGBA32F';texture.minFilter=THREE.NearestFilter;texture.magFilter=THREE.NearestFilter;
  texture.generateMipmaps=false;texture.flipY=false;texture.needsUpdate=true;
  const qTexture=new dyno.DynoSampler2D({key:'ropeMaterialQ',value:texture});
  const enabled=new dyno.DynoInt({key:'ropeOrientationEnabled',value:1});
  const materialSH=new dyno.DynoInt({key:'ropeRotateMaterialSH',value:rotateMaterialSH?1:0});
  const originalFetch=packed.fetchSplat.bind(packed);
  packed.fetchSplat=({index,viewOrigin})=>{
    const raw=dyno.readPackedSplat(packed.dyno,index),parts=dyno.splitGsplat(raw).outputs;
    const transported=new dyno.Dyno({
      inTypes:{index:'int',center:'vec3',view:'vec3',referenceQuat:'vec4',qTexture:'sampler2D',enabled:'int',materialSH:'int'},
      outTypes:{view:'vec3',quaternion:'vec4'},
      inputs:{index,center:parts.center,view:viewOrigin||parts.center,referenceQuat:parts.quaternion,qTexture,enabled,materialSH},
      statements:({inputs:i,outputs:o})=>{
        const code=[`vec4 ropeQ = ${i.enabled} != 0 ? normalize(texelFetch(${i.qTexture}, ivec2(${i.index} % ${width}, ${i.index} / ${width}), 0)) : vec4(0.0,0.0,0.0,1.0);`];
        if(o.view)code.push(`vec3 ropeD = ${i.center} - ${i.view};`,
          `vec3 ropeInverseD = ropeD + 2.0 * cross(-ropeQ.xyz, cross(-ropeQ.xyz, ropeD) + ropeQ.w * ropeD);`,
          `${o.view} = ${i.enabled} == 0 || ${i.materialSH} == 0 ? ${i.view} : ${i.center} - ropeInverseD;`);
        if(o.quaternion)code.push(`${o.quaternion} = ${i.enabled} == 0 ? ${i.referenceQuat} : normalize(vec4(ropeQ.w * ${i.referenceQuat}.xyz + ${i.referenceQuat}.w * ropeQ.xyz + cross(ropeQ.xyz, ${i.referenceQuat}.xyz), ropeQ.w * ${i.referenceQuat}.w - dot(ropeQ.xyz, ${i.referenceQuat}.xyz)));`);
        return code;
      }
    }).outputs;
    // Packed fetch performs its original fullSH3 evaluation. A rotated effective
    // view origin gives precisely d_ref=Q^T d without re-encoding SH or DC.
    const colored=originalFetch({index,viewOrigin:viewOrigin?transported.view:undefined});
    return dyno.combineGsplat({gsplat:colored,quaternion:transported.quaternion});
  };
  mesh.updateGenerator();
  return {
    update(values){
      if(!(values instanceof Float32Array)||values.length!==count*4)throw Error('Gaussian material rotation count mismatch');
      for(let i=0;i<count;i++){
        const k=i*4,n=Math.hypot(values[k],values[k+1],values[k+2],values[k+3]);
        if(!Number.isFinite(n)||Math.abs(n-1)>1e-4)throw Error('Invalid Gaussian material quaternion');
      }
      data.set(values);texture.needsUpdate=true;mesh.updateVersion();
    },
    setRotateMaterialSH(value){const v=value?1:0;if(materialSH.value!==v){materialSH.value=v;mesh.updateVersion();}},
    setEnabled(value){enabled.value=value?1:0;mesh.updateVersion();},
    metadata(){return {mode:enabled.value?'rotation_aware':'reference_orientation_comparison',count,quaternionOrder:'xyzw',texture:'RGBA32F',covariance:'Q * q_ref; scales/opacity unchanged',SH:materialSH.value?'original fullSH3 evaluated with Q^T view direction':'original reference SH direction (native comparison)',rotateMaterialSH:Boolean(materialSH.value),sourcePackedQuaternionAndSHUnchanged:true};}
  };
}
