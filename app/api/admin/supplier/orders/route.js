import {NextResponse} from 'next/server';
import {supplierAdmin,supplierApi,badInput} from '@/lib/supplier-admin';
import {supplierRpc} from '@/lib/supplier-service';
import {isUuid} from '@/lib/supplier-values.mjs';
export async function GET(request){return supplierApi(async()=>{const auth=await supplierAdmin(request,{scope:'orders'});if(auth.response)return auth.response;
 const url=new URL(request.url),before=url.searchParams.get('before'),id=url.searchParams.get('id');if((before&&!Number.isFinite(Date.parse(before)))||(id&&!isUuid(id)))throw badInput('Invalid page cursor.');
 return NextResponse.json({orders:await supplierRpc('shop_supplier_orders',{p_before:before,p_before_id:id,p_search:(url.searchParams.get('search')||'').slice(0,100)})});
});}
