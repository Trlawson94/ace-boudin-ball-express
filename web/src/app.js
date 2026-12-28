'use strict';
const h=React.createElement;
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
const stages=['awaiting_payment','paid','preparing','ready','completed'];
const labels={awaiting_payment:'Awaiting payment',paid:'Payment confirmed',preparing:'In the kitchen',ready:'Ready for pickup',completed:'Picked up'};
const requestKey=()=>crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>x.toString(16).padStart(2,'0')).join('');
async function api(path,options={}){const r=await fetch(path,{...options,headers:{'Content-Type':'application/json',...(options.headers||{})}});const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error||'Request failed'),{status:r.status});return data;}
const button=(label,onClick,props={})=>h('button',{type:'button',onClick,...props},label);
const pendingKey='ace-checkout-attempt';
function readAttempt(){try{const v=JSON.parse(sessionStorage.getItem(pendingKey)||'null');return v&&typeof v.key==='string'&&v.review&&typeof v.review.reviewId==='string'&&Array.isArray(v.review.lines)&&v.review.lines.length?v:null;}catch{return null;}}
function saveAttempt(v){try{if(v)sessionStorage.setItem(pendingKey,JSON.stringify(v));else sessionStorage.removeItem(pendingKey);}catch{}}
function saveCart(cart){try{localStorage.setItem('ace-cart',JSON.stringify(cart));}catch{}}
function clearCart(){try{localStorage.removeItem('ace-cart');}catch{}}
function readCart(){try{const x=JSON.parse(localStorage.getItem('ace-cart')||'{}');return x&&typeof x==='object'&&!Array.isArray(x)?x:{}}catch{return {}}}

const DESIGN_CATEGORIES=['Signature Balls','By The BALL','Combos & Platters','Wings','Sides','Pasta','Drinks','Sauces'];
const DESIGN_PREVIEW={
 'By The BALL':[{name:'By The Ball (1 ct.)'},{name:'By The Ball Half-Dozen (6 ct.)'},{name:'By The Ball Dozen (12 ct.)'}],
 'Combos & Platters':[{name:'The Express Combo',price:1500},{name:'The Full House Feast',price:2500},{name:'Lucky 7 Snack Pack',price:4500},{name:'High Roller Platter',price:5500}]
};
function DesignProduct({product,selected,onSelect}){
 const available=Boolean(product.id)&&product.available!==false;
 return h('article',{className:'figma-product'},h('button',{type:'button',className:'figma-tile','aria-pressed':available?selected:undefined,disabled:!available,onClick:onSelect,'aria-label':available?'Select '+product.name:product.name+' — not available to order'},h('span',{className:'figma-photo-pending'},'Original photo pending'),h('span',{className:'figma-product-name'},product.name)),h('p',{className:'figma-price'},Number.isInteger(product.price)?money(product.price)+' USD':'Price pending'),!available?h('p',{className:'figma-meta'},'Not available to order'):null);
}

class App extends React.Component{
 constructor(p){super(p);this.state={menu:[],tax:0,demo:true,loading:true,cart:readCart(),filter:'Signature Balls',selected:null,selectionQty:1,selectionMode:'add',showBasket:location.hash==='#basket',cartNotice:'',step:'menu',email:'',phone:'',consent:false,error:'',busy:false,order:null,token:new URLSearchParams(location.search).get('order'),demoPay:new URLSearchParams(location.search).get('demoPay')==='1',adminToken:'',adminOrders:null,notifications:[]};this.attempt=location.pathname!='/admin'&&!this.state.token?readAttempt():null;this.state.review=this.attempt?.review||null;this.state.pickup=null;if(this.attempt){this.state.step='checkout';this.state.cart=Object.fromEntries(this.attempt.review.lines.map(x=>[x.id,x.qty]));this.state.error='An earlier checkout may have been submitted. Re-enter the same contact details to retry safely.';}this.submitting=false;}
 componentDidMount(){
  this.load();
  if(this.state.token)this.refresh();
  this.refreshVisiblePicker=()=>{if(!document.hidden&&this.state.step==='pickup-window')this.refreshPickupWindows();};
  window.addEventListener('focus',this.refreshVisiblePicker);
  document.addEventListener('visibilitychange',this.refreshVisiblePicker);
  this.timer=setInterval(()=>{
   if(this.state.token&&this.state.order&&!this.state.busy)this.refresh(true);
   this.refreshVisiblePicker();
  },12000);
 }
 componentWillUnmount(){
  clearInterval(this.timer);
  window.removeEventListener('focus',this.refreshVisiblePicker);
  document.removeEventListener('visibilitychange',this.refreshVisiblePicker);
 }
 async load(){try{const m=await api('/api/menu');this.setState({menu:[...m.items,...(m.retiredItems||[])],tax:m.taxBps,demo:m.demo,pickup:m.pickup||null,loading:false});}catch(e){this.setState({error:e.message,loading:false});}}
 async refresh(silent=false){try{const order=await api('/api/orders/'+encodeURIComponent(this.state.token));this.setState({order,error:''});}catch(e){if(!silent)this.setState({error:e.message});}}
 change(id,delta){if(this.attempt||this.state.busy)return;this.setState(s=>{const cart={...s.cart};const n=Math.min(30,Math.max(0,(Number(cart[id])||0)+delta));if(n)cart[id]=n;else delete cart[id];saveCart(cart);return {cart,error:'',review:null};});}
 setQuantity(id,qty){if(this.attempt||this.state.busy||!Number.isInteger(qty)||qty<0||qty>30)return;this.setState(s=>{const cart={...s.cart};if(qty)cart[id]=qty;else delete cart[id];saveCart(cart);return {cart,error:'',review:null};});}
 openProduct(id,mode,trigger){const p=this.state.menu.find(x=>x.id===id);if(!p||p.available===false||this.attempt||this.state.busy)return;const qty=this.items().find(x=>x.id===id)?.qty||0;if(mode==='add'&&qty>=30)return;this.productTrigger=trigger;this.setState({selected:id,selectionMode:mode,selectionQty:mode==='edit'?qty:1},()=>{const dialog=document.getElementById('product-dialog');if(!dialog)return;dialog.addEventListener('cancel',e=>{e.preventDefault();this.closeProduct();},{once:true});if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');});}
 closeProduct(){const dialog=document.getElementById('product-dialog');if(dialog&&dialog.open&&typeof dialog.close==='function')dialog.close();this.setState({selected:null},()=>{if(this.productTrigger&&this.productTrigger.isConnected)this.productTrigger.focus();else this.focusSection('basket-heading');this.productTrigger=null;});}
 saveProduct(){const s=this.state,p=s.menu.find(x=>x.id===s.selected);if(!p)return;const current=this.items().find(x=>x.id===p.id)?.qty||0;const max=s.selectionMode==='edit'?30:30-current;if(!Number.isInteger(s.selectionQty)||s.selectionQty<1||s.selectionQty>max)return;if(s.selectionMode==='edit')this.setQuantity(p.id,s.selectionQty);else this.change(p.id,s.selectionQty);this.setState({cartNotice:p.name+(s.selectionMode==='edit'?' updated in cart.':' added to cart.')});this.closeProduct();}
 productDialog(){const s=this.state,p=s.menu.find(x=>x.id===s.selected);if(!p)return null;const current=this.items().find(x=>x.id===p.id)?.qty||0,editing=s.selectionMode==='edit',max=editing?30:30-current;return h('dialog',{id:'product-dialog',className:'figma-dialog','aria-labelledby':'product-dialog-title',onClick:e=>{if(e.target===e.currentTarget)this.closeProduct();}},
  h('div',{className:'figma-dialog-body'},
   h('div',{className:'dialog-top'},h('h2',{id:'product-dialog-title'},p.name),button('×',()=>this.closeProduct(),{className:'dialog-close','aria-label':'Close product details'})),
   h('p',{className:'figma-price'},money(p.price)+' USD · '+p.unit),p.description?h('p',null,p.description):null,
   h('p',{className:'figma-meta'},'Only the listed serving option is available. Additional modifiers are not configured.'),
   h('div',{className:'dialog-quantity'},h('span',{id:'product-qty-label'},'Quantity'),h('div',{className:'qty',role:'group','aria-labelledby':'product-qty-label'},button('−',()=>this.setState(t=>({selectionQty:Math.max(1,t.selectionQty-1)})),{'aria-label':'Decrease quantity',disabled:s.selectionQty<=1}),h('span',{'aria-live':'polite'},s.selectionQty),button('+',()=>this.setState(t=>({selectionQty:Math.min(max,t.selectionQty+1)})),{'aria-label':'Increase quantity',disabled:s.selectionQty>=max}))),
   h('div',{className:'dialog-total'},h('span',null,'Item total'),h('strong',null,money(p.price*s.selectionQty))),
   button(editing?'Save changes':'Add to Cart',()=>this.saveProduct(),{className:'figma-next full',disabled:s.selectionQty<1||s.selectionQty>max})
  ));}
 field(key,value){if(this.state.busy)return;this.setState({[key]:value,...(key==='phone'&&value!==this.state.phone?{consent:false}:{}),error:''});}
 clearAttempt(){this.attempt=null;saveAttempt(null);}
 abandonAttempt(){if(this.state.busy||!this.attempt)return;if(!window.confirm('An earlier order may already exist. Starting over could create a duplicate. Only continue if you intend to start a new order.'))return;this.clearAttempt();this.setState({review:null,error:'',step:'menu',showBasket:true},()=>this.focusSection('basket-heading'));}
 async submit(e){e.preventDefault();if(this.submitting||this.state.busy)return;const s=this.state,email=s.email.trim().toLowerCase(),phone=s.phone.trim(),normalized=phone.replace(/[\s().-]/g,'');if(!email&&!phone)return this.setState({error:'Enter your email address or mobile number.'});if(email&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254))return this.setState({error:'Enter a valid email address.'});if(phone&&!/^(?:\d{10}|1\d{10}|\+[1-9]\d{7,14})$/.test(normalized))return this.setState({error:'Enter a valid phone number.'});if(phone&&!s.consent)return this.setState({error:'Agree to receive order texts or remove your mobile number.'});if(!s.review||!s.review.lines.length)return this.goReview();
  this.submitting=true;const attempt=this.attempt||{key:requestKey(),review:s.review,pickupWindow:s.pickupWindow};this.attempt=attempt;saveAttempt(attempt);this.setState({busy:true,error:''});
  try{const r=await api('/api/checkout',{method:'POST',headers:{'Idempotency-Key':attempt.key},body:JSON.stringify({items:attempt.review.lines.map(({id,qty})=>({id,qty})),expectedReview:attempt.review.reviewId,pickupWindowId:attempt.pickupWindow?.id,contact:{email,phone,smsConsent:s.consent}})});
   const tracking='/?order='+encodeURIComponent(r.token);history.replaceState(null,'',tracking);this.clearAttempt();clearCart();this.setState({token:r.token,order:r.order,cart:{},busy:false,review:null});location.assign(r.url);
  }catch(e){
   if(e.status===409&&e.message==='This pickup window is no longer available. Choose another window.'){
    this.clearAttempt();
    this.setState({busy:false,pickupWindow:null},()=>this.choosePickup(e.message));
   }else if(e.status===409&&e.message==='Order total or menu changed. Review your bag before paying.'){
    this.clearAttempt();this.setState({busy:false,review:null,step:'review',error:e.message});
   }else this.setState({busy:false,error:e.message+' Retry with the same contact details to avoid a duplicate order.'});
  }
  finally{this.submitting=false;}
 }
 async pay(){this.setState({busy:true,error:''});try{const s=this.state;if(s.demo&&s.demoPay){const order=await api('/api/demo/pay',{method:'POST',body:JSON.stringify({token:s.token})});history.replaceState(null,'','/?order='+encodeURIComponent(s.token));this.setState({order,demoPay:false,busy:false});}else{const r=await api('/api/resume',{method:'POST',body:JSON.stringify({token:s.token})});location.assign(r.url);}}catch(e){this.setState({busy:false,error:e.message});}}
 items(){return this.state.menu.filter(x=>(x.available!==false||x.archived)&&Number.isInteger(this.state.cart[x.id])&&this.state.cart[x.id]>0).map(x=>({...x,qty:Math.min(30,this.state.cart[x.id])}));}
 totals(){if(this.state.review&&this.state.step!=='menu')return this.state.review;const subtotal=this.items().filter(x=>!x.archived).reduce((a,x)=>a+x.price*x.qty,0),tax=Math.round(subtotal*this.state.tax/10000);return {subtotal,tax,total:subtotal+tax};}
 focusSection(id){const target=document.getElementById(id);if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'start'});}}
 goMenu(showBasket=false){if(this.state.busy)return;if(this.attempt){this.setState({error:'Retry your pending checkout or explicitly start over first.'});return;}this.setState({step:'menu',showBasket,error:'',review:null},()=>this.focusSection(showBasket?'basket-heading':'menu-heading'));}
 openBasket(){this.goMenu(true);}
 async goReview(){if(this.state.busy)return;if(this.attempt){this.setState({step:'review',review:this.attempt.review,error:''},()=>this.focusSection('review-heading'));return;}const cart=this.items();if(!cart.length||cart.some(item=>item.archived))return;const items=cart.map(({id,qty})=>({id,qty}));this.setState({step:'review',review:null,busy:true,error:''},()=>this.focusSection('review-heading'));try{const review=await api('/api/quote',{method:'POST',body:JSON.stringify({items})});this.setState({review,busy:false});}catch(e){this.setState({busy:false,error:e.message});}}
 goCheckout(){if(!this.state.review||this.state.busy)return;this.setState({step:'checkout',error:''},()=>this.focusSection('checkout-heading'));}
 choosePickup(message=''){
  if(!this.state.review||this.state.busy)return;
  if(this.attempt)return this.goCheckout();
  this.setState({step:'pickup-window',busy:true,error:message,pickupWindows:null,pickupWindowError:''},()=>{
   this.focusSection('pickup-window-heading');
   this.refreshPickupWindows();
  });
 }
 async refreshPickupWindows(){
  if(this.pickupWindowRequest)return;
  this.pickupWindowRequest=true;
  this.setState({refreshingPickupWindows:true,pickupWindowError:''});
  try{
   const {windows,acceptingOrders}=await api('/api/pickup-windows');
   this.setState(s=>{
    if(s.step!=='pickup-window')return null;
    const pickupWindow=windows.find(w=>w.id===s.pickupWindow?.id)||null;
    const day=windows.some(w=>w.day===s.pickupDay)?s.pickupDay:windows[0]?.day;
    return {pickupWindows:windows,pickupWindow,pickupDay:day,pickupIntakeOpen:acceptingOrders!==false,busy:false,
     ...(s.pickupWindow&&!pickupWindow&&acceptingOrders!==false&&{error:'The selected window is no longer available. Choose another window.'})};
   });
  }catch(e){
   if(this.state.step==='pickup-window')this.setState({busy:false,pickupWindowError:e.message});
  }finally{
   this.pickupWindowRequest=false;
   this.setState({refreshingPickupWindows:false});
  }
 }
 pickupWindowScreen(){
  const s=this.state,windows=s.pickupWindows;
  const days=new Map(windows?.map(window=>[window.day,window.dateLabel]));
  const shown=windows?.filter(window=>window.day===s.pickupDay)||[];
  return h('main',{className:'figma-menu pickup-window-screen'},
   h('div',{className:'figma-shell'},
    h('header',null,h('p',{className:'figma-brand'},'ACE BOUDIN BALL EXPRESS'),
     h('h1',{id:'pickup-window-heading',tabIndex:-1},h('strong',null,'When'),' do you want to eat?'),
     h('p',null,'Request a pickup window in Houston time. The kitchen will confirm or update it after payment.')),
    this.error(),
    s.busy?h('p',{role:'status'},'Loading pickup windows…'):null,
    s.pickupWindowError?h('p',{className:'error',role:'alert'},s.pickupWindowError):null,
    windows?.length?h('section',null,
     h('label',{className:'pickup-day'},'Pickup date',h('select',{value:s.pickupDay,onChange:e=>this.setState({pickupDay:e.target.value,pickupWindow:null,error:''})},
      [...days].map(([day,label])=>h('option',{key:day,value:day},label)))),
     h('fieldset',{className:'pickup-window-rail',key:s.pickupDay,'aria-label':'Pickup windows'},
      shown.map(window=>h('label',{className:'pickup-window-choice',key:window.id},
       h('input',{type:'radio',name:'requestedPickup',checked:s.pickupWindow?.id===window.id,onChange:()=>this.setState({pickupWindow:window,error:''})}),
       h('span',{className:'pickup-window-card'},
        h('time',{dateTime:window.startsAt},window.startLabel),
        h('time',{dateTime:window.endsAt},window.endLabel)))))):
     windows?h('p',{role:'status'},s.pickupIntakeOpen===false?'Pickup ordering is currently paused.':
      'There are no published pickup windows. The kitchen will assign your time.'):null,
    !s.busy?button('Refresh pickup windows',()=>this.refreshPickupWindows(),{className:'pickup-window-refresh',disabled:s.refreshingPickupWindows}):null,
    h('div',{className:'figma-actions pickup-window-actions'},
     button('Back to review',()=>this.goReview(),{className:'back',disabled:s.busy}),
     button('Next ›',()=>this.goCheckout(),{className:'figma-next',disabled:s.busy||!windows||s.pickupIntakeOpen===false||Boolean(windows.length&&!s.pickupWindow)}))));
 }
 pickupInfo(){
  const {token,order,pickup}=this.state,p=token&&order?.pickup?order.pickup:pickup;
  const time=order?.pickupTime;
  const requested=order?order.requestedPickup:this.attempt?.pickupWindow||this.state.pickupWindow;
  return h('div',null,h('p',null,'Pickup only.'),p?.address?h('p',null,p.address):null,p?.hours?h('p',{className:'muted'},p.hours):null,p?.instructions?h('p',{className:'muted'},p.instructions):null,
   !p?.address||!p?.hours?h('p',{className:'muted'},'Pickup details have not been configured.'):null,
   time?h('p',null,h('strong',null,'Pickup time '),h('time',{dateTime:time.startsAt},time.label)):
    requested?h('p',null,h('strong',null,'Requested pickup window '),requested.label):
     h('p',{className:'muted'},'The kitchen will send your pickup time after payment.'),
   !token&&this.state.step==='checkout'&&!this.attempt?button(requested?'Change pickup window':'Choose pickup window',()=>this.choosePickup(),{className:'secondary'}):null,
   !token&&p&&!p.acceptingOrders?h('p',{role:'status'},'New pickup orders are currently unavailable.'):null);
 }
 reviewedItems(){return this.state.review?.lines||[];}
 review(){return h('main',{className:'wrap checkout review'},button('← Back to cart',()=>this.openBasket(),{className:'back'}),h('div',{className:'eyebrow'},'STEP 2 / 3'),h('h1',{id:'review-heading',tabIndex:-1},'Review your order'),
  h('div',{className:'checkout-grid'},
   h('section',{className:'panel'},h('h2',null,'Your items'),this.reviewedItems().map(x=>h('div',{className:'summary-row',key:x.id},h('div',null,h('strong',null,x.name),h('small',null,x.qty+' × '+money(x.price))),h('strong',null,money(x.qty*x.price)))),button('Edit cart',()=>this.openBasket(),{className:'secondary full'}),h('h2',{className:'pickup-heading'},'Pickup'),this.pickupInfo()),
   h('aside',{className:'panel'},h('h2',null,'Order summary'),this.error(),this.state.review?this.summary():h('p',{role:'status'},this.state.busy?'Getting current prices…':'Review unavailable.'),!this.state.review&&!this.state.busy?button('Refresh order review',()=>this.goReview(),{className:'secondary full'}):null,button('Continue to checkout',()=>this.choosePickup(),{className:'primary full',disabled:this.state.busy||!this.state.review||(!this.attempt&&this.state.pickup?.acceptingOrders===false)}),h('p',{className:'muted tiny'},'No account required. Prices and tax are calculated by the server.'))
  ));}
 header(){const n=this.items().reduce((a,x)=>a+x.qty,0);return h('header',{className:'site-header'},h('div',{className:'nav-wrap'},h('a',{className:'brand',href:'/'},h('span',{className:'brand-mark'},'A'),h('span',null,'ACE',h('small',null,'BOUDIN BALL EXPRESS'))),h('nav',{'aria-label':'Main navigation'},h('a',{href:'/#menu',onClick:e=>{if(!this.state.token&&location.pathname!='/admin'){e.preventDefault();this.goMenu();}}},'Menu'),h('a',{className:'cart-link',href:'/#basket',onClick:e=>{if(!this.state.token&&location.pathname!='/admin'){e.preventDefault();this.openBasket();}}},'Your bag ',h('span',null,n)))));}
 error(){return this.state.error?h('div',{className:'error',role:'alert'},this.state.error):null;}
 summary(){const t=this.totals();return h('div',{className:'totals'},h('div',null,h('span',null,'Subtotal'),h('strong',null,money(t.subtotal))),h('div',null,h('span',null,'Tax'),h('strong',null,money(t.tax))),h('div',{className:'grand'},h('span',null,'Total'),h('strong',null,money(t.total))));}
 basket(){const items=this.items();return h('aside',{className:'basket',id:'basket'},h('div',{className:'eyebrow'},'YOUR ORDER'),h('h2',{id:'basket-heading',tabIndex:-1},'The good stuff.'),items.length?items.map(x=>h('div',{className:'basket-row',key:x.id},h('div',null,h('strong',null,x.name),h('small',null,x.archived?'Currently unavailable. Remove this item to continue.':x.unit+' · '+money(x.price)),h('div',{className:'qty'},button('−',()=>this.change(x.id,-1),{'aria-label':'Remove one '+x.name}),h('span',null,x.qty),button('+',()=>this.change(x.id,1),{'aria-label':'Add one '+x.name,disabled:x.archived||x.qty>=30})),h('div',{className:'basket-edit'},button('Edit',e=>this.openProduct(x.id,'edit',e.currentTarget),{className:'text-action','aria-label':'Edit '+x.name,disabled:x.archived}),button('Remove',()=>{this.setQuantity(x.id,0);this.setState({cartNotice:x.name+' removed from cart.'},()=>this.focusSection('basket-heading'));},{className:'text-action','aria-label':'Remove '+x.name}))),x.archived?null:h('strong',null,money(x.price*x.qty)))):h('div',{className:'empty'},'Your bag is empty.',h('small',null,'Add something delicious from the menu.')),this.summary(),button('Review order',()=>this.goReview(),{className:'primary full',disabled:!items.length||items.some(item=>item.archived)}),h('p',{className:'muted tiny'},'Pickup only · No account required'))}

 storefront(){
  const s=this.state, categories=s.demo?[...DESIGN_CATEGORIES,'Sample items']:DESIGN_CATEGORIES;
  const products=s.menu.filter(x=>!x.archived&&(s.filter==='Sample items'?!DESIGN_CATEGORIES.includes(x.category):x.category===s.filter));
  const previews=products.length?[]:(DESIGN_PREVIEW[s.filter]||[]);
  const count=this.items().reduce((n,x)=>n+x.qty,0);
  const selectCategory=filter=>this.setState({filter,selected:null,showBasket:false});
  const openBasket=()=>this.openBasket();
  const heading=s.filter==='Signature Balls'?'Signature Boudin Balls':s.filter;
  return h('main',{className:'figma-menu','data-figma-frame':'15:5'},
   h('div',{className:'figma-shell'},
    h('header',{className:'figma-heading'},h('div',null,h('p',{className:'figma-brand'},'ACE BOUDIN BALL EXPRESS'),h('h1',{id:'menu-heading',tabIndex:-1},'Full Menu')),
     h('div',{className:'figma-controls'},button('Cart ('+count+')',openBasket,{className:'figma-cart','aria-expanded':s.showBasket,'aria-controls':s.showBasket?'basket':undefined}),h('nav',{className:'figma-categories','aria-label':'Menu categories'},categories.map(c=>button(c,()=>selectCategory(c),{key:c,'aria-pressed':s.filter===c}))))),
    h('section',{className:'figma-section',id:'menu','aria-label':heading},
     h('h2',null,heading),h('p',{className:'figma-description'},s.filter==='Signature Balls'?'Available Solo or Combo-style.':s.filter==='By The BALL'?'Portions and flavor selections pending confirmation.':s.filter==='Combos & Platters'?'Displayed design prices; options pending confirmation.':s.filter==='Sample items'?'Legacy demonstration products only.':'Menu availability pending confirmation.'),
     s.loading?h('p',{role:'status'},'Loading menu…'):null,this.error(),
     !s.loading&&s.error?button('Retry menu',()=>this.setState({loading:true,error:''},()=>this.load()),{className:'figma-next'}):null,
     !s.loading&&!products.length&&!previews.length&&!s.error?h('p',{role:'status'},'No orderable products in this category.'):null,
     h('div',{className:'figma-grid'},[...products,...previews].map(x=>h(DesignProduct,{key:x.id||x.name,product:x,selected:s.selected===x.id,onSelect:e=>this.openProduct(x.id,'add',e.currentTarget)}))),
     h('p',{className:'figma-status',role:'status','aria-live':'polite'},s.cartNotice||'')),
    h('div',{className:'figma-actions'},button('Next ›',openBasket,{className:'figma-next',disabled:!count})),
    s.showBasket?this.basket():null,this.productDialog()
   ));
 }

 checkout(){const s=this.state;return h('main',{className:'wrap checkout'},button('← Back to review',()=>this.goReview(),{className:'back',disabled:s.busy}),h('div',{className:'eyebrow'},'STEP 3 / 3'),h('h1',{id:'checkout-heading',tabIndex:-1},'Guest checkout'),h('div',{className:'checkout-grid'},h('form',{onSubmit:e=>this.submit(e),className:'panel',noValidate:true},h('h2',null,'Where should we send updates?'),h('p',{className:'muted'},'Enter at least one contact method. No account needed.'),h('label',{htmlFor:'email'},'Email address'),h('input',{id:'email',type:'email',autoComplete:'email',value:s.email,onChange:e=>this.field('email',e.target.value),placeholder:'you@example.com',disabled:s.busy}),h('label',{htmlFor:'phone'},'Mobile number'),h('input',{id:'phone',type:'tel',autoComplete:'tel',value:s.phone,onChange:e=>this.field('phone',e.target.value),placeholder:'(555) 123-4567',disabled:s.busy}),h('label',{className:'check'},h('input',{type:'checkbox',checked:s.consent,onChange:e=>this.field('consent',e.target.checked),disabled:s.busy}),h('span',null,'I agree to receive transactional SMS about this order. Message/data rates may apply. Reply STOP to opt out. No marketing messages.')),this.error(),this.attempt?button('Start a new order instead',()=>this.abandonAttempt(),{className:'secondary full',disabled:s.busy}):null,h('button',{className:'primary full',type:'submit',disabled:s.busy||!s.review||(!this.attempt&&s.pickup?.acceptingOrders===false)},s.busy?'Opening checkout…':s.demo?'Continue to demo payment':'Continue to secure payment'),h('p',{className:'tiny muted'},'Your card details are entered on Stripe, not stored by this site.')),h('aside',{className:'panel'},h('h2',null,'Order summary'),this.reviewedItems().map(x=>h('div',{key:x.id,className:'summary-row'},h('span',null,x.qty+' × '+x.name),h('strong',null,money(x.qty*x.price)))),s.review?this.summary():null,this.pickupInfo())));}
 async invoice(){this.setState({busy:true,error:''});try{const r=await api('/api/invoice',{method:'POST',body:JSON.stringify({token:this.state.token})});location.assign(r.url);}catch(e){this.setState({busy:false,error:e.message});}}
 tracking(){const s=this.state,o=s.order;return h('main',{className:'wrap tracking'},h('div',{className:'eyebrow'},'ORDER STATUS'),h('h1',null,o?(o.paymentStatus==='refund_hold'?'Payment on hold':o.paymentStatus==='unverified'?'Payment verification required':labels[o.status]||o.status):'Your order'),this.error(),!o?h('p',null,s.error?'Check your order link.':'Loading your order…'):h('div',{className:'panel'},h('p',{className:'muted'},'Order #'+o.id.slice(0,8).toUpperCase()),h('div',{className:'progress'},stages.map((k,i)=>h('div',{key:k,className:i<=stages.indexOf(o.status)?'done':''},h('span',null,i+1),h('small',null,labels[k])))),o.lines.map(x=>h('div',{className:'summary-row',key:x.id},h('span',null,x.qty+' × '+x.name),h('strong',null,money(x.qty*x.price)))),h('div',{className:'summary-row'},h('span',null,'Tax'),h('strong',null,money(o.tax))),h('div',{className:'summary-row grand'},h('span',null,'Total'),h('strong',null,money(o.total))),o.invoice?h('p',{className:'tiny muted'},'Invoice reference: '+o.invoice):null,o.invoice&&!s.demo?button('View Stripe invoice',()=>this.invoice(),{className:'secondary full',disabled:s.busy}):null,o.paymentStatus==='refund_hold'?h('p',{role:'status'},'A refund has been recorded. Contact the kitchen for order assistance.'):o.paymentStatus==='unverified'?h('p',{role:'status'},'Payment requires verification. Contact the kitchen.'):o.paymentStatus==='confirming'?h('p',{role:'status'},'Waiting for payment confirmation. Refresh status shortly.'):o.paymentStatus==='expired'?h('p',{role:'status'},'Payment session expired. Continue to open a new session.'):o.paymentStatus==='failed'?h('p',{role:'status'},'Payment failed. Continue to retry if the session is available.'):null,this.pickupInfo(),o.status==='awaiting_payment'&&!['refund_hold','confirming'].includes(o.paymentStatus)?h('div',null,h('p',null,s.demo&&s.demoPay?'Demo only: no card or money will be charged.':'Payment has not been confirmed. Continue to payment when ready.'),button(s.demo&&s.demoPay?'Simulate successful payment':'Continue to payment',()=>this.pay(),{className:'primary full',disabled:s.busy})):h('p',null,'We’ll send updates to the contact method you provided. Keep this private order link.'),button('Refresh status',()=>this.refresh(),{className:'secondary full',disabled:s.busy})),h('a',{href:'/',className:'back'},'← Back to menu'));}
 admin(){return h(window.KitchenDashboard,{api,money,labels});}
 render(){
  const s=this.state,admin=location.pathname==='/admin';
  const view=admin?this.admin():s.token?this.tracking():s.step==='checkout'?this.checkout():s.step==='review'?this.review():s.step==='pickup-window'?this.pickupWindowScreen():this.storefront();
  return h('div',{className:admin?'':'customer-flow'},(admin||s.token||s.step==='checkout'||s.step==='review')?this.header():null,
   s.demo?h('div',{className:'demo-banner'},'DEMO • Catalog under review • No real charges or messages'):null,view,
   h('footer',null,h('div',{className:'wrap'},h('strong',null,'ACE BOUDIN BALL EXPRESS'),h('span',null,'Pickup ordering · Guest checkout'),h('a',{href:'/admin'},'Staff dashboard'))));
 }
}
ReactDOM.render(h(App),document.getElementById('root'));
