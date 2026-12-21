import {NextResponse} from 'next/server';
import {supplierAdmin,supplierApi,badInput} from '@/lib/supplier-admin';
import {boundedBytes,uploadSupplierImage,supplierIcon} from '@/lib/supplier-media';
export const maxDuration=60;
export async function GET(request){return supplierApi(async()=>{const auth=await supplierAdmin(request,{scope:'image'});if(auth.response)return auth.response;const id=new URL(request.url).searchParams.get('productId');if(!/^[1-9][0-9]{0,17}$/.test(id||''))throw badInput('Invalid supplier image.');const url=await supplierIcon(id);return url?NextResponse.redirect(url):new NextResponse(null,{status:404});});}
export async function POST(request){return supplierApi(async()=>{const auth=await supplierAdmin(request,{mutation:true,multipart:true,scope:'upload'});if(auth.response)return auth.response;
 if(Number(request.headers.get('content-length')||0)>3*1024*1024+65536)throw badInput('Image exceeds 3MB.');
 const bytes=await boundedBytes(request.body,3*1024*1024+65536),form=await new Response(bytes,{headers:{'Content-Type':request.headers.get('content-type')||''}}).formData(),file=form.get('file');
 if(!file||typeof file.arrayBuffer!=='function'||file.size>3*1024*1024)throw badInput('Choose an image under 3MB.');
 return NextResponse.json({url:await uploadSupplierImage(await file.arrayBuffer())});
});}
