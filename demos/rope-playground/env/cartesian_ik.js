import { worldLinkTransforms, flattenMatrix } from './kinematics.js';

// Pure, local CPU mathematics. No requests, SDK, robot commands, or model edits.
// Transforms are flat row-major (nested 4×4 accepted), column vectors, metres.
export const CARTESIAN_IK_TOLERANCES = Object.freeze({positionM:0.0002,rotationRad:Math.PI/1800});
const ORIENTATION_SCALE_M=0.15,DIFFERENCE_RAD=1e-5,MAX_JOINT_STEP_RAD=0.16;

function rigidMatrix(value,name){
  const T=flattenMatrix(value);
  if(Math.max(Math.abs(T[12]),Math.abs(T[13]),Math.abs(T[14]),Math.abs(T[15]-1))>1e-8)throw Error(`${name} has invalid homogeneous row`);
  let orthogonal=0;
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    let v=0;for(let k=0;k<3;k++)v+=T[4*k+i]*T[4*k+j];orthogonal=Math.max(orthogonal,Math.abs(v-(i===j?1:0)));
  }
  const det=T[0]*(T[5]*T[10]-T[6]*T[9])-T[1]*(T[4]*T[10]-T[6]*T[8])+T[2]*(T[4]*T[9]-T[5]*T[8]);
  if(orthogonal>1e-5||Math.abs(det-1)>1e-5)throw Error(`${name} must be a proper rigid transform, not a scaled/reflected matrix`);
  return T;
}
function relativeRotation(a,b){
  // a.R @ b.R.T, world-space relative orientation.
  const R=new Array(9).fill(0);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)for(let k=0;k<3;k++)R[3*i+j]+=a[4*i+k]*b[4*j+k];
  return R;
}
function rotationVector(R){
  // Quaternion branch extraction is stable near both zero and pi. Selecting
  // w>=0 gives the shortest SO(3) residual without Euler-angle singularities.
  let w,x,y,z;const trace=R[0]+R[4]+R[8];
  if(trace>0){const s=2*Math.sqrt(Math.max(0,trace+1));w=s/4;x=(R[7]-R[5])/s;y=(R[2]-R[6])/s;z=(R[3]-R[1])/s;}
  else if(R[0]>=R[4]&&R[0]>=R[8]){const s=2*Math.sqrt(Math.max(0,1+R[0]-R[4]-R[8]));w=(R[7]-R[5])/s;x=s/4;y=(R[1]+R[3])/s;z=(R[2]+R[6])/s;}
  else if(R[4]>=R[8]){const s=2*Math.sqrt(Math.max(0,1+R[4]-R[0]-R[8]));w=(R[2]-R[6])/s;x=(R[1]+R[3])/s;y=s/4;z=(R[5]+R[7])/s;}
  else{const s=2*Math.sqrt(Math.max(0,1+R[8]-R[0]-R[4]));w=(R[3]-R[1])/s;x=(R[2]+R[6])/s;y=(R[5]+R[7])/s;z=s/4;}
  const length=Math.hypot(w,x,y,z);w/=length;x/=length;y/=length;z/=length;
  if(w<0){w=-w;x=-x;y=-y;z=-z;}
  const sine=Math.hypot(x,y,z),angle=2*Math.atan2(sine,Math.max(0,w));
  if(sine<1e-12)return [2*x,2*y,2*z];
  const k=angle/sine;return [k*x,k*y,k*z];
}
function residual(current,target){
  const dp=[target[3]-current[3],target[7]-current[7],target[11]-current[11]];
  const dr=rotationVector(relativeRotation(target,current));
  const e=[...dp,...dr.map(v=>v*ORIENTATION_SCALE_M)];
  return {vector:e,positionErrorM:Math.hypot(...dp),rotationErrorRad:Math.hypot(...dr),cost:e.reduce((s,v)=>s+v*v,0)};
}
function solveLinear(A,b){
  const n=b.length,M=A.map((row,i)=>[...row,b[i]]);
  for(let k=0;k<n;k++){
    let pivot=k;for(let i=k+1;i<n;i++)if(Math.abs(M[i][k])>Math.abs(M[pivot][k]))pivot=i;
    if(!Number.isFinite(M[pivot][k])||Math.abs(M[pivot][k])<1e-20)return null;
    [M[pivot],M[k]]=[M[k],M[pivot]];
    for(let i=k+1;i<n;i++){const t=M[i][k]/M[k][k];for(let j=k;j<=n;j++)M[i][j]-=t*M[k][j];}
  }
  const x=new Array(n).fill(0);
  for(let i=n-1;i>=0;i--){let value=M[i][n];for(let j=i+1;j<n;j++)value-=M[i][j]*x[j];x[i]=value/M[i][i];}
  return x.every(Number.isFinite)?x:null;
}
function dlsStep(J,e,damping){
  const A=Array.from({length:6},()=>new Array(6).fill(0)),b=new Array(6).fill(0);
  for(let i=0;i<6;i++)for(let k=0;k<6;k++){
    b[i]+=J[k][i]*e[k];for(let j=0;j<6;j++)A[i][j]+=J[k][i]*J[k][j];
  }
  for(let i=0;i<6;i++)A[i][i]+=damping*damping;
  const step=solveLinear(A,b);if(!step)return null;
  const largest=Math.max(...step.map(Math.abs));
  return largest>MAX_JOINT_STEP_RAD?step.map(v=>v*MAX_JOINT_STEP_RAD/largest):step;
}

/**
 * Solve the nominal link_tcp SE(3) target using the existing official URDF FK.
 * The gripper drive is held fixed. q6_rad is the nearest locally found branch
 * from the seed, constrained by the supplied official arm limits. This is a
 * local numerical IK, not a global reachability proof, collision planner or
 * hardware command. Only use result.q6_rad when result.success === true.
 *
 * Default maxIterations48, hard cap80. success requires BOTH <=0.2mm and <=0.1°.
 * Failure returns best finite local candidate and actual errors; invalid inputs
 * use Infinity errors and a specific reason. Inputs/model are never modified.
 */
export function solvePoseIK({model,T_world_from_base,q6_rad,gripper_drive_rad,target_world_from_tcp,maxIterations=48}={}){
  let q;let evaluations=0,iterations=0,last=null;
  const result=(success,reason)=>({success,q6_rad:q?q.slice():[],positionErrorM:last?last.positionErrorM:Infinity,
    rotationErrorRad:last?last.rotationErrorRad:Infinity,iterations,reason,evaluations,
    positionToleranceM:CARTESIAN_IK_TOLERANCES.positionM,rotationToleranceRad:CARTESIAN_IK_TOLERANCES.rotationRad});
  try{
    q=Array.from(q6_rad||[]);
    if(q.length!==6||!q.every(Number.isFinite))throw Error('q6_rad must contain six finite angles');
    if(!Array.isArray(model?.arm_limits)||model.arm_limits.length!==6)throw Error('Missing six official arm limits');
    const limits=model.arm_limits.map((range,i)=>{
      if(!Array.isArray(range)||range.length!==2||!range.every(Number.isFinite)||range[0]>range[1])throw Error('Invalid official arm limits');
      if(q[i]<range[0]-1e-9||q[i]>range[1]+1e-9)throw Error(`Initial joint ${i+1} outside official limits`);
      q[i]=Math.min(range[1],Math.max(range[0],q[i]));return range.slice();
    });
    if(!Number.isFinite(gripper_drive_rad))throw Error('Fixed gripper drive must be finite');
    if(!Number.isInteger(maxIterations)||maxIterations<1)throw Error('maxIterations must be a positive integer');
    const max=Math.min(80,maxIterations),base=rigidMatrix(T_world_from_base,'T_world_from_base'),target=rigidMatrix(target_world_from_tcp,'target_world_from_tcp');
    const fk=angles=>{evaluations++;const T=worldLinkTransforms(model,base,angles,gripper_drive_rad).link_tcp;if(!T)throw Error('Official URDF lacks link_tcp');return T;};
    const converged=e=>e.positionErrorM<=CARTESIAN_IK_TOLERANCES.positionM&&e.rotationErrorRad<=CARTESIAN_IK_TOLERANCES.rotationRad;
    let current=fk(q),damping=.002;last=residual(current,target);
    if(converged(last))return result(true,'converged');
    for(let iteration=0;iteration<max;iteration++){
      iterations=iteration+1;
      const J=Array.from({length:6},()=>new Array(6).fill(0));
      for(let j=0;j<6;j++){
        const plus=q.slice(),minus=q.slice();plus[j]=Math.min(limits[j][1],q[j]+DIFFERENCE_RAD);minus[j]=Math.max(limits[j][0],q[j]-DIFFERENCE_RAD);
        const span=plus[j]-minus[j];if(span<1e-12)continue;
        const p=fk(plus),m=fk(minus),angular=rotationVector(relativeRotation(p,m));
        for(let k=0;k<3;k++){J[k][j]=(p[4*k+3]-m[4*k+3])/span;J[k+3][j]=ORIENTATION_SCALE_M*angular[k]/span;}
      }
      let accepted=false;
      for(let trial=0;trial<4&&!accepted;trial++){
        const step=dlsStep(J,last.vector,damping);
        if(!step){damping*=5;continue;}
        for(const fraction of [1,.5,.25,.125,.0625,.03125]){
          const proposed=q.map((v,i)=>Math.min(limits[i][1],Math.max(limits[i][0],v+step[i]*fraction)));
          if(Math.max(...proposed.map((v,i)=>Math.abs(v-q[i])))<1e-11)continue;
          const pose=fk(proposed),error=residual(pose,target);
          if(!Number.isFinite(error.cost))continue;
          if(converged(error)||error.cost<last.cost-1e-18){q=proposed;current=pose;last=error;accepted=true;damping=Math.max(1e-5,damping*.5);break;}
        }
        if(!accepted)damping=Math.min(10,damping*5);
      }
      if(converged(last))return result(true,'converged');
      if(!accepted)return result(false,'no_descent_joint_limit_singularity_or_local_minimum');
    }
    return result(false,'max_iterations_without_both_tolerances');
  }catch(error){return result(false,`invalid_input_or_FK: ${error instanceof Error?error.message:String(error)}`);}
}
