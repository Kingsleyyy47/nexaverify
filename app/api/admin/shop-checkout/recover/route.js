import {NextResponse} from "next/server";
import {getSessionProfile,isAdmin,shopMutationGuard} from "@/lib/shop-release-security";
import {createAdminClient} from "@/lib/supabase/admin";
import {readObjectBody} from "@/lib/shop-request-body.mjs";
export async function GET(){
 const {profile}=await getSessionProfile();if(!isAdmin(profile))return NextResponse.json({error:"Forbidden"},{status:403});
 const {data,error}=await createAdminClient().rpc("shop_pending_checkouts");
 return error?NextResponse.json({error:"Pending orders unavailable"},{status:503}):NextResponse.json({intents:data||[]});
}
export async function POST(request){
 const denied=shopMutationGuard(request);if(denied)return denied;
 const {profile}=await getSessionProfile();if(!isAdmin(profile))return NextResponse.json({error:"Forbidden"},{status:403});
 const body=await readObjectBody(request);
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body?.id||""))return NextResponse.json({error:"Invalid purchase ID"},{status:400});
 // Only accepted stored delivery can fulfill. No supplier call, guessed refund or redispatch.
 const {data,error}=await createAdminClient().rpc("shop_checkout_fulfill",{p_id:body.id});
 return error?NextResponse.json({error:"Verified stored delivery is required. Do not retry the supplier purchase."},{status:409}):NextResponse.json({recovered:true,orderId:data?.id});
}
