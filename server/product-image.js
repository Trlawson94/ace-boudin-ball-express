import {createHash} from 'node:crypto';
import {fail} from './domain.js';

const maxBytes=384*1024;
export const catalogBodyLimit=64*1024+Math.ceil(maxBytes/3)*4;
const productImageKey=id=>'catalog-image:'+id;

function jpegDimensions(bytes){
 if(bytes.length<4||bytes.readUInt16BE(0)!==0xffd8||bytes.readUInt16BE(bytes.length-2)!==0xffd9)return;
 let dimensions;
 for(let offset=2;offset+4<=bytes.length;){
  if(bytes[offset++]!==0xff)return;
  while(bytes[offset]===0xff)offset++;
  const marker=bytes[offset++];
  if(offset+2>bytes.length)return;
  const length=bytes.readUInt16BE(offset);
  if(length<2||offset+length>bytes.length-2)return;
  if(marker===0xc0||marker===0xc2){
   if(dimensions||length<8||bytes[offset+2]!==8)return;
   dimensions=[bytes.readUInt16BE(offset+3),bytes.readUInt16BE(offset+5)];
  }
  if(marker===0xda)return dimensions;
  offset+=length;
 }
}

export function updateProductImage(db,id,image,updated){
 const key=productImageKey(id);
 if(image===null){
  db.prepare('UPDATE kitchen_settings SET payload=?,updated=? WHERE id=?').run('',updated,key);
  return null;
 }
 if(typeof image!=='string'||image.length>Math.ceil(maxBytes/3)*4||image.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(image)){
  fail('Upload a JPEG product image up to 384 KB.');
 }
 const bytes=Buffer.from(image,'base64'),dimensions=jpegDimensions(bytes);
 if(bytes.length>maxBytes||!dimensions||dimensions.some(size=>size<1||size>1200))fail('Upload a JPEG product image up to 1200 px per side and 384 KB.');
 const digest=createHash('sha256').update(bytes).digest('hex');
 db.prepare('INSERT INTO kitchen_settings(id,payload,updated) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated=excluded.updated')
  .run(key,digest+':'+image,updated);
 return '/product-images/'+id+'/'+digest+'.jpg';
}

export function readProductImage(db,path){
 const match=/^\/product-images\/([a-z]{1,32})\/([a-f0-9]{64})\.jpg$/.exec(path);
 if(!match)return;
 const [,id,digest]=match;
 const row=db.prepare('SELECT payload FROM kitchen_settings WHERE id=?').get(productImageKey(id));
 if(row?.payload.startsWith(digest+':'))return Buffer.from(row.payload.slice(digest.length+1),'base64');
}
