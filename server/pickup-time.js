import {fail} from './domain.js';

const timeZone='America/Chicago';
const minute=60_000;
const wallFormatter=new Intl.DateTimeFormat('en-US',{
 timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
const labelFormatter=new Intl.DateTimeFormat('en-US',{
 timeZone,weekday:'short',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'
});

export function houstonWallTime(timestamp){
 const {year,month,day,hour,minute}=Object.fromEntries(wallFormatter.formatToParts(timestamp).map(({type,value})=>[type,value]));
 return `${year}-${month}-${day}T${hour}:${minute}`;
}

export function parsePickupTime(input,now=Date.now()){
 if(typeof input!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input))fail('Enter a pickup date and time in Houston.');
 const local=Date.parse(input+'Z');
 if(!Number.isFinite(local)||new Date(local).toISOString().slice(0,16)!==input)fail('Enter a valid pickup date and time.');
 const offsets=new Set([-24,0,24].map(hours=>{
  const timestamp=local+hours*60*minute;
  return Date.parse(houstonWallTime(timestamp)+'Z')-timestamp;
 }));
 const matches=[...offsets].map(offset=>local-offset).filter(timestamp=>houstonWallTime(timestamp)===input);
 if(matches.length!==1)fail('Choose a different Houston time because the clocks change at that time.');
 if(matches[0]<=now)fail('Pickup time must be in the future.');
 return new Date(matches[0]).toISOString();
}

export function getPickupTime(db,orderId){
 return db.prepare('SELECT starts_at,revision FROM pickup_times WHERE order_id=?').get(orderId);
}

export function pickupTimeView(row){
 if(!row)return null;
 const date=new Date(row.starts_at);
 return {startsAt:row.starts_at,localTime:houstonWallTime(date),label:labelFormatter.format(date),revision:row.revision};
}

const dateLabel=new Intl.DateTimeFormat('en-US',{timeZone,weekday:'short',month:'short',day:'numeric'});
const timeLabel=new Intl.DateTimeFormat('en-US',{timeZone,hour:'numeric',minute:'2-digit'});
const endingLabel=new Intl.DateTimeFormat('en-US',{timeZone,hour:'numeric',minute:'2-digit',timeZoneName:'short'});

export function pickupWindowView(window){
 const start=new Date(window.startsAt),end=new Date(window.endsAt);
 const localStart=houstonWallTime(start),day=localStart.slice(0,10);
 const startLabel=timeLabel.format(start);
 const endLabel=houstonWallTime(end).startsWith(day)?endingLabel.format(end):`${dateLabel.format(end)}, ${endingLabel.format(end)}`;
 return {...window,localStart,day,dateLabel:dateLabel.format(start),startLabel,endLabel,label:`${dateLabel.format(start)}, ${startLabel} – ${endLabel}`};
}

export function pickupWindows(db,now=new Date().toISOString()){
 const row=db.prepare('SELECT payload FROM kitchen_settings WHERE id=?').get('pickup_windows');
 return (row?JSON.parse(row.payload):[]).filter(window=>window.startsAt>now);
}

export const unavailablePickupWindow='This pickup window is no longer available. Choose another window.';

export function requestedPickupWindow(db,id){
 if(id===undefined||id===null)return null;
 if(typeof id!=='string'||!id)fail('Invalid pickup window.');
 const window=pickupWindows(db).find(window=>window.id===id);
 if(!window)fail(unavailablePickupWindow,409);
 return pickupWindowView(window);
}
