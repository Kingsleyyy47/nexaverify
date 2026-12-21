import {NextResponse} from 'next/server';
import {supplierCronAuthorized} from '@/lib/supplier-cron';
import {syncSupplier} from '@/lib/supplier-service';
export const maxDuration=60;
export async function POST(request){try{if(!await supplierCronAuthorized(request))return NextResponse.json({error:'Forbidden'},{status:403});return NextResponse.json(await syncSupplier(false));}catch{return NextResponse.json({error:'Supplier sync unavailable'},{status:503});}}
