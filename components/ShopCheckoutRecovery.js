"use client";
import {useEffect,useState} from "react";
export default function ShopCheckoutRecovery(){
 const [items,setItems]=useState([]),[message,setMessage]=useState("");
 async function load(){const r=await fetch("/api/admin/shop-checkout/recover",{cache:"no-store"});const body=await r.json();if(!r.ok){setMessage(body.error||"Unavailable");return;}setItems(body.intents);}
 useEffect(()=>{load().catch(()=>setMessage("Could not load pending purchases."));},[]);
 async function recover(id){const r=await fetch("/api/admin/shop-checkout/recover",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id})});const body=await r.json();setMessage(r.ok?"Stored delivery recovered.":body.error);await load();}
 return <section className="card card-pad space-y-3"><h2 className="font-bold">Pending stock deliveries</h2><p className="text-sm">Accepted deliveries can be recovered without buying again. Unconfirmed purchases need supplier evidence before any refund or retry.</p>{message&&<p role="status">{message}</p>}{items.map(item=><div key={item.id} className="border-t py-2"><p>{item.template_name} — {item.state}</p><code className="text-xs">{item.id}</code>{item.state==="accepted"&&<button className="btn-primary ml-3" onClick={()=>recover(item.id)}>Recover stored delivery</button>}</div>)}</section>;
}
