import "server-only";
import { supplierProduct,buySupplierProduct } from "@/lib/shopviaclone";
import { MAX_SUPPLIER_QUANTITY } from "@/lib/digital-supplier-config.mjs";

const completed=value=>{
 const order=Array.isArray(value)?value[0]:value;if(!order?.id)throw Error("Delivery confirmation unavailable");
 return {status:200,body:{order,credentials:order.credentials_snapshot||[]}};
};
const pending=id=>({status:202,body:{error:"Your purchase is being confirmed. Do not place it again.",purchaseId:id}});
export async function digitalCheckout(admin,{userId,templateId,quantity,key,expectedUnitPriceNgn=null}) {
 const args={p_user_id:userId,p_template_id:templateId,p_quantity:quantity,p_key:key,p_expected_price:expectedUnitPriceNgn};
 let response=await admin.rpc("shop_checkout_quote_begin",args);if(response.error)throw response.error;
 let state=response.data;
 if(state.state==="needs_supplier"){
  const product=await supplierProduct(state.supplier_product_id);
  if(product.quote){const quote=await admin.rpc("shop_supplier_catalog_apply",{p_products:[product.quote],p_full:false});if(quote.error)throw quote.error;}
  else if(state.automatic_pricing)return {status:503,body:{error:"Live pricing is temporarily unavailable. Refresh and try again."}};
  if(quantity>MAX_SUPPLIER_QUANTITY||quantity<product.minimumQuantity||quantity>product.maximumQuantity)return {status:409,body:{error:"That quantity is unavailable. Refresh the product and try again."}};
  response=await admin.rpc("shop_checkout_quote_begin",{...args,p_supplier_ready:true,p_expected_supplier_product_id:state.supplier_product_id});
  if(response.error)throw response.error;state=response.data;
 }
 if(state.state==="completed")return completed(state.order);
 if(state.state==="rejected")return {status:409,body:{error:"This purchase was rejected. Start a new purchase."}};
 if(state.state==="needs_supplier")return {status:409,body:{error:"The product changed. Refresh and try again."}};
 if(state.claimed){
  let accepted;
  try{accepted=await buySupplierProduct(state.supplier_product_id,quantity);}catch(error){
   if(["NO_API_KEY","LOCAL_RATE_LIMIT"].includes(error.code)){
    const released=await admin.rpc("shop_checkout_reject",{p_id:state.intent_id});
    if(!released.error)return {status:error.code==="LOCAL_RATE_LIMIT"?429:409,body:{error:"Purchasing is temporarily unavailable. Your reservation was released; try again later."}};
   }
   return pending(state.intent_id);
  }
  const saved=await admin.rpc("shop_checkout_record",{p_id:state.intent_id,p_result:accepted});
  if(saved.error)return pending(state.intent_id);
 }else if(state.state!=="accepted")return pending(state.intent_id);
 const settled=await admin.rpc("shop_checkout_fulfill",{p_id:state.intent_id});
 return settled.error?pending(state.intent_id):completed(settled.data);
}
