"""Camera-relative action sets for a registered Studio avatar. Executed once on transfer."""
import bpy, math, random, numpy as np
from mathutils import Vector, Matrix, Euler
from math import pi,sin,cos,radians,tau
S=bpy.context.scene
D=bpy.data
random=random.Random(32)
U=random.uniform
base=S.camera.matrix_world.copy()
palette=config.get("palette")
clock=config["effect"]=="clock"
def color(index,default):
    if not palette: return default
    return tuple((v/255)**2.2 for v in bytes.fromhex(palette[index][1:]))
# Use the captured depth as the reference scale for small and large avatars.
scale=stage["plateInfo"]["depth"]/6
ox,oy=2*S.camera.data.shift_x,2*S.camera.data.shift_y
collection=bpy.data.collections.new("Clock" if clock else "Rift")
S.collection.children.link(collection)
f=math.tan(S.camera.data.angle_y/2)
def space(x,y,z):
    return base @ Vector(((x+ox)*f*z*scale,(y+oy)*f*z*scale,-z*scale))
def mesh(name,verts,faces,mat):
    geo=D.meshes.new(name)
    geo.from_pydata(verts,[],faces)
    geo.update()
    o=D.objects.new(name,geo)
    collection.objects.link(o)
    o.data.materials.append(mat)
    return o
def material(name,c,metal=.15,rough=.28,emit=0):
    mat=D.materials.new(name)
    mat.use_nodes=True
    bs=mat.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value=(*c,1)
    bs.inputs['Roughness'].default_value=rough
    bs.inputs['Metallic'].default_value=metal
    if emit:
        bs.inputs['Emission Color'].default_value=(*c,1)
        bs.inputs['Emission Strength'].default_value=emit
    return mat
def pure(name,c,k):
    m=D.materials.new(name)
    m.use_nodes=True
    n=m.node_tree.nodes.new('ShaderNodeEmission')
    n.inputs[0].default_value=(*c,1)
    n.inputs[1].default_value=k
    m.node_tree.links.new(n.outputs[0],m.node_tree.nodes.get('Material Output').inputs[0])
    return m
S.view_settings.view_transform='AgX'
S.view_settings.look='AgX - Medium High Contrast'
S.view_settings.exposure=.3
S.world.node_tree.nodes.get('Background').inputs[0].default_value=(.035,.044,.103,1)
for o in S.objects:
    if o.type=='LIGHT':o.hide_render=True
def light(x,y,z,power,color,size):
    d=D.lights.new('Reflection','AREA')
    d.energy=power*scale**2
    d.size=size*scale
    d.color=color
    o=D.objects.new(d.name,d)
    collection.objects.link(o)
    o.location=space(x,y,z)
    o.rotation_euler=(space(.0,.0,8)-o.location).to_track_quat('-Z','Y').to_euler()
light(-1.4,1,5,1600,color(0,(.06,.42,1)),6)
light(1,.2,5,2400,color(1,(1,.24,.05)),6)
light(.15,1,2,900,(1,.91,.8),5)
light(0,0,11,2900,(.35,.68,1),4)
gfx_rim(color(0,(.035,.5,1)),color(1,(1,.25,.055)),1.31,.0045)
m=D.materials.get('Studio appearance')
for n in m.node_tree.nodes:
    if n.type=='EMISSION':n.inputs[1].default_value=1.62
gold=material('Brass',(.88,.42,.082),.82,.22)
chrome=material('Steel',(.38,.6,.82),.87,.24)
ivory=material('Porcelain',(.85,.86,.89),.14,.29)
dark=material('Obsidian',(.008,.011,.022),.38,.2)
hot=pure('Solar',color(1,(1,.26,.025)),5)
cool=pure('Lunar',color(0,(.014,.5,1)),3)
white=pure('Plasma',(.74,.92,1),7)
pale=pure('Light gold',color(1,(1,.58,.14)),5)
def edge(o,w):
    if w:
        b=o.modifiers.new('Polish','BEVEL')
        b.width=w
        b.segments=3
        b.harden_normals=True
        o.modifiers.new('Facet normals','WEIGHTED_NORMAL')
    return o
def box(name,loc,dims,orient,m,e=.008):
    x,y,z=[i*.5 for i in dims]
    v=[(i*x,j*y,k*z) for i in [-1,1] for j in [-1,1] for k in [-1,1]]
    ob=mesh(name,v,[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],m)
    ob.matrix_world=Matrix.Translation(loc)@orient.to_4x4()
    return edge(ob,e)
# Painted light field on a distant sky plane

w,h=1600,900
y,x=np.mgrid[-1:1:900j,-1.778:1.778:1600j]
r=np.hypot(x*.87,y)
ang=np.arctan2(y,x)
split=.5+.5*np.tanh(5*(x-.26*y))
glint=np.exp(-((r-.81)/.24)**2)
rays=np.zeros_like(x)
for i in range(24):
    rays+=np.sin(ang*random.randint(8,170)+r*U(-6,6)+U(0,6))*U(.003,.028)
fade=np.exp(-r**2*1.24)
field=fade*((.40+split*.6)+glint*(.33+split*.67)+rays*1.4)
a=np.zeros((h,w,4),dtype='float32')
a[:,:,3]=1
for i,(lo,hi) in enumerate(zip(color(0,(.004,.177,.87)),color(1,(1.36,.17,.016)))):
    a[:,:,i]=(.006,.009,.036)[i]+(lo+(hi-lo)*split)*field+fade**3*.035
m=pure('Twilight',(1,1,1),1)
t=m.node_tree.nodes.new('ShaderNodeTexImage')
t.image=D.images.new('Sky',width=w,height=h,float_buffer=True)
t.image.pixels.foreach_set(a.ravel())
t.image.update()
t.image.pack()
m.node_tree.links.new(t.outputs[0],next(n for n in m.node_tree.nodes if n.type=='EMISSION').inputs[0])
bpy.ops.mesh.primitive_plane_add(size=2)
o=bpy.context.object
o.name='Twilight'
B=base.to_3x3()
o.matrix_world=Matrix.Translation(space(0,0,36))@B.to_4x4()@Matrix.Diagonal((36*f*1.79*scale,36*f*1.01*scale,1,1))
o.data.materials.append(m)
o.visible_diffuse=False
# A broken, tilted timepiece
M=B@Euler((.13,-.34,.21)).to_matrix()
center=space(.02,0,10.5)
unit=10.5*f*scale
def radial(t):return Vector((cos(t),sin(t),0))
def turn(t):return Matrix.Rotation(t,3,'Z')
def arc(t,end,r,thick,height,depth,mat):
    n=max(2,round((end-t)*26))
    v=[];faces=[]
    for i in range(n+1):
        for dr,dz in [(0,0),(thick,0),(thick,height),(0,height)]:
            v.append(center+M@((r+dr)*unit*radial(t+(end-t)*i/n)+Vector((0,0,(depth+dz)*unit))))
        if i:
            for j in range(4):
                k=4*(i-1)+j;b=4*(i-1)+(j+1)%4
                faces.append((k,b,b+4,k+4))
    faces.extend([(3,2,1,0),tuple(range(4*n,4*n+4))])
    edge(mesh('Broken dial',v,faces,mat),.006)
for i in range(12):
    t=i*pi/6
    fx=cool if cos(t)<0 else hot
    start=t-.246;end=t+.246
    off=U(-.025,.028)
    rad=1.18+off
    arc(start,end,rad,.075,.062,off,chrome if cos(t)<0 else gold)
    arc(start,end,rad+.02,.007,.005,off+.064,fx)
    arc(start,end,rad-.028,.011,.007,off,fx)
    arc(start,end,rad-.17,.006,.008,off,fx)
    if not clock: continue
    for j in range(-2,3):
        phi=t+j*pi/30
        pos=center+M@(radial(phi)*(1.123+off)+Vector((0,0,off)))*unit
        box('Hour',pos,(.59 if j==0 else .24,.116 if j==0 else .044,.08),M@turn(phi),white if not j else fx)
    if i in [0,1,5,6,7,11]:
        phi=t
        c=D.curves.new('Roman','FONT')
        c.body=['III','II','I','XII','XI','X','IX','VIII','VII','VI','V','IV'][i]
        c.align_x='CENTER';c.align_y='CENTER';c.size=1.03*scale;c.extrude=.025;c.bevel_depth=.006
        o=D.objects.new('Dial',c);collection.objects.link(o)
        c.materials.append(cool if cos(phi)<0 else pale)
        o.matrix_world=Matrix.Translation(center+M@(radial(phi)*.825*unit))@(M@turn(phi-pi/2)).to_4x4()
for i in range(55):
    side=random.choice([-1,1]);x=side*U(1.12,2.24);y=U(-1.24,1.24)
    z=U(3.4,13);width=U(.044,.28)*(abs(x)-.46)*z*f*scale
    Q=B@Euler((U(-1.4,1.4),U(-1.4,1.4),U(-2,2))).to_matrix()
    loc=space(x,y,z)
    if 0 < y < .32 and 1 < x < 1.35:continue
    box('Tile',loc,(width,width,width*.19),Q,chrome if side<0 else gold,width*.04)
    box('Enamel',loc,(width*.958,width*.958,width*.248),Q,dark if i%3 else ivory,width*.03)
for i in range(305):
    t=U(0,tau);rad=U(.59,2.1)
    x,y=cos(t)*rad,sin(t)*rad
    if abs(y)>.999 or abs(x)>1.8:continue
    z=U(7.8,15) if rad<1.1 else U(3.7,14)
    size=U(.001,.010)**1.13*z*f*scale
    l=U(2,17) if i%4==0 else U(1,2.4)
    box('Stardust',space(x,y,z),(size*l,size,size),B@turn(t+U(-.08,.08)),(cool if x<0 else pale) if i%5 else white,0)

# Thin trails cross the dial in depth, tapering at both ends.
for side in (-1,1):
    c=hot if side>0 else cool
    for j in range(3):
        verts=[];faces=[]
        for i in range(85):
            t=i/84
            x=side*(.28+1.91*t)
            y=side*(-.64+.64*t+.39*t*t-.11*sin(6*t)+j*.059*t)
            z=10.1-7*t
            r=(.0025 if j else .011)*sin(t*pi)**.67
            for k in [-1,1]:verts.append(space(x,y+k*r,z))
            if i:faces.append((2*i-2,2*i-1,2*i+1,2*i))
        mesh('Light trail',verts,faces,c if j else (pale if side>0 else white))
for x,y,s in [(-1.19,.44,.068),(-.71,-.32,.032),(.61,.66,.038),(1.23,-.36,.092),(.89,-.53,.034),(-1.46,-.55,.05)]:
    for k in range(2):
        v=[space(x+cos(j*pi/2+.15)*s*(1 if k else .09),y+sin(j*pi/2+.15)*s*(.09 if k else 1),4.6) for j in range(4)]
        mesh('Glint',v,[(0,1,2,3)],white if x<0 else pale)
