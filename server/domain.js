import {menu} from './menu.js';
export class Problem extends Error {constructor(status,message){super(message);this.status=status;}}
export const fail=(message,status=400)=>{throw new Problem(status,message)};
export function quote(items,taxBps=0,catalog=menu){
 if(!Array.isArray(items)||!items.length||items.length>30)fail('Choose at least one menu item.');
 const counts=new Map();for(const i of items){if(!i||typeof i.id!=='string'||!Number.isInteger(i.qty)||i.qty<1||i.qty>30||!catalog.some(m=>m.id===i.id))fail('Invalid menu item or quantity.');counts.set(i.id,(counts.get(i.id)||0)+i.qty);}
 const lines=[...counts].map(([id,qty])=>{if(qty>30)fail('Maximum 30 per item.');const m=catalog.find(m=>m.id===id);return {id,name:m.name,qty,price:m.price};});
 const subtotal=lines.reduce((s,l)=>s+l.price*l.qty,0);const tax=Math.round(subtotal*taxBps/10000);return {lines,subtotal,tax,total:subtotal+tax};
}
export function phoneNumber(v){if(typeof v!=='string')return '';let p=v.trim().replace(/[\s().-]/g,'');if(/^\d{10}$/.test(p))p='+1'+p;if(/^1\d{10}$/.test(p))p='+'+p;return /^\+[1-9]\d{7,14}$/.test(p)?p:'';}
export function contact(input){if(!input||typeof input!=='object')fail('Contact is required.');const rawEmail=typeof input.email==='string'?input.email.trim():'';const rawPhone=typeof input.phone==='string'?input.phone.trim():'';const email=rawEmail.toLowerCase(),phone=phoneNumber(rawPhone);if(rawEmail&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254))fail('Enter a valid email address.');if(rawPhone&&!phone)fail('Enter a valid phone number.');if(!email&&!phone)fail('Enter an email address or mobile phone.');if(phone&&input.smsConsent!==true)fail('Agree to receive order-related texts, or remove your phone number.');return {email,phone,smsConsent:!!phone};}
export const nextStatus={paid:['preparing','cancelled'],preparing:['ready','cancelled'],ready:['completed','cancelled']};
export function parseText(body){const m=/^ORDER\s+(.+)$/i.exec(body.trim());if(!m)return null;return m[1].split(',').map(x=>{const part=/^\s*(\d+)\s+([a-z]+)\s*$/i.exec(x);if(!part)fail('Use ORDER 2 classic, 1 pepper.');return {id:part[2].toLowerCase(),qty:Number(part[1])};});}
