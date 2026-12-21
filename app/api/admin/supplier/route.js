import {NextResponse} from 'next/server';
import {supplierAdmin,supplierApi} from '@/lib/supplier-admin';
import {supplierState,syncSupplier} from '@/lib/supplier-service';
export const maxDuration=60;
export async function GET(request){return supplierApi(async()=>{const auth=await supplierAdmin(request);if(auth.response)return auth.response;return NextResponse.json(await supplierState(),{headers:{'Cache-Control':'no-store'}});});}
export async function POST(request){return supplierApi(async()=>{const auth=await supplierAdmin(request,{mutation:true,scope:'refresh'});if(auth.response)return auth.response;await syncSupplier(true);return NextResponse.json(await supplierState());});}
