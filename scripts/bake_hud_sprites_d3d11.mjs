// Offline only. Use the installed Three build and the game's unmodified rig data.
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { getUnitRig3D } from '../src/view/engine3d/unitCatalog3d.js';

const models = {};
for (const key of ['ass','inf','mor','tnk','apc','ew','fpv']) {
  models[key] = getUnitRig3D(key).nodes.map(({name,parent,pivot,baseRot,vertices}) =>
    ({name,parent,pivot,baseRot,vertices:Array.from(vertices)}));
}
const modules = {
  '/three.js':'build/three.module.js', '/three.core.js':'build/three.core.js',
  '/round.js':'examples/jsm/geometries/RoundedBoxGeometry.js',
  '/room.js':'examples/jsm/environments/RoomEnvironment.js'
};
const server = http.createServer(({url},res)=>{
  if (url === '/') return res.end('<!doctype html><style>body{margin:0;background:#202830;display:grid;grid-template-columns:repeat(7,160px);color:#bfccd5;font:12px monospace;text-align:center}figure{margin:0;height:188px}img{display:block}</style><script type="importmap">{"imports":{"three":"/three.js"}}</script>');
  if (!Object.hasOwn(modules,url)) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type','text/javascript');
  fs.createReadStream('node_modules/three/'+modules[url]).pipe(res);
});
let browser;
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({args:['--use-angle=d3d11','--enable-webgl']});
  const page=await browser.newPage({viewport:{width:1120,height:752}});
  await page.goto('http://127.0.0.1:'+server.address().port);
  const sprites=await page.evaluate(studio,models);
  assert.equal(Object.keys(sprites).length,28);
  let bytes=0;
  fs.mkdirSync('assets/hud',{recursive:true});
  for(const [key,url] of Object.entries(sprites)){
    assert.match(url,/^data:image\/webp;base64,/);
    const data=Buffer.from(url.split(',')[1],'base64');
    bytes+=data.length;
    fs.writeFileSync('assets/hud/'+key+'.webp',data);
  }
  console.log('28 WebPs:',bytes,'bytes');
  assert.ok(bytes<=350000);
  fs.mkdirSync('.research/refs',{recursive:true});
  await page.screenshot({path:'.research/refs/hud_v1_baked_sprites_sheet.png'});
} finally {
  await browser?.close();
  server.close();
}

async function studio(models){
  const T=await import('/three.js');
  const {RoundedBoxGeometry}=await import('/round.js');
  const {RoomEnvironment}=await import('/room.js');
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
  const gl=renderer.getContext();
  if(!/Direct3D11/.test(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL))) throw Error('ANGLE D3D11 required');
  renderer.setSize(512,512);
  renderer.toneMapping=T.ACESFilmicToneMapping;
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.01,100);
  camera.position.z=20;
  scene.environment=new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(),.05).texture;
  scene.environmentIntensity=.48;
  for(const [color,intensity,x,y,z] of [[0xc8e1ff,4,-2,4,-2],[0xe9f1ff,1.65,-3,4,4],[0xffcf93,2.6,5,1,1]]){
    const light=new T.DirectionalLight(color,intensity);
    light.position.set(x,y,z);
    scene.add(light);
  }
  // A repeatable woven/peened surface, sampled in material space.
  const texels=new Uint8Array(128*128*4);
  let seed=1789;
  for(let i=0;i<128*128;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const k=142+(seed>>>26)+(((i>>7)^i)&1)*42;
    texels.set([k,k,k,255],4*i);
  }
  const grain=new T.DataTexture(texels,128,128);
  grain.wrapS=grain.wrapT=T.RepeatWrapping;
  grain.needsUpdate=true;
  function material(color,metalness=.12,roughness=.66,bumpScale=.004){
    return new T.MeshStandardMaterial({color,metalness,roughness,map:grain,bumpMap:grain,bumpScale,side:T.DoubleSide});
  }
  const steel=material(0x535e66,.81,.32), edge=material(0x9ba5a6,.8,.27),
    dark=material(0x252a2c,.52,.52), rubber=material(0x191e1f), wood=material(0x944522,.12,.43),
    olive=material(0x59613b), pale=material(0x92916b), cloth=material(0x666442,.03,.94,.019),
    brass=material(0xd39846,.73,.3), copper=material(0xb65d33,.66,.38), glass=material(0x234862,.63,.12),
    black=material(0x090d10), paint=material(0xd3cba0);
  let group;
  const pi=Math.PI;
  function part(geo,mat,x,y,z,rz=0){
    const mesh=new T.Mesh(geo,mat);
    mesh.position.set(x,y,z);mesh.rotation.z=rz;group.add(mesh);return mesh;
  }
  const box=(x,y,z,w,h,d,m,r=0,b=.018)=>part(new RoundedBoxGeometry(w,h,d,2,b),m,x,y,z,r);
  const ball=(x,y,z,w,h,d,m)=>{const o=part(new T.SphereGeometry(1,32,20),m,x,y,z);o.scale.set(w,h,d);return o};
  const tube=(x,y,z,r,h,m,top=r,angle=0)=>part(new T.CylinderGeometry(top,r,h,40),m,x,y,z,angle);
  const barrel=(x,y,z,r,w,m)=>tube(x,y,z,r,w,m,r,-pi/2);
  const ring=(x,y,z,r,t,m)=>part(new T.TorusGeometry(r,t,10,40),m,x,y,z);
  function plate(points,d,m,z=0){
    const s=new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)));
    return part(new T.ExtrudeGeometry(s,{depth:d,bevelSize:.012,bevelThickness:.01,bevelSegments:3}),m,0,0,z-d/2);
  }
  function rifle(pk){
    plate([[-2,.09],[-1,.06],[-.84,-.09],[-1.85,-.33],[-2,-.39]],.16,pk?wood:dark);
    box(-2,-.15,0,.075,.54,.21,rubber);
    if(pk) plate([[-1.87,-.02],[-1.35,-.03],[-1.85,-.2]],.02,black,.105);
    box(-.41,0,0,1.24,.29,.24,steel);
    barrel(-.46,.125,0,.126,1.1,dark);
    for(let j=0;j<6;j++) barrel(-.86+j*.115,.122,0,.134,.027,steel);
    box(-.82,-.34,0,.18,.47,.16,pk?wood:rubber,-.35,.04);
    ring(-.57,-.204,0,.13,.021,steel);
    box(-.6,-.19,0,.03,.13,.05,dark,.3);
    box(-.49,.04,.14,.63,.046,.04,edge,.083);
    for(const x of [-.88,-.73,-.25,.06]) ball(x,-.07,.13,.025,.025,.014,edge);
    if(pk){
      box(-.03,-.44,0,.68,.6,.43,olive,0,.05);
      for(let j=0;j<4;j++) box(-.28+j*.16,-.45,.22,.05,.41,.04,olive);
      box(-.03,-.2,0,.71,.09,.47,pale);
      for(let j=0;j<7;j++)box(-.29+j*.076,-.08,.205,.055,.22,.07,brass);
      for(const s of [-1,1])box(1.15,-.29,s*.14,.05,.94,.06,steel,-.64);
      box(.32,.32,0,.41,.08,.12,wood);
      box(.14,.21,0,.05,.23,.057,steel);
    } else {
      plate([[-.39,-.14],[-.07,-.14],[.03,-.58],[.24,-.93],[-.07,-1.07],[-.3,-.66]],.17,dark);
      for(let j=0;j<4;j++){
        box(-.33+j*.067,-.42,.097,.031,.47,.03,steel,.21);
        box(-.18+j*.069,-.82,.097,.031,.37,.03,steel,.53);
      }
    }
    barrel(1.12,0,0,.057,1.94,steel);
    barrel(.69,.131,0,.052,.97,dark);
    box(.57,0,0,.75,.26,.216,pk?steel:rubber,0,.06);
    for(let j=0;j<9;j++)box(.26+j*.074,-.025,0,.034,.235,.235,steel);
    box(1.16,.081,0,.077,.21,.1,steel,.54);
    box(1.69,.121,0,.078,.31,.074,dark,.23);
    box(.13,.195,0,.205,.083,.14,dark);
    barrel(1.98,0,0,.1,.31,dark);
    for(const x of [1.86,2,2.09])barrel(x,0,0,.106,.037,edge);
  }
  function projectile(kind){
    const mortar=kind==='mortar82', missile=kind==='hq_missile';
    const profile=mortar?[[.12,-.76],[.32,-.39],[.38,.12],[.34,.41],[.13,.91]]:
      missile?[[.18,-1.68],[.21,-1.45],[.21,1.15],[.15,1.46],[.01,1.93]]:
      [[.19,-.9],[.29,-.74],[.3,.49],[.27,.8],[.13,1.34]];
    part(new T.LatheGeometry(profile.map(p=>new T.Vector2(...p)),56),missile?steel:olive,0,0,0);
    if(missile){
      for(const s of [-1,1]){
        plate([[0,.41],[s*1.35,-.31],[s*1.29,-.52],[0,-.29]],.052,olive);
        plate([[0,-.94],[s*.56,-1.57],[s*.55,-1.71],[0,-1.56]],.055,steel);
      }
      for(const y of [-1.4,-.83,.92,1.15])tube(0,y,0,.217,.022,edge);
      box(0,-.91,.19,.22,.62,.15,dark,0,.06);
    }else{
      tube(0,mortar?1.01:1.45,0,.136,.24,edge,.047);
      tube(0,-1.12,0,.1,.78,steel);
      for(let j=0;j<6;j++){
        const a=j*pi/3;
        box(.16*Math.cos(a),-1.32,.16*Math.sin(a),.25,.39,.035,olive).rotation.y=-a;
        tube(0,mortar?.02+j*.052:-.71+j*.04,0,mortar?.383:.304,.021,mortar?dark:copper);
      }
      if(kind==='hq_arta152'){
        tube(0,-1.27,0,.338,1.2,brass,.308);
        tube(0,-1.87,0,.365,.07,brass);
      }
      tube(0,.47,0,mortar?.32:.305,.048,paint);
    }
  }
  function item(key){
    switch(key){
      case 'ak74m':case 'pkm':return rifle(key==='pkm');
      case 'f1':
        ball(0,0,0,.46,.67,.46,dark);
        for(let i=0;i<7;i++)for(let j=0;j<12;j++){
          const a=j*pi/6,y=(i-3)*.17,r=.45*Math.sqrt(1-y*y/.46);
          box(r*Math.sin(a),y,r*Math.cos(a),r*.49,.158,.116,olive,0,.029).rotation.y=a;
        }
        tube(0,.72,0,.14,.24,edge);
        box(.16,.85,0,.52,.086,.155,steel);
        box(.487,.42,0,.076,.88,.144,edge,.23);
        ring(-.255,.73,.11,.204,.022,edge);
        break;
      case 'rpg7':
        barrel(-.42,0,0,.112,3.22,steel);
        tube(-1.98,0,0,.246,.36,dark,.117,-pi/2);
        barrel(-1.14,0,0,.137,1.16,wood);
        for(const x of [-1.64,-.93,-.63,.18,.67])barrel(x,0,0,.15,.064,dark);
        for(const x of [-.46,.31])box(x,-.29,0,.153,.45,.16,wood,-.2);
        box(.02,.23,0,.22,.34,.21,steel);
        barrel(0,.39,0,.117,.54,dark);
        barrel(-.27,.39,0,.16,.13,rubber);
        tube(1.3,0,0,.108,.59,olive,.278,-pi/2);
        tube(1.99,0,0,.278,.8,olive,.041,-pi/2);
        barrel(1.6,0,0,.284,.041,pale);
        barrel(2.4,0,0,.048,.082,edge);
        break;
      case 'ifak':
        box(0,0,0,1.42,1.64,.69,cloth,0,.22);
        for(let i=0;i<3;i++)box(0,.42-i*.43,.346,1.37,.23,.12,olive);
        for(const s of [-1,1]){
          box(.47*s,0,.425,.161,1.49,.07,cloth);
          for(let j=0;j<27;j++)box(.68*s,.677-j*.052,.236,.052,.024,.06,dark);
          ring(.59*s,.67,.36,.084,.024,steel);
        }
        box(0,.03,.433,.711,.69,.07,pale);
        for(const a of [0,pi/2])box(0,.03,.48,.17,.547,.035,material(0x86352a),a);
        break;
      case 'sandbags':
        for(let i=0;i<5;i++){
          const x=[-.89,0,.89,-.46,.46][i],y=i<3?-.23:.23;
          const sack=box(x,y,0,.955,.54,.788,i%2?cloth:pale,.09*Math.sin(i*6.7),.21);
          const p=sack.geometry.attributes.position;
          for(let j=0;j<p.count;j++)p.setY(j,p.getY(j)+.017*Math.sin(p.getX(j)*39+p.getZ(j)*6));
          sack.geometry.computeVertexNormals();
          box(x,y,.391,.68,.02,.023,olive);
          ball(x+.43,y+.14,.18,.12,.096,.12,cloth);
          barrel(x+.392,y+.14,.18,.097,.039,dark);
        }
        break;
      case 'auto30':
        for(const x of [-.51,0,.51]){
          tube(x,-.37,0,.222,1.34,brass,.181);
          tube(x,.34,0,.18,.17,brass,.132);
          tube(x,.58,0,.136,.33,olive);
          tube(x,.92,0,.137,.36,steel,.031);
          tube(x,-1.04,0,.232,.054,brass);
          for(const y of [-.72,.1])tube(x,y,0,.241,.152,steel);
          box(x,-.33,-.21,.52,.94,.112,dark);
        }
        break;
      case 'tucha_era':
        box(0,-.63,0,1.98,.66,1.04,olive,0,.052);
        for(const x of [-.64,0,.64]){
          box(x,-.63,.53,.596,.58,.09,olive);
          tube(x,.24,0,.271,1.16,olive);
          for(const y of [-.2,.59,.86])tube(x,y,0,.29,.09,dark);
          tube(x,.92,0,.265,.067,rubber);
          for(const s of [-1,1])ball(x+.213*s,-.47,.59,.043,.043,.023,edge);
        }
        break;
      case 'uav_optics':
        ball(0,0,0,.74,.74,.74,olive);
        box(0,.84,0,1.65,.246,.71,steel);
        for(const s of [-1,1])box(.81*s,.34,0,.188,1.11,.61,olive);
        for(const [x,y,r] of [[-.184,.062,.371],[.362,.176,.163],[.34,-.218,.179]]){
          tube(x,y,.595,r,.43,dark,r,0).rotation.x=pi/2;
          ring(x,y,.81,r,.018,edge);
          ball(x,y,.79,r*.84,r*.84,.092,glass);
          ball(x-.34*r,y+.37*r,.871,r*.12,r*.074,.012,paint);
        }
        break;
      case 'ew_antenna':
        box(0,-.17,0,1.52,1.59,.62,olive,0,.12);
        for(let i=0;i<10;i++)box(0,-.76+i*.121,.31,1.35,.064,.127,steel);
        for(const x of [-.56,-.19,.19,.56]){
          tube(x,.73,0,.116,.32,dark);tube(x,1.23,0,.048,.83,olive,.025);
          for(let i=0;i<4;i++)barrel(x,.96+i*.183,0,.028,.302,edge);
        }
        break;
      case 'hq_supply':
        for(let i=0;i<5;i++)box(0,-.48+i*.24,0,2.36,.232,1.16,olive);
        for(const x of [-.93,.93]){
          box(x,0,0,.192,1.38,1.29,cloth);
          box(x,.24,.67,.18,.336,.064,steel);
          barrel(x,.36,.72,.056,.259,edge);
          for(const y of [-.45,.49])ball(x,y,.66,.04,.04,.02,dark);
        }
        // Stencilled transport arrows and lot marks.
        for(const x of [-.59,-.41]){
          box(x,0,.59,.033,.231,.012,paint);
          plate([[x-.064,.069],[x,.16],[x+.064,.069]],.014,paint,.59);
        }
        for(let j=0;j<11;j++)box(-.21+j*.075,0,.59,j%3?.052:.023,.13,.015,pale);
        break;
      default:projectile(key);
    }
  }
  function portrait(type,index){
    const infantry=type==='ass'||type==='inf';
    const nodes={};
    for(const n of models[type]){
      if(infantry && !n.name.endsWith('_torso'))continue;
      if(type==='fpv' && !n.name.startsWith('drone'))continue;
      if(type==='mor' && /revetment|stakes|shells/.test(n.name))continue;
      const v=new T.InterleavedBuffer(new Float32Array(n.vertices),11), geo=new T.BufferGeometry();
      for(const [name,k] of [['position',0],['normal',3],['color',6]])geo.setAttribute(name,new T.InterleavedBufferAttribute(v,3,k));
      const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,color:0xabab9f,roughness:.56,metalness:.23,side:T.DoubleSide}));
      nodes[n.name]=mesh;
      if(!infantry)mesh.position.fromArray(n.pivot);
      mesh.rotation.set(...n.baseRot);
      (nodes[n.parent]||group).add(mesh);
      if(infantry)break;
    }
    if(infantry){
      const gear=index===2?pale:olive;
      // Face shield, gathered balaclava, ear cups, NVG mount and harness.
      ball(.048,.215,0,.05,.061,.045,rubber);
      ball(.081,.199,0,.031,.036,.042,cloth);
      for(let i=0;i<4;i++)box(.103,.184+i*.007,0,.014,.004,.055,olive,.12);
      for(let i=0;i<15;i++){
        const a=i*2*pi/15;
        box(.047+.064*Math.cos(a),.269,.064*Math.sin(a),.012,.015,.014,cloth).rotation.y=-a;
      }
      ball(.047,.267,0,.066,.048,.064,gear);
      tube(.048,.265,0,.067,.017,cloth);
      box(.095,.239,0,.03,.038,.093,dark,0,.014);
      box(.048,.241,0,.095,.017,.115,rubber);
      tube(.045,.289,0,.059,.015,gear,.05);
      box(.051,.308,0,.062,.009,.032,cloth);
      for(const s of [-1,1]){
        box(.109,.24,s*.022,.012,.024,.04,index===3?brass:glass,0,.006).rotation.y=s*.29;
        box(.067,.207,s*.044,.012,.066,.008,olive,.47);
        box(.038,.269,s*.061,.056,.013,.009,dark);
        for(let j=0;j<3;j++)ball(.019+j*.018,.269,s*.066,.003,.003,.003,edge);
        ball(.047,.237,.059*s,.02,.029,.012,dark);
        ball(.008,.126,.074*s,.049,.073,.047,cloth);
        box(.079,.133,.046*s,.044,.08,.04,olive);
        box(.095,.149,.046*s,.026,.018,.042,pale);
      }
      box(.113,.282,0,.012,.028,.032,steel);
      for(let i=0;i<3;i++)box(.121,.273+i*.009,0,.005,.004,.029,dark);
      box(.082,.212,.056,.086,.004,.006,dark,-.29);
      ball(.123,.199,.055,.012,.007,.007,rubber);
      for(let i=0;i<3;i++)box(.014,.107+i*.014,.118,.068,.008,.008,olive);
      if(type==='inf'){
        for(let j=0;j<11;j++)box(.098,.123+.004*Math.sin(j*.5),j*.011-.05,.034,.009,.008,brass);
      }
      if(index!==2)tube(-.034,.214,-.05,.002,.212,dark);
      box(.004,.136,.122,.05,.033,.003,index===2?olive:pale);
    }
    if(type==='tnk'){
      for(let j=0;j<6;j++)for(const s of [-1,1]){
        const x=-.72+j*.288;
        for(const [r,z,m] of [[.155,.565,rubber],[.119,.589,olive],[.048,.603,steel]]){
          tube(x,.161,z*s,r,.057,m).rotation.x=pi/2;
        }
      }
      for(let i=0;i<7;i++)box(-.37+i*.12,.474,.421,.111,.159,.075,olive,.12);
      tube(-.147,.655,0,.159,.056,olive);
      barrel(-.112,.749,0,.025,.53,steel);
    }
    if(type==='fpv'){
      const parent=group;
      group=nodes.drone_body;
      box(.048,0,0,.12,.069,.1,steel);
      barrel(.114,0,0,.038,.046,rubber);
      ball(.138,0,0,.012,.028,.028,glass);
      for(const s of [-1,1]) box(-.03,.014,.033*s,.06,.055,.012,olive);
      group=parent;
    }
    if(type==='ew'){
      box(0,.22,0,1.71,.43,.85,olive);
      box(.557,.57,0,.52,.37,.81,olive);
      box(.817,.606,0,.024,.182,.685,glass);
      box(.83,.605,0,.028,.187,.032,olive);
      box(.555,.61,.41,.33,.166,.019,glass);
      for(let i=0;i<7;i++)box(.866,.24,i*.054-.162,.043,.134,.03,dark);
      for(const s of [-1,1]){
        ball(.857,.261,.33*s,.026,.054,.053,paint);
        box(-.28,.537,.3*s,.82,.228,.216,olive);
        for(let i=0;i<8;i++)box(-.63+i*.098,.537,.415*s,.033,.19,.021,steel);
      }
      for(const x of [-.56,-.19,.54])for(const s of [-1,1]){
        tube(x,.116,.43*s,.179,.129,rubber).rotation.x=pi/2;
        tube(x,.116,.502*s,.098,.019,steel).rotation.x=pi/2;
      }
    }
    group.rotation.set(infantry?.14:type==='fpv'?.59:.35,index===2?-.76:-1.04,index===3?-.095:.03,'ZXY');
  }
  const out={}, canvas=document.createElement('canvas');
  canvas.width=canvas.height=160;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingQuality='high';
  async function bake(name,model,index){
    group=new T.Group();
    scene.add(group);
    if(model)portrait(model,index);
    else {
      item(name);
      const long=['ak74m','pkm','rpg7'].includes(name);
      group.rotation.set(.29,-.28,long?.74:-.74,'ZXY');
    }
    function fit(){
      const bounds=new T.Box3().setFromObject(group,true);
      const size=bounds.getSize(new T.Vector3());
      group.position.sub(bounds.getCenter(new T.Vector3()));
      camera.zoom=2*(model?.96:.82)/Math.max(size.x,size.y);
      camera.updateProjectionMatrix();
    }
    fit();
    if(model==='ass'||model==='inf'){
      group.position.set(0,0,0);
      const center=new T.Vector3(.048,.216,0).applyEuler(group.rotation);
      group.position.copy(center.negate());
      camera.zoom=8.7;
      camera.updateProjectionMatrix();
    }
    renderer.render(scene,camera);
    ctx.clearRect(0,0,160,160);
    ctx.drawImage(renderer.domElement,0,0,160,160);
    const fig=document.createElement('figure'),img=new Image();
    const id=(model?'portrait_':'item_')+name;
    out[id]=img.src=canvas.toDataURL('image/webp',.94);
    fig.append(img,name);document.body.append(fig);
    await img.decode();
    scene.remove(group);
    group.traverse(o=>o.geometry?.dispose());
  }
  for(const name of 'ak74m pkm f1 rpg7 ifak sandbags shell125 auto30 tucha_era mortar82 uav_optics ew_antenna hq_arta152 hq_missile hq_supply'.split(' '))await bake(name);
  for(const [type,n] of Object.entries({ass:3,inf:2,tnk:2,apc:1,mor:2,fpv:2,ew:1}))
    for(let i=1;i<=n;i++)await bake(type+i,type,i);
  renderer.dispose();
  return out;
}
