import "server-only";
import { supplierCatalog } from "@/lib/shopviaclone";
export async function digitalAvailability(admin,templates,counts) {
 const result=Object.fromEntries(templates.map(t=>[t.id,{availableCount:counts[t.id]||0,minimumQuantity:1,maximumQuantity:counts[t.id]||0}]));
 const empty=templates.filter(t=>!(counts[t.id]>0));if(!empty.length)return result;
 const mappings=await admin.rpc("shop_template_mappings",{p_ids:empty.map(t=>t.id)});
 if(mappings.error||!mappings.data?.length)return result;
 let catalog;try{catalog=await supplierCatalog();}catch{return result;}
 for(const mapping of mappings.data){
  const value=catalog[mapping.supplier_product_id];if(!value)continue;
  const {availableCount,minimumQuantity,maximumQuantity}=value;
  if([availableCount,minimumQuantity,maximumQuantity].every(Number.isSafeInteger)&&availableCount>=0&&minimumQuantity>=1&&maximumQuantity>=availableCount&&maximumQuantity<=1000)
   result[mapping.template_id]={availableCount,minimumQuantity,maximumQuantity};
 }
 return result;
}
