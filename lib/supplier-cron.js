import 'server-only';
import {supplierRpc} from '@/lib/supplier-service';
export async function supplierCronAuthorized(request){
 const stamp=request.headers.get('x-supplier-timestamp'),signature=request.headers.get('x-supplier-signature');
 if(!/^[1-9][0-9]{9}$/.test(stamp||'')||!/^[a-f0-9]{64}$/.test(signature||'')||Math.abs(Date.now()/1000-Number(stamp))>90)return false;
 return await supplierRpc('shop_supplier_cron_authorize',{p_timestamp:Number(stamp),p_signature:signature})===true;
}
