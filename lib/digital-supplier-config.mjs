export function supplierProductId(value) {
 if(value===null||value===undefined||value==="")return null;
 if(typeof value!=="string"&&!(typeof value==="number"&&Number.isSafeInteger(value)))throw Error("Enter a valid product ID");
 const text=String(value).trim();if(!text)return null;
 if(!/^[0-9]{1,18}$/.test(text)||BigInt(text)===0n)throw Error("Enter a positive product ID (up to 18 digits)");
 return String(BigInt(text));
}
export const MAX_SUPPLIER_QUANTITY=1000;
export function supplierAvailability(product) {
 const amount=Number(product.amount),min=Number(product.min),max=Number(product.max);
 if(![amount,min,max].every(Number.isSafeInteger)||amount<0||min<1||max<min)throw Error("Invalid availability");
 const limit=Math.min(amount,max,MAX_SUPPLIER_QUANTITY);
 return {availableCount:limit>=min?limit:0,minimumQuantity:min,maximumQuantity:limit>=min?limit:0};
}
