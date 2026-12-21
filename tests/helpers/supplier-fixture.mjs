import {readFile} from 'node:fs/promises';
import {shopFixture} from './shop-compat-fixture.mjs';
export const item=(id='99',cost=7.8)=>({id,categoryId:'supplier-category',categoryName:'Supplier category',name:'Upstream name',description:'Original description',costUsd:cost,stock:20,minimum:1,maximum:100,icon:null});
export async function supplierFixture(){return shopFixture();}
export async function snapshot(f,items=[item()]){await f.db.exec('update nexaverify_checkout.supplier_settings set last_started_at=null');const token=(await f.db.query('select shop_supplier_sync_claim(true) value')).rows[0].value;return (await f.db.query('select shop_supplier_catalog_apply($1,20,$2,true) value',[JSON.stringify(items),token])).rows[0].value;}
export async function importItem(f,productId='99',extra={}){return (await f.db.query('select shop_supplier_import($1) value',[JSON.stringify({productId,name:'My store product',description:'My customer description',categoryId:f.category,newCategoryName:null,markupPercent:null,imageUrl:null,...extra})])).rows[0].value;}
