import {NextResponse} from 'next/server';
import {supplierAdmin,supplierBody,supplierApi,badInput} from '@/lib/supplier-admin';
import {supplierRpc} from '@/lib/supplier-service';
import {isUuid} from '@/lib/supplier-values.mjs';
// Old Category Shuffle URL retained; writes are now atomic with full membership checks.
export async function POST(request){return supplierApi(async()=>{
 const auth=await supplierAdmin(request,{mutation:true,scope:'ordering'});if(auth.response)return auth.response;
 const {orderedIds}=await supplierBody(request);if(!Array.isArray(orderedIds)||!orderedIds.length||orderedIds.some(id=>!isUuid(id)))throw badInput('Provide the complete category list.');
 await supplierRpc('shop_supplier_save_order',{p_category_ids:orderedIds});return NextResponse.json({ok:true});
});}
