(function(){
 const h=React.createElement;
 const navigation=[['orders','Orders'],['food','Food & prices'],['windows','Pickup windows'],['settings','Operating settings'],['audit','Audit history']];
 const blankItem={id:'',name:'',description:'',unit:'',category:'',price:'',available:true,revision:0,create:true};
 const date=value=>value?new Date(value).toLocaleString():'Not recorded';
 const field=(label,id,value,onChange,props={})=>h('label',{htmlFor:id},label,h('input',{id,value,onChange:e=>onChange(e.target.value),...props}));
 const select=(label,id,value,options,onChange,props={})=>h('label',{htmlFor:id},label,h('select',{id,value,'aria-label':label,onChange:e=>onChange(e.target.value),...props},options.map(([v,t])=>h('option',{key:v,value:v},t))));
 const editableSettings=settings=>({
  ...settings,
  mapLatitude:settings.mapPin?String(settings.mapPin.latitude):'',
  mapLongitude:settings.mapPin?String(settings.mapPin.longitude):''
 });
 async function preparePhoto(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024){
   throw Error('Choose a JPEG, PNG, or WebP image up to 10 MB.');
  }
  const bitmap=await createImageBitmap(file);
  try{
   const canvas=document.createElement('canvas');
   const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
   canvas.width=Math.max(1,Math.round(bitmap.width*scale));
   canvas.height=Math.max(1,Math.round(bitmap.height*scale));
   const context=canvas.getContext('2d',{alpha:false});
   context.fillStyle='#fff';
   context.fillRect(0,0,canvas.width,canvas.height);
   context.drawImage(bitmap,0,0,canvas.width,canvas.height);
   for(const quality of [.86,.72,.54,.36,.2]){
    const image=canvas.toDataURL('image/jpeg',quality).slice('data:image/jpeg;base64,'.length);
    if(image&&image.length<=524288)return image;
   }
   throw Error('Choose a smaller product photo.');
  }finally{bitmap.close();}
 }
 const foodState=item=>item.archived?'Archived':item.available&&!item.pausedInSettings?'Available':'Paused';
 class KitchenDashboard extends React.Component{
  constructor(p){super(p);this.state={token:'',data:null,status:'active',source:'all',q:'',busy:false,error:'',settings:null,catalog:[],audit:null,section:'orders',food:null,draft:null,foodStatus:'',settingsStatus:'',foodQuery:'',foodFilter:'all',photoBusy:false,photoError:''};this.request=0;}
  headers(){return {Authorization:'Bearer '+this.state.token};}
  async load(offset=0){
   const seq=++this.request;this.setState({busy:true,error:''});
   try{const s=this.state,q=new URLSearchParams({status:s.status,source:s.source,q:s.q,limit:'50',offset:String(offset)});
    const data=await this.props.api('/api/admin/orders?'+q,{headers:this.headers()});
    if(seq===this.request)this.setState({data,busy:false});
   }catch(e){if(seq===this.request)this.failure(e);}
  }
  failure(e){this.setState({error:e.message,busy:false,...(e.status===401?{data:null,settings:null,windows:null,audit:null,token:'',section:'orders',food:null,draft:null}:{})});}
  async advance(o){
   this.setState({busy:true,error:''});
   try{await this.props.api('/api/admin/status',{method:'POST',headers:this.headers(),body:JSON.stringify({id:o.id,expected:o.status,status:o.next})});await this.load(this.state.data.offset);}
   catch(e){this.failure(e);}
  }
  async assignPickup(e,o){
   e.preventDefault();
   const pickupTime=new FormData(e.currentTarget).get('pickupTime');
   this.setState({busy:true,error:''});
   try{
    await this.props.api('/api/admin/pickup-time',{method:'POST',headers:this.headers(),body:JSON.stringify({
     id:o.id,pickupTime,expectedRevision:o.pickupTime?.revision??0
    })});
    await this.load(this.state.data.offset);
   }catch(e){this.failure(e);}
  }
  async loadPickupWindows(body){
   this.setState({busy:true,error:'',windowsStatus:''});
   try{
    const result=await this.props.api('/api/admin/pickup-windows',{
     headers:this.headers(),...(body?{method:'POST',body:JSON.stringify(body)}:{})
    });
    const status=body?.action==='publish'?
     (result.acceptingOrders===false?'Window published. It will appear in checkout when pickup intake opens.':'Window published to the customer’s checkout picker.'):
     body?.action==='withdraw'?'Window withdrawn from checkout.':'';
    this.setState({windows:result.windows,busy:false,windowsStatus:status},()=>{
     if(!body)document.getElementById('windows-heading')?.focus();
    });
    return true;
   }catch(e){this.failure(e);return false;}
  }
  async publishWindow(e){
   e.preventDefault();
   const form=e.currentTarget,data=new FormData(form);
   if(await this.loadPickupWindows({action:'publish',start:data.get('start'),end:data.get('end')}))form.reset();
  }
  pickupWindowEditor(){
   const {windows,busy,windowsStatus,data}=this.state;
   return h('section',{className:'panel','aria-labelledby':'windows-heading'},
    h('h2',{id:'windows-heading',tabIndex:-1},'Pickup windows'),
    h('p',null,'Publish Houston-time windows for the checkout picker. The time you save on a paid order updates that customer’s private tracking page.'),
    data.pickup.acceptingOrders===false?h('p',null,'Pickup intake is paused. Published windows will appear in checkout when intake opens.'):null,
    windowsStatus?h('p',{role:'status'},windowsStatus):null,
    h('form',{onSubmit:e=>this.publishWindow(e)},
     h('label',null,'Window start (Houston)',h('input',{name:'start',type:'datetime-local',required:true,disabled:busy})),
     h('label',null,'Window end (Houston)',h('input',{name:'end',type:'datetime-local',required:true,disabled:busy})),
     h('button',{className:'primary',type:'submit',disabled:busy},'Publish pickup window')),
    windows.length?h('ul',null,windows.map(window=>h('li',{key:window.id},h('span',null,window.label+' '),
     h('button',{className:'secondary',type:'button',disabled:busy,onClick:()=>this.loadPickupWindows({action:'withdraw',id:window.id})},'Withdraw')))):
    h('p',{role:'status'},'No upcoming windows published.'));
  }
  async operations(){
   this.setState({busy:true,error:''});
   try{const r=await this.props.api('/api/admin/settings',{headers:this.headers()});this.setState({settings:editableSettings(r.settings),catalog:r.catalog,busy:false});}catch(e){this.failure(e);}
  }
  async save(e){
   e.preventDefault();this.setState({busy:true,error:''});
   const {mapLatitude,mapLongitude,...settings}=this.state.settings;
   const mapPin=mapLatitude||mapLongitude?{
    latitude:mapLatitude===''?null:Number(mapLatitude),
    longitude:mapLongitude===''?null:Number(mapLongitude)
   }:null;
   try{const r=await this.props.api('/api/admin/settings',{method:'POST',headers:this.headers(),body:JSON.stringify({...settings,mapPin})});this.setState(({data})=>({settings:editableSettings(r.settings),catalog:r.catalog,data:{...data,pickup:r.pickup},busy:false,settingsStatus:'Operating settings saved.'}));}catch(e){this.failure(e);}
  }
  async audit(){
   this.setState({busy:true,error:''});
   try{const r=await this.props.api('/api/admin/audit',{headers:this.headers()});this.setState({audit:r.records,busy:false});}catch(e){this.failure(e);}
  }
  patch(key,value){this.setState(s=>({settings:{
   ...s.settings,[key]:value,
   ...(key==='address'&&value.trim()!==s.settings.address.trim()?{mapLatitude:'',mapLongitude:''}:{})
  }}));}
  logout(){this.request++;this.setState({token:'',data:null,settings:null,windows:null,catalog:[],audit:null,section:'orders',food:null,draft:null,busy:false,error:'',foodQuery:'',foodFilter:'all'});}
  order(o){
   const {money,labels}=this.props,p=o.pickup;
   return h('article',{className:'panel admin-order kitchen-order',key:o.id},
    h('div',{className:'kitchen-row'},h('h3',null,'#'+o.id.slice(0,8).toUpperCase()),h('span',{className:'kitchen-tag'},labels[o.status]||o.status),h('span',{className:'kitchen-tag '+(o.financialHold?'kitchen-hold':'')},o.paymentStatus)),
    h('p',{className:'muted'},(o.source==='sms'?'SMS':o.source==='web'?'Website':o.source)+' · Created '+date(o.created)+' · Updated '+date(o.updated)),
    h('ul',{className:'kitchen-items'},o.lines.map(x=>h('li',{key:x.id},x.qty+' × '+x.name+' — '+money(x.qty*x.price)))),
    h('p',null,'Subtotal '+money(o.subtotal)+' · Tax '+money(o.tax)+' · Total '+money(o.total)),
    h('p',null,p?.address?'Pickup: '+p.address:'Pickup address not recorded',p?.hours?' · '+p.hours:'',p?.instructions?' · '+p.instructions:''),
    o.requestedPickup?h('p',null,'Requested window: ',o.requestedPickup.label):null,
    o.pickupTime?h('p',null,'Pickup time: ',h('time',{dateTime:o.pickupTime.startsAt},o.pickupTime.label)):h('p',{className:'muted'},'Pickup time pending.'),
    o.next?h('form',{className:'pickup-assignment',key:o.pickupTime?.revision??0,onSubmit:e=>this.assignPickup(e,o)},
     h('label',null,'Pickup time (Houston)',h('input',{type:'datetime-local',name:'pickupTime',defaultValue:o.pickupTime?.localTime||o.requestedPickup?.localStart||'',required:true,disabled:this.state.busy})),
     h('button',{type:'submit',className:'secondary',disabled:this.state.busy},'Save and notify customer')):null,
    h('details',null,h('summary',null,'Payment and delivery details'),h('p',null,'Order ID: '+o.id),h('p',null,'Session: '+(o.session||'Not recorded')),h('p',null,'Invoice: '+(o.invoice||'Not recorded')),o.payment?h('p',null,'Verified: '+date(o.payment.verified_at)+' · '+money(o.payment.amount)+' · '+o.payment.intent_id):null,
     o.charges.map(c=>h('p',{key:c.charge_id},'Charge '+c.charge_id+' · refunded '+money(c.refunded))),o.refunds.map(r=>h('p',{key:r.refund_id},'Refund '+r.refund_id+' · '+money(r.amount)+' · '+r.state)),
     h('h4',null,'Notifications'),o.deliveries.length?o.deliveries.map((n,i)=>h('p',{key:i},n.channel+' · '+n.kind+' · '+n.state+' · '+n.attempts+' attempts'+(n.last_error?' · '+n.last_error:''))):h('p',null,'None recorded')),
    o.next?h('button',{className:'primary',disabled:this.state.busy,onClick:()=>this.advance(o)},'Mark '+labels[o.next]):h('p',{className:'muted'},o.financialHold?'Financial hold / verification required.':'No fulfillment action available.'));
  }
  async loadFood(change){
   this.setState({busy:true,error:'',foodStatus:''});
   try{
    const food=await this.props.api('/api/admin/catalog',{headers:this.headers(),...(change?{method:'POST',body:JSON.stringify(change)}:{})});
    const foodStatus=change?{save:'Menu item saved.',archive:'Menu item removed from ordering.',restore:'Menu item restored.'}[change.action]:'';
    this.setState({food,busy:false,foodStatus,draft:null,...(change?.create?{foodQuery:'',foodFilter:'all'}:{})},()=>{
     if(change)document.getElementById('food-heading')?.focus();
    });
   }catch(e){this.failure(e);}
  }
  editFood(item,focusId='food-name'){
   const draft=item?{...item,price:(item.price/100).toFixed(2),create:false}:blankItem;
   this.setState({draft,foodStatus:'',error:'',photoError:''},()=>document.getElementById(focusId)?.focus());
  }
  patchFood(key,value){
   this.setState(({draft})=>({draft:{...draft,[key]:value}}));
  }
  async choosePhoto(e){
   const input=e.currentTarget,file=input.files[0];
   if(!file)return;
   input.value='';
   this.setState({photoBusy:true,photoError:''});
   try{this.patchFood('image',await preparePhoto(file));}
   catch(error){this.setState({photoError:error.message||'The photo could not be read.'});}
   finally{this.setState({photoBusy:false});}
  }
  photoField(draft,disabled){
   const {photoBusy,photoError}=this.state;
   const source=typeof draft.image==='string'?'data:image/jpeg;base64,'+draft.image:
    this.props.productImage(draft.image===null?{...draft,imageUrl:null}:draft);
   return h('div',{className:'kitchen-photo-editor'},
    h('div',{className:'kitchen-photo-preview'},source?h('img',{src:source,alt:'Product image preview'}):h('span',null,'No photo')),
    h('div',null,
     h('label',{htmlFor:'food-photo'},'Product image'),
     h('input',{id:'food-photo',type:'file',accept:'image/jpeg,image/png,image/webp',disabled,'aria-describedby':'food-photo-help',onChange:e=>this.choosePhoto(e)}),
     h('small',{id:'food-photo-help',className:'muted'},'JPEG, PNG, or WebP, up to 10 MB. Saves with the item.'),
     photoBusy?h('p',{role:'status'},'Preparing photo…'):null,
     photoError?h('p',{role:'alert',className:'kitchen-photo-error'},photoError):null,
     draft.image||draft.imageUrl&&draft.image!==null?h('button',{className:'secondary',type:'button',disabled,onClick:()=>{
      this.patchFood('image',draft.imageUrl?null:undefined);
      this.setState({photoError:''});
     }},'Remove image'):null,
     draft.image===null||draft.image?h('button',{className:'secondary',type:'button',disabled,onClick:()=>{
      this.patchFood('image',undefined);
      this.setState({photoError:''});
     }},'Undo photo change'):null));
  }
  saveFood(e){
   e.preventDefault();
   if(this.state.photoBusy)return;
   const draft=this.state.draft, amount=draft.price.trim();
   if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(amount)){
    this.setState({error:'Enter a USD price with up to two decimal places.'});
    return;
   }
   const [dollars,cents='']=amount.split('.');
   this.loadFood({...draft,action:'save',price:Number(dollars)*100+Number(cents.padEnd(2,'0'))});
  }
  foodForm(food,draft,busy){
   const categories=[...new Set([...food.categories,draft.category].filter(Boolean))];
   return h('form',{className:'panel kitchen-food-form',onSubmit:e=>this.saveFood(e)},
    h('h3',null,draft.create?'New food item':'Edit '+draft.name),
    this.photoField(draft,busy),
    h('div',{className:'kitchen-food-fields'},
     field('Item name','food-name',draft.name,v=>this.patchFood('name',v),{required:true,maxLength:100,disabled:busy}),
     field('Menu code (for SMS)','food-code',draft.id,v=>this.patchFood('id',v),{required:true,readOnly:!draft.create,pattern:'[a-z]{1,32}',maxLength:32,disabled:busy}),
     select('Category','food-category',draft.category,[['','Choose a category'],...categories.map(c=>[c,c])],v=>this.patchFood('category',v),{required:true,disabled:busy}),
     field('Serving size','food-unit',draft.unit,v=>this.patchFood('unit',v),{required:true,maxLength:60,disabled:busy}),
     field('Price (USD)','food-price',draft.price,v=>this.patchFood('price',v),{inputMode:'decimal',placeholder:'0.00',required:true,maxLength:9,disabled:busy})),
    h('label',null,'Description',h('textarea',{value:draft.description,maxLength:600,rows:3,disabled:busy,onChange:e=>this.patchFood('description',e.target.value)})),
    h('label',{className:'check'},h('input',{type:'checkbox',checked:draft.available,disabled:busy,onChange:e=>this.patchFood('available',e.target.checked)}),'Available to order'),
    draft.pausedInSettings?h('p',{className:'muted'},'This item also has an availability override in Operating settings.'):null,
    h('div',{className:'kitchen-row'},h('button',{className:'primary',type:'submit',disabled:busy},'Save item'),
     h('button',{className:'secondary',type:'button',disabled:busy,onClick:()=>this.setState({draft:null,error:''},()=>document.getElementById('food-heading')?.focus())},'Cancel')));
  }
  foodRow(item,disabled){
   const action=item.archived?'restore':'archive', label=item.archived?'Restore':'Archive',status=foodState(item),source=this.props.productImage(item);
   const thumbnail=source?h('img',{src:source,alt:'',loading:'lazy',decoding:'async'}):h('span',null,item.archived?'No photo':'Add photo');
   return h('li',{key:item.id,className:'kitchen-food-card'},
    h('div',{className:'kitchen-card-media'},
     item.archived?h('div',{className:'kitchen-item-thumbnail'},thumbnail):
      h('button',{type:'button',className:'kitchen-item-thumbnail',disabled,'aria-label':(source?'Change':'Add')+' photo for '+item.name,
       onClick:()=>this.editFood(item,'food-photo')},thumbnail),
     h('small',{className:'kitchen-tag','data-state':status},status)),
    h('div',{className:'kitchen-item-identity'},h('h3',null,item.name),h('small',{className:'muted'},item.category+' · '+item.unit),h('small',{className:'kitchen-item-code'},item.id)),
    h('div',{className:'kitchen-card-bottom'},h('strong',{className:'kitchen-catalog-price'},this.props.money(item.price)),
    h('div',{className:'kitchen-catalog-actions'},
     item.archived?null:h('button',{className:'secondary',disabled,'aria-label':'Edit '+item.name,onClick:()=>this.editFood(item)},'Edit'),
     h('button',{className:'secondary',disabled,'aria-label':label+' '+item.name,onClick:()=>{
      if(item.archived||window.confirm('Remove '+item.name+' from ordering? You can restore it later.'))this.loadFood({action,id:item.id,revision:item.revision});
     }},label))));
  }
  foodEditor(){
   const {food,draft,busy,foodStatus,foodQuery,foodFilter,photoBusy}=this.state;
   const query=foodQuery.trim().toLowerCase();
   const categoryOrder=new Map(food?.categories.map((category,index)=>[category,index]));
   const items=food?.items.filter(item=>(foodFilter==='all'||foodState(item)===foodFilter)&&
    [item.name,item.category,item.id].some(value=>value.toLowerCase().includes(query)))
    .sort((a,b)=>(categoryOrder.get(a.category)??categoryOrder.size)-(categoryOrder.get(b.category)??categoryOrder.size));

   return h('section',{'aria-labelledby':'food-heading'},
    h('div',{className:'kitchen-section-header'},h('div',null,h('h2',{id:'food-heading',tabIndex:-1},'Food & prices'),
     h('p',{className:'muted'},'Manage the menu used for website and SMS orders.')),
     food&&!draft?h('button',{className:'primary',disabled:busy,onClick:()=>this.editFood()},'Add food item'):null),
    foodStatus?h('p',{className:'kitchen-feedback',role:'status'},foodStatus):null,
    food&&draft?this.foodForm(food,draft,busy||photoBusy):null,
    food&&!draft?h('div',{className:'kitchen-catalog'},
     h('div',{className:'kitchen-catalog-toolbar'},
      field('Search catalog','food-search',foodQuery,v=>this.setState({foodQuery:v}),{type:'search',placeholder:'Name, category, or menu code'}),
      select('Availability','food-filter',foodFilter,[['all','All items'],['Available','Available'],['Paused','Paused'],['Archived','Archived']],v=>this.setState({foodFilter:v}))),
     items.length?h('ul',{className:'kitchen-card-grid'},items.map(item=>this.foodRow(item,busy))):h('p',{className:'kitchen-catalog-empty'},'No food items match your filters.')):null);
  }
  openSection(section){
   this.setState({section,error:'',draft:null,foodStatus:'',settingsStatus:''},()=>{
    document.getElementById(section+'-heading')?.focus();
    this.refreshSection();
   });
  }
  refreshSection(){
   const {section,data}=this.state;
   if(section==='food')return this.loadFood();
   if(section==='windows')return this.loadPickupWindows();
   if(section==='settings')return this.operations();
   if(section==='audit')return this.audit();
   return this.load(data.offset);
  }
  orderBoard(){
   const s=this.state,d=s.data,p=d.pickup;
   return h('section',{'aria-labelledby':'orders-heading'},h('h2',{id:'orders-heading',tabIndex:-1},'Orders'),
     h('div',{className:'kitchen-overview'},
      h('div',{className:'panel kitchen-overview-card'},h('span',null,'Order intake'),
       h('strong',{className:p.acceptingOrders?'intake-open':''},p.acceptingOrders?'Open':'Paused'),
       h('small',{className:'muted'},p.address||'Pickup address not configured')),
      h('div',{className:'panel kitchen-overview-card'},h('span',null,'Pickup hours'),
       h('strong',null,p.hours||'Not configured')),
      h('div',{className:'panel kitchen-overview-card'},h('span',null,'Notification queue'),
       h('strong',null,d.notifications.find(n=>n.state==='pending')?.count||0),h('small',{className:'muted'},'Pending'))),
     h('form',{className:'panel kitchen-filters',onSubmit:e=>{e.preventDefault();this.load();}},field('Search order / session / invoice','kitchen-search',s.q,v=>this.setState({q:v}),{type:'search',maxLength:150}),select('Status','kitchen-status',s.status,[['active','Active queue'],['all','All history'],['awaiting_payment','Awaiting payment'],['paid','Paid'],['preparing','Preparing'],['ready','Ready'],['completed','Completed'],['cancelled','Cancelled'],['refunded','Refunded'],['exception','Exception']],v=>this.setState({status:v})),select('Channel','kitchen-source',s.source,[['all','All channels'],['web','Website'],['sms','SMS']],v=>this.setState({source:v})),h('button',{className:'primary',type:'submit',disabled:s.busy},'Apply filters')),
     h('div',{className:'kitchen-grid'},d.orders.length?d.orders.map(o=>this.order(o)):h('p',null,'No matching orders.')),
     h('div',{className:'kitchen-row'},h('button',{className:'secondary',disabled:s.busy||!d.offset,onClick:()=>this.load(Math.max(0,d.offset-d.limit))},'Previous'),h('span',null,'Showing '+(d.orders.length?d.offset+1:0)+'–'+(d.offset+d.orders.length)),h('button',{className:'secondary',disabled:s.busy||!d.hasMore,onClick:()=>this.load(d.offset+d.limit)},'Next')));
  }
  operatingSettings(){
   const s=this.state;
   return h('section',{'aria-labelledby':'settings-heading'},h('h2',{id:'settings-heading',tabIndex:-1},'Operating settings'),
    s.settingsStatus?h('p',{className:'kitchen-feedback',role:'status'},s.settingsStatus):null,
    s.settings?h('form',{className:'panel kitchen-settings',onSubmit:e=>this.save(e)},
     field('Pickup address','ops-address',s.settings.address,v=>this.patch('address',v),{maxLength:500}),
     field('Hours (approved text)','ops-hours',s.settings.hours,v=>this.patch('hours',v),{maxLength:500}),
     field('Pickup instructions','ops-instructions',s.settings.instructions,v=>this.patch('instructions',v),{maxLength:1000}),
     h('fieldset',null,h('legend',null,'Pickup map pin'),
      field('Latitude','ops-latitude',s.settings.mapLatitude,v=>this.patch('mapLatitude',v),{type:'number',step:'any',min:-85,max:85}),
      field('Longitude','ops-longitude',s.settings.mapLongitude,v=>this.patch('mapLongitude',v),{type:'number',step:'any',min:-180,max:180}),
      h('small',null,'Use coordinates for the pickup entrance. Leave both blank to hide the map.')),
     h('label',{className:'check'},h('input',{type:'checkbox',checked:s.settings.acceptingOrders,onChange:e=>this.patch('acceptingOrders',e.target.checked)}),'Accept new orders'),
     h('p',null,'Live intake also requires server enablement, address and hours.'),h('h3',null,'Pause individual menu items'),
     s.catalog.map(item=>h('label',{className:'check',key:item.id},h('input',{type:'checkbox',checked:s.settings.disabledItems.includes(item.id),onChange:e=>this.patch('disabledItems',e.target.checked?[...s.settings.disabledItems,item.id]:s.settings.disabledItems.filter(id=>id!==item.id))}),item.name)),
     h('button',{className:'primary',type:'submit',disabled:s.busy},'Save settings')):null);
  }
  auditPanel(){
   const {audit}=this.state;
   return h('section',{'aria-labelledby':'audit-heading'},h('h2',{id:'audit-heading',tabIndex:-1},'Audit history'),
    audit?h('div',{className:'panel'},audit.length?audit.map(r=>{
     const item=r.action.startsWith('catalog_')&&JSON.parse(r.after_value);
     return h('p',{key:r.id},date(r.created)+' · '+r.actor_id+' · '+r.action.replaceAll('_',' '),
      item?' · '+item.name:r.order_id?' · '+r.order_id+' · '+r.before_value+' → '+r.after_value:'');
    }):h('p',null,'No audit records.')):null);
  }
  brand(){
   return h('a',{className:'kitchen-brand',href:'/', 'aria-label':'Ace Boudin Ball Express storefront'},
    h('span',{className:'kitchen-brand-mark','aria-hidden':'true'},'A'),
    h('span',null,'Ace Boudin Ball',h('small',null,'Express')));
  }
  render(){
   const s=this.state,d=s.data;
   const error=s.error?h('p',{className:'error',role:'alert'},s.error):null;
   if(!d)return h('main',{className:'kitchen-dashboard kitchen-login'},
    this.brand(),h('h1',null,'Kitchen dashboard'),error,
    h('form',{className:'panel',onSubmit:e=>{e.preventDefault();this.load();}},
     field('Staff access token','admin-token',s.token,v=>this.setState({token:v}),{type:'password',autoComplete:'off',required:true,disabled:s.busy}),
     h('button',{type:'submit',className:'primary',disabled:s.busy},'Load orders')),
    h('a',{className:'admin-storefront-link',href:'/'},'View storefront'));
   const sections=d.actor.role==='manager'?navigation:navigation.slice(0,1);
   return h('main',{className:'kitchen-dashboard kitchen-workspace'},
    h('aside',{className:'kitchen-sidebar'},
     this.brand(),
     h('nav',{className:'kitchen-navigation','aria-label':'Admin sections'},sections.map(([id,label])=>
      h('button',{key:id,type:'button',disabled:s.busy||s.photoBusy,'aria-current':s.section===id?'page':undefined,onClick:()=>this.openSection(id)},label))),
     h('div',{className:'kitchen-account'},h('span',{className:'kitchen-avatar','aria-hidden':'true'},d.actor.id.slice(0,1).toUpperCase()),
      h('div',null,h('strong',null,d.actor.id),h('small',null,d.actor.role))),
     h('div',{className:'kitchen-session-actions'},
      h('a',{className:'admin-storefront-link',href:'/'},'View storefront'),
      h('button',{type:'button',disabled:s.busy||s.photoBusy,onClick:()=>this.logout()},'Sign out'))),
    h('div',{className:'kitchen-content'},
     h('header',{className:'kitchen-header'},h('div',{className:'kitchen-header-copy'},h('h1',null,'Kitchen dashboard'),
      this.props.demo?h('span',{className:'kitchen-demo'},'Demo mode'):null),
      h('button',{className:'secondary',disabled:s.busy||s.photoBusy||Boolean(s.draft),onClick:()=>this.refreshSection()},'Refresh')),
     error,
     h('div',{className:'kitchen-section-view',key:s.section,'aria-busy':s.busy},s.section==='orders'?this.orderBoard():d.actor.role!=='manager'?null:
      s.section==='food'?this.foodEditor():s.section==='settings'?this.operatingSettings():
      s.section==='windows'?(s.windows?this.pickupWindowEditor():h('h2',{id:'windows-heading',tabIndex:-1},'Pickup windows')):this.auditPanel())));
  }
 }
 window.KitchenDashboard=KitchenDashboard;
})();
