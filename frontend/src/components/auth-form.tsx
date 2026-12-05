"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const apiUrl = "/api/v1";

type AuthFormProps = { mode: "login" | "signup" | "admin-login" | "admin-setup" };
type AuthResponse = {
  accessToken: string;
  user: { id: string; name: string; email: string; role?: "CUSTOMER" | "ADMIN" };
};

export default function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const isSignup = mode === "signup";
  const isAdminLogin = mode === "admin-login";
  const isAdminSetup = mode === "admin-setup";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [birthdayDateMaximum, setBirthdayDateMaximum] = useState("");
  const [setupKey, setSetupKey] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [bootstrapEnabled, setBootstrapEnabled] = useState(false);
  const [checkingBootstrap, setCheckingBootstrap] = useState(isAdminSetup);

  useEffect(() => {
    if (!isAdminSetup) return;
    let active = true;
    fetch(`${apiUrl}/auth/admin-bootstrap-status`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not check first-admin setup status.");
        return response.json() as Promise<{ enabled: boolean }>;
      })
      .then((status) => {
        if (active) setBootstrapEnabled(status.enabled);
      })
      .catch(() => {
        if (active) setError("Can’t check first-admin setup. Make sure the project is running and try again.");
      })
      .finally(() => {
        if (active) setCheckingBootstrap(false);
      });
    return () => { active = false; };
  }, [isAdminSetup]);

  useEffect(() => {
    if (!isSignup) return;
    let active = true;
    fetch(`${apiUrl}/birthday-discounts/date-policy`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load the server's birthday date.");
        return response.json() as Promise<{ currentDate: string }>;
      })
      .then((policy) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(policy.currentDate)) {
          throw new Error("The birthday date policy is invalid.");
        }
        if (active) setBirthdayDateMaximum(policy.currentDate);
      })
      .catch(() => {
        if (active) setError("Birthday date limits could not be loaded. Refresh the page before creating your account.");
      });
    return () => { active = false; };
  }, [isSignup]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSignup && !birthdayDateMaximum) {
      setError("Birthday date limits could not be loaded. Refresh the page before creating your account.");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const endpoint = isSignup ? "register" : isAdminSetup ? "admins/bootstrap" : "login";
      const body = isSignup
        ? { name, email, password, dateOfBirth }
        : isAdminSetup
          ? { name, email, password, setupKey }
          : { email, password };
      const response = await fetch(`${apiUrl}/auth/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json() as AuthResponse & { message?: string | string[] };
      if (!response.ok) {
        setError(Array.isArray(data.message) ? data.message.join(" ") : data.message || "We couldn’t sign you in. Please try again.");
        return;
      }
      if ((isAdminLogin || isAdminSetup) && data.user.role !== "ADMIN") {
        setError("This account does not have administrator access.");
        return;
      }
      localStorage.setItem("fcommerce.session", JSON.stringify(data));
      router.replace(isAdminLogin || isAdminSetup ? "/admin" : "/");
    } catch {
      setError("Can’t reach the store right now. Make sure the project is running and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-shell">
        <section className="auth-story">
          <Link className="shop-brand auth-brand" href={isAdminLogin ? "/admin/login" : "/login"}><span className="brand-mark">f</span><span>fcommerce<span className="brand-dot">.</span></span></Link>
          <div className="auth-story-copy">
            <span className="auth-kicker"><span /> A MARKETPLACE THAT FEELS RIGHT</span>
            <h1>Find the good<br />in every day.</h1>
            <p>Discover things you’ll love from sellers you can trust. Shopping, made simple.</p>
          </div>
          <div className="auth-story-photo"><img src="https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1200&q=85" alt="A welcoming modern shopping space" /><span>Good things are closer than you think.</span></div>
          <div className="auth-story-foot"><span>Curated finds, trusted sellers.</span><span>Made for everyday discovery.</span></div>
        </section>

        <section className="auth-panel">
          <div className="auth-panel-top"><span>{isAdminLogin || isAdminSetup ? "ADMINISTRATOR ACCESS" : isSignup ? "NEW TO F-COMMERCE?" : "WELCOME BACK"}</span><Link href={isSignup || isAdminLogin || isAdminSetup ? "/login" : "/signup"}>{isSignup || isAdminLogin || isAdminSetup ? "Shopper sign in" : "Create account"}</Link></div>
          <div className="auth-form-wrap">
            <span className="auth-mobile-kicker">{isAdminLogin || isAdminSetup ? "F-COMMERCE ADMIN" : "F-COMMERCE MARKETPLACE"}</span>
            <h2>{isSignup ? "Create your account" : isAdminSetup ? "Set up the first admin" : isAdminLogin ? "Admin sign in" : "Sign in to your account"}</h2>
            <p className="auth-subtitle">{isSignup ? "Join us and find something you’ll love." : isAdminSetup ? "Create the initial administrator account for this marketplace." : isAdminLogin ? "Sign in with an authorized administrator account." : "Your next favorite find is waiting."}</p>
            {isAdminSetup && checkingBootstrap && <p className="auth-subtitle">Checking first-admin setup…</p>}
            {isAdminSetup && !checkingBootstrap && !bootstrapEnabled && <p className="auth-error" role="status">First-admin setup is unavailable. It may already be complete, or the backend needs an ADMIN_BOOTSTRAP_KEY configured.</p>}
            {error && <p className="auth-error" role="alert">{error}</p>}
            {(!isAdminSetup || bootstrapEnabled) && <form className="auth-form" onSubmit={submit}>
              {isAdminSetup && <label>Setup key<input autoComplete="off" type="password" value={setupKey} onChange={(event) => setSetupKey(event.target.value)} placeholder="Enter the backend setup key" maxLength={256} required /><small>Copy the ADMIN_BOOTSTRAP_KEY value from the project .env file. Keep it private.</small></label>}
              {(isSignup || isAdminSetup) && <label>Full name<input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Enter your name" required minLength={2} maxLength={100} /></label>}
              {isSignup && <label>Date of birth<input type="date" autoComplete="bday" value={dateOfBirth} max={birthdayDateMaximum || undefined} onChange={(event) => setDateOfBirth(event.target.value)} required /><small>Your birthday is private and is used only to check birthday discount eligibility.</small></label>}
              <label>Email address<input autoComplete="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required /></label>
              <label>Password
                <span className="auth-password-field">
                  <input autoComplete={isSignup || isAdminSetup ? "new-password" : "current-password"} type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={isSignup ? "At least 8 characters" : isAdminSetup ? "At least 12 characters" : "Enter your password"} required minLength={isAdminSetup ? 12 : 8} maxLength={isAdminSetup ? 128 : undefined} />
                  <button className="auth-password-toggle" type="button" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword((visible) => !visible)}>
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      {showPassword
                        ? <><path d="M3 3l18 18" /><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A11 11 0 0 1 12 5c6.5 0 10 7 10 7a15 15 0 0 1-3.1 3.8" /><path d="M6.6 6.6C3.6 8.4 2 12 2 12s3.5 7 10 7a10.8 10.8 0 0 0 4.1-.8" /></>
                        : <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>}
                    </svg>
                  </button>
                </span>
              </label>
              <button className="auth-submit" disabled={submitting}>{submitting ? "Please wait…" : isSignup || isAdminSetup ? "Create account" : "Sign in"} <span>→</span></button>
            </form>}
            <div className="auth-divider"><span>OR</span></div>
            <p className="auth-switch">
              {isSignup
                ? <>Already have an account? <Link href="/login">Sign in</Link></>
                : isAdminSetup
                  ? <>Already set up? <Link href="/admin/login">Admin sign in</Link></>
                : isAdminLogin
                  ? <>First administrator? <Link href="/admin/setup">Set up admin</Link><span className="auth-admin-link">Not an admin? <Link href="/login">Shopper sign in</Link></span></>
                  : <>New to F-Commerce? <Link href="/signup">Create an account</Link><span className="auth-admin-link">Administrator? <Link href="/admin/login">Admin sign in</Link></span></>}
            </p>
            <p className="auth-terms">By continuing, you agree to our <a href="#terms">Terms of Service</a> and <a href="#privacy">Privacy Policy</a>.</p>
          </div>
          <div className="auth-panel-foot"><span>◇ Secure account</span><span>♡ Thoughtful shopping</span><span>✓ Trusted marketplace</span></div>
        </section>
      </div>
    </main>
  );
}
