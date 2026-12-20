import { readObjectBody } from "@/lib/shop-request-body.mjs";
import { NextResponse } from "next/server";
import { getSessionProfile, isAdmin, shopMutationGuard } from "@/lib/shop-release-security";
import { createAdminClient } from "@/lib/supabase/admin";
import { supplierProductId } from "@/lib/digital-supplier-config.mjs";

// Accepts whichever fields the caller sends and updates only those — the
// catalog manager UI always sends the full current row (name/price/
// description/favorite/archived/categoryId) even when the user only clicked
// one button (e.g. "Favorite"), same reasoning as every other per-row
// override save in this app (SocialBoostServiceRow, etc.): Supabase's
// .update() only touches the columns you pass, so a partial body from a
// future caller wouldn't accidentally clobber the rest either way, but
// sending the full state keeps the client's local optimistic state and the
// server in sync.
export async function PATCH(request, { params }) {
  const denied=shopMutationGuard(request);if(denied)return denied;
  params = await params;
  const { profile } = await getSessionProfile();
  if (!isAdmin(profile)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await readObjectBody(request);
  if (!body) return NextResponse.json({ error: "Send a valid JSON object." }, { status: 400 });
  const update = {};
  const updateSupplier=Object.prototype.hasOwnProperty.call(body,"shopviacloneProductId");
  let supplierId=null;
  try { if(updateSupplier)supplierId=supplierProductId(body.shopviacloneProductId); }
  catch { return NextResponse.json({error:"Enter a valid Shopviaclone product ID."},{status:400}); }

  if (body.name !== undefined) {
    const trimmed = (body.name || "").trim();
    if (!trimmed) return NextResponse.json({ error: "Product name is required" }, { status: 400 });
    update.name = trimmed;
  }
  if (body.priceNgn !== undefined) {
    const price = Number(body.priceNgn);
    if (!Number.isFinite(price) || price < 0) {
      return NextResponse.json({ error: "Enter a valid price" }, { status: 400 });
    }
    update.price_ngn = price;
  }
  if (body.description !== undefined) {
    update.description = body.description?.trim() || null;
  }
  if (body.categoryId !== undefined) {
    update.category_id = body.categoryId;
  }
  if (body.favorite !== undefined) {
    update.favorite = Boolean(body.favorite);
  }
  if (body.archived !== undefined) {
    update.archived = Boolean(body.archived);
  }

  if (Object.keys(update).length === 0 && !updateSupplier) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("shop_template_save",{p_template_id:params.id,p_changes:update,p_update_supplier:updateSupplier,p_supplier_product_id:supplierId});

  if (error) {
    return NextResponse.json({ error: "Could not save changes." }, { status: 400 });
  }

  return NextResponse.json({ template: data });
}

// Cascades its unsold stock (see schema.sql). If any sold credential rows
// exist, reject hard deletion so customers' past Order Details pages can
// still show the credentials they bought; use Archive to take it off sale.
export async function DELETE(request, { params }) {
  const denied=shopMutationGuard(request);if(denied)return denied;
  params = await params;
  const { profile } = await getSessionProfile();
  if (!isAdmin(profile)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: soldItems, error: soldLookupError } = await admin
    .from("digital_stock_items")
    .select("id")
    .eq("template_id", params.id)
    .eq("status", "sold")
    .limit(1);
  const {data: pastOrders,error: orderLookupError}=await admin.from("digital_orders").select("id").eq("template_id",params.id).limit(1);
  if (soldLookupError || orderLookupError) {
    return NextResponse.json({ error: "Could not delete product template." }, { status: 400 });
  }
  if ((soldItems || []).length > 0 || (pastOrders||[]).length>0) {
    return NextResponse.json(
      { error: "This template has sold accounts. Archive it instead so past order credentials stay available." },
      { status: 409 }
    );
  }

  const { error } = await admin.from("digital_product_templates").delete().eq("id", params.id);
  if (error) {
    return NextResponse.json({ error: "Could not delete product template." }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
