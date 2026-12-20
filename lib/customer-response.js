import "server-only";
import { NextResponse } from "next/server";
import { customerData } from "@/lib/customer-data.mjs";
export const CustomerResponse = {
  json(value, init) { return NextResponse.json(customerData(value), init); },
  redirect(...args) { return NextResponse.redirect(...args); },
};
