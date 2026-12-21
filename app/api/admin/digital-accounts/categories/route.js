import { readObjectBody } from "@/lib/request-body.mjs";
import { NextResponse } from "next/server";
import { getSessionProfile, isAdmin, shopMutationGuard } from "@/lib/shop-release-security";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/fetchAllRows";

export async function GET() {
  const { profile } = await getSessionProfile();
  if (!isAdmin(profile)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createAdminClient();
  // Same (sort_order, created_at) ordering the customer-facing categories
  // route uses — see /admin/digital-accounts/category-shuffle — so this
  // list (and CategoryManager's display of it) always shows categories in
  // the exact order customers actually see them in.
  const [categories, templates] = await Promise.all([
    fetchAllRows(() => admin
      .from("digital_categories")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }), "id"),
    fetchAllRows(() => admin.from("digital_product_templates").select("id, category_id"), "id"),
  ]);

  const countByCategory = {};
  for (const t of templates || []) {
    countByCategory[t.category_id] = (countByCategory[t.category_id] || 0) + 1;
  }

  const withCounts = (categories || []).map((c) => ({
    ...c,
    templateCount: countByCategory[c.id] || 0,
  }));

  return NextResponse.json({ categories: withCounts });
}

export async function POST(request) {
  const denied=shopMutationGuard(request);if(denied)return denied;
  const { profile } = await getSessionProfile();
  if (!isAdmin(profile)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const requestBody = await readObjectBody(request);
  if (!requestBody) return NextResponse.json({ error: "Send a valid JSON object." }, { status: 400 });
  const { name, description, logoUrl, logoUrlDark } = requestBody;
  const trimmed = (name || "").trim();
  if (!trimmed) {
    return NextResponse.json({ error: "Category name is required" }, { status: 400 });
  }

  const admin = createAdminClient();
  const {data,error}=await admin.rpc("shop_supplier_category_create",{p_name:trimmed,p_description:description?.trim()||null,p_logo:logoUrl?.trim()||null,p_logo_dark:logoUrlDark?.trim()||null});

  if (error) {
    const message = error.code === "23505" ? "A category with that name already exists." : "Could not create category.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  return NextResponse.json({ category: data });
}
