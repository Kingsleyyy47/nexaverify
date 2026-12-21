import "server-only";
import { integrationFetch,cachedIntegrationRead } from "@/lib/shop-release-integration";
import { readLimitedText } from "@/lib/bounded-body.mjs";
import { supplierProductId,supplierAvailability } from "@/lib/digital-supplier-config.mjs";
import {normalizeSupplierProduct,numberValue} from "@/lib/supplier-values.mjs";
const BASE="https://shopviaclone22.com/api/";
async function request(endpoint,{productId,quantity}={}) {
 const key=process.env.SHOPVIACLONE_API_KEY;
 if(!key)throw Object.assign(new Error("Service unavailable"),{code:"NO_API_KEY"});
 const url=new URL(endpoint,BASE),options={redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000)};
 if(quantity!==undefined){const form=new FormData();for(const [name,value]of Object.entries({action:"buyProduct",id:productId,amount:quantity,coupon:"",api_key:key}))form.set(name,String(value));options.method="POST";options.body=form;}
 else {url.searchParams.set("api_key",key);if(productId)url.searchParams.set("product",productId);}
 let response;
 try{response=await integrationFetch("digital-supplier",url,options);}catch(error){
  if(error.code==="LOCAL_RATE_LIMIT")throw error;
  throw Object.assign(new Error("Service confirmation unavailable"),{code:"SUPPLIER_UNCONFIRMED"});
 }
 try{
  const body=JSON.parse(await readLimitedText(response,4*1024*1024));
  if(!response.ok||body?.status!=="success")throw Error();
  return body;
 }catch{throw Object.assign(new Error("Service confirmation unavailable"),{code:"SUPPLIER_UNCONFIRMED"});}
}
export async function supplierProduct(productId) {
 const id=supplierProductId(productId),body=await request("product.php",{productId:id});
 const product=Array.isArray(body.product)?body.product.find(row=>String(row.id)===id):null;
 if(!product)return {availableCount:0,minimumQuantity:1,maximumQuantity:0};
 const availability=supplierAvailability(product);let quote;try{quote=normalizeSupplierProduct(product);}catch{/* Existing manually priced mappings can still use valid stock data. */}
 return {...availability,quote};
}
export async function readSupplierCatalog(){
 const body=await request('products.php');if(!Array.isArray(body.categories))throw Error('Supplier catalog unavailable');
 const items=[];for(const category of body.categories)for(const product of category.products||[]){try{items.push(normalizeSupplierProduct(product,category));}catch{/* Unusable items cannot be offered for sale. */}}
 if(items.length>2000)throw Error('Supplier catalog exceeds supported size');return items;
}
export async function readSupplierBalance(){const body=await request('profile.php');return numberValue(body.data?.money,{max:1e9});}
export async function supplierCatalog() {
 return cachedIntegrationRead("digital-supplier-catalog:v1",30,async()=>{
  const body=await request("products.php");if(!Array.isArray(body.categories))throw Error("Catalog unavailable");
  const result={};for(const category of body.categories)for(const product of category.products||[]){
   try{const id=supplierProductId(product.id);if(id)result[id]=supplierAvailability(product);}catch{ /* Unusable products are never advertised. */ }
  }return result;
 });
}
export async function buySupplierProduct(productId,quantity) {
 const body=await request("buy_product",{productId:supplierProductId(productId),quantity});
 if(typeof body.trans_id!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(body.trans_id)||!Array.isArray(body.data))throw Object.assign(new Error("Service confirmation unavailable"),{code:"SUPPLIER_UNCONFIRMED"});
 // Persist this accepted envelope before fulfillment validation. Partial/malformed
 // deliveries remain recoverable private evidence and never cause a blind retry.
 return {transactionId:body.trans_id,accounts:body.data};
}
