import {redirect} from 'next/navigation';
import {getSessionProfile,isAdmin} from '@/lib/shop-release-security';
import SupplierManager from '@/components/SupplierManager';
export default async function SupplierPage(){const {profile}=await getSessionProfile();if(!isAdmin(profile))redirect('/dashboard');return <SupplierManager/>;}
