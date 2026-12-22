// Receives already-sanitized catalogue text. Customers receive text, never HTML.
export function supplierCustomerDescription(product){
 const name=String(product.name||'').trim(),description=String(product.description||'').trim();
 if(!name||description===name||description.startsWith(name+'\n'))return description.slice(0,4000);
 return (description?name+'\n\n'+description:name).slice(0,4000);
}
