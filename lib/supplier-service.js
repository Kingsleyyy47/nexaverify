import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {readSupplierCatalog,readSupplierBalance} from '@/lib/shopviaclone';
export async function supplierRpc(name,args={}){const {data,error}=await createAdminClient().rpc(name,args);if(error)throw Object.assign(new Error('Supplier operation unavailable'),{code:error.code,reason:error.message});return data;}
export async function syncSupplier(force=false){
 const token=await supplierRpc('shop_supplier_sync_claim',{p_force:force});if(!token)return {cached:true};
 try{const products=await readSupplierCatalog();let balance=null;try{balance=await readSupplierBalance();}catch{/* Catalog can remain usable if only the balance read fails. */}
  return await supplierRpc('shop_supplier_catalog_apply',{p_products:products,p_balance:balance,p_token:token,p_full:true});
 }catch{await supplierRpc('shop_supplier_sync_failed',{p_token:token}).catch(()=>{});throw Error('Supplier sync unavailable. Try again shortly.');}
}
export async function supplierState(){
 let settings=await supplierRpc('shop_supplier_settings_get');
 if(!settings.lastSyncAt||Date.now()-Date.parse(settings.lastSyncAt)>65000){try{await syncSupplier(false);}catch{/* Return explicit stale/error status alongside existing data. */}settings=await supplierRpc('shop_supplier_settings_get');}
 const [products,categoriesResult]=await Promise.all([supplierRpc('shop_supplier_catalog_read'),createAdminClient().from('digital_categories').select('id,name').order('sort_order').order('created_at')]);
 if(categoriesResult.error)throw Error('Store categories unavailable');
 return {settings,products,categories:categoriesResult.data||[]};
}
export function supplierError(error){
 const reason=String(error.reason||error.message||'');
 const known=[[/Display list changed|Products changed|Category list changed/,'The catalog changed. Reload before saving.'],[/Manage imported SKU/,'Use the Supplier page to manage this imported product.'],[/Pricing unavailable|valid USD exchange rate/,'Set a valid exchange rate and selling margin first.'],[/Category unavailable|Choose a store category/,'Choose an available store category.'],[/23505|duplicate key/,'This product or category already exists.']];
 for(const [pattern,message] of known)if(pattern.test(reason)||pattern.test(String(error.code)))return {error:message,status:409};
 if(error.code==='VALIDATION')return {error:error.message,status:400};
 return {error:'Supplier operation unavailable. Refresh and try again.',status:503};
}
