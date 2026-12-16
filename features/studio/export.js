import {safeUrl} from '../../app-utils.js';
import {FEED_FORMATS,FEED_PAGE_SIZE,isDriveLink,planningDateLabel,PROFILE_TILE,profileTileCrop} from './model.js';

const margin=45,ink='#182e27',muted='#425f54',surface='#eef1ed',green='#1b5947';
const latin=/^[\x20-\x7e\xa0-\xff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u2013-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]*$/;
const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter():null;

export function approvalPackFilename(brand,month) {
  const label=String(brand||'').normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g,'-')
    .replace(/\s+/g,' ').trim().replace(/^\.+|[.\s]+$/g,'');
  return `${[...label].slice(0,72).join('')||'Brand'} - Instagram - ${month}.pdf`;
}

function canvas(document,width,height) {
  const node=document.createElement('canvas');
  node.width=width;node.height=height;
  return node;
}

async function loadCover(document,url,signal) {
  const response=await fetch(url,{signal});
  if(!response.ok)throw new Error('Could not load cover');
  const source=URL.createObjectURL(await response.blob());
  try {
    const img=document.createElement('img');
    img.src=source;
    await img.decode();
    const width=img.naturalWidth,height=img.naturalHeight;
    const scale=Math.min(1,1560/Math.max(width,height));
    const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
    function jpeg(w,h,sx,sy,sw,sh) {
      const node=canvas(document,w,h),ctx=node.getContext('2d',{alpha:false});
      ctx.fillStyle=surface;ctx.fillRect(0,0,w,h);
      ctx.drawImage(img,sx,sy,sw,sh,0,0,w,h);
      return node.toDataURL('image/jpeg',.86);
    }
    const crop=profileTileCrop(width,height);
    const tileScale=Math.max(1,Math.floor(Math.min(480,crop.width)/PROFILE_TILE.width));
    return {width:w,height:h,full:jpeg(w,h,0,0,width,height),
      profile:jpeg(PROFILE_TILE.width*tileScale,PROFILE_TILE.height*tileScale,crop.x,crop.y,crop.width,crop.height)};
  } finally {
    URL.revokeObjectURL(source);
  }
}

function canvasLines(ctx,text,width) {
  const lines=[];
  let line='';
  for(const token of text.match(/\S+|\s+/gu)||[]) {
    if(ctx.measureText(line+token).width<=width) {line+=token;continue;}
    if(line.trim())lines.push(line.trimEnd());
    line='';
    if(!token.trim())continue;
    if(ctx.measureText(token).width<=width) {line=token;continue;}
    const chars=segmenter?Array.from(segmenter.segment(token),item=>item.segment):Array.from(token);
    for(const char of chars) {
      if(line&&ctx.measureText(line+char).width>width) {lines.push(line);line='';}
      line+=char;
    }
  }
  return [...lines,line.trimEnd()];
}

function drawBadge(pdf,kind,x,y) {
  pdf.setFillColor('#ffffff').roundedRect(x,y,22,22,4,4,'F');
  pdf.setDrawColor(ink).setLineWidth(.95);
  const line=(ax,ay,bx,by)=>pdf.line(x+ax,y+ay,x+bx,y+by);
  if(kind==='carousel') {
    pdf.roundedRect(x+5,y+9,9,9,1,1);
    line(8,5,17,5);line(17,5,17,14);
  } else {
    pdf.roundedRect(x+5,y+5,12,12,1,1);
    if(kind==='reel') {
      line(5,9,17,9);line(8,5,11,9);line(12,5,15,9);
      pdf.triangle(x+9,y+10.5,x+9,y+15.5,x+14,y+13);
    } else {
      pdf.circle(x+9,y+8.5,.85);
      line(6,15,9,12);line(9,12,11,14);line(11,14,14,11);line(14,11,16,14);
    }
  }
}

function renderPack(document,jsPDF,{brand,period,rows,clientReview},covers) {
  const pdf=new jsPDF({unit:'pt',format:'a4',putOnlyUsedFonts:true});
  pdf.setProperties({title:`${brand} - Instagram - ${period}`,creator:'BingeBerry'});
  const width=pdf.internal.pageSize.getWidth(),bottom=pdf.internal.pageSize.getHeight()-margin;
  const inner=width-2*margin;
  const scratch=canvas(document,1,1).getContext('2d');
  const fontFor=(size,family)=>`${size}px ${family==='times'?'Georgia, serif':'Arial, sans-serif'}`;
  function writeBlock(value,y,{size=12,family='helvetica',color=ink,nextPage,maxLines=Infinity}={}) {
    const step=size*1.5;
    pdf.setFont(family,'normal').setFontSize(size).setTextColor(color);
    scratch.font=fontFor(size,family);
    const paragraphs=String(value).replace(/\r\n?|\u2028|\u2029/g,'\n').replace(/\t/g,'    ')
      .replace(/[\x00-\x09\x0b-\x1f\x7f]/g,'').split('\n');
    const lines=paragraphs.flatMap(text=>latin.test(text)?
      (text?pdf.splitTextToSize(text,inner):['']).map(line=>({line,native:true})):
      canvasLines(scratch,text,inner).map(line=>({line,native:false})));
    for(const {line,native} of lines.slice(0,maxLines)) {
      if(nextPage&&y+step>bottom)y=nextPage();
      if(line&&native) {
        pdf.setFont(family,'normal').setFontSize(size).setTextColor(color).text(line,margin,y+size);
      } else if(line) {
        // Use browser glyphs for text outside the PDF standard fonts, including emoji.
        const scale=3,w=Math.min(inner,Math.ceil(scratch.measureText(line).width)+3);
        const node=canvas(document,Math.ceil(w*scale),Math.ceil(step*scale)),ctx=node.getContext('2d');
        ctx.scale(scale,scale);ctx.font=fontFor(size,family);ctx.fillStyle=color;
        ctx.fillText(line,0,size,w);
        pdf.addImage(node.toDataURL('image/png'),'PNG',margin,y,w,step);
      }
      y+=step;
    }
    return y;
  }
  function header(text) {
    const y=writeBlock(text,margin,{size:9,color:muted,maxLines:1})+8;
    pdf.setDrawColor('#9db2a9').setLineWidth(.6).line(margin,y,width-margin,y);
    return y+16;
  }
  const gridCount=Math.ceil(rows.length/FEED_PAGE_SIZE),gap=6,footerGap=17,footerSize=12;
  const aspect=PROFILE_TILE.width/PROFILE_TILE.height;
  for(let page=0;page<gridCount;page++) {
    if(page)pdf.addPage();
    let y=header(clientReview?'BINGEBERRY / CLIENT REVIEW':'BINGEBERRY / STUDIO PLANNING');
    y=writeBlock(brand,y,{size:27,family:'times',maxLines:2});
    y=writeBlock(`INSTAGRAM GRID / ${period.toUpperCase()}${gridCount>1?` / GRID ${page+1} OF ${gridCount}`:''}`,y,{size:9,color:muted})+20;
    const tileHeight=Math.min(146/aspect,(bottom-y-2*gap-footerGap-footerSize*1.5)/3);
    const tileWidth=tileHeight*aspect,left=(width-3*tileWidth-2*gap)/2;
    for(let i=0;i<FEED_PAGE_SIZE;i++) {
      const post=rows[page*FEED_PAGE_SIZE+i];
      const x=left+i%3*(tileWidth+gap),top=y+Math.floor(i/3)*(tileHeight+gap);
      pdf.setFillColor(surface).rect(x,top,tileWidth,tileHeight,'F');
      if(post) {
        pdf.addImage(covers.get(post.artwork).profile,'JPEG',x,top,tileWidth,tileHeight);
        drawBadge(pdf,post.kind,x+tileWidth-27,top+5);
      }
    }
    writeBlock('Post details, captions and available Drive links follow in grid order.',y+3*tileHeight+2*gap+footerGap,{size:footerSize});
  }
  rows.forEach((post,i)=>{
    pdf.addPage();
    const label=`${brand} / Post ${i+1} of ${rows.length}`;
    const continued=()=>{pdf.addPage();return header(label+' / Continued');};
    let y=writeBlock(post.title,header(label),{size:22,family:'times',nextPage:continued});
    y=writeBlock(`${FEED_FORMATS[post.kind]} / ${planningDateLabel(post.planned_on)}`,y,{size:10,color:muted})+16;
    if(y+350>bottom)y=continued();
    const cover=covers.get(post.artwork);
    const scale=Math.min(inner/cover.width,335/cover.height),w=cover.width*scale,h=cover.height*scale;
    pdf.setFillColor(surface).rect(margin,y,inner,h,'F');
    pdf.addImage(cover.full,'JPEG',(width-w)/2,y,w,h);
    y+=h+22;
    pdf.setFont('helvetica','normal').setFontSize(12).setTextColor(green);
    if(isDriveLink(post.drive_url)) {
      // Normalize parentheses before passing the vetted Drive URL to PDF annotations.
      const url=new URL(post.drive_url).href.replace(/[()]/g,char=>char==='('?'%28':'%29');
      pdf.textWithLink('Open file in Google Drive',margin,y,{url});
      y+=11;
    }
    writeBlock(post.caption||'No caption provided.',y,{nextPage:continued});
  });
  return pdf.output('blob');
}

export async function createApprovalPack(document,{brand,period,rows,images,clientReview=false},signal) {
  await import('./vendor/jspdf.umd.min.js');
  const {jsPDF}=globalThis.jspdf;
  const covers=new Map();
  const eligible=rows.filter(row=>Object.hasOwn(FEED_FORMATS,row.kind)
    && safeUrl(images[row.artwork])!=='#');
  const assets=[...new Set(eligible.map(row=>row.artwork))];
  for(let i=0;i<assets.length;i+=4) {
    signal?.throwIfAborted();
    await Promise.allSettled(assets.slice(i,i+4).map(async path=>{
      covers.set(path,await loadCover(document,safeUrl(images[path]),signal));
    }));
  }
  signal?.throwIfAborted();
  const ready=eligible.filter(row=>covers.has(row.artwork));
  if(!ready.length)throw new Error('Could not load any eligible covers. Try exporting again.');
  return {blob:renderPack(document,jsPDF,{brand,period,rows:ready,clientReview},covers),skipped:rows.length-ready.length};
}

export function downloadApprovalPack(document,blob,filename) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;link.download=filename;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30_000);
  }
}
