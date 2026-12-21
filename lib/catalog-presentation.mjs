// Only these customer fields cross the response boundary. Placement stays server-side.
export function presentTemplates(templates,availability,presentations){
 const byId=new Map(presentations.map(p=>[p.templateId,p]));
 return [...templates].sort((a,b)=>{
  const x=byId.get(a.id),y=byId.get(b.id);
  return (!(x?.explicitOrder||y?.explicitOrder)?Number(Boolean(b.favorite))-Number(Boolean(a.favorite)):0)
   || (x?.position??Number.MAX_SAFE_INTEGER)-(y?.position??Number.MAX_SAFE_INTEGER);
 }).map(t=>({id:t.id,category_id:t.category_id,name:t.name,description:t.description,price_ngn:t.price_ngn,favorite:t.favorite,
  availableCount:availability[t.id]?.availableCount||0,minimumQuantity:availability[t.id]?.minimumQuantity||1,
  maximumQuantity:availability[t.id]?.maximumQuantity||0,imageUrl:byId.get(t.id)?.imageUrl||null}));
}
