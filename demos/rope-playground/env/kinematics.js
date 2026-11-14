// Pure offline URDF FK. Row-major arrays, column-vector transforms, metres/radians.
// Every origin/axis/mimic/parent/child comes from the pinned official URDF JSON.
export function identity() { return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]; }
export function flattenMatrix(value) {
  const out = Array.isArray(value[0]) ? value.flat() : Array.from(value);
  if (out.length !== 16 || !out.every(Number.isFinite)) throw Error('Expected finite row-major 4×4 matrix');
  return out;
}
export function multiply(a,b) {
  const c = new Array(16).fill(0);
  for (let r=0;r<4;r++) for (let k=0;k<4;k++) for (let j=0;j<4;j++) c[4*r+j]+=a[4*r+k]*b[4*k+j];
  return c;
}
function jointTransform(type, axis, value) {
  if (!Number.isFinite(value)) throw Error('Non-finite URDF joint value');
  const out=identity(), length=Math.hypot(...axis);
  if (!(length>0)) throw Error('Invalid URDF axis');
  const [x,y,z]=axis.map(v=>v/length);
  if(type==='prismatic') {out[3]=axis[0]*value;out[7]=axis[1]*value;out[11]=axis[2]*value;return out;}
  if(type!=='revolute'&&type!=='continuous') throw Error(`Unsupported URDF joint ${type}`);
  const c=Math.cos(value),s=Math.sin(value),v=1-c;
  out[0]=x*x*v+c;out[1]=x*y*v-z*s;out[2]=x*z*v+y*s;
  out[4]=x*y*v+z*s;out[5]=y*y*v+c;out[6]=y*z*v-x*s;
  out[8]=x*z*v-y*s;out[9]=y*z*v+x*s;out[10]=z*z*v+c;
  return out;
}
export function forwardKinematics(model,q6,drive) {
  if(!Array.isArray(q6)||q6.length!==6||!q6.every(Number.isFinite))throw Error('Six finite arm angles in radians required');
  if(!(Number.isFinite(drive)&&drive>=model.gripper_limit[0]&&drive<=model.gripper_limit[1]))throw Error('Gripper drive outside official URDF range');
  if(model.independent_arm_joints.length!==6)throw Error('Pinned model must specify six independent arm joints');
  const values=Object.fromEntries(model.independent_arm_joints.map((n,i)=>[n,q6[i]]));
  values[model.gripper_drive_joint]=drive;
  const transforms={[model.root_link]:identity()};
  let remaining=model.joints.slice();
  while(remaining.length) {
    const pending=[];let progressed=false;
    for(const joint of remaining) {
      if(!transforms[joint.parent]){pending.push(joint);continue;}
      let relative=flattenMatrix(joint.T_parent_from_joint_origin);
      if(joint.type!=='fixed') {
        let value;
        if(joint.mimic) {
          if(!(joint.mimic.joint in values)){pending.push(joint);continue;}
          value=values[joint.mimic.joint]*joint.mimic.multiplier+joint.mimic.offset;
        } else {
          if(!(joint.name in values))throw Error(`Missing independent joint ${joint.name}`);
          value=values[joint.name];
        }
        values[joint.name]=value;
        relative=multiply(relative,jointTransform(joint.type,joint.axis,value));
      }
      transforms[joint.child]=multiply(transforms[joint.parent],relative);progressed=true;
    }
    if(!progressed)throw Error('Unresolved or cyclic URDF tree/mimic dependency');
    remaining=pending;
  }
  return transforms;
}
export function worldLinkTransforms(model,TworldBase,q6,drive) {
  const base=flattenMatrix(TworldBase),fk=forwardKinematics(model,q6,drive);
  return Object.fromEntries(Object.entries(fk).map(([name,T])=>[name,multiply(base,T)]));
}
