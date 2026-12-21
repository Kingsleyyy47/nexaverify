import {shopMutationGuard} from "@/lib/shop-release-security";
import { readObjectBody } from "@/lib/shop-request-body.mjs";
import { CustomerResponse as NextResponse } from "@/lib/customer-response";
import { getSessionProfile,isAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { safeErrorResponse } from "@/lib/apiError";
import { digitalCheckout } from "@/lib/digital-checkout";

export async function POST(request) {
 const denied=shopMutationGuard(request);if(denied)return denied;
 const {user,profile}=await getSessionProfile();if(!user)return NextResponse.json({error:"Forbidden"},{status:403});
 const key=request.headers.get("idempotency-key");if(!/^[a-zA-Z0-9_-]{16,100}$/.test(key||""))return NextResponse.json({error:"A valid request key is required"},{status:400});
 const body=await readObjectBody(request);if(!body)return NextResponse.json({error:"Send a valid JSON object."},{status:400});
 const {templateId,quantity}=body,qty=Number(quantity);
 if(typeof templateId!=="string"||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(templateId))return NextResponse.json({error:"Pick a valid product."},{status:400});
 if(!["string","number"].includes(typeof quantity)||!Number.isInteger(qty)||qty<1||qty>2147483647)return NextResponse.json({error:"Enter a valid quantity."},{status:400});
 const expected=body.expectedUnitPriceNgn;
 if(expected!==undefined&&(typeof expected!=="number"||!Number.isFinite(expected)||expected<0||expected>9999999999.99))return NextResponse.json({error:"Refresh checkout for the current price."},{status:400});
 const admin=createAdminClient();
 const budget=await admin.rpc("shop_account_budget",{p_user_id:user.id});if(budget.error||budget.data!==true)return NextResponse.json({error:"Too many checkout requests. Try again shortly."},{status:429});
 if(!isAdmin(profile)){
  const {data:config,error}=await admin.from("digital_accounts_config").select("customer_visible").eq("id",true).maybeSingle();
  if(error)return NextResponse.json({error:"Purchasing temporarily unavailable."},{status:503});
  if(!config?.customer_visible)return NextResponse.json({error:"This isn't available yet."},{status:403});
 }
 try{
  const result=await digitalCheckout(admin,{userId:user.id,templateId,quantity:qty,key,expectedUnitPriceNgn:expected??null});
  return NextResponse.json(result.body,{status:result.status});
 }catch(error){
  const message=String(error.message||"").toLowerCase();
  if(message.includes("price changed"))return NextResponse.json({error:"The price changed. Refresh checkout before paying."},{status:409});
  if(message.includes("insufficient balance"))return NextResponse.json({error:"Insufficient wallet balance."},{status:402});
  if(message.includes("stock"))return NextResponse.json({error:"Not enough stock left for that quantity."},{status:409});
  if(message.includes("idempotency"))return NextResponse.json({error:"Request key conflict."},{status:409});
  if(message.includes("product unavailable"))return NextResponse.json({error:"This product is no longer available."},{status:404});
  return safeErrorResponse(error,{route:"/api/digital-accounts/orders",userId:user.id,status:503});
 }
}
