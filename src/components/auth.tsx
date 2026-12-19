// Getting in: sign-in and account creation, the lock screen, and creating or
// joining a household.
import { NAME_MAX } from "../lib/validate.js";
import { safeStorage, useEffect, useRef, useState } from "../lib/runtime.js";
import { isSupabaseConfigured } from "../lib/supabase-config.js";
import { Segmented } from "./entry-form-parts.js";
import { getBiometricCredId, verifyBiometric } from "../lib/biometric.js";
import { sbResetPassword, sbSignIn, sbSignUp } from "../lib/household-sync.js";
import { LOGO_SRC } from "../lib/app-data.js";
import { Icon } from "./icon.js";
  export function LoginView() {
    const configured = isSupabaseConfigured();
    const [mode, setMode] = useState("signin");
    const [email, setEmail] = useState(() => {
      try {
        return localStorage.getItem("cf_saved_email") || "";
      } catch (e) {
        return "";
      }
    });
    const [password, setPassword] = useState("");
    // On by default in the installed app, which is one person's own device;
    // in a browser tab, which may be a shared computer, it stays opt-in.
    const [remember, setRemember] = useState(() => {
      try {
        if (localStorage.getItem("cf_saved_email")) return true;
        return !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
      } catch (e) {
        return false;
      }
    });
    const [error, setError] = useState("");
    const [info, setInfo] = useState("");
    const [loading, setLoading] = useState(false);
    const [showPw, setShowPw] = useState(false);
    const rememberEmail = (e: string) => {
      if (remember) {
        safeStorage.set("cf_saved_email", e);
      } else {
        safeStorage.remove("cf_saved_email");
      }
    };
    const attemptLogin = async () => {
      const e = email.trim().toLowerCase();
      if (mode === "forgot") {
        if (!e) {
          setError("Please enter your email address.");
          return;
        }
        setLoading(true);
        setError("");
        setInfo("");
        try {
          await sbResetPassword(e);
          // Same message regardless of whether the address has an account —
          // Supabase itself doesn't reveal that either, so echoing it back
          // here would just be an account-enumeration leak with extra steps.
          setInfo("If an account exists for that email, a password reset link has been sent.");
        } catch (err: any) {
          setError(err.message || "Something went wrong. Please try again.");
        } finally {
          setLoading(false);
        }
        return;
      }
      if (!e || !password) {
        setError("Please enter your email and password.");
        return;
      }
      if (mode === "signup" && password.length < 8) {
        setError("Password must be at least 8 characters.");
        return;
      }
      setLoading(true);
      setError("");
      setInfo("");
      try {
        if (mode === "signin") {
          await sbSignIn(e, password);
          rememberEmail(e);
        } else {
          await sbSignUp(e, password);
          rememberEmail(e);
          setInfo("Account created! If your project requires email confirmation, check your inbox, then sign in below.");
          setMode("signin");
          setPassword("");
        }
      } catch (err: any) {
        setError(err.message || "Something went wrong. Please try again.");
      } finally {
        setLoading(false);
      }
    };
    const goToForgot = () => {
      setMode("forgot");
      setPassword("");
      setError("");
      setInfo("");
    };
    const backToSignIn = () => {
      setMode("signin");
      setError("");
      setInfo("");
    };
    if (!configured) {
      return <div className="household-onboard-wrap text-center">
        <img src={LOGO_SRC} alt="CashFlow" className="login-notconfigured-logo" />
        <div className="login-notconfigured-title">Supabase isn't configured yet</div>
        <div className="login-notconfigured-desc">
          Create a free project at supabase.com, run supabase/schema.sql in its SQL editor, then paste your project URL and anon key into src/lib/supabase-config.js and rebuild.
        </div>
      </div>;
    }
    return <div className="household-onboard-wrap">
      <div className="household-onboard-inner">
        <div className="login-header">
          <img src={LOGO_SRC} alt="CashFlow" className="household-onboard-logo" />
          <div className="household-onboard-email">{"Personal budget & cash flow tracker"}</div>
        </div>
        <div className="household-onboard-card">
          <div className="household-onboard-title">
            {mode === "signin" ? "Sign in to your account" : mode === "signup" ? "Create your account" : "Reset your password"}
          </div>
          {// One full-width switch rather than two loose words: the two modes
          // read as plain text and the second was easy to miss.
          mode !== "forgot" && <Segmented
            label="Sign in or create an account"
            className="login-mode mb-20"
            value={mode}
            options={[{ value: "signin", label: "Sign in" }, { value: "signup", label: "Create account" }]}
            onChange={(v) => {
              setMode(v);
              setError("");
              setInfo("");
            }}
          />}
          {mode === "forgot" && <div className="household-onboard-subtitle mb-16">
            Enter the email on your account and we'll send you a link to reset your password.
          </div>}
          <div className="mb-16">
            <label className="auth-field-label">Email address</label>
            <input maxLength={254}
              type="email"
              autoComplete="email"
              autoFocus={mode === "forgot"}
              value={email}
              onChange={(e) => {
          setEmail(e.target.value);
          setError("");
        }}
              onKeyDown={(e) => {
          if (mode === "forgot") {
            if (e.key === "Enter") attemptLogin();
            return;
          }
          return e.key === "Enter" && (document.getElementById("pw-input")?.focus());
        }}
              placeholder="your@email.com"
              className="auth-input"
            />
          </div>
          {mode !== "forgot" && <div className="mb-12">
            <label className="auth-field-label">Password</label>
            <div className="relative">
              <input maxLength={256}
                id="pw-input"
                type={showPw ? "text" : "password"}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => {
          setPassword(e.target.value);
          setError("");
        }}
                onKeyDown={(e) => e.key === "Enter" && attemptLogin()}
                placeholder={mode === "signin" ? "Enter your password" : "At least 8 characters"}
                className="auth-input auth-input--pw"
              />
              <button
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? "Hide password" : "Show password"}
                className="auth-pw-toggle"
              >
                <Icon name={showPw ? "eye-off" : "eye"} size={17} />
              </button>
            </div>
          </div>}
          {mode === "signin" && <div className="mb-12">
            <button type="button" onClick={goToForgot} className="ai-settings-link">Forgot password?</button>
          </div>}
          {mode !== "forgot" && <div className="cf-row cf-gap-8 mb-20">
            <input
              type="checkbox"
              id="remember-chk"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="remember-checkbox"
            />
            <label htmlFor="remember-chk" className="remember-label">Remember my email</label>
          </div>}
          {error && <div className="notice notice--sm mb-16" data-tone="critical" role="alert">{error}</div>}
          <div role="status" aria-live="polite">
            {info && <div className="notice notice--sm mb-16" data-tone="good" role="status">{info}</div>}
          </div>
          <button
            onClick={attemptLogin}
            disabled={loading}
            className="auth-submit-btn"
            style={{
          cursor: loading ? "wait" : "pointer",
          opacity: loading ? 0.7 : 1
        }}
          >
            {loading ? mode === "signin" ? "Signing in\u2026" : mode === "signup" ? "Creating account\u2026" : "Sending reset link\u2026" : mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link"}
          </button>
          {mode === "forgot" && <div className="mt-14 text-center">
            <button type="button" onClick={backToSignIn} className="ai-settings-link">
              ← Back to sign in
            </button>
          </div>}
        </div>
        {mode !== "forgot" && <div className="login-footer-note">
          Your data is private to your household.
          <br />
          Family members can join your household with an invite code after signing in.
        </div>}
      </div>
    </div>;
  }
  export interface LockScreenProps {
    sessionUser: any;
    onUnlock: (...args: any[]) => any;
    onSignOut: (...args: any[]) => any;
  }
  export function LockScreen({ sessionUser, onUnlock, onSignOut }: LockScreenProps) {
    const [hasBiometric] = useState(() => !!getBiometricCredId(sessionUser.id));
    const [mode, setMode] = useState(() => hasBiometric ? "biometric" : "password");
    const [checking, setChecking] = useState(false);
    const [bioError, setBioError] = useState("");
    const [password, setPassword] = useState("");
    const [showPw, setShowPw] = useState(false);
    const [pwError, setPwError] = useState("");
    const [loading, setLoading] = useState(false);
    const triedOnMount = useRef(false);
    const tryBiometric = async () => {
      setChecking(true);
      setBioError("");
      try {
        await verifyBiometric(sessionUser.id);
        onUnlock();
      } catch (e) {
        setBioError("Couldn't verify — try again, or use your password.");
      } finally {
        setChecking(false);
      }
    };
    useEffect(() => {
      if (hasBiometric && !triedOnMount.current) {
        triedOnMount.current = true;
        tryBiometric();
      }
    }, []);
    const unlockWithPassword = async () => {
      if (!password) {
        setPwError("Enter your password.");
        return;
      }
      setLoading(true);
      setPwError("");
      try {
        await sbSignIn(sessionUser.email, password);
        onUnlock();
      } catch (e: any) {
        setPwError(e.message || "That password didn't work.");
      } finally {
        setLoading(false);
      }
    };
    return <div className="lockscreen-wrap">
      <div className="lockscreen-inner">
        <div className="household-onboard-header">
          <img src={LOGO_SRC} alt="CashFlow" className="lockscreen-logo" />
          <div className="lockscreen-welcome">
            Welcome back
            {sessionUser.fullName ? `, ${sessionUser.fullName.split(" ")[0]}` : ""}
          </div>
          <div className="household-onboard-email">This device locked after being idle.</div>
        </div>
        <div className="lockscreen-card">
          {mode === "biometric" ? <div className="text-center">
            <div className="lockscreen-bio-icon"><Icon name="lock" size={28} /></div>
            {bioError && <div className="notice notice--sm mb-14" data-tone="critical" role="alert">
              {bioError}
            </div>}
            <button
              onClick={tryBiometric}
              disabled={checking}
              className="lockscreen-primary-btn"
              style={{
          cursor: checking ? "wait" : "pointer",
          opacity: checking ? 0.7 : 1,
          marginBottom: 10
        }}
            >
              {checking ? "Checking…" : "Unlock with fingerprint / face"}
            </button>
            <button
              onClick={() => {
          setMode("password");
          setBioError("");
        }}
              className="lockscreen-secondary-btn"
            >
              Use password instead
            </button>
          </div> : <>
      <label className="auth-field-label">Password</label>
      <div className="relative mb-14">
        <input maxLength={256}
          type={showPw ? "text" : "password"}
          autoFocus={true}
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
          setPassword(e.target.value);
          setPwError("");
        }}
          onKeyDown={(e) => e.key === "Enter" && unlockWithPassword()}
          placeholder="Enter your password"
          className="auth-input auth-input--pw"
        />
        <button
          onClick={() => setShowPw((v) => !v)}
          aria-label={showPw ? "Hide password" : "Show password"}
          className="auth-pw-toggle"
        >
          <Icon name={showPw ? "eye-off" : "eye"} size={17} />
        </button>
      </div>
      {pwError && <div className="notice notice--sm mb-14" data-tone="critical" role="alert">{pwError}</div>}
      <button
        onClick={unlockWithPassword}
        disabled={loading}
        className="lockscreen-primary-btn"
        style={{
          cursor: loading ? "wait" : "pointer",
          opacity: loading ? 0.7 : 1,
          marginBottom: hasBiometric ? 10 : 0
        }}
      >
        {loading ? "Unlocking…" : "Unlock"}
      </button>
      {hasBiometric && <button
        onClick={() => {
          setMode("biometric");
          setPwError("");
        }}
        className="lockscreen-secondary-btn"
      >
        Use fingerprint / face instead
      </button>}
    </>}
        </div>
        <div className="household-signout-wrap">
          <button onClick={onSignOut} className="household-signout-btn">Not you? Sign out</button>
        </div>
      </div>
    </div>;
  }
  export interface HouseholdOnboardingViewProps {
    email: any;
    createHousehold: any;
    joinHousehold: any;
    signOut: any;
  }
  export function HouseholdOnboardingView({ email, createHousehold, joinHousehold, signOut }: HouseholdOnboardingViewProps) {
    const [mode, setMode] = useState("create");
    const [fullName, setFullName] = useState("");
    const [code, setCode] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const submit = async () => {
      if (!fullName.trim()) {
        setError("Please enter your name.");
        return;
      }
      if (mode === "join" && !code.trim()) {
        setError("Please enter the invite code you were given.");
        return;
      }
      setLoading(true);
      setError("");
      try {
        if (mode === "create") await createHousehold(fullName.trim());
        else await joinHousehold(code.trim(), fullName.trim());
      } catch (err: any) {
        setError(err.message || "Something went wrong. Please try again.");
      } finally {
        setLoading(false);
      }
    };
    return <div className="household-onboard-wrap">
      <div className="household-onboard-inner">
        <div className="household-onboard-header">
          <img src={LOGO_SRC} alt="CashFlow" className="household-onboard-logo" />
          <div className="household-onboard-email">{"Signed in as "}{email}</div>
        </div>
        <div className="household-onboard-card">
          <div className="household-onboard-title">One more step</div>
          <div className="household-onboard-subtitle">
            Create a new household budget, or join one a family member already set up.
          </div>
          <Segmented
            label="Create or join a household"
            className="login-mode mb-20"
            value={mode}
            options={[{ value: "create", label: "Create household" }, { value: "join", label: "Join with invite code" }]}
            onChange={(v) => {
              setMode(v);
              setError("");
            }}
          />
          <div className="mb-12">
            <label className="field-label" htmlFor="hh-name">Your name</label>
            <input maxLength={NAME_MAX}
              id="hh-name"
              type="text"
              className="field-input field-input--lg"
              value={fullName}
              onChange={(e) => {
        setFullName(e.target.value);
        setError("");
      }}
              placeholder="e.g. Ken"
            />
          </div>
          {mode === "join" && <div className="mb-12">
            <label className="field-label" htmlFor="hh-code">Invite code</label>
            <input maxLength={64}
              id="hh-code"
              type="text"
              className="field-input field-input--lg field-input--mono field-input--spaced"
              value={code}
              onChange={(e) => {
        setCode(e.target.value.toUpperCase());
        setError("");
      }}
              placeholder="e.g. 4F9B2C1D"
            />
          </div>}
          {error && <div
            className="notice notice--sm household-onboard-error"
            data-tone="critical"
            role="alert"
          >
            {error}
          </div>}
          <button
            onClick={submit}
            disabled={loading}
            className="household-submit-btn"
            style={{
          cursor: loading ? "wait" : "pointer",
          opacity: loading ? 0.7 : 1
        }}
          >
            {loading ? "One moment…" : mode === "create" ? "Create household" : "Join household"}
          </button>
        </div>
        <div className="household-signout-wrap">
          <button onClick={signOut} className="household-signout-btn">Sign out</button>
        </div>
      </div>
    </div>;
  }
