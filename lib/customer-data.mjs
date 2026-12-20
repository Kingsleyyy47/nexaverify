const fields = {
  rental: "id phone_number price status service_name country_name sms_code full_text is_long_term auto_renew paid_until daily_price created_at updated_at refunded_at extra_price can_request_extra",
  gift: "id order_type recipient_username quantity months price status tx_hash created_at updated_at refunded_at",
  social: "id service_name link quantity price_ngn status remains start_count created_at updated_at refunded_at cancel_requested_at refund_needs_review",
};
function pick(row, list) { return Object.fromEntries(list.split(" ").filter(k => k in row).map(k => [k,row[k]])); }
export function customerData(value) {
  if (Array.isArray(value)) return value.map(customerData);
  if (!value || typeof value !== "object") return value;
  if ("phone_number" in value) return pick({ ...value, service_name: value.service_name || value.service_id,
    can_request_extra: value.is_long_term && (!value.provider || value.provider === "daisysms") }, fields.rental);
  if ("istar_order_id" in value || ("order_type" in value && "recipient_username" in value)) return pick(value, fields.gift);
  if ("provider_order_id" in value) return pick(value, fields.social);
  const privateField = /^(provider|provider_.*|daisy_id|daisysim.*|us_only_backend|cost_usd|recipient_hash|wallet_type|markup.*|last_price|last_count|auto_markup|raw|cancel_error|error_message)$/;
  return Object.fromEntries(Object.entries(value).filter(([k]) => !privateField.test(k)).map(([k,v]) => [k,customerData(v)]));
}
