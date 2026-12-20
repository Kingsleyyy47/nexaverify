import {getSessionProfile,isAdmin} from "@/lib/shop-release-security";
import ShopCheckoutRecovery from "@/components/ShopCheckoutRecovery";
import ProductTemplateManager from "@/components/ProductTemplateManager";

export default async function AdminDigitalTemplatesPage() {
 const {profile}=await getSessionProfile();if(!isAdmin(profile))return <div><h1>Verify administrator access</h1><a className="btn-primary" href="/admin-mfa">Verify authenticator</a></div>;
  return (
    <div className="space-y-7">
      <div>
        <h1 className="text-2xl font-bold">Product Templates</h1>
        <p className="text-sm text-gray-400 dark:text-night-400 mt-1 max-w-lg">
          Create and manage product templates for bulk account uploads. Each template belongs to a
          category, has its own price, and gets stocked with accounts at Bulk Account Upload.
        </p>
      </div>

      <ProductTemplateManager /><ShopCheckoutRecovery />
    </div>
  );
}
