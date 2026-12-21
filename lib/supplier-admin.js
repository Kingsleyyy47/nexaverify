import 'server-only';
import {NextResponse} from 'next/server';
import {getSessionProfile,isAdmin,shopMutationGuard} from '@/lib/shop-release-security';
import {readLimitedJson} from '@/lib/bounded-body.mjs';
import {readObjectBody} from '@/lib/shop-request-body.mjs';
import {numberValue,isUuid} from '@/lib/supplier-values.mjs';
import {supplierRpc,supplierError} from '@/lib/supplier-service';
export async function supplierAdmin(request,{mutation=false,multipart=false,scope='read'}={}){
 if(mutation){if(multipart){if(request.headers.get('origin')!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site')return {response:NextResponse.json({error:'Forbidden origin'},{status:403})};}else{const response=shopMutationGuard(request);if(response)return {response};}}
 const {user,profile}=await getSessionProfile();if(!user||!isAdmin(profile))return {response:NextResponse.json({error:'Forbidden'},{status:403})};
 if(!await supplierRpc('shop_supplier_admin_budget',{p_user:user.id,p_scope:scope}))return {response:NextResponse.json({error:'Too many requests. Try again shortly.'},{status:429})};
 return {user,profile};
}
export function badInput(message){return Object.assign(new Error(message),{code:'VALIDATION'});}
export async function supplierBody(request,large=false){let value;try{value=large?await readLimitedJson(request,1024*1024):await readObjectBody(request);}catch{throw badInput('Send a supported JSON object.');}if(!value||typeof value!=='object'||Array.isArray(value))throw badInput('Send a valid JSON object.');return value;}
export function importValues(body,{editing=false}={}){
 if(typeof body.name!=='string'||!body.name.trim()||body.name.length>300||typeof body.description!=='string'||body.description.length>4000)throw badInput('Enter a product name and description of supported length.');
 if(body.categoryId&&!isUuid(body.categoryId))throw badInput('Choose a valid category.');
 if(!body.categoryId&&(!body.newCategoryName?.trim()||body.newCategoryName.length>150))throw badInput('Choose or create a category.');
 if(editing&&!body.categoryId)throw badInput('Choose an existing category.');
 const value={name:body.name.trim(),description:body.description,categoryId:body.categoryId||null,markupPercent:numberValue(body.markupPercent,{max:1000,nullable:true}),imageUrl:body.imageUrl||null};
 if(editing){if(typeof body.autoPricing!=='boolean'||typeof body.archived!=='boolean')throw badInput('Choose valid pricing and visibility options.');value.autoPricing=body.autoPricing;value.manualPriceNgn=body.autoPricing?null:numberValue(body.manualPriceNgn,{min:0.01,max:9999999999.99});value.archived=body.archived;}
 else {if(!/^[1-9][0-9]{0,17}$/.test(String(body.productId)))throw badInput('Choose a supplier product.');value.productId=String(body.productId);value.newCategoryName=body.newCategoryName?.trim()||null;}
 if(value.imageUrl){let image,site;try{image=new URL(value.imageUrl);site=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);}catch{throw badInput('Upload a valid store image.');}if(image.origin!==site.origin||!image.pathname.startsWith('/storage/v1/object/public/logos/')||image.search||image.hash)throw badInput('Upload a valid store image.');}
 return value;
}
export async function supplierApi(work){let response;try{response=await work();}catch(error){const result=supplierError(error);response=NextResponse.json({error:result.error},{status:result.status});}response.headers.set('Cache-Control','private, no-store');return response;}
