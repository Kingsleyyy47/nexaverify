import {NextResponse} from 'next/server';
import {supplierAdmin,supplierApi,supplierBody,badInput} from '@/lib/supplier-admin';
import {supplierRpc} from '@/lib/supplier-service';
import {isUuid} from '@/lib/supplier-values.mjs';
export async function GET(request){return supplierApi(async()=>{const auth=await supplierAdmin(request,{scope:'ordering'});if(auth.response)return auth.response;return NextResponse.json(await supplierRpc('shop_supplier_display_order'));});}
export async function POST(request){return supplierApi(async()=>{const auth=await supplierAdmin(request,{mutation:true,scope:'ordering'});if(auth.response)return auth.response;const body=await supplierBody(request,true);
 if(!Array.isArray(body.categoryIds)||body.categoryIds.length>1000||body.categoryIds.some(id=>!isUuid(id))||!body.productIds||Array.isArray(body.productIds)||typeof body.productIds!=='object'||typeof body.revision!=='string'||!/^[a-f0-9]{32}$/.test(body.revision))throw badInput('Reload a valid display-order list.');
 for(const [category,ids] of Object.entries(body.productIds))if(!isUuid(category)||!Array.isArray(ids)||ids.length>1000||ids.some(id=>!isUuid(id)))throw badInput('Invalid product order.');
 return NextResponse.json(await supplierRpc('shop_supplier_save_order',{p_category_ids:body.categoryIds,p_product_ids:body.productIds,p_revision:body.revision}));
});}
