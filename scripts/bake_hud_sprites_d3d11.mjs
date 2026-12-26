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
    const outPath='assets/hud/'+key+'.webp';
    const data=Buffer.from(url.split(',')[1],'base64');
    // Keep the 15 approved item_*.webp files untouched on disk if already present.
    if (key.startsWith('item_') && fs.existsSync(outPath)) {
      bytes+=fs.statSync(outPath).size;
      continue;
    }
    bytes+=data.length;
    fs.writeFileSync(outPath,data);
  }
  console.log('28 WebPs:',bytes,'bytes');
  assert.ok(bytes<=358400, `Total WebP size ${bytes} exceeds 350 KB`);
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
  function buildInfantryBust(type,index){
    // High-detail smooth-shaded 3/4 studio bust (6B47 helmet, balaclava, 6B45 armor, AK-74M / PKM).
    const coverMat=index===2?material(0x6d6c4d,.04,.90,.016):material(0x4a5338,.04,.88,.016);
    const shellMat=material(0x3a422c,.10,.76,.006);
    const balaMat=material(0x252a25,.03,.92,.018);
    const balaFold=material(0x1d221e,.03,.95,.020);
    const vestMat=material(0x4c5339,.05,.86,.016);
    const pouchMat=material(0x414831,.06,.84,.014);
    const strapMat=material(0x2d3325,.08,.82,.010);
    const sleeveMat=material(0x3e4531,.04,.90,.018);
    const gloveMat=material(0x212424,.10,.72,.010);
    const frameMat=material(0x1a1e22,.22,.50,.004);
    const visorMat=index===3?material(0xb87828,.72,.10,.001):material(0x225272,.80,.08,.001);
    const hsMat=material(0x1d2124,.30,.46,.004);

    // Build upper head/helmet assembly in a sub-group tucked naturally into the 6B45 collar.
    const headRoot=new T.Group();
    headRoot.position.set(.008,-.046,0);
    group.add(headRoot);
    const bustRoot=group;
    group=headRoot;

    // --- 1. Sculpted head, jaw, neck & dark tactical balaclava (zero beige skin) ---
    const neckPts=[[0,.255],[.090,.26],[.088,.30],[.092,.34],[.099,.38],[.102,.425],[.092,.475],[.064,.512],[0,.520]];
    const headMesh=part(new T.LatheGeometry(neckPts.map(p=>new T.Vector2(...p)),44),balaMat,.01,0,0);
    headMesh.scale.set(1.08,1,.94);
    // Anatomical nose-bridge, brow, cheekbones & jaw contour under taut balaclava
    ball(.098,.422,0,.030,.028,.026,balaMat);
    ball(.090,.396,0,.038,.028,.042,balaMat);
    ball(.070,.362,0,.052,.038,.058,balaMat);
    for(const s of [-1,1]) ball(.072,.408,s*.052,.042,.030,.036,balaMat);
    // Subtle cloth folds across mouth/nose & gathered neck gaiter
    for(let i=0;i<3;i++){
      const fold=part(new T.TorusGeometry(.088+i*.004,.005,10,36),balaFold,.018,.350+i*.019,0);
      fold.rotation.x=pi/2; fold.scale.set(1.07,.93,1);
    }
    for(let i=0;i<2;i++){
      const neckFold=part(new T.TorusGeometry(.090,.007,10,36),balaFold,.008,.295+i*.022,0);
      neckFold.rotation.x=pi/2; neckFold.scale.set(1.05,.95,1);
    }

    // --- 2. 6B47 Helmet dome, cover straps, NVG shroud & ARC side rails ---
    const helmPts=[
      [.120,.420],[.126,.434],[.128,.464],[.123,.500],[.108,.537],
      [.082,.566],[.046,.582],[0,.588]
    ];
    const helmDome=part(new T.LatheGeometry(helmPts.map(p=>new T.Vector2(...p)),48),coverMat,.006,0,0);
    helmDome.scale.set(1.10,1,.96);
    // Rubberized rim trim along helmet brim
    const brim=part(new T.TorusGeometry(.119,.0075,12,48),shellMat,.006,.427,0);
    brim.rotation.x=pi/2; brim.scale.set(1.10,.96,1);
    // Rear nape extension drop
    const nape=box(-.098,.427,0,.054,.074,.150,coverMat,.18,.022);
    nape.rotation.z=.22;
    // Helmet cover retention straps & top Velcro patch
    const topBand=part(new T.TorusGeometry(.120,.006,8,36,pi*.86),strapMat,.006,.467,0);
    topBand.rotation.set(0,0,.07); topBand.scale.set(1.10,1.02,1);
    const sideBand=part(new T.TorusGeometry(.114,.0055,8,36,pi*.84),strapMat,.006,.467,0);
    sideBand.rotation.set(0,pi/2,.08); sideBand.scale.set(.96,1.03,1);
    box(.005,.584,0,.076,.012,.050,strapMat,0,.004);
    if(index===2){
      // Scrim net / band accent on ass2 & inf2
      for(let i=0;i<14;i++){
        const a=i*2*pi/14;
        box(.006+.127*Math.cos(a),.470,.114*Math.sin(a),.016,.024,.018,strapMat).rotation.y=-a;
      }
    }
    if(index===3){
      // IR strobe / counterweight pack on ass3
      box(.015,.594,0,.048,.018,.034,dark,0,.005);
      ball(.015,.604,0,.009,.006,.009,edge);
    }
    // Front metallic NVG shroud mount with 3 bolts
    const shroud=box(.130,.498,0,.024,.054,.058,steel,-.22,.005);
    shroud.rotation.z=-.24;
    box(.140,.496,0,.012,.034,.034,dark,-.24,.003);
    for(const [dy,dz] of [[.018,-.018],[.018,.018],[-.018,0]]) ball(.142,.498+dy,dz,.0045,.0045,.0045,edge);
    // Side ARC accessory rails + counterweight pouch
    for(const s of [-1,1]){
      box(.016,.470,s*.116,.114,.024,.016,frameMat,.08,.004);
      for(let j=0;j<4;j++) box(-.022+j*.024,.470,s*.124,.012,.014,.006,steel,.08,.002);
      // Y-chinstrap descending from rails
      box(.038,.384,s*.088,.014,.095,.010,strapMat,.32,.002);
      box(-.008,.390,s*.090,.014,.085,.010,strapMat,-.24,.002);
    }
    box(-.116,.464,0,.034,.048,.078,pouchMat,.12,.010);

    // --- 3. Lowered Tactical Ballistic Goggles with Crisp Reflective Visor ---
    box(.116,.438,0,.040,.058,.144,frameMat,-.04,.015);
    box(.132,.438,0,.020,.042,.018,frameMat,0,.005);
    for(const s of [-1,1]){
      const lens=box(.131,.439,s*.038,.020,.046,.060,visorMat,0,.009);
      lens.rotation.y=s*.28;
      const rim=box(.128,.464,s*.038,.018,.006,.058,edge,0,.002);
      rim.rotation.y=s*.28;
    }
    // Elastic goggle strap hugging helmet
    const gStrap=part(new T.TorusGeometry(.122,.009,10,44),strapMat,.004,.446,0);
    gStrap.rotation.x=pi/2; gStrap.scale.set(1.10,.97,1);

    // --- 4. Active Tactical Headset (Ear Cups + Boom Mic) ---
    for(const s of [-1,1]){
      const cup=ball(-.002,.410,s*.106,.035,.046,.024,hsMat);
      cup.rotation.y=s*.12;
      const pad=part(new T.TorusGeometry(.033,.009,10,24),rubber,-.002,.410,s*.095);
      pad.scale.set(.82,1.08,1);
      tube(-.002,.446,s*.110,.0035,.046,steel);
    }
    // Curved boom mic from right ear cup (+Z) to mouth
    box(.062,.386,.084,.120,.007,.007,dark,-.22,.002).rotation.y=-.34;
    ball(.115,.374,.044,.016,.010,.010,rubber);

    group=bustRoot;

    // --- 5. 6B45 Body Armor, Standing Collar, Pauldrons & Chest Rig ---
    // Core armored torso & beveled front SAPI plate
    box(-.005,.12,0,.235,.32,.33,vestMat,0,.046);
    box(.096,.135,0,.064,.255,.248,vestMat,-.05,.024);
    // 6B45 armored standing neck collar (3-piece wrap around throat/neck)
    const collar=part(new T.CylinderGeometry(.114,.134,.076,36,1,false,-pi*.78,pi*1.56),vestMat,.002,.298,0);
    collar.rotation.y=pi/2;
    box(.078,.274,0,.048,.054,.128,pouchMat,.18,.012);
    // Padded shoulder straps & quick-release buckles
    for(const s of [-1,1]){
      box(.008,.288,s*.114,.145,.044,.062,vestMat,-.08,.016);
      box(.076,.264,s*.114,.024,.032,.038,frameMat,.22,.004);
      // Curved shoulder pauldrons + upper sleeves
      const sh=ball(-.006,.195,s*.186,.086,.098,.070,vestMat);
      sh.rotation.x=s*.18;
      for(let r=0;r<2;r++) box(-.006,.175+r*.034,s*.246,.096,.014,.012,strapMat,0,.003);
      const arm=tube(.010,.065,s*.206,.068,.19,sleeveMat,.074,.14);
      arm.rotation.x=s*-.16;
    }
    // Horizontal MOLLE PALS webbing across upper chest
    for(let r=0;r<3;r++) box(.130,.192+r*.026,0,.010,.014,.212,strapMat,0,.002);
    // Chest pouches (3 AK mag pouches for ass, heavy ammo pouch for inf)
    if(type==='inf'){
      for(const z of [-.078,.01,.095]){
        box(.142,.082,z,.054,.118,.070,pouchMat,0,.012);
        box(.168,.116,z,.016,.042,.066,vestMat,0,.006);
      }
    } else {
      for(const z of [-.074,0,.074]){
        box(.140,.084,z,.048,.114,.060,pouchMat,0,.010);
        box(.162,.118,z,.016,.038,.056,vestMat,0,.005);
        box(.172,.098,z,.008,.018,.014,strapMat,0,.002);
      }
    }
    // Radio PTT unit on right shoulder strap + coiled cord + rear whip antenna
    box(.112,.226,.092,.028,.044,.032,frameMat,-.18,.006);
    ball(.126,.226,.092,.009,.011,.009,material(0x7c2d24,.2,.5));
    tube(-.098,.385,-.108,.004,.34,dark,.0025,-.10);
    // Admin patch on upper chest
    box(.134,.214,-.012,.010,.036,.064,index===2?pouchMat:strapMat,0,.002);

    // --- 6. Detailed Held Weapon (AK-74M for ass1..3, PKM with belt for inf1..2) ---
    const parentGroup=group;
    const wep=new T.Group();
    group=wep;
    rifle(type==='inf');
    if(type==='ass' && index===2){
      // Compact collimator optic on ass2
      box(-.32,.215,0,.24,.15,.14,dark,0,.02);
      ball(-.19,.22,0,.015,.045,.045,glass);
    }
    group=parentGroup;
    wep.scale.setScalar(type==='inf'?.155:.162);
    wep.position.set(.198,.094,.018);
    wep.rotation.set(.08,type==='inf'?-1.16:-1.24,index===2?.18:.12,'YXZ');
    group.add(wep);

    // Forearms & gloved hands gripping the weapon cleanly
    const rFore=tube(.125,.058,.155,.048,.16,sleeveMat,.054,.82);
    rFore.rotation.y=-.55;
    ball(.190,.066,.106,.034,.030,.032,gloveMat);
    const lFore=tube(.142,.054,-.138,.046,.16,sleeveMat,.052,.92);
    lFore.rotation.y=.52;
    ball(.216,.086,-.056,.034,.030,.032,gloveMat);
  }

  function buildEwVehicle(){
    // High-detail 3/4 armored EW vehicle (sloped hood, grille, caged lights, split armored glass, wheel arches, roof EW mast).
    const hullMat=material(0x4b543a,.18,.64,.008);
    const trimMat=material(0x3a412d,.22,.60,.006);
    const tireMat=material(0x1a1d1f,.08,.82,.014);
    const windMat=material(0x163144,.82,.10,.001);
    const cageMat=material(0x23272b,.62,.40,.004);
    const radomeMat=material(0x5d6452,.14,.58,.006);

    // Lower armored chassis frame & skid plate
    box(-.04,.24,0,1.76,.22,.82,trimMat,0,.024);
    box(.90,.21,0,.12,.14,.88,cageMat,0,.018);
    for(const s of [-1,1]){
      ring(.97,.21,s*.24,.032,.010,steel).rotation.y=pi/2;
      box(.95,.32,s*.33,.03,.12,.14,cageMat,0,.006);
    }
    // Sloped armored hood & front engine compartment (+X = front)
    plate([[.38,.32],[.90,.32],[.88,.54],[.42,.62]],.80,hullMat,0);
    // Recessed radiator grille with 6 dark horizontal armored louvers
    box(.895,.425,0,.038,.165,.42,dark,0,.006);
    for(let i=0;i<6;i++) box(.916,.362+i*.025,0,.022,.012,.38,steel,0,.003);
    // Headlights in protective cages
    for(const s of [-1,1]){
      ball(.898,.425,s*.31,.018,.044,.044,paint);
      ring(.910,.425,s*.31,.048,.008,cageMat).rotation.y=pi/2;
      for(let j=-1;j<=1;j++) box(.918,.425+j*.024,s*.31,.008,.006,.096,cageMat,0,.002);
    }
    // Hood louvers & top intake
    for(let i=0;i<5;i++) box(.52+i*.065,.585-i*.012,0,.032,.014,.46,trimMat,-.16,.004);

    // Armored cabin with sloped split two-piece ballistic windshield & visor
    plate([[-.06,.34],[.46,.34],[.46,.60],[.34,.84],[-.06,.84]],.82,hullMat,0);
    // Split ballistic windshield glass + center mullion + armored brow visor
    const wsL=box(.415,.712,.188,.024,.178,.315,windMat,.42,.005);
    const wsR=box(.415,.712,-.188,.024,.178,.315,windMat,.42,.005);
    box(.422,.712,0,.034,.192,.046,hullMat,.42,.005);
    box(.388,.828,0,.135,.026,.83,trimMat,-.12,.006);
    // Windshield wipers
    for(const s of [-1,1]) box(.442,.682,s*.16,.008,.11,.008,dark,.42,.002);
    // Side armored cab windows, door seams, handles & rugged side mirrors
    for(const s of [-1,1]){
      box(.18,.695,s*.415,.30,.155,.022,windMat,0,.005);
      box(.18,.695,s*.420,.32,.016,.016,trimMat,0,.003);
      box(.04,.50,s*.418,.08,.022,.024,cageMat,0,.005);
      // Side mirror on tubular bracket
      box(.36,.68,s*.495,.036,.125,.058,cageMat,0,.008);
      box(.36,.74,s*.455,.014,.014,.085,cageMat,0,.003);
      box(.36,.62,s*.455,.014,.014,.085,cageMat,0,.003);
    }

    // Rear armored EW equipment bay with chamfered upper edge, louvers & hatches
    plate([[-.90,.34],[-.04,.34],[-.04,.84],[-.84,.84],[-.90,.74]],.84,hullMat,0);
    for(const s of [-1,1]){
      // Flared trapezoidal wheel arches
      for(const wx of [-.58,-.10,.58]){
        box(wx,.335,s*.435,.40,.048,.09,trimMat,0,.008);
        box(wx-.20,.265,s*.435,.048,.16,.09,trimMat,-.35,.006);
        box(wx+.20,.265,s*.435,.048,.16,.09,trimMat,.35,.006);
      }
      // Side louvered cooling vents & equipment access panels
      box(-.48,.61,s*.426,.54,.24,.024,trimMat,0,.008);
      for(let i=0;i<7;i++) box(-.70+i*.072,.61,s*.438,.038,.19,.016,steel,0,.003);
      box(-.80,.55,s*.425,.14,.28,.022,trimMat,0,.006);
    }

    // 6 heavy off-road treaded armored wheels with recessed rims & hubcaps
    for(const wx of [-.58,-.10,.58]){
      for(const s of [-1,1]){
        tube(wx,.145,s*.415,.195,.145,tireMat).rotation.x=pi/2;
        tube(wx,.145,s*.490,.115,.026,trimMat).rotation.x=pi/2;
        tube(wx,.145,s*.504,.055,.022,steel).rotation.x=pi/2;
        for(let t=0;t<14;t++){
          const a=t*2*pi/14;
          const lug=box(wx+.195*Math.cos(a),.145+.195*Math.sin(a),s*.415,.034,.022,.138,tireMat,a,.005);
          lug.rotation.z=a+pi/2;
        }
        for(let b=0;b<6;b++){
          const a=b*pi/3;
          ball(wx+.082*Math.cos(a),.145+.082*Math.sin(a),s*.505,.009,.009,.008,edge);
        }
      }
    }

    // Detailed Roof-Mounted EW Jamming Antenna Mast Complex
    box(-.44,.88,0,.44,.09,.48,trimMat,0,.014);
    tube(-.44,1.06,0,.052,.32,steel,.044);
    for(const s of [-1,1]) box(-.44,.98,s*.11,.022,.22,.022,cageMat,0,.004).rotation.x=s*.32;
    // Directional phased-array EW jamming panel with metallic grid
    const arr=new T.Group();
    const prev=group; group=arr;
    box(0,0,0,.085,.34,.46,radomeMat,0,.014);
    box(.044,0,0,.022,.29,.40,dark,0,.006);
    for(let r=-2;r<=2;r++) box(.056,r*.058,0,.010,.012,.38,edge,0,.002);
    for(let c=-3;c<=3;c++) box(.056,0,c*.055,.010,.28,.012,edge,0,.002);
    group=prev;
    arr.position.set(-.44,1.25,0);
    arr.rotation.set(0,.28,-.14);
    group.add(arr);
    // Flanking omnidirectional EW jammer domes & twin whip antennas
    for(const s of [-1,1]){
      tube(-.22,1.02,s*.28,.044,.24,radomeMat,.038);
      ball(-.22,1.14,s*.28,.040,.034,.040,radomeMat);
      tube(-.22,1.04,s*.28,.048,.024,dark);
      tube(-.78,1.14,s*.32,.007,.62,dark,.004);
      tube(-.78,.86,s*.32,.024,.06,cageMat);
    }
  }

  function portrait(type,index){
    const infantry=type==='ass'||type==='inf';
    if(infantry){
      buildInfantryBust(type,index);
      group.rotation.set(.08,index===2?-.66:index===3?-.94:-.80,index===3?-.04:.02,'ZXY');
      return;
    }
    if(type==='ew'){
      buildEwVehicle();
      group.rotation.set(.32,-.96,.02,'ZXY');
      return;
    }
    const nodes={};
    for(const n of models[type]){
      if(type==='fpv' && !n.name.startsWith('drone'))continue;
      if(type==='mor' && /revetment|stakes|shells/.test(n.name))continue;
      const v=new T.InterleavedBuffer(new Float32Array(n.vertices),11), geo=new T.BufferGeometry();
      for(const [name,k] of [['position',0],['normal',3],['color',6]])geo.setAttribute(name,new T.InterleavedBufferAttribute(v,3,k));
      const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,color:0xabab9f,roughness:.56,metalness:.23,side:T.DoubleSide}));
      nodes[n.name]=mesh;
      mesh.position.fromArray(n.pivot);
      mesh.rotation.set(...n.baseRot);
      (nodes[n.parent]||group).add(mesh);
    }
    if(type==='tnk'){
      for(let j=0;j<6;j++)for(const s of [-1,1]){
        const x=-.72+j*.288;
        for(const [r,z,m] of [[.158,.565,rubber],[.120,.590,olive],[.050,.605,steel]]){
          tube(x,.161,z*s,r,.058,m).rotation.x=pi/2;
        }
      }
      for(let i=0;i<7;i++)box(-.37+i*.12,.474,.421,.111,.159,.075,olive,.12);
      // Smooth turret cupola, smoke launchers (Tucha) & barrel bore evacuator
      tube(-.147,.655,0,.162,.062,olive);
      ring(-.147,.686,0,.145,.018,dark).rotation.x=pi/2;
      barrel(-.112,.752,0,.025,.54,steel);
      barrel(.52,.56,0,.056,.34,olive);
      for(const s of [-1,1]){
        for(let k=0;k<3;k++) tube(.04+k*.045,.58,s*.37,.020,.10,dark,.020,.45).rotation.z=-.48;
      }
    }
    if(type==='apc'){
      // Smooth studio wheels with treads, hubs, armored visors & 30mm turret polish on BTR
      for(const wx of [-.66,-.22,.22,.66])for(const s of [-1,1]){
        tube(wx,.145,s*.435,.175,.115,rubber).rotation.x=pi/2;
        tube(wx,.145,s*.495,.102,.024,olive).rotation.x=pi/2;
        tube(wx,.145,s*.508,.048,.020,steel).rotation.x=pi/2;
        for(let t=0;t<12;t++){
          const a=t*2*pi/12;
          box(wx+.174*Math.cos(a),.145+.174*Math.sin(a),s*.435,.028,.018,.108,rubber,a+pi/2,.004);
        }
      }
      for(const s of [-1,1]){
        box(.76,.44,s*.21,.035,.095,.18,glass,.45,.005);
        for(let k=0;k<3;k++) tube(.06+k*.038,.69,s*.24,.016,.085,dark,.016,.42).rotation.z=-.45;
      }
      barrel(.56,.71,0,.024,.78,steel);
      tube(-.18,.82,-.18,.006,.56,dark,.003);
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
    group.rotation.set(type==='fpv'?.59:.35,index===2?-.76:-1.04,index===3?-.095:.03,'ZXY');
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
      // Frame the upper chest, 6B45 collar, weapon & 6B47 helmet boldly in the 160x160 square.
      const bounds=new T.Box3().setFromObject(group,true);
      const center=bounds.getCenter(new T.Vector3());
      const size=bounds.getSize(new T.Vector3());
      group.position.sub(center);
      group.position.y-=size.y*0.015;
      camera.zoom=2*1.04/Math.max(size.x,size.y);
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
