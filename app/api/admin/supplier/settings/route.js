import {NextResponse} from 'next/server';
import {supplierAdmin,supplierBody,supplierApi,badInput} from '@/lib/supplier-admin';
import {supplierRpc} from '@/lib/supplier-service';
import {numberValue} from '@/lib/supplier-values.mjs';
export async function POST(request){return supplierApi(async()=>{
 const auth=await supplierAdmin(request,{mutation:true,scope:'settings'});if(auth.response)return auth.response;
 const body=await supplierBody(request);if(typeof body.useStoreRate!=='boolean')throw badInput('Choose a valid exchange-rate mode.');
 const values={useStoreRate:body.useStoreRate,usdRate:body.useStoreRate?null:numberValue(body.usdRate,{min:0.000001}),markupPercent:numberValue(body.markupPercent,{max:1000}),lowBalanceUsd:numberValue(body.lowBalanceUsd)};
 return NextResponse.json(await supplierRpc('shop_supplier_settings_save',{p_values:values}));
});}
