import "server-only";
import {createAdminClient} from "@/lib/supabase/admin";
export async function integrationFetch(_name,url,options){
 const admin=createAdminClient();
 const result=await admin.rpc("shop_integration_acquire");
 if(result.error||!result.data)throw Object.assign(new Error("Service budget unavailable"),{code:"LOCAL_RATE_LIMIT"});
 try{return await fetch(url,options);}finally{try{await admin.rpc("shop_integration_release",{p_id:result.data});}catch{/* Expiring lease recovers crashes. */}}
}
export async function cachedIntegrationRead(key,seconds,load){
 const admin=createAdminClient(),cached=await admin.rpc("shop_cache_get",{p_key:key});
 if(!cached.error&&cached.data!==null)return cached.data;
 const value=await load();await admin.rpc("shop_cache_put",{p_key:key,p_value:value,p_seconds:seconds});return value;
}
