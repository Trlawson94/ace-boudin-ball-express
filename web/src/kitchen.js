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
 class KitchenDashboard extends React.Component{
  constructor(p){super(p);this.state={token:'',data:null,status:'active',source:'all',q:'',busy:false,error:'',settings:null,catalog:[],audit:null,section:'orders',food:null,draft:null,foodStatus:'',settingsStatus:''};this.request=0;}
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
  logout(){this.request++;this.setState({token:'',data:null,settings:null,windows:null,catalog:[],audit:null,section:'orders',food:null,draft:null,busy:false,error:''});}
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
    this.setState({food,busy:false,foodStatus,draft:null},()=>{
     if(change)document.getElementById('food-heading')?.focus();
    });
   }catch(e){this.failure(e);}
  }
  editFood(item){
   const draft=item?{...item,price:(item.price/100).toFixed(2),create:false}:blankItem;
   this.setState({draft,foodStatus:'',error:''},()=>document.getElementById('food-name')?.focus());
  }
  patchFood(key,value){
   this.setState(({draft})=>({draft:{...draft,[key]:value}}));
  }
  saveFood(e){
   e.preventDefault();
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
   const action=item.archived?'restore':'archive', label=item.archived?'Restore':'Archive';
   return h('li',{key:item.id},
    h('div',null,h('strong',null,item.name),h('small',{className:'muted'},item.category+' · '+item.unit+' · '+item.id)),
    h('div',{className:'kitchen-catalog-price'},h('strong',null,this.props.money(item.price)),
     h('small',{className:'kitchen-tag'},item.archived?'Archived':item.available&&!item.pausedInSettings?'Available':'Paused')),
    h('div',{className:'kitchen-catalog-actions'},
     item.archived?null:h('button',{className:'secondary',disabled,'aria-label':'Edit '+item.name,onClick:()=>this.editFood(item)},'Edit'),
     h('button',{className:'secondary',disabled,'aria-label':label+' '+item.name,onClick:()=>{
      if(item.archived||window.confirm('Remove '+item.name+' from ordering? You can restore it later.'))this.loadFood({action,id:item.id,revision:item.revision});
     }},label)));
  }
  foodEditor(){
   const {food,draft,busy,foodStatus}=this.state;
   return h('section',{'aria-labelledby':'food-heading'},
    h('div',{className:'kitchen-section-header'},h('div',null,h('h2',{id:'food-heading',tabIndex:-1},'Food & prices'),
     h('p',{className:'muted'},'Manage the menu used for website and SMS orders.')),
     food&&!draft?h('button',{className:'primary',disabled:busy,onClick:()=>this.editFood()},'Add food item'):null),
    foodStatus?h('p',{className:'kitchen-feedback',role:'status'},foodStatus):null,
    food&&draft?this.foodForm(food,draft,busy):null,
    food?h('div',{className:'panel kitchen-catalog'},h('ul',null,food.items.map(item=>this.foodRow(item,busy||Boolean(draft))))):null);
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
     h('p',{role:'status'},p.acceptingOrders?'Order intake open':'Order intake paused',' · ',p.address||'Pickup address not configured',' · ',p.hours||'Hours not configured'),
     h('p',null,'Notification queue: '+(d.notifications.map(n=>n.state+' '+n.count).join(' · ')||'Empty')),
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
  render(){
   const s=this.state,d=s.data;
   const error=s.error?h('p',{className:'error',role:'alert'},s.error):null;
   if(!d)return h('main',{className:'wrap admin kitchen-dashboard kitchen-login'},h('h1',null,'Kitchen dashboard'),error,
    h('form',{className:'panel',onSubmit:e=>{e.preventDefault();this.load();}},
     field('Staff access token','admin-token',s.token,v=>this.setState({token:v}),{type:'password',autoComplete:'off',required:true,disabled:s.busy}),
     h('button',{type:'submit',className:'primary',disabled:s.busy},'Load orders')));
   const sections=d.actor.role==='manager'?navigation:navigation.slice(0,1);
   return h('main',{className:'wrap admin kitchen-dashboard'},
    h('header',{className:'kitchen-header'},h('div',null,h('h1',null,'Kitchen dashboard'),h('p',{className:'muted'},d.actor.id+' · '+d.actor.role)),
     h('div',{className:'kitchen-row'},h('button',{className:'secondary',disabled:s.busy,onClick:()=>this.refreshSection()},'Refresh'),
      h('button',{className:'secondary',disabled:s.busy,onClick:()=>this.logout()},'Sign out'))),
    h('div',{className:'kitchen-workspace'},
     h('nav',{className:'kitchen-navigation','aria-label':'Admin sections'},sections.map(([id,label])=>
      h('button',{key:id,type:'button',disabled:s.busy,'aria-current':s.section===id?'page':undefined,onClick:()=>this.openSection(id)},label))),
     h('div',{className:'kitchen-content'},error,s.busy?h('p',{className:'muted',role:'status'},'Working…'):null,
      s.section==='orders'?this.orderBoard():d.actor.role!=='manager'?null:
       s.section==='food'?this.foodEditor():s.section==='settings'?this.operatingSettings():
       s.section==='windows'?(s.windows?this.pickupWindowEditor():h('h2',{id:'windows-heading',tabIndex:-1},'Pickup windows')):this.auditPanel())));
  }
 }
 window.KitchenDashboard=KitchenDashboard;
})();
