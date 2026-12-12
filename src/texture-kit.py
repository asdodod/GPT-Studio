"""Original procedural texture helpers. Runs in Blender's bundled Python/NumPy."""
import os, json, math, re, struct, zlib, hashlib
import numpy as np


class TextureKit:
    def __init__(self, folder, size=512, seed=1):
        self.folder, self.size, self.seed = folder, size, seed
        self.files = []

    @staticmethod
    def tex_coords(size):
        if not isinstance(size, int) or not 16 <= size <= 1024:
            raise ValueError('Coordinate size must be an integer from 16 to 1024')
        axis = (np.arange(size, dtype=np.float32) + .5) * (2 / size) - 1
        return np.meshgrid(axis, axis)

    @staticmethod
    def tex_edge(field, soft=.008):
        if not math.isfinite(soft) or soft <= 0:
            raise ValueError('soft must be positive')
        t = np.clip(np.asarray(field) / soft * .5 + .5, 0, 1)
        return t * t * (3 - 2 * t)

    @staticmethod
    def tex_curve(points, samples=64):
        p = np.asarray(points, dtype=np.float64)
        if p.ndim != 2 or p.shape[1] != 2 or not 2 <= len(p) <= 32 or not np.isfinite(p).all():
            raise ValueError('Use 2-32 finite XY control points')
        if not isinstance(samples, int) or not 8 <= samples <= 512:
            raise ValueError('Use 8-512 curve samples; 64-128 usually suffice')
        padded = np.vstack([p[0], p, p[-1]])
        u = np.linspace(0, len(p)-1, samples)
        j = np.minimum(u.astype(int), len(p)-2)
        t = (u-j)[:, None]
        a, b, c, d = (padded[j+k] for k in range(4))
        return .5 * ((2*b) + (-a+c)*t + (2*a-5*b+4*c-d)*t*t + (-a+3*b-3*c+d)*t*t*t)

    @staticmethod
    def tex_stroke(x, y, points, width):
        p = np.asarray(points)
        if p.ndim != 2 or p.shape[1] != 2 or not 2 <= len(p) <= 512 or not np.isfinite(p).all():
            raise ValueError('Invalid sampled curve')
        result = np.full_like(x, -10., dtype=np.float64)
        distances = np.linalg.norm(np.diff(p, axis=0), axis=1)
        lengths = np.r_[0., np.cumsum(distances)]
        total = max(lengths[-1], 1e-9)
        for i, (a, b) in enumerate(zip(p[:-1], p[1:])):
            delta = b-a
            t = np.clip(((x-a[0])*delta[0]+(y-a[1])*delta[1]) / max(float(delta@delta), 1e-12), 0, 1)
            u = (lengths[i]+t*distances[i])/total
            w = width(u) if callable(width) else float(width)
            result = np.maximum(result, w-np.hypot(x-a[0]-t*delta[0], y-a[1]-t*delta[1]))
        return result

    @staticmethod
    def blur(field, sigma=2):
        if not math.isfinite(sigma) or not 0 <= sigma <= 64:
            raise ValueError('Blur sigma must be 0-64 pixels')
        a = np.asarray(field)
        fy, fx = np.fft.fftfreq(a.shape[0])[:, None], np.fft.fftfreq(a.shape[1])[None, :]
        return np.maximum(np.fft.ifft2(np.fft.fft2(a)*np.exp(-2*np.pi**2*sigma*sigma*(fx*fx+fy*fy))).real, 0)

    def halo(self, core, strength=.12, radius=3):
        if not math.isfinite(strength) or not 0 <= strength <= .5:
            raise ValueError('Halo strength must be 0-.5; keep the silhouette readable')
        return np.clip(core + self.blur(core, radius)*strength, 0, 1)

    @staticmethod
    def color(value):
        if not isinstance(value, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', value):
            raise ValueError('Use #RRGGBB')
        return np.array([int(value[i:i+2], 16)/255 for i in (1, 3, 5)])

    @staticmethod
    def resize(field, size):
        TextureKit.tex_coords(size)
        a=np.asarray(field,dtype=np.float64)
        if a.ndim not in (2,3) or a.shape[0]!=a.shape[1] or not np.isfinite(a).all():
            raise ValueError('Resize expects a finite square scalar/RGB/RGBA field')
        n=a.shape[0]
        if size==n:return a.copy()
        if n%size==0:
            block=n//size
            return a.reshape((size,block,size,block)+a.shape[2:]).mean(axis=(1,3))
        axis=np.clip((np.arange(size)+.5)*n/size-.5,0,n-1)
        lo=axis.astype(int);hi=np.minimum(lo+1,n-1);w=axis-lo
        if a.ndim==2:
            horizontal=a[:,lo]*(1-w)[None,:]+a[:,hi]*w[None,:]
            return horizontal[lo,:]*(1-w)[:,None]+horizontal[hi,:]*w[:,None]
        horizontal=a[:,lo,:]*(1-w)[None,:,None]+a[:,hi,:]*w[None,:,None]
        return horizontal[lo,:,:]*(1-w)[:,None,None]+horizontal[hi,:,:]*w[:,None,None]

    def draw_texture(self, name, field, size=None, role='mask'):
        size = size or self.size
        self.tex_coords(size)
        if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]{0,63}', name):
            raise ValueError('Texture name must be an ASCII filename stem')
        if role not in ('mask','color','normal','roughness','metalness','height','flipbook'):
            raise ValueError('Unknown map role')
        if len(self.files) >= 12 or any(f['name'] == name+'.png' for f in self.files):
            raise ValueError('Use up to 12 uniquely named maps')
        a = np.asarray(field(size) if callable(field) else field, dtype=np.float64)
        if not np.isfinite(a).all():
            raise ValueError('Texture contains NaN/Infinity. Clamp sine before fractional powers.')
        if a.ndim in (2,3) and a.shape[0]==a.shape[1] and a.shape[0]!=size:
            a=self.resize(a,size)
        if a.shape == (size, size):
            if role in ('mask','flipbook'):
                rgba = np.ones((size, size, 4)); rgba[:, :, 3] = np.clip(a, 0, 1)
            else:
                rgba = np.ones((size, size, 4)); rgba[:, :, :3] = np.clip(a[:, :, None], 0, 1)
        elif a.shape in ((size, size, 3), (size, size, 4)):
            rgba = np.ones((size, size, 4)); rgba[:, :, :a.shape[2]] = np.clip(a, 0, 1)
        else:
            raise ValueError('Expected size x size scalar, RGB or RGBA field')
        pixels = np.rint(rgba*255).astype(np.uint8)
        if not self.files:
            self.preview_pixels = pixels
        file = os.path.join(self.folder, name+'.png')
        self.png(file, pixels)
        alpha = pixels[:, :, 3]
        item = dict(name=name+'.png', role=role, width=size, height=size,
                    sha256=hashlib.sha256(open(file,'rb').read()).hexdigest(),
                    alphaCoverage=float(np.mean(alpha > 8)), opaqueCoverage=float(np.mean(alpha > 240)),
                    edgeAlphaMax=int(max(alpha[0].max(), alpha[-1].max(), alpha[:,0].max(), alpha[:,-1].max())))
        self.files.append(item)
        return file

    @staticmethod
    def png(file, pixels):
        h, w = pixels.shape[:2]
        def chunk(kind, data):
            return struct.pack('!I', len(data))+kind+data+struct.pack('!I', zlib.crc32(kind+data)&0xffffffff)
        # Write raw display values. No scene exposure, view transform or premultiplied alpha.
        raw = b''.join(b'\0'+row.tobytes() for row in pixels)
        data = b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR', struct.pack('!2I5B',w,h,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(raw,6))+chunk(b'IEND',b'')
        with open(file,'wb') as f: f.write(data)

    def noise(self, size, scale=12, seed=None):
        rng = np.random.default_rng(self.seed if seed is None else seed)
        a = self.blur(rng.random((size,size)), size/max(scale,1))
        return (a-a.min()) / max(float(a.max()-a.min()), 1e-9)

    def material(self, name, kind='brushed_metal', color='#647783', size=None, detail=.5):
        size = size or self.size
        x, y = self.tex_coords(size)
        n = self.noise(size, 16); fine = self.noise(size, 130, self.seed+1)
        angle = (x+1)*np.pi
        if kind == 'brushed_metal':
            rng=np.random.default_rng(self.seed); line=self.blur(rng.normal(size=(size,size)),.65)
            line=np.mean(line,axis=1)[:,None];line=(line-line.min())/max(float(line.max()-line.min()),1e-9)
            height=.45+.18*(line-.5)+.04*(fine-.5); rough=.31+.2*(line-.5);metal=1.
        elif kind in ('stone','concrete'):
            height=.4+.24*(n-.5)+.09*(fine-.5);rough=.78+.16*(fine-.5);metal=0.
            if kind=='stone':height+=.07*np.sin(angle*4+np.sin(y*np.pi)*2)
        elif kind == 'wood':
            grain=(np.sin(angle*12+np.sin(y*np.pi)*2+(n-.5)*3)*.5+.5)**5
            height=.45+.12*grain+.03*(fine-.5);rough=.58+.13*grain;metal=0.
        elif kind == 'leather':
            height=.45+.12*(fine-.5)+.035*(n-.5);rough=.68+.15*(fine-.5);metal=0.
        else: raise ValueError('Unknown material kind')
        height=.5+(height-.5)*detail
        base=self.color(color)[None,None,:]*(.85+(height-.4)[:,:,None]*.7)
        # Periodic derivatives produce a tangent-space OpenGL normal map (Y+).
        dx=(np.roll(height,-1,axis=1)-np.roll(height,1,axis=1))*size*.08
        dy=(np.roll(height,-1,axis=0)-np.roll(height,1,axis=0))*size*.08
        normal=np.stack([-dx,-dy,np.ones_like(dx)],axis=2);normal/=np.linalg.norm(normal,axis=2)[:,:,None]
        self.draw_texture(name+'_Color',base,size,'color')
        self.draw_texture(name+'_Roughness',np.broadcast_to(rough,(size,size)),size,'roughness')
        self.draw_texture(name+'_Metalness',np.full((size,size),metal),size,'metalness')
        self.draw_texture(name+'_Normal',normal*.5+.5,size,'normal')
        return self.files[-4:]

    def preset(self, kind, name, size=None, color='#647783', detail=.5, glow=.08):
        size=size or self.size
        if kind in ('brushed_metal','stone','concrete','wood','leather'):
            return self.material(name,kind,color,size,detail)
        x,y=self.tex_coords(size); r=np.hypot(x,y)
        if kind == 'flame':
            # Base at bottom, rising to a broken, tapered tip. No baked white pillar.
            u=np.clip((.8-y)/1.65,0,1)
            center=.14*np.sin(u*6)-.12*u+.06*np.sin(u*13)
            width=.25*np.maximum(np.sin(np.pi*u),0)**.65*(1-u)**.5
            warp=(self.noise(size,26)-.5)*.06*np.sin(np.pi*u)
            a=self.tex_edge(width-np.abs(x-center)+warp,.025)*(y<.8)*(y>-.85)
            # Negative channels and two separated side tongues keep the contour moving.
            cut=np.exp(-((x-center-.025)/.04)**2)*np.maximum(np.sin(np.pi*u),0)*.6
            a=np.maximum(a-cut,0)
            for points,w in [([[-.3,.6],[-.42,.15],[-.19,-.2],[-.35,-.65]],.055),([[.3,.6],[.38,.2],[.22,-.15],[.38,-.5]],.04)]:
                curve=self.tex_curve(points)
                tongue=self.tex_edge(self.tex_stroke(x,y,curve,lambda v:w*np.maximum(np.sin(np.pi*v),0)**.7),.018)
                a=np.maximum(a,tongue*.8)
        elif kind == 'crescent':
            t=np.mod(np.arctan2(y,x)+.65,2*np.pi);u=np.clip(t/4.9,0,1)
            width=.035*np.maximum(np.sin(np.pi*u),0)**1.2*(1-u*.55)
            a=self.tex_edge(width-np.abs(r-(.62+.025*np.sin(t*2))),.006)*(t<4.9)
            v=np.mod(t+.9,2*np.pi);v_u=np.clip(v/3.4,0,1)
            a=np.maximum(a,.45*self.tex_edge(.011*np.maximum(np.sin(np.pi*v_u),0)-np.abs(r-.47),.005)*(v<3.4))
        elif kind == 'wisp':
            a=np.zeros_like(x)
            for points,width in [([[-.15,.8],[-.3,.35],[.2,-.15],[.1,-.8]],.045),([[.2,.65],[.36,.1],[.2,-.4]],.018)]:
                curve=self.tex_curve(points)
                a=np.maximum(a,self.tex_edge(self.tex_stroke(x,y,curve,lambda u:width*np.maximum(np.sin(np.pi*u),0)**.8),.006))
        elif kind == 'star':
            a=np.clip(np.exp(-r*r*200)+.6*(np.exp(-abs(x)*95-abs(y)*9)+np.exp(-abs(y)*95-abs(x)*9)),0,1)
        elif kind == 'ring':
            a=self.tex_edge(.012-np.abs(r-.65),.006)
        elif kind == 'smoke':
            a=np.maximum(1-r/.8,0)**2*(.25+.5*self.noise(size,18))
        else: raise ValueError('Unknown VFX preset')
        a=self.halo(a,glow,3)*np.clip((.94-np.maximum(abs(x),abs(y)))*20,0,1)
        return self.draw_texture(name,a,size,'mask')

    def draw_flipbook(self, name, frame, grid=4, loop=False, fps=24, padding=4):
        """frame(size,t) -> scalar alpha or RGB/RGBA; row-major playback, t=0..1."""
        if grid not in (2,4,8) or not isinstance(padding,int) or not 2 <= padding <= 16:
            raise ValueError('Use grid 2/4/8 and padding 2-16')
        if not isinstance(loop,bool) or not math.isfinite(fps) or not 1 <= fps <= 30:
            raise ValueError('Use boolean loop and fps 1-30')
        cell=1024//grid; inner=cell-2*padding
        sheet=np.ones((1024,1024,4)); sheet[:,:,3]=0
        frames=[]; hashes=[]
        for i in range(grid*grid):
            t=i/(grid*grid) if loop else i/(grid*grid-1)
            a=np.asarray(frame(cell,t),dtype=np.float64)
            if not np.isfinite(a).all(): raise ValueError('Flipbook contains NaN/Infinity')
            rgba=np.ones((cell,cell,4))
            if a.shape==(cell,cell):rgba[:,:,3]=np.clip(a,0,1)
            elif a.shape in ((cell,cell,3),(cell,cell,4)):rgba[:,:,:a.shape[2]]=np.clip(a,0,1)
            else:raise ValueError('frame(size,t) must return size x size alpha/RGB/RGBA')
            edge=float(max(rgba[0,:,3].max(),rgba[-1,:,3].max(),rgba[:,0,3].max(),rgba[:,-1,3].max()))
            tile=self.resize(rgba,inner)
            row,col=divmod(i,grid)
            sheet[row*cell+padding:(row+1)*cell-padding,col*cell+padding:(col+1)*cell-padding]=tile
            digest=hashlib.sha256(np.rint(tile*255).astype(np.uint8).tobytes()).hexdigest()
            frames.append(dict(index=i,time=t,alphaCoverage=float(np.mean(tile[:,:,3]>.03)),sourceEdgeAlpha=edge,repeated=digest in hashes))
            hashes.append(digest)
        file=self.draw_texture(name,sheet,1024,'flipbook')
        notes=[]
        if any(f['sourceEdgeAlpha']>.03 for f in frames):notes.append('Some source frames touch their border: inspect cropping even though packed gutters are transparent.')
        if any(f['repeated'] for f in frames):notes.append('Repeated frames: inspect intentional holds, blank tail or missing animation.')
        if frames[0]['alphaCoverage']==0:notes.append('First frame is empty: devices without flipbook playback may show nothing.')
        settings=dict(FlipbookLayout='Grid%dx%d'%(grid,grid),FlipbookMode='Loop' if loop else 'OneShot',FlipbookFramerate=fps,FlipbookStartRandom=loop)
        info=dict(grid=grid,padding=padding,loop=loop,fps=fps,frames=frames,notes=notes,settings=settings)
        if not loop:info['suggestedLifetime']=grid*grid/fps
        self.files[-1]['flipbook']=info
        with open(os.path.join(self.folder,name+'.flipbook.json'),'w',encoding='utf8') as f:json.dump(info,f,indent=2)
        return file

    @staticmethod
    def read_png(file):
        """Read non-interlaced 8-bit RGB/RGBA PNG, including Blender filter types."""
        data=open(file,'rb').read()
        if data[:8]!=b'\x89PNG\r\n\x1a\n':raise ValueError('Expected PNG')
        offset=8;compressed=b'';header=None
        while offset<len(data):
            length=struct.unpack('!I',data[offset:offset+4])[0];kind=data[offset+4:offset+8];block=data[offset+8:offset+8+length];offset+=12+length
            if kind==b'IHDR':header=struct.unpack('!2I5B',block)
            elif kind==b'IDAT':compressed+=block
            elif kind==b'IEND':break
        width,height,depth,kind,compression,filtering,interlace=header
        if depth!=8 or kind not in (2,6) or interlace or width>2048 or height>2048:raise ValueError('Use non-interlaced 8-bit RGB/RGBA PNG up to 2048')
        channels=4 if kind==6 else 3;stride=width*channels
        raw=zlib.decompress(compressed);rows=[];previous=np.zeros(stride,dtype=np.uint8)
        for y in range(height):
            method=raw[y*(stride+1)];row=np.frombuffer(raw[y*(stride+1)+1:(y+1)*(stride+1)],dtype=np.uint8).copy()
            for x in range(stride):
                a=int(row[x-channels]) if x>=channels else 0;b=int(previous[x]);c=int(previous[x-channels]) if x>=channels else 0
                if method==1:prediction=a
                elif method==2:prediction=b
                elif method==3:prediction=(a+b)//2
                elif method==4:
                    p=a+b-c;pa,pb,pc=abs(p-a),abs(p-b),abs(p-c);prediction=a if pa<=pb and pa<=pc else b if pb<=pc else c
                elif method==0:prediction=0
                else:raise ValueError('Unknown PNG filter')
                row[x]=(int(row[x])+prediction)&255
            rows.append(row.reshape(width,channels));previous=row
        rgb=np.stack(rows).astype(np.float64)/255
        if channels==4:return rgb
        rgba=np.ones((height,width,4));rgba[:,:,:3]=rgb;return rgba

    def render_flipbook(self,name,grid=4,loop=False,fps=24,padding=4,start=None,end=None):
        """Render the authored Blender scene through its camera, then pack RGBA."""
        import bpy
        scene=bpy.context.scene
        if not scene.camera:raise ValueError('render_flipbook needs scene.camera')
        render=scene.render;settings=render.image_settings
        saved=(render.resolution_x,render.resolution_y,render.resolution_percentage,render.filepath,render.film_transparent,settings.file_format,settings.color_mode,settings.color_depth,scene.frame_current)
        first=scene.frame_start if start is None else start;last=scene.frame_end if end is None else end
        if not isinstance(first,int) or not isinstance(last,int) or last<first:raise ValueError('Use ascending integer start/end frames')
        temp=os.path.join(self.folder,'_rendered_frames');os.makedirs(temp,exist_ok=True)
        try:
            render.resolution_x=render.resolution_y=1024//grid;render.resolution_percentage=100
            render.film_transparent=True;settings.file_format='PNG';settings.color_mode='RGBA';settings.color_depth='8'
            counter=[0]
            def frame(size,t):
                scene.frame_set(round(first+(last-first)*t))
                render.filepath=os.path.join(temp,'%03d.png'%counter[0]);counter[0]+=1
                bpy.ops.render.render(write_still=True)
                return self.read_png(render.filepath)
            return self.draw_flipbook(name,frame,grid,loop,fps,padding)
        finally:
            render.resolution_x,render.resolution_y,render.resolution_percentage,render.filepath,render.film_transparent,settings.file_format,settings.color_mode,settings.color_depth,frame=saved
            scene.frame_set(frame)

    def finish(self):
        if not self.files: raise ValueError('Call gpt_texture.draw_texture or .material to create maps')
        pixels=self.preview_pixels.astype(np.float64)/255
        yy,xx=np.indices(pixels.shape[:2])
        checker=np.where(((xx//16+yy//16)%2)==0,.14,.21)[:,:,None]
        alpha=pixels[:,:,3:4]
        preview=np.ones_like(pixels)
        preview[:,:,:3]=pixels[:,:,:3]*alpha+checker*(1-alpha)
        self.png(os.path.join(self.folder,'preview.png'),np.rint(preview*255).astype(np.uint8))
        manifest=dict(version=1,kind='texture',seed=self.seed,files=self.files,
                      normalConvention='OpenGL tangent-space Y+',status='local_only')
        with open(os.path.join(self.folder,'textures.json'),'w',encoding='utf8') as f:json.dump(manifest,f,indent=2)
