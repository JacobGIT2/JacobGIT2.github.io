"""Continuous texture-mapped laptop synthesized from fit RGB and geometric state."""
import cv2
import numpy as np


def geometry(state):
    d,x,y,theta,_=state
    theta=np.clip(theta,-1.18,-.04)
    angle=np.arctan(np.tan(theta)/.60)
    u=np.array([np.cos(angle),.60*np.sin(angle)])
    v=np.array([-np.sin(angle),.60*np.cos(angle)])
    h=np.array([x,y])
    n=np.array([-np.sin(theta),np.cos(theta)])
    normal_base=70*(v@n); normal_vertical=70*.81*np.cos(theta)
    elev=np.arctan2(normal_base,normal_vertical)+np.arcsin(np.clip(d/np.hypot(normal_base,normal_vertical),-.996,.996))
    tip=70*(np.cos(elev)*v-np.array([0.,.81*np.sin(elev)]))
    return h,u,v,tip


def corners(h,u,v):
    return np.float32([h,h+u,h+u+v,h+v])


def rect(w,h):
    return np.float32([[0,0],[w-1,0],[w-1,h-1],[0,h-1]])


def extract(img,quad,wh=(128,80)):
    return cv2.warpPerspective(img,cv2.getPerspectiveTransform(quad,rect(*wh)),wh,flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)


def regular_texture(rgb,quads,indices,mode):
    # Each candidate is photographed at a different tilt. Estimate the boundary
    # locally before rectification, using the exposed left and lower edges.
    batch=[]; scores=[]
    for q,i in zip(quads,indices):
        im=rgb[i]; tex=extract(im,q)
        gray=cv2.cvtColor(tex,cv2.COLOR_RGB2GRAY)
        # Many endpoints are occluded by the gripper. Avoid large black patches,
        # favor interior appearance distinct from the pale desk.
        dark=(gray<45).mean()
        mid=np.median(gray)
        occupied=(gray<211).mean()
        if mode=='top':
            score=1.1*dark + abs(occupied-.93)+ .001*max(0,mid-177)
        elif mode=='base':
            score=2*dark+abs(occupied-.95) + .005*max(0,105-mid)
        else:
            score=2*dark+abs(occupied-.97) + .002*max(0,95-mid)
        batch.append(tex);scores.append(score)
    if not batch: raise ValueError('No texture candidates')
    # Select a clear, representative photograph of a single surface; a pixelwise
    # median would blur the keyboard keys and the depicted screen content.
    return batch[int(np.argmin(scores))]



class Decoder:
    def __init__(self,bg,base,back,panel):
        self.bg,self.base,self.back,self.panel=bg,base,back,panel

    def render(self,state):
        s=np.asarray(state,dtype=float)
        h,u,v,tip=geometry(s)
        h=np.clip(h,[-50,-50],[370,290]);w=95;b=96
        qb=corners(h,u*w,v*b)
        frame=self.bg.copy()
        shadow=np.zeros(frame.shape[:2],np.uint8)
        cv2.fillConvexPoly(shadow,np.rint(qb+[7,6]).astype(np.int32),36)
        shadow=cv2.GaussianBlur(shadow,(19,19),5)
        frame=cv2.subtract(frame,np.repeat(shadow[:,:,None],3,axis=2))
        def apply(tex,quad):
            if abs(cv2.contourArea(quad))<15: return
            l,t,ww,hh=cv2.boundingRect(quad)
            l=max(l-1,0); t=max(t-1,0)
            r=min(frame.shape[1],int(np.ceil(np.max(quad[:,0])))+2); b=min(frame.shape[0],int(np.ceil(np.max(quad[:,1])))+2)
            if r<=l or b<=t:return
            local=quad-np.array([l,t],np.float32)
            mask=np.zeros((b-t,r-l),np.uint8)
            cv2.fillConvexPoly(mask,np.rint(local*16).astype(np.int32),255,lineType=cv2.LINE_AA,shift=4)
            m=cv2.getPerspectiveTransform(rect(tex.shape[1],tex.shape[0]),local)
            val=cv2.warpPerspective(tex,m,(r-l,b-t),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
            a=mask.astype(np.float32)[:,:,None]/255
            roi=frame[t:b,l:r]
            roi[:]=np.rint(roi+(val.astype(np.float32)-roi)*a).astype(np.uint8)
        edge_color=(86,85,90)
        floor=qb+np.float32([0,2.6])
        cv2.fillConvexPoly(frame,np.rint(floor*16).astype(np.int32),edge_color,cv2.LINE_AA,4)
        apply(self.base,qb)
        ql=corners(h,u*w,tip)
        apply(self.panel if s[0]>0 else self.back,ql)
        for a,b in ((h,h+tip),(h+tip,h+w*u+tip),(h+w*u+tip,h+w*u)):
            cv2.line(frame,tuple(np.rint(a*16).astype(int)),tuple(np.rint(b*16).astype(int)),edge_color,1,cv2.LINE_AA,4)
        return frame


def fit_decoder(states,images):
    s=np.asarray(states); rgb=np.asarray(images)
    # Background pixels are gathered from low-occlusion scenes. Restrict samples
    # for memory and choose the upper quantile to suppress foreground materials.
    border=rgb[:,40:200:5,250::5,:].mean(axis=-1)
    left=rgb[:,40:200:5,:60:5,:].mean(axis=-1)
    desk_score=(border<140).mean((1,2))+(left<140).mean((1,2))
    order=np.argsort(desk_score,kind='stable')
    ix=order[np.linspace(0,max(0,len(order)//2-1),min(64,len(order))).astype(int)]
    bg=np.quantile(rgb[ix],.89,axis=0).astype(np.uint8)
    # Keep fixed table hardware at the outer edge from an observed low-occlusion
    # scene, where foreground texture seldom overlaps the fixed support.
    leftedge=rgb[ix,110:205:3,:18:3].mean((1,2,3))
    ref=rgb[ix[np.argmin(abs(leftedge-np.median(leftedge)))]]
    w=np.maximum(0,1-np.maximum(np.arange(bg.shape[1])-20,0)/22).astype(np.float32)
    bg=np.rint(w[None,:,None]*ref+(1-w[None,:,None])*bg).astype(np.uint8)
    base_ids=np.where((s[:,0]>26)&(s[:,3]>-.40)&(s[:,4]>.80))[0]
    top_ids=np.where((s[:,0]<-17)&(s[:,3]>-.40)&(s[:,4]>.80))[0]
    def choice(ids,direction):
        if not len(ids):ids=np.argsort(direction*s[:,0])[:min(30,len(s))]
        return ids[np.linspace(0,len(ids)-1,min(220,len(ids))).astype(int)]
    base_ids=choice(base_ids,-1);top_ids=choice(top_ids,1)
    def quad(i,face):
        h,u,v,tip=geometry(s[i]); delta=v*96 if face=='base' else tip
        return corners(h,95*u,delta)
    base=regular_texture(rgb,[quad(i,'base') for i in base_ids],base_ids,'base')
    panels=np.stack([extract(rgb[i],quad(i,'panel')) for i in base_ids])
    clear=panels[:,12:53,12:45]
    colors=np.median(clear,axis=(1,2))
    # The exposed portion of the display supplies its representative texture.
    # Leave the training gripper occlusion out of the reusable screen surface.
    center=np.median(colors,axis=0)
    dispersion=np.mean(np.abs(clear.astype(float)-colors[:,None,None]),axis=(1,2,3))
    index=np.argmin(np.linalg.norm(colors-center,axis=1)+.5*dispersion)
    swatch=panels[index,10:58,13:43]
    inner=cv2.resize(swatch,(122,74),interpolation=cv2.INTER_LINEAR)
    bezel=np.percentile(panels[index],9,axis=(0,1)).astype(np.uint8)
    panel=np.zeros((80,128,3),np.uint8)+bezel
    panel[3:77,3:125]=inner
    base=base[3:-2,4:-8].copy()
    back=regular_texture(rgb,[quad(i,'back') for i in top_ids],top_ids,'top')
    result=Decoder(bg,base,back[4:-4,2:-10].copy(),panel)
    return result
