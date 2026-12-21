import { readObjectBody } from "@/lib/shop-request-body.mjs";
import { NextResponse } from "next/server";
import { getSessionProfile, isAdmin, shopMutationGuard } from "@/lib/shop-release-security";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/supabase/fetchAllRows";
import { supplierProductId } from "@/lib/digital-supplier-config.mjs";

export async function GET() {
  const { profile } = await getSessionProfile();
  if (!isAdmin(profile)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createAdminClient();
  // Database-side GROUP BY/COUNT (digital_stock_available_counts() in
  // schema.sql) instead of pulling every digital_stock_items row (of every
  // status, for every template — no filter or scoping at all, the worst
  // case of this bug) into JS and counting it here. That approach silently
  // truncated at Supabase's default 1000-row PostgREST response cap once a
  // large bulk upload pushed total stock rows past it, so some templates
  // showed "0 pcs / Sold out" here in admin even though they had real stock.
  const [templates, categories, counts, mappings] = await Promise.all([
    fetchAllRows(() => admin.from("digital_product_templates").select("*").order("created_at", { ascending: false }), "id"),
    fetchAllRows(() => admin.from("digital_categories").select("id, name"), "id"),
    fetchAllRows(() => admin.rpc("digital_stock_available_counts"), "template_id"),
    fetchAllRows(() => admin.rpc("shop_template_mappings").throwOnError(), "template_id"),
  ]);

  const categoryById = {};
  for (const c of categories || []) categoryById[c.id] = c.name;

  const stockCountByTemplate = {};
  for (const c of counts || []) {
    stockCountByTemplate[c.template_id] = Number(c.available_count);
  }

  const {data:managed,error:managedError}=await admin.rpc("shop_supplier_managed_ids");
  if(managedError)throw managedError;
  const withExtras = (templates || []).map((t) => ({
    ...t,
    supplierManaged:(managed||[]).includes(t.id),
    categoryName: categoryById[t.category_id] || "Uncategorized",
    stockCount: stockCountByTemplate[t.id] || 0,
    shopviacloneProductId: mappings.find(m=>m.template_id===t.id)?.supplier_product_id || "",
  }));

  return NextResponse.json({ templates: withExtras });
}

export async function POST(request) {
  const denied=shopMutationGuard(request);if(denied)return denied;
  const { profile } = await getSessionProfile();
  if (!isAdmin(profile)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const requestBody = await readObjectBody(request);
  if (!requestBody) return NextResponse.json({ error: "Send a valid JSON object." }, { status: 400 });
  const { categoryId, name, priceNgn, description } = requestBody;
  let supplierId;
  try { supplierId=supplierProductId(requestBody.shopviacloneProductId); }
  catch { return NextResponse.json({error:"Enter a valid Shopviaclone product ID."},{status:400}); }
  const trimmedName = (name || "").trim();
  const price = Number(priceNgn);

  if (!categoryId) {
    return NextResponse.json({ error: "Select a category" }, { status: 400 });
  }
  if (!trimmedName) {
    return NextResponse.json({ error: "Product name is required" }, { status: 400 });
  }
  if (!Number.isFinite(price) || price < 0) {
    return NextResponse.json({ error: "Enter a valid price" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("shop_template_save", {
    p_template_id:null,p_update_supplier:true,p_supplier_product_id:supplierId,p_changes:{
      category_id: categoryId,
      name: trimmedName,
      price_ngn: price,
      description: description?.trim() || null,
    },
  });

  if (error) {
    return NextResponse.json({ error: "Could not create product template." }, { status: 400 });
  }

  return NextResponse.json({ template: {...(Array.isArray(data)?data[0]:data),shopviacloneProductId:supplierId||""} });
}
