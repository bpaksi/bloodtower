import cv2,numpy as np,sys,os
from PIL import Image
P,S=sys.argv[1:3];A=S+'/fx/a/'
def load(f): return np.array(Image.open(f).convert('RGB'))
def save(a,n,w,h,q): Image.fromarray(a.astype(np.uint8)).resize((w,h),Image.LANCZOS).save(A+n+'.webp',quality=q,method=6)
hero=load('apps/bloodtower/public/landing/hero.webp')
lake=load(P+'/bloodtower-pack-base/assets/painting.terrain-lake.webp')
tav=load(P+'/bloodtower-pack-dracula/assets/painting.n1-lantern-and-bell.webp')
MW,MH=960,540;k=MW/800
def poly(ps,s=k,w=MW,h=MH):
    m=np.zeros((h,w),np.uint8)
    for p in ps: cv2.fillPoly(m,[(np.array(p)*s).astype(np.int32)],255)
    return m
bl=lambda m,s: cv2.GaussianBlur(m,(0,0),s)
# hero: tower and crag in front of the valley
h=cv2.resize(hero,(MW,MH),interpolation=cv2.INTER_AREA)
T=[(566,8),(528,82),(530,205),(470,262),(400,340),(330,392),(262,438),(262,450),(800,450),(800,330),(755,302),(700,288),(655,268),(625,215),(606,95),(600,70)]
c=poly([T]);m=np.full((MH,MW),cv2.GC_BGD,np.uint8)
m[cv2.dilate(c,np.ones((37,37)))>0]=cv2.GC_PR_BGD;m[c>0]=cv2.GC_PR_FGD;m[cv2.erode(c,np.ones((25,25)))>0]=cv2.GC_FGD
cv2.grabCut(cv2.cvtColor(h,cv2.COLOR_RGB2BGR),m,None,np.zeros((1,65)),np.zeros((1,65)),5,cv2.GC_INIT_WITH_MASK)
occ=np.where((m==1)|(m==3),255,0).astype(np.uint8);occ=cv2.morphologyEx(occ,cv2.MORPH_CLOSE,np.ones((7,7)))
hm=np.dstack([bl(occ,1.0),np.zeros_like(occ),np.zeros_like(occ)]);save(hm,'hero-m',MW,MH,70)
save(hero,'hero',1360,765,54)
# tower close crop, upscaled with canvas grain; alpha-like glass mask saved apart
x0,y0,w,ht=1161,210,368,207
cr=np.array(Image.fromarray(hero[y0:y0+ht,x0:x0+w]).resize((1280,720),Image.LANCZOS)).astype(np.float32)
cr=bl(cr,1.1);cr=cr+.45*(cr-bl(cr,5));g=np.random.default_rng(1).standard_normal((720,1280,1)).astype(np.float32);cr+=bl(g,.9)[...,None]*9*(cr.mean(2,keepdims=True)/140+.35)
cr=np.clip(cr,0,255);save(cr,'close',1280,720,55)
yy,xx=np.mgrid[0:720,0:1280];X=x0+xx*w/1280;Y=y0+yy*ht/720
# a clean window drawn in place of the enlarged one
U=(X-1341.)/13.2;V=(359-Y+(X-1341)*.11)/79.
half=np.where(V<.62,1.,np.sqrt(np.clip(1-((V-.62)/.38)**1.7,0,1)));aa=lambda d,w:np.clip(d/w+.5,0,1)
rng=np.random.default_rng(5);wb=bl(rng.standard_normal((720,1280)).astype(np.float32),7);wb=wb/wb.std()*.02;wb2=np.roll(wb,200,1)
inn=aa(half*.93-np.abs(U+wb),.05)*aa(V-.012,.012)*(V<1.02)
bar=lambda d,w:np.clip(1.25-np.abs(d)/w,0,1)
b=bar(U+wb,.085)*(V<.7)
for y_ in(.2,.38,.56):b=np.maximum(b,bar(V+wb2*.35-y_,.0105)*.85*(V<.62))
arc=np.abs(U)-np.clip((V-.62)/.27,0,1)*.62;b=np.maximum(b,bar(arc+wb,.075)*(V>.62)*(V<.9))
glz=(inn*(1-b)).astype(np.float32)
br=bl(rng.standard_normal((720,1280)).astype(np.float32),5);br=br/br.std()
amb=np.dstack([238+br*7-26*np.abs(U)**2,186+br*8-44*np.abs(U)**2-20*V,86+br*6-34*np.abs(U)**2-14*V])*(.9+.14*(1-np.abs(V-.42)))[...,None]
lead=np.array([46,30,18],np.float32)*(1+.25*br[...,None])
cr=cr*(1-inn[...,None])+(lead*(1-glz[...,None])+amb*glz[...,None])*inn[...,None]
win=((X>1325)&(X<1357)&(Y>276)&(Y<361)).astype(np.float32)
s=bl(cr,1.5);gl=np.clip((s[...,0]-105)/70,0,1)*np.clip((s[...,0]-s[...,2]-35)/40,0,1)*win
gl=bl(glz,.7);Image.fromarray((np.dstack([gl,bl(inn.astype(np.float32),.8),gl*0])*255).astype(np.uint8)).save(A+'glass.webp',quality=70,method=6)
# lake
save(lake,'lake',1360,765,58)
shore=[(0,153),(800,153),(800,346),(700,358),(640,362),(560,356),(500,358),(420,358),(330,350),(240,345),(165,335),(112,303),(60,275),(0,272)]
obj=[[(150,236),(372,188),(374,218),(240,266),(150,258)],[(324,250),(330,264),(385,289),(440,277),(494,237),(493,213),(480,215),(440,232),(380,241)]]
for a,b,c_,d in((150,201,165,288),(216,186,227,232),(268,180,278,236),(278,190,291,276),(321,202,332,258),(363,189,374,240),(228,204,242,294),(137,249,151,287),(101,261,113,312),(87,239,99,287),(72,243,84,277)): obj.append([(a,b),(c_,b),(c_,d),(a,d)])
O=poly(obj);l=cv2.resize(lake,(MW,MH),interpolation=cv2.INTER_AREA);lum=l.mean(2)
loc=bl(l.astype(np.float32),14).mean(2);tr=((lum<loc-22)&(lum<92)).astype(np.uint8)*255;tr[:int(80*k),int(118*k):]=0;tr[int(195*k):]=0;tr[:, int(192*k):]=0;tr=cv2.dilate(tr,np.ones((2,2)))
wat=poly([shore]);wat=cv2.subtract(wat,cv2.dilate(O,np.ones((3,3))));wat=cv2.subtract(wat,tr)
land=poly([[(0,272),(60,275),(112,303),(165,335),(240,345),(330,350),(420,358),(500,358),(560,356),(640,362),(700,358),(800,346),(800,450),(0,450)]])
lm=np.dstack([bl(wat,1.6),np.maximum(bl(np.maximum(O,tr),.8),bl(land,3)),np.zeros_like(wat)]);save(lm,'lake-m',MW,MH,70)
# tavern
save(tav,'tav',1360,765,58)
t=cv2.resize(tav,(MW,MH),interpolation=cv2.INTER_AREA).astype(np.float32)
fz=poly([[(300,232),(388,232),(380,170),(362,120),(330,118),(300,160)]])
hot=np.clip((bl(t,1.2)[...,0]-105)/70,0,1)*255
woman=poly([[(400,90),(385,140),(376,170),(382,200),(380,300),(490,300),(480,150),(440,80)]])
f=np.minimum(bl(fz,5),255-bl(woman,1.5))
tm=np.dstack([f,bl(woman,1.5),hot]);save(tm,'tav-m',MW,MH,70)
# painted fire lifted for the campfire: black = clear, for screen blending
s4=3840/800;a,b,c_,d=[int(v*s4) for v in(296,112,384,248)]
fr=tav[b:d,a:c_].astype(np.float32);H,W=fr.shape[:2];print('fire',W,H)
Image.fromarray(fr.astype(np.uint8)).save(S+'/fx/fire-raw.jpg')
R=fr[...,0];v=np.clip((R-125)/85,0,1);yy,xx=np.mgrid[0:H,0:W];u=xx/W;vv=yy/H
edge=np.clip(u/.12,0,1)*np.clip((1-u)/.14,0,1)*np.clip(vv/.08,0,1)*np.clip((1-vv)/.12,0,1)
tear=np.clip((1-np.abs(u-.5)/(.10+.40*np.clip((vv-.1)/.6,0,1)))/.22,0,1);save(fr*(v*edge*tear)[...,None],'fire',330,510,72)
# sheet
sh=Image.new('RGB',(1500,1130))
def sm(a): return Image.fromarray(a.astype(np.uint8)).resize((500,281))
ov=lambda im,mk:(im*.45+np.dstack([mk,mk*0,mk*0])*.55)
sh.paste(sm(ov(h,bl(occ,1).astype(float))),(0,0));sh.paste(sm(ov(l,lm[...,0].astype(float))),(500,0));sh.paste(sm(ov(l,lm[...,1].astype(float))),(1000,0))
sh.paste(sm(ov(t,tm[...,0].astype(float))),(0,285));sh.paste(sm(ov(t,tm[...,2].astype(float))),(500,285));sh.paste(sm(cr),(1000,285))
sh.paste(sm(np.dstack([gl*255]*3)),(0,570));sh.paste(Image.open(S+'/fx/fire-raw.jpg').resize((330,510)),(500,570));sh.paste(Image.open(A+'fire.webp'),(850,570))
sh.save(S+'/fx/m.jpg',quality=88)
for f in sorted(os.listdir(A)): print(f,os.path.getsize(A+f))
