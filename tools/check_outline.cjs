// Compares what you see of the goalie with what stops a puck, in four poses.
// Needs Playwright and a running game: python -m snapshot --no-browser, then node tools/check_outline.cjs [image folder]
// In the images, blue = blocks but isn't visible, red = visible but doesn't block.
const {chromium}=require('playwright');(async()=>{const out=process.argv[2]; let bad=false;
const b=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const W=640,H=360,p=await b.newPage({viewport:{width:W,height:H}});p.on('pageerror',e=>console.log('ERR',e.message));
await p.route('**/main.js',async r=>{const x=await r.fetch();let t=await x.text();
t=t.replace(/renderer\.setAnimationLoop\([\s\S]*$/,`const {hitPart}=await import('./sim.js');window.T=(a)=>{const st={x:0,gloveY:0,blockerY:0};const s=makeShot(place,a[0],a[1],a[2]*MPH);const pose=poseAt(planSave(LEVELS.college,st,place,s,()=>.5),st,a[3]);rink.group.visible=false;scene.background=new THREE.Color(0x00ff00);renderer.toneMapping=0;goalie.contact.forEach(c=>c.visible=false);goalie.update(pose,place.goalieZ,1,padSpot);renderer.render(scene,camera);
const c=document.createElement('canvas');c.width=640;c.height=360;const g=c.getContext('2d');g.drawImage(renderer.domElement,0,0,640,360);const d=g.getImageData(0,0,640,360);let both=0,seen=0,hit=0;const out=[];
for(let j=0;j<360;j++)for(let i=0;i<640;i++){const k=4*(j*640+i),v=!(d.data[k]<60&&d.data[k+1]>190&&d.data[k+2]<60),h=!!hitPart(pose,(i/640-.5)*venue.imageWidth,(1-j/360)*venue.imageHeight);both+=v&&h;seen+=v&&!h;hit+=h&&!v;d.data[k]=v&&!h?255:h&&!v?0:v?200:30;d.data[k+1]=h&&!v?120:v&&!h?0:v?200:30;d.data[k+2]=h&&!v?255:v&&!h?0:v?200:30}g.putImageData(d,0,0);return{agree:(100*both/(both+seen+hit)).toFixed(1),seenNotScored:(100*seen/(both+seen)).toFixed(1),scoredNotSeen:(100*hit/(both+hit)).toFixed(1),url:c.toDataURL()}};`);await r.fulfill({response:x,body:t})});
await p.goto('http://localhost:8000');await p.waitForFunction(()=>window.T,null,{timeout:30000});
for(const [n,a] of Object.entries({ready:[0,.9,60,0],low:[.5,.1,30,1],glove:[.62,1,30,.6],blocker:[-.6,.95,30,.6]})){const r=await p.evaluate(a=>T(a),a);if(out)require('fs').writeFileSync(`${out}/cov_${n}.png`,Buffer.from(r.url.split(',')[1],'base64'));delete r.url;console.log(n,JSON.stringify(r));bad||=r.agree<87}
await b.close();process.exit(bad?1:0)})()
