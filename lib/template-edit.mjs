export function templateEditPatch(original,edited){
 const baseline={name:original.name,priceNgn:Number(original.price_ngn),description:original.description||'',categoryId:original.category_id,shopviacloneProductId:original.shopviacloneProductId||''};
 return Object.fromEntries(Object.entries(edited).filter(([key,value])=>(key==='priceNgn'?Number(value):value)!==baseline[key]));
}
