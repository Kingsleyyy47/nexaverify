import "server-only";
import { getSessionProfile as baseSession } from "@/lib/auth";
import { hasRecentAdminAssurance } from "@/lib/admin-assurance.mjs";
import { NextResponse } from "next/server";
export async function getSessionProfile() {
 const session=await baseSession();
 if(session.profile?.role==="admin"){
  const {data,error}=await session.supabase.auth.getClaims();
  session.profile={...session.profile,admin_assured:!error&&hasRecentAdminAssurance(data?.claims,session.user.id)};
 }
 return session;
}
export const isAdmin=profile=>profile?.role==="admin"&&profile.admin_assured===true;
export function shopMutationGuard(request){
 const origin=request.headers.get("origin");
 if(!origin||origin!==new URL(request.url).origin||request.headers.get("sec-fetch-site")==="cross-site")return NextResponse.json({error:"Forbidden origin"},{status:403});
 if(request.method!=="DELETE"&&!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return NextResponse.json({error:"Send JSON"},{status:415});
 return null;
}
