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
