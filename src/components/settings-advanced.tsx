// Settings pages under "Advanced": AI key, security, danger zone.
import { Card, ConfirmDialog, SectionTitle, Toggle } from "./primitives.js";
import { Icon } from "./icon.js";
import { useEffect, useState } from "../lib/runtime.js";
import { aiProbeProxy } from "../lib/ai.js";
import type { SettingsModel } from "./settings-model.js";
  export function renderAiPage(m: SettingsModel) {
    const { aiApiKey, setAiApiKey, showAiKey, setShowAiKey } = m;
    return <AiKeyCard aiApiKey={aiApiKey} setAiApiKey={setAiApiKey} showAiKey={showAiKey} setShowAiKey={setShowAiKey} />;
  }
  interface AiKeyCardProps {
    aiApiKey: string;
    setAiApiKey: (v: string) => void;
    showAiKey: boolean;
    setShowAiKey: (f: (v: boolean) => boolean) => void;
  }
  // The shared AI (the household's server holds the key) is the default and
  // the safe one. A key typed in here lives in this browser, where any script
  // on the page could read it, so it sits behind "Advanced": open already if
  // one is saved, closed otherwise.
  function AiKeyCard({ aiApiKey, setAiApiKey, showAiKey, setShowAiKey }: AiKeyCardProps) {
    const [shared, setShared] = useState<boolean | null>(null);
    useEffect(() => {
      let live = true;
      aiProbeProxy().then((ok: boolean) => { if (live) setShared(ok); });
      return () => { live = false; };
    }, []);
    const hasKey = !!aiApiKey.trim();
    // Open on arrival if a key is saved, then left to the reader: tied to
    // hasKey it would snap shut the moment the field was cleared.
    const [openAtStart] = useState(hasKey);
    return <Card
        id="sec-ai-key"
        className="mb-20"
      >
        <SectionTitle>AI Insights</SectionTitle>
        <div className="ai-status-line txl lh-15 mb-12" role="status">
          {shared === null ? "Checking whether shared AI is on\u2026"
            : shared ? "Shared AI is on. It runs on your household's server, so this device needs no key."
            : hasKey ? "Shared AI isn't on, so AI uses the key saved on this device."
            : "Shared AI isn't on. Ask whoever set up CashFlow to turn it on, or add your own key under Advanced."}
        </div>
        <details className="ai-advanced" open={openAtStart || undefined}>
          <summary className="ai-advanced-summary">Advanced: use your own Anthropic key on this device</summary>
          <div className="txl lh-15 mb-12 mt-12">
            Get a key at
            {" "}
            <a
              href="https://console.anthropic.com"
              target="_blank"
              rel="noopener noreferrer"
              className="link-primary"
            >
              console.anthropic.com
            </a>
            . It is used instead of shared AI, and billed to your account.
          </div>
          <div className="cf-row cf-gap-10 cf-wrap">
            <input maxLength={512}
              type={showAiKey ? "text" : "password"}
              aria-label="Anthropic API Key"
              value={aiApiKey}
              onChange={(e) => setAiApiKey(e.target.value)}
              placeholder="sk-ant-api03-..."
              className="cf-text-mono-13 ai-key-input"
            />
            <button
              onClick={() => setShowAiKey((v) => !v)}
              className="cf-btn cf-btn--secondary cf-btn--showhide"
            >
              {showAiKey ? "Hide" : "Show"}
            </button>
            {hasKey && <button onClick={() => setAiApiKey("")} className="clear-key-btn">
              Clear key
            </button>}
          </div>
          <div className="key-disclaimer-row">
            <span className="ai-disclaimer-icon"><Icon name="key" size={12} /></span>
            <span>
              Stored on this device only and sent straight from your browser to Anthropic — anyone who can run script on this page can read it.
            </span>
          </div>
        </details>
      </Card>;
  }

  export function renderSecurityPage(m: SettingsModel) {
    const { lockTimeout, setLockTimeout, sessionUser, bioSupported, isCoarse, bioEnabled, bioBusy, bioMsg, lockOnLaunch, toggleLockOnLaunch, toggleBiometric } = m;
    return <Card
        id="sec-security"
        className="mb-20"
      >
        <SectionTitle>Security</SectionTitle>
        <div className="cf-row cf-gap-12 cf-wrap">
          <label htmlFor="auto-lock-select" className="tx">Auto-lock when in background</label>
          <select
            id="auto-lock-select"
            value={lockTimeout}
            onChange={(e) => setLockTimeout(parseInt(e.target.value, 10))}
            className="autolock-select"
          >
            <option value={0}>Off</option>
            <option value={5}>After 5 minutes</option>
            <option value={15}>After 15 minutes</option>
            <option value={30}>After 30 minutes</option>
          </select>
        </div>
        {sessionUser && (bioEnabled || bioSupported && isCoarse) && <div className="bio-section">
          <div className="cf-row cf-gap-16">
            <Toggle value={bioEnabled} onChange={toggleBiometric} label="Unlock with fingerprint / face" />
            {bioBusy && <span className="bio-busy-text">Follow your device's prompt…</span>}
          </div>
          {bioEnabled && <div className="mt-14">
            <Toggle
              value={lockOnLaunch}
              onChange={toggleLockOnLaunch}
              label="Require fingerprint sign-on when the app opens"
            />
          </div>}
          {bioMsg && <div role="alert" className="error-text-mt6">{bioMsg}</div>}
        </div>}
      </Card>;
  }
  export function renderDangerPage(m: SettingsModel) {
    const { household, confirmWipe, setConfirmWipe, setLifecycle, lifecycleMsg, lifecycleDialog } = m;
    return <Card
        id="sec-danger"
        className="danger-card"
      >
        <SectionTitle>Danger Zone</SectionTitle>
        <button
          onClick={() => setConfirmWipe(true)}
          className="cf-btn cf-btn--danger cf-btn--md cf-btn--dangerwide"
        >
          <Icon name="trash" size={13} />
          Reset Local Cache
        </button>
        {confirmWipe && <ConfirmDialog
          title="Reset local cache?"
          message={household ? "This clears entries, overrides, categories, templates, budget targets, and saved years cached on this device, then reloads them fresh from Supabase. Your cloud data is not deleted." : "This will permanently delete all entries, overrides, categories, templates, budget targets, and saved years from this device. This cannot be undone."}
          confirmLabel="Reset Everything"
          onConfirm={() => {
          try {
            // Everything cf_ *except* what belongs to this device rather than
            // to the household. The sweep used to take those too, and none of
            // them come back from Supabase: the browser-held Anthropic key
            // (the AI features then stop working with no explanation), the
            // WebAuthn credential (biometric unlock silently unenrols), the
            // notification hour and app-lock timeout, and the remembered
            // sign-in email. The dialog promises to clear the cached copy of
            // the household and reload it from the cloud, and that is now all
            // it does.
            const keep = (k: string) => k.startsWith("cf_webauthn_") || [
              "cf_ai_key", "cf_lock_timeout", "cf_lock_on_launch",
              "cf_notify_enabled", "cf_notify_hour", "cf_saved_email",
              "cf_last_backup", "cf_coach_swipe"
            ].includes(k);
            Object.keys(localStorage)
              .filter((k) => k.startsWith("cf_") && !keep(k))
              .forEach((k) => localStorage.removeItem(k));
          } catch (e) {
            // Storage can throw outright in private/partitioned modes.
            // Nothing here is essential to the current interaction, so a
            // failure is genuinely ignorable — real save failures surface
            // via notifyStorageWriteFailure.
          }
          window.location.reload();
        }}
          onCancel={() => setConfirmWipe(false)}
        />}
        {household && <div className="danger-delete-account">
          <p className="c-textMid">
            Deleting your account removes your sign-in and your own settings, and takes you out of the household. If you're its only member, the household goes too.
          </p>
          <button
            onClick={() => setLifecycle({ kind: "delete" })}
            className="cf-btn cf-btn--danger cf-btn--md"
          >
            Delete my account
          </button>
          {lifecycleMsg && <div role="alert" className="error-text-mt10">{lifecycleMsg}</div>}
          {lifecycleDialog()}
        </div>}
      </Card>;
  }
