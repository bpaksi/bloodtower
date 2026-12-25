import cv2,numpy as np
from PIL import Image
T=__file__.rsplit('/',1)[0]
im=cv2.cvtColor(np.array(Image.open(T+'/painting.ch1-the-roads.png').convert('RGB')),cv2.COLOR_RGB2BGR);H,W=im.shape[:2]
def poly(ps,bl=0):
    m=np.zeros((H,W),np.uint8)
    for p in ps: cv2.fillPoly(m,[np.array(p,np.int32)],255)
    return m
# near trunks and stumps: sure core, then grabCut inside a loose zone for bark edges and branches
L=[(140,0),(205,0),(200,110),(192,240),(190,330),(210,400),(150,410),(85,380),(110,320),(122,200)]
R=[(1012,0),(1058,0),(1078,110),(1090,230),(1105,320),(1085,420),(1035,415),(1045,330),(1040,220),(1022,90)]
br=[[(195,55),(250,25),(330,0),(345,0),(250,38),(200,75)],[(185,178),(245,150),(285,98),(292,102),(250,165),(272,180),(190,192)],[(1015,75),(960,40),(860,10),(862,2),(965,28),(1015,55)],[(1070,75),(1110,30),(1112,40),(1080,95)],[(1095,170),(1125,145),(1130,152),(1100,190)],[(1105,235),(1165,210),(1165,216),(1108,250)]]
SL=[(108,500),(140,488),(182,500),(188,560),(215,600),(60,610),(100,560)];SR=[(1018,528),(1060,515),(1112,528),(1120,590),(1150,640),(985,640),(1012,590)]
core=poly([L,R]+br);zone=cv2.dilate(poly([L,R]),np.ones((61,61)))|cv2.dilate(poly(br),np.ones((25,25)))
m=np.full((H,W),cv2.GC_BGD,np.uint8);m[zone>0]=cv2.GC_PR_BGD;m[cv2.dilate(poly([L,R]),np.ones((13,13)))>0]=cv2.GC_PR_FGD;m[cv2.erode(poly([L,R]),np.ones((9,9)))>0]=cv2.GC_FGD;m[poly(br)>0]=cv2.GC_PR_FGD
cv2.grabCut(im,m,None,np.zeros((1,65)),np.zeros((1,65)),6,cv2.GC_INIT_WITH_MASK)
f=np.where((m==1)|(m==3),255,0).astype(np.uint8)
# keep only pieces joined to a trunk
n,lab=cv2.connectedComponents(f);keep=np.unique(lab[(poly([L,R])>0)&(f>0)]);f=np.where(np.isin(lab,keep[keep>0]),255,0).astype(np.uint8)
f=cv2.morphologyEx(f,cv2.MORPH_CLOSE,np.ones((5,5)))|cv2.erode(poly([L,R]),np.ones((5,5)))
st=poly([SL,SR]);front=np.maximum(cv2.GaussianBlur(f,(0,0),1.2),cv2.GaussianBlur(st,(0,0),9)).astype(np.float32)/255
yy=np.arange(H)[:,None]/H
foot=np.clip((.66-yy)/.06,0,1);tr=cv2.GaussianBlur(f,(0,0),1.2).astype(np.float32)/255*foot
# the roots come with the tree: a soft-edged piece of the ground it stands in
rt=poly([[(128,372),(205,368),(225,405),(285,440),(262,462),(150,470),(62,452),(70,420),(105,400)],[(1040,372),(1100,372),(1120,405),(1165,430),(1150,458),(1060,468),(955,456),(985,430),(1022,408)]])
rt=cv2.GaussianBlur(rt,(0,0),11).astype(np.float32)/255
front=np.maximum(np.maximum(tr,rt),cv2.GaussianBlur(st,(0,0),7).astype(np.float32)/255)
def fill(src,mask,r=9):
    s=cv2.inpaint(src,mask,r,cv2.INPAINT_TELEA)
    # put paint grain back
    g=src.astype(np.float32)-cv2.GaussianBlur(src,(0,0),5).astype(np.float32);g=np.roll(g,150,1);a=cv2.GaussianBlur(mask,(0,0),2)[...,None]/255.
    return np.clip(s+g*a*.5,0,255).astype(np.uint8)
hole=cv2.dilate(((front>.03)*255).astype(np.uint8),np.ones((9,9)))|cv2.dilate(poly(br),np.ones((13,13)))
base=fill(im,hole)
stump=cv2.GaussianBlur(cv2.dilate(st,np.ones((25,25))),(0,0),5).astype(np.float32)[...,None]/255
keep_=(np.clip((yy-.60)/.05,0,1)[...,None])*(1-stump);base=(base*(1-keep_)+im*keep_).astype(np.uint8)
# forest floor and logs, with a soft misty top edge
xs=np.arange(W)/W;top=.575-.13*np.clip(np.abs(xs-.5)*2-.35,0,1)**1.0
ground=np.clip((yy-top[None,:])/.06,0,1)
logs=cv2.GaussianBlur(poly([[(290,415),(318,395),(480,440),(870,385),(905,390),(870,560),(230,555)]]),(0,0),3)/255.
ground=np.maximum(ground,logs*(yy>.47)).astype(np.float32)
# back: hide the floor under a smooth fill so nothing doubles
gm=((ground>.35)*255).astype(np.uint8);back=base.copy();ref=cv2.GaussianBlur(base,(0,0),14)
row=ref[int(.55*H):int(.56*H)].mean(0)
a=ground[...,None];back=(base*(1-a)+(np.repeat(row[None],H,0)*(1-.5*np.clip((yy-.55)/.45,0,1))[...,None])*a).astype(np.uint8)
# mist that tiles sideways
rng=np.random.default_rng(4);ms=np.zeros((270,960),np.float32)
for s,w in((60,1),(30,.55),(14,.25)):
    n_=rng.standard_normal((270,960)).astype(np.float32);k=np.concatenate([n_]*3,1);k=cv2.GaussianBlur(k,(0,0),s,sigmaY=s*.35)[:,960:1920];ms+=w*k/k.std()
ms=np.clip((ms-.1)/2.4,0,1);y=np.linspace(0,1,270)[:,None];ms*=np.exp(-((y-.58)/.13)**2)
def rgba(b,a): return Image.fromarray(np.dstack([cv2.cvtColor(b,cv2.COLOR_BGR2RGB),(a*255).astype(np.uint8)]),'RGBA')
def out(i,n,q,w=1000): i.resize((w,w*9//16),Image.LANCZOS).save(f'{T}/stack/{n}.webp',quality=q,alpha_quality=88,method=6)
out(Image.fromarray(cv2.cvtColor(back,cv2.COLOR_BGR2RGB)),'road-back',50);out(rgba(base,ground),'road-ground',52);out(rgba(im,front),'road-front',55)
mi=np.zeros((270,960,3),np.uint8);mi[:]=(150,160,165);out(rgba(mi,ms*.6),'road-mist',30,640)
