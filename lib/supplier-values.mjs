export const isUuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
export function numberValue(value,{min=0,max=1e9,nullable=false}={}){
 if(nullable&&(value===null||value===undefined||value===''))return null;
 if(!['number','string'].includes(typeof value)||String(value).trim()==='')throw Object.assign(Error('Enter a valid number'),{code:'VALIDATION'});
 const n=Number(value);if(!Number.isFinite(n)||n<min||n>max)throw Object.assign(Error('Enter a valid number'),{code:'VALIDATION'});return n;
}
export function plainText(value,max=4000){return String(value??'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<br\s*\/?>|<\/p>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/https?:\/\/(?:www\.)?shopviaclone22\.com\S*/gi,'').replace(/shopviaclone(?:22\.com)?/gi,'').trim().slice(0,max);}
export function retailPrice(cost,rate,markup){
 try{const c=numberValue(cost,{min:0.000001}),r=numberValue(rate,{min:0.000001}),m=numberValue(markup,{max:1000});const cents=Math.round(c*r*(1+m/100)*100);return Number.isSafeInteger(cents)&&cents>0&&cents<=999999999999?cents/100:null;}catch{return null;}
}
export function imageSource(value){
 if(typeof value!=='string'||value.length>2048)return null;
 try{const u=new URL(value,'https://shopviaclone22.com');if(u.protocol!=='https:'||u.hostname!=='shopviaclone22.com'||u.port||u.username||u.password||u.search||u.hash)return null;return u.href;}catch{return null;}
}
export function normalizeSupplierProduct(row,category={}){
 const id=String(row.id??'').trim();if(!/^[1-9][0-9]{0,17}$/.test(id))throw Error('Invalid supplier item');
 const stock=numberValue(row.amount,{max:2147483647}),minimum=numberValue(row.min,{min:1,max:2147483647}),maximum=numberValue(row.max,{min:1,max:2147483647});
 if(![stock,minimum,maximum].every(Number.isInteger)||maximum<minimum)throw Error('Invalid supplier availability');
 return {id,categoryId:String(category.id??'uncategorized').slice(0,100),categoryName:plainText(category.name||'Other',200),name:plainText(row.name,300),description:plainText(row.description),costUsd:numberValue(row.price,{min:0.000001}),stock,minimum,maximum,icon:imageSource(category.icon)};
}
