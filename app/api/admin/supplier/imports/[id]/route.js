import {NextResponse} from 'next/server';
import {supplierAdmin,supplierBody,supplierApi,importValues,badInput} from '@/lib/supplier-admin';
import {supplierRpc} from '@/lib/supplier-service';
import {isUuid} from '@/lib/supplier-values.mjs';
export async function PATCH(request,{params}){return supplierApi(async()=>{
 const auth=await supplierAdmin(request,{mutation:true,scope:'edit'});if(auth.response)return auth.response;
 const {id}=await params;if(!isUuid(id))throw badInput('Choose a valid product.');const values=importValues(await supplierBody(request),{editing:true});
 return NextResponse.json(await supplierRpc('shop_supplier_import_update',{p_template_id:id,p_values:values}));
});}
