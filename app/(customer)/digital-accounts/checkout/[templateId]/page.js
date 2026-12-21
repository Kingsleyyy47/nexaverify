import { notFound } from "next/navigation";
import { getSessionProfile, isAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import DigitalAccountsCheckoutForm from "@/components/DigitalAccountsCheckoutForm";
import { digitalAvailability } from "@/lib/digital-availability";

// Dedicated checkout step for a single Digital Accounts product — Buy Now on
// the card (DigitalAccountsBrowser.js) lands here instead of buying
// instantly, so the customer sees the full description and picks a quantity
// on its own screen before paying. The checkout form keeps them on this page
// and opens the purchased credentials in a modal immediately; the permanent
// order record remains available from /history afterward.
export default async function DigitalAccountsCheckoutPage({ params, searchParams }) {
  [params, searchParams] = await Promise.all([params, searchParams]);
  const { user, profile, profileError } = await getSessionProfile();
  if (!user) notFound();
  if (profileError || !profile) throw new Error("Could not load your wallet balance.");

  const admin = createAdminClient();

  // Same "Coming soon" gate as /digital-accounts itself and every API route
  // behind it — see app/api/digital-accounts/categories/route.js's comment
  // for why this is re-checked on every entry point rather than trusted from
  // one place.
  if (!isAdmin(profile)) {
    const { data: config } = await admin
      .from("digital_accounts_config")
      .select("customer_visible")
      .eq("id", true)
      .maybeSingle().throwOnError();
    if (!config?.customer_visible) notFound();
  }

  const { data: template } = await admin
    .from("digital_product_templates")
    .select("id, category_id, name, description, price_ngn, archived")
    .eq("id", params.templateId)
    .maybeSingle().throwOnError();
  if (!template || template.archived) notFound();

  const { data: category } = await admin
    .from("digital_categories")
    .select("id, name, description, logo_url, logo_url_dark")
    .eq("id", template.category_id)
    .maybeSingle().throwOnError();

  const { count: availableCount } = await admin
    .from("digital_stock_items")
    .select("id", { count: "exact", head: true })
    .eq("template_id", template.id)
    .eq("status", "available").throwOnError();

  const {data:presentations,error:presentationError}=await admin.rpc("shop_supplier_presentations",{p_ids:[template.id]});
  if(presentationError)throw presentationError;
  const productImage=presentations?.[0]?.imageUrl;
  const requestedQty = Number(searchParams?.qty);
  const availability=await digitalAvailability(admin,[template],{[template.id]:availableCount||0});
  const initialQuantity = Number.isInteger(requestedQty) && requestedQty > 0 ? requestedQty : "";

  return (
    <div className="mx-auto max-w-xl">
      <DigitalAccountsCheckoutForm
        template={{
          id: template.id,
          name: template.name,
          description: template.description,
          categoryName: category?.name || "Log",
          logoUrl: productImage || category?.logo_url || "",
          logoUrlDark: productImage || category?.logo_url_dark || "",
          priceNgn: Number(template.price_ngn),
          ...availability[template.id],
          walletBalanceNgn: Number(profile?.balance || 0),
        }}
        initialQuantity={initialQuantity}
      />
    </div>
  );
}
