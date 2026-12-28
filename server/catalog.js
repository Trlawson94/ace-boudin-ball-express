import {menu} from './menu.js';
import {fail} from './domain.js';
import {tx} from './db.js';
import {updateProductImage} from './product-image.js';
import {audit,manager,settings} from './kitchen.js';

const categories=['Signature Balls','By The BALL','Combos & Platters','Wings','Sides','Pasta','Drinks','Sauces'];

function storedItems(db){
 const rows=db.prepare("SELECT payload FROM kitchen_settings WHERE id LIKE 'catalog:%' ORDER BY id").all();
 const items=new Map(menu.map(item=>[item.id,{...item,revision:0,available:item.available!==false,archived:false}]));
 for(const row of rows){
  const item=JSON.parse(row.payload);
  items.set(item.id,item);
 }
 return [...items.values()];
}

export function kitchenCatalog(db,defaults){
 const paused=new Set(settings(db,defaults).disabledItems);
 return storedItems(db).map(({revision,archived,available,...item})=>({
  ...item,
  ...(archived&&{archived:true}),
  ...(!available||archived||paused.has(item.id)?{available:false}:{})
 }));
}

export function managerCatalog(db,actor,defaults){
 manager(actor);
 const paused=new Set(settings(db,defaults).disabledItems);
 return {categories,items:storedItems(db).map(item=>({...item,pausedInSettings:paused.has(item.id)}))};
}

function itemText(input,key,label,max,required=true){
 const value=typeof input[key]==='string'?input[key].trim():null;
 if(value===null||value.length>max||(required&&!value))fail('Enter '+label+' (up to '+max+' characters).');
 return value;
}

export function saveCatalog(db,actor,defaults,input){
 manager(actor);
 const {action,id,revision}=input;
 if(!['save','archive','restore'].includes(action)||typeof id!=='string'||!/^[a-z]{1,32}$/.test(id)||
  !Number.isSafeInteger(revision)||revision<0)fail('Enter a valid menu code using up to 32 lowercase letters.');
 return tx(db,()=>{
  const key='catalog:'+id;
  const row=db.prepare('SELECT payload FROM kitchen_settings WHERE id=?').get(key);
  const seed=menu.find(item=>item.id===id);
  const before=row?JSON.parse(row.payload):seed&&{...seed,revision:0,available:seed.available!==false,archived:false};
  const stale='This item changed. Reopen it before saving.';
  if((before?.revision??0)!==revision||(action==='save'&&before&&input.create===true))fail(stale,409);
  if(!before&&(action!=='save'||input.create!==true))fail('Menu item not found.',404);
  let item;
  if(action==='save'){
   if(before?.archived)fail('Restore this item before editing.',409);
   const {category,price,available}=input;
   if(!categories.includes(category)&&(!before||category!==before.category))fail('Choose a menu category.');
   if(!Number.isSafeInteger(price)||price<1||price>99999999)fail('Enter a USD price between $0.01 and $999,999.99.');
   if(typeof available!=='boolean')fail('Select an availability setting.');
   item={...before,id,name:itemText(input,'name','an item name',100),unit:itemText(input,'unit','a serving size',60),
    description:itemText(input,'description','a description',600,false),category,price,available,archived:false};
  }else{
   const archived=action==='archive';
   if(before.archived===archived)return managerCatalog(db,actor,defaults);
   item={...before,archived};
  }
  item.revision=revision+1;
  const updated=new Date().toISOString();
  if(action==='save'&&input.image!==undefined){
   item.imageUrl=updateProductImage(db,id,input.image,updated);
   if(!item.imageUrl)delete item.imageUrl;
  }
  const payload=JSON.stringify(item);
  const write=row?
   db.prepare('UPDATE kitchen_settings SET payload=?,updated=? WHERE id=? AND payload=?').run(payload,updated,key,row.payload):
   db.prepare('INSERT INTO kitchen_settings(id,payload,updated) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING').run(key,payload,updated);
  if(Number(write.changes)!==1)fail(stale,409);
  audit(db,actor,action==='save'?(before?'catalog_edit':'catalog_add'):'catalog_'+action,null,before??null,item);
  return managerCatalog(db,actor,defaults);
 });
}
