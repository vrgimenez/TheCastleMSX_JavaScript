global.window={};const fs=require('fs');const vm=require('vm');
vm.runInThisContext(['z80_core.js','vdp.js','psg.js','msx.js'].map(f=>fs.readFileSync(f,'utf8')).join('\n'));
const rom=new Uint8Array(fs.readFileSync('../../TheCastleMSX_SDL2/The_Castle_-_ASCII__1986___GoodMSX___356_.rom'));
const vdp=new VDP(),psg=new PSG(),msx=new MSX(rom,vdp,psg);
let st=msx.cpu.getState();st.pc=0x4010;st.sp=0xF000;msx.cpu.setState(st);
for(let f=0;f<1200;f++){msx.setInput(0,f%4<2);let cy=0,g=0,r=false;
  while(cy<59736&&g<200000){g++;const s=msx.cpu.getState();if(s.pc>=0x4064&&s.pc<=0x40C0)r=true;
    if(msx.biosTraps[s.pc]){msx._execBios(msx.biosTraps[s.pc],s);cy+=20;continue;}cy+=(msx.cpu.run_instruction()||4);}
  vdp.vblank();if(msx._displayLatched)vdp.regs[1]|=0x40;if(vdp.interruptsEnabled())msx.cpu.interrupt(false,0x38);
  if(r)break;}
function callSub(addr){const s=msx.cpu.getState();const M=0xFFFE;
  s.sp=(s.sp-2)&0xFFFF;msx.ram[s.sp]=M&0xFF;msx.ram[(s.sp+1)&0xFFFF]=M>>8;s.pc=addr;msx.cpu.setState(s);
  let g=0;while(g<400000){g++;const cs=msx.cpu.getState();if(cs.pc===M)break;
    if(msx.biosTraps[cs.pc]){msx._execBios(msx.biosTraps[cs.pc],cs);continue;}msx.cpu.run_instruction();}}
function captureRoom(name,rx,ry){const v=vdp.vram;
  const nt=[];for(let r=0;r<24;r++){const row=[];for(let c=0;c<32;c++)row.push(v[0x1800+r*32+c]);nt.push(row);}
  const tiles=[];for(let b=0;b<3;b++){const bank=[];for(let t=0;t<256;t++)bank.push({pattern:Array.from(v.slice(b*0x800+t*8,b*0x800+t*8+8)),color:Array.from(v.slice(0x2000+b*0x800+t*8,0x2000+b*0x800+t*8+8))});tiles.push(bank);}
  const sprites=[];for(let i=0;i<32;i++){const y=v[0x1B00+i*4];if(y===0xD0)break;sprites.push({slot:i,y,x:v[0x1B00+i*4+1],pattern:v[0x1B00+i*4+2],color:v[0x1B00+i*4+3]});}
  const TYPE_MAP={0x36:'key',0x37:'collectible',0x38:'enemy',0x39:'enemy',0x3A:'enemy',0x3B:'door'};
  const ents=[];
  for(let i=0;i<8;i++){const base=0xE416+i*5;const flag=msx.ram[base];if(!flag)continue;
    const type=msx.ram[base+1],col=msx.ram[base+2],row=msx.ram[base+3],dataB=msx.ram[base+4];
    ents.push({id:ents.length+1,type:TYPE_MAP[type]||'object',rawType:type,x:col*8,y:row*8,col,row,flags:dataB});}
  const collision=[];for(let row=0;row<24;row++){const cr=[];for(let col=0;col<30;col++){const t=msx.ram[0xE496+row*30+col];cr.push((t&0x80)?1:0);}collision.push(cr);}
  return {name,source:'emulator-castle',nametable:nt,sprites,tiles,entities:ents,collision,meta:{room_x:rx,room_y:ry,room_num:msx.ram[0xE333]}};}
function sig(){let h=0;for(let i=0x1800;i<0x1B00;i++)h=(h*31+vdp.vram[i])>>>0;return h;}
function nz(){let n=0;for(let i=0x1800;i<0x1B00;i++)if(vdp.vram[i])n++;return n;}

const seen=new Map();const rooms=[];
for(let xd=0;xd<10;xd++)for(let xu=0;xu<10;xu++){const rx=(xd<<4)|xu;
  for(let ry=0;ry<10;ry++){
    for(let i=0x1800;i<0x1B00;i++)vdp.vram[i]=0;
    msx.ram[0xE320]=rx;msx.ram[0xE321]=ry;
    callSub(0x64DD);
    const s=sig();
    if(nz()>80 && !seen.has(s)){seen.set(s,true);
      rooms.push(captureRoom(`castle_${xd}${xu}_${ry}`,rx,ry));}
  }
}
console.log(`Capturadas ${rooms.length} salas`);
fs.writeFileSync('/tmp/castle100.json',JSON.stringify(rooms));
console.log('json:',(fs.statSync('/tmp/castle100.json').size/1024|0),'KB');
