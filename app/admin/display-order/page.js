import {redirect} from 'next/navigation';
import {getSessionProfile,isAdmin} from '@/lib/shop-release-security';
import DisplayOrderManager from '@/components/DisplayOrderManager';
export default async function DisplayOrderPage(){const {profile}=await getSessionProfile();if(!isAdmin(profile))redirect('/dashboard');return <DisplayOrderManager/>;}
