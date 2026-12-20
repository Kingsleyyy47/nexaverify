"use client";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function AdminMfaPage() {
  const [factor, setFactor] = useState(null), [qr, setQr] = useState(null);
  const [code, setCode] = useState(""), [error, setError] = useState("");
  async function prepare() {
    setError("");
    try {
      const auth = createClient().auth;
      const list = await auth.mfa.listFactors();
      if (list.error) throw list.error;
      const existing = list.data.totp.find(f => f.status === "verified");
      if (existing) { setFactor(existing.id); return; }
      const enrolled = await auth.mfa.enroll({ factorType: "totp", friendlyName: "Administrator authenticator" });
      if (enrolled.error) throw enrolled.error;
      setFactor(enrolled.data.id); setQr(enrolled.data.totp.qr_code);
    } catch { setError("Sign in with an administrator account and try again."); }
  }
  async function verify(e) {
    e.preventDefault(); setError("");
    const result = await createClient().auth.mfa.challengeAndVerify({ factorId: factor, code });
    if (result.error) setError("Could not verify this code. Try the current authenticator code.");
    else window.location.assign("/admin");
  }
  return <main className="max-w-md mx-auto p-8 space-y-4"><h1 className="text-2xl font-bold">Secure administrator access</h1>
    <p>Verify your authenticator to access administration. Verification lasts 15 minutes.</p>
    {!factor && <button className="btn-primary" onClick={prepare}>Set up or verify authenticator</button>}
    {qr && <img alt="Scan with your authenticator" src={qr} />}
    {factor && <form onSubmit={verify} className="space-y-3"><label>Authenticator code<input required inputMode="numeric" pattern="[0-9]{6}" value={code} onChange={e => setCode(e.target.value)} className="input" /></label><button className="btn-primary">Verify</button></form>}
    {error && <p role="alert">{error}</p>}<a href="/dashboard">Return to dashboard</a></main>;
}
