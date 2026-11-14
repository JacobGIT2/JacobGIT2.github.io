// Browser playground display only. Never use this policy for simulator RGB-D
// acquisition, training renders, depth maps, or camera calibration intrinsics.
export const PREVIEW_RENDER_POLICY=Object.freeze({
  idle:Object.freeze({maxWidth:1920,maxHeight:1080,maxDpr:2}),
  motion:Object.freeze({maxWidth:1280,maxHeight:720,maxDpr:1.25}),
  settleMs:350,
});

export function previewRenderBudget(width,height,nativeDpr,moving){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return null;
  const tier=moving?'motion':'idle',limit=PREVIEW_RENDER_POLICY[tier];
  const deviceRatio=Number.isFinite(nativeDpr)&&nativeDpr>0?nativeDpr:1;
  const pixelRatio=Math.min(deviceRatio,limit.maxDpr,limit.maxWidth/width,limit.maxHeight/height);
  const bufferWidth=Math.floor(width*pixelRatio),bufferHeight=Math.floor(height*pixelRatio);
  if(bufferWidth<1||bufferHeight<1)return null;
  return {tier,cssWidth:width,cssHeight:height,nativeDpr:deviceRatio,pixelRatio,
    width:bufferWidth,height:bufferHeight,
    maxWidth:limit.maxWidth,maxHeight:limit.maxHeight};
}
