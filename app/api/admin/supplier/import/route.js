import {NextResponse} from 'next/server';
import {supplierAdmin,supplierBody,supplierApi,importValues} from '@/lib/supplier-admin';
import {supplierRpc} from '@/lib/supplier-service';
import {supplierIcon} from '@/lib/supplier-media';
export const maxDuration=60;
export async function POST(request){return supplierApi(async()=>{
 const auth=await supplierAdmin(request,{mutation:true,scope:'import'});if(auth.response)return auth.response;
 const body=await supplierBody(request),values=importValues(body);let imageWarning=false;
 if(!values.imageUrl&&body.useSupplierIcon!==false){try{values.imageUrl=await supplierIcon(values.productId);}catch{imageWarning=true;}}
 const result=await supplierRpc('shop_supplier_import',{p_values:values});return NextResponse.json({...result,imageWarning});
});}
