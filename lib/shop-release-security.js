import "server-only";
import { getSessionProfile as baseSession } from "@/lib/auth";
import { NextResponse } from "next/server";
export async function getSessionProfile() {
 return baseSession();
}
export const isAdmin=profile=>Boolean(profile&&profile.role==="admin");
export function shopMutationGuard(request){
 const origin=request.headers.get("origin");
 if(!origin||origin!==new URL(request.url).origin||request.headers.get("sec-fetch-site")==="cross-site")return NextResponse.json({error:"Forbidden origin"},{status:403});
 if(request.method!=="DELETE"&&!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))return NextResponse.json({error:"Send JSON"},{status:415});
 return null;
}
