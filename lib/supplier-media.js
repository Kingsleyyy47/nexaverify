import 'server-only';
import sharp from 'sharp';
import {createHash,randomUUID} from 'node:crypto';
import {createAdminClient} from '@/lib/supabase/admin';
import {integrationFetch} from '@/lib/shop-release-integration';
import {supplierRpc} from '@/lib/supplier-service';
import {imageSource} from '@/lib/supplier-values.mjs';
const MAX=3*1024*1024;
export async function boundedBytes(stream,limit=MAX){const reader=stream?.getReader();if(!reader)return new Uint8Array();const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw Error('Image exceeds 3MB');}chunks.push(value);}}finally{reader.releaseLock();}const joined=new Uint8Array(size);let offset=0;for(const value of chunks){joined.set(value,offset);offset+=value.byteLength;}return joined;}
export async function rasterImage(bytes){
 const b=Buffer.from(bytes);const valid=(b[0]===137&&b.subarray(1,4).toString()==='PNG')||(b[0]===255&&b[1]===216&&b[2]===255)||b.subarray(0,6).toString()==='GIF87a'||b.subarray(0,6).toString()==='GIF89a'||(b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP');
 if(!valid||b.length>MAX)throw Error('Use a PNG, JPG, WebP or GIF image under 3MB');
 return sharp(b,{limitInputPixels:16000000,pages:1}).rotate().resize(512,512,{fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();
}
export async function uploadSupplierImage(bytes){const image=await rasterImage(bytes),admin=createAdminClient(),name=`catalog/${randomUUID()}.webp`;const {error}=await admin.storage.from('logos').upload(name,image,{contentType:'image/webp',upsert:false});if(error)throw Error('Image upload unavailable');return admin.storage.from('logos').getPublicUrl(name).data.publicUrl;}
export async function supplierIcon(productId){
 const source=imageSource(await supplierRpc('shop_supplier_image_source',{p_product_id:productId}));if(!source)return null;
 const key=createHash('sha256').update(source).digest('hex'),cached=await supplierRpc('shop_supplier_media_get',{p_key:key});if(cached)return cached;
 const response=await integrationFetch('supplier-image',source,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});if(!response.ok||Number(response.headers.get('content-length')||0)>MAX)throw Error('Icon unavailable');
 const url=await uploadSupplierImage(await boundedBytes(response.body));await supplierRpc('shop_supplier_media_put',{p_key:key,p_url:url});return url;
}
