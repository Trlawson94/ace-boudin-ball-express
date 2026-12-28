import {createHash} from 'node:crypto';
import {menu} from './menu.js';
import {quote,fail} from './domain.js';

// Canonical basket identity is independent of line order and duplicate rows.
export function basketIdentity(items){
 if(!Array.isArray(items)||!items.length||items.length>30)fail('Choose at least one menu item.');
 const counts=new Map();
 for(const i of items){
  if(!i||typeof i.id!=='string'||!Number.isInteger(i.qty)||i.qty<1||i.qty>30)fail('Invalid menu item or quantity.');
  const qty=(counts.get(i.id)||0)+i.qty;if(qty>30)fail('Maximum 30 per item.');counts.set(i.id,qty);
 }
 return [...counts].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([id,qty])=>({id,qty}));
}
export function assertAvailable(items,catalog=menu){
 for(const {id} of items)if(catalog.find(m=>m.id===id)?.available===false)fail('A menu item is no longer available. Review your bag.',409);
}
export function reviewId(q){
 const lines=q.lines.map(({id,name,qty,price})=>({id,name,qty,price})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 return createHash('sha256').update(JSON.stringify({lines,subtotal:q.subtotal,tax:q.tax,total:q.total})).digest('hex');
}
export function reviewQuote(items,taxBps,catalog=menu){
 const basket=basketIdentity(items);assertAvailable(basket,catalog);
 const q=quote(basket,taxBps,catalog);return {...q,reviewId:reviewId(q)};
}
export function assertReview(expected,q){
 if(expected!==undefined&&expected!==reviewId(q))fail('Order total or menu changed. Review your bag before paying.',409);
}
export function assertReplay(prior,items,c,source,expected){
 const same=JSON.stringify(basketIdentity(prior.lines))===JSON.stringify(basketIdentity(items))&&prior.email===c.email&&prior.phone===c.phone&&prior.smsConsent===c.smsConsent&&prior.source===source;
 if(!same)fail('Request key already used for a different order.',409);
 assertReview(expected,prior);
}
