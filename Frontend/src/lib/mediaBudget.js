// Only ordinary chat attachments opt into this; documents and unsupported codecs stay intact.
export const imageDimensions=(w,h,max=1600)=>{const k=Math.min(1,max/Math.max(w,h));return [Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k))]}
export const smaller=(original,candidate)=>candidate&&candidate.size>0&&candidate.size<original.size*.94?candidate:original
export async function prepareChatMedia(file){
 if(!file||file.size<160*1024||!/^image\/(jpeg|webp)$/i.test(file.type)||typeof createImageBitmap!=='function')return file
 let bmp
 try{
  bmp=await createImageBitmap(file)
  const [w,h]=imageDimensions(bmp.width,bmp.height)
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h
  const ctx=canvas.getContext('2d');if(!ctx)return file
  ctx.drawImage(bmp,0,0,w,h)
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,file.type,.82))
  if(!blob||blob.type!==file.type)return file
  return smaller(file,new File([blob],file.name,{type:file.type,lastModified:file.lastModified}))
 }catch{return file}finally{bmp?.close()}
}
