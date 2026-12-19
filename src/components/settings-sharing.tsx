// Settings pages under "Sharing & data": household, sync, backup, templates, activity.
import { NAME_MAX } from "../lib/validate.js";
import { migrateHouseholdPayload } from "../lib/migrate.js";
import { isInflowEvent } from "../lib/dates.js";
import { MINUS, fmt, memberName } from "../lib/format.js";
import { planEntryRestore } from "../lib/entry-history.js";
import { HOUSEHOLD_BACKUP_FIELDS, exportHouseholdBackup, houseApply } from "../lib/household-sync.js";
import { ServerBackups } from "./server-backups.js";
import { ACTIVITY_LABELS, MONTHS, moveEntryAttachmentsToOverrides } from "../lib/app-data.js";
import { Card, ConfirmDialog, SectionTitle } from "./primitives.js";
import { Icon } from "./icon.js";
import { QuarantinePanel } from "./quarantine-panel.js";
import type { SettingsModel } from "./settings-model.js";
  export function renderHouseholdPage(m: SettingsModel) {
    const { sessionUser, members, createInvite, setMemberRole, setMemberDisabled, canWrite, myRole, inviteCode, setInviteCode, setLifecycle, lifecycleMsg, lifecycleDialog, inviteBusy, setInviteBusy, memberMsg, setMemberMsg, editMemberId, setEditMemberId, editMemberVal, setEditMemberVal, memberBusy, saveMemberName } = m;
    return <div
      >
        <Card className="mb-20">
          <SectionTitle
            help="Everyone listed here signs in with their own email and password and shares this budget."
          >
            Household Members
          </SectionTitle>
          {members.map((m) => {
      const isEditing = editMemberId === m.user_id;
      return <div key={m.user_id} className="member-row">
        <div className="flex-1-minw160">
          {isEditing ? <input maxLength={NAME_MAX}
            autoFocus={true}
            aria-label="Member name"
            className="field-input member-edit-input"
            value={editMemberVal}
            onChange={(e) => setEditMemberVal(e.target.value)}
            onKeyDown={(e) => {
            if (e.key === "Enter") saveMemberName(m.user_id);
            if (e.key === "Escape") setEditMemberId(null);
          }}
          /> : <div className="tx-sb">
        {m.full_name || "(no name)"}
        {" "}
        {sessionUser?.id === m.user_id && <span className="you-tag">
          (You)
        </span>}
      </div>}
          <div className="hint mt-2">
            {m.role === "owner" ? "Owner" : m.role === "viewer" ? "View-only" : "Member"}
            {m.disabled ? " \u00b7 Disabled" : ""}
          </div>
        </div>
        {isEditing ? <>
          <button
            onClick={() => saveMemberName(m.user_id)}
            disabled={memberBusy}
            className="cf-btn cf-btn--primary cf-btn--xs"
          >
            {memberBusy ? "Saving\u2026" : "Save"}
          </button>
          <button
            onClick={() => setEditMemberId(null)}
            disabled={memberBusy}
            className="cf-btn cf-btn--secondary cf-btn--xs"
          >
            Cancel
          </button>
        </> : <>
        <button
          onClick={() => {
            setMemberMsg("");
            setEditMemberId(m.user_id);
            setEditMemberVal(m.full_name || "");
          }}
          className="cf-btn cf-btn--secondary cf-btn--xs"
        >
          ✎ Edit
        </button>
        {sessionUser?.id !== m.user_id && <button
          onClick={async () => {
            setMemberMsg("");
            try {
              await setMemberDisabled(m.user_id, !m.disabled);
            } catch (e: any) {
              setMemberMsg(e.message || "Only the household owner can do this.");
            }
          }}
          className={(m.disabled ? "cf-btn cf-btn--primary" : "cf-btn cf-btn--danger") + " cf-btn--xs"}
        >
          {m.disabled ? "Enable" : "Disable"}
        </button>}
        {sessionUser?.id !== m.user_id && m.role !== "owner" && <button
          onClick={async () => {
            setMemberMsg("");
            try {
              await setMemberRole(m.user_id, m.role === "viewer" ? "member" : "viewer");
            } catch (e: any) {
              setMemberMsg(e.message || "Only the household owner can do this.");
            }
          }}
          title={m.role === "viewer"
            ? "Let this person change the budget again"
            : "This person keeps seeing everything, and stops being able to change it"}
          className="cf-btn cf-btn--secondary cf-btn--xs"
        >
          {m.role === "viewer" ? "Allow changes" : "Make view-only"}
        </button>}
        {myRole === "owner" && sessionUser?.id !== m.user_id && m.role !== "owner" && <button
          onClick={() => setLifecycle({ kind: "owner", member: m })}
          aria-label={`Make ${m.full_name || "this member"} an owner`}
          className="cf-btn cf-btn--secondary cf-btn--xs"
        >
          Make owner
        </button>}
        {myRole === "owner" && sessionUser?.id !== m.user_id && <button
          onClick={() => setLifecycle({ kind: "remove", member: m })}
          aria-label={`Remove ${m.full_name || "this member"} from the household`}
          className="cf-btn cf-btn--danger cf-btn--xs"
        >
          Remove
        </button>}
      </>}
      </div>;
    })}
          {memberMsg && <div role="alert" className="error-text-mt10">{memberMsg}</div>}
        </Card>
        <Card className="mb-20">
          <SectionTitle
            help="Generate a one-time code. Share it with them, then have them sign up and enter it on the “Join with invite code” screen."
          >
            Invite a family member
          </SectionTitle>
          <button
            onClick={async () => {
          setInviteBusy(true);
          try {
            const code = await createInvite();
            setInviteCode(code);
          } catch (e: any) {
            setMemberMsg(e.message || "Couldn't create an invite code.");
          }
          setInviteBusy(false);
        }}
            // Inviting seats the newcomer as a writer, so the server refuses a
            // view-only member; say so here rather than after the press.
            disabled={inviteBusy || !canWrite}
            aria-describedby={canWrite ? void 0 : "invite-viewonly-note"}
            className="cf-btn cf-btn--primary cf-btn--md"
          >
            {inviteBusy ? "Generating…" : "Generate invite code"}
          </button>
          {!canWrite && <p id="invite-viewonly-note" className="c-textMid mt-8">
            View-only members can't invite people. Ask the household owner for a code.
          </p>}
          {inviteCode && <div className="invite-code-display">{inviteCode}</div>}
        </Card>
        <Card className="mb-20">
          <SectionTitle>Leave this household</SectionTitle>
          <p className="c-textMid mb-12">
            {members.length > 1
        ? (myRole === "owner" && !members.some((m) => m.role === "owner" && m.user_id !== (sessionUser && sessionUser.id) && !m.disabled)
          ? "You're its only owner. Make another member an owner first, so the household isn't left without one."
          : "You'll lose access on every device. What you added stays for the others.")
        : "You're its only member, so leaving deletes the household and everything in it."}
          </p>
          <button
            onClick={() => setLifecycle({ kind: "leave" })}
            className="cf-btn cf-btn--danger cf-btn--md"
          >
            {members.length > 1 ? "Leave household" : "Leave and delete household"}
          </button>
          {lifecycleMsg && <div role="alert" className="error-text-mt10">{lifecycleMsg}</div>}
        </Card>
        {lifecycleDialog()}
      </div>;
  }
  export function renderBackupPage(m: SettingsModel) {
    const { setOverridesByYr, setEntries, pushUndo, household, houseValues, houseSetters, locale, yearMsg, setYearMsg, pendingRestore, setPendingRestore } = m;
    return <>
        <Card id="sec-backup" className="mb-20">
          <SectionTitle>{"Data Backup & Restore"}</SectionTitle>
          <div className="cf-row cf-gap-10 cf-wrap">
            <button
              onClick={() => {
      exportHouseholdBackup(houseValues);
    }}
              className="cf-btn cf-btn--primary cf-btn--md cf-btn--iconrow"
            >
              <Icon name="download" size={14} />
              Export Backup
            </button>
            <label className="cf-btn cf-btn--secondary cf-btn--md cf-btn--iconrow">
              <Icon name="upload" size={14} />
              Import Backup
              <input
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.target.result));
          // Parsing is not recognition. Any .json at all used to reach the
          // confirm dialog, and confirming one from some other app restored
          // nothing while reporting "Backup restored successfully!" — the user
          // is then told their data is back when it never moved. A real backup
          // carries the export stamp, or (before that stamp existed) at least
          // one of the fields we know how to restore.
          const looksLikeBackup = parsed && typeof parsed === "object" && !Array.isArray(parsed) && (parsed.exportedAt !== void 0 || parsed.schemaVersion !== void 0 || HOUSEHOLD_BACKUP_FIELDS.some((f) => f.key in parsed));
          if (!looksLikeBackup) {
            setYearMsg("\u274C That file isn't a CashFlow backup. Choose a CashFlow_Backup_*.json file exported from Settings.");
            return;
          }
          setYearMsg("");
          setPendingRestore({ parsed, fileName: file.name });
        } catch (err) {
          setYearMsg("\u274C Could not read backup file. Make sure it's a valid CashFlow backup.");
        }
      };
      reader.onerror = () => setYearMsg("\u274C Couldn't read that file off this device. Try again.");
      reader.readAsText(file);
      e.target.value = "";
    }}
              />
            </label>
          </div>
          <div role="status" aria-live="polite">
            {yearMsg && <div
              className="backup-msg"
              style={{
      color: yearMsg.startsWith("\u2705") ? "var(--greenDk)" : yearMsg.startsWith("\u274C") ? "var(--red)" : "var(--textMid)"
    }}
            >
              {yearMsg}
            </div>}
          </div>
          {household && <ServerBackups locale={locale} onRestore={(parsed, label) => {
            setYearMsg("");
            setPendingRestore({ parsed, fileName: label, fromServer: true });
          }} />}
        </Card>
        <QuarantinePanel />
        {pendingRestore && <ConfirmDialog
          title="Restore backup?"
          message={`Restoring ${pendingRestore.fromServer ? pendingRestore.fileName : `"${pendingRestore.fileName}"`} replaces everything this app stores for your household \u2014 entries, overrides, budget targets, goals, categories, debts and the rest \u2014 with what's in ${pendingRestore.fromServer ? "it" : "this file"}. Anything the file doesn't carry goes back to its default. You can undo it from the notice that appears straight afterwards; after that, it's permanent.`}
          confirmLabel="Restore"
          confirmVariant="danger"
          onCancel={() => setPendingRestore(null)}
          onConfirm={() => {
          // Everything the restore is about to replace, captured before it
          // does. This is the most destructive action in the app — the dialog
          // says so — and until now it was also the only one with no way back
          // short of having exported a backup first, which is precisely the
          // habit someone restoring a backup has just discovered they lack.
          const beforeRestore = HOUSEHOLD_BACKUP_FIELDS.reduce((acc, f) => {
            acc[f.key] = houseValues[f.key];
            return acc;
          }, {});
          try {
            const parsed = pendingRestore.parsed;
            // An old backup can predate any of the storage migrations — before
            // schema v8 its amounts are dollars, before v9 its debt figures
            // are — so it goes through the same upgrade a stale cloud payload
            // gets on load, keyed on the version stamped in the file itself.
            const d = migrateHouseholdPayload(parsed, parsed.schemaVersion || 0);
            const fixed = moveEntryAttachmentsToOverrides(
              Array.isArray(d.entries) ? d.entries : [],
              d.overridesByYr && typeof d.overridesByYr === "object" ? d.overridesByYr : {}
            );
            // Restore *replaces*, which is what the confirm dialog promises and
            // what "this cannot be undone" implies. So a field the file doesn't
            // carry is reset to its default rather than left alone: restoring a
            // backup taken before a goal existed used to leave that goal in
            // place, silently blending two points in time and handing the user
            // a state that was never backed up. A backup from an older build
            // legitimately lacks fields added since — resetting those is the
            // correct reading of "restore to this file".
            //
            // Entries and overrides go in first and by hand: legacy backups
            // carry receipt images on the entry, which moveEntryAttachmentsToOverrides
            // above has just re-keyed onto the occurrences they belong to.
            setEntries(fixed.entries);
            setOverridesByYr(fixed.overridesByYr);
            // The rest is the table again, vetted by the same guards a payload
            // from the cloud goes through — a guard that rejects the file's
            // value (missing, or the wrong type) falls through to the default.
            HOUSEHOLD_BACKUP_FIELDS.forEach((f) => {
              if (f.key === "entries" || f.key === "overridesByYr") return;
              const set = houseSetters[f.key];
              if (!set) return;
              let applied = false;
              houseApply(f)(d[f.key], (v) => {
                applied = true;
                set(v);
              });
              if (!applied) set(f.initial());
            });
            setYearMsg("\u2705 Backup restored successfully!");
            pushUndo(`Restored "${pendingRestore.fileName}"`, () => {
              HOUSEHOLD_BACKUP_FIELDS.forEach((f) => {
                const set = houseSetters[f.key];
                if (set) set(beforeRestore[f.key]);
              });
              setYearMsg("");
            });
          } catch (err) {
            setYearMsg("\u274C Could not read backup file. Make sure it's a valid CashFlow backup.");
          }
          setPendingRestore(null);
        }}
        />}
      </>;
  }
  export function renderSyncPage(m: SettingsModel) {
    const { sbConfigured, houseStatus, houseMsg, houseUnsaved, houseSave, houseLoad, household } = m;
    return sbConfigured && household && <Card
        id="sec-sync"
        className="mb-20"
      >
        <SectionTitle>☁ Supabase — Auto Sync</SectionTitle>
        {houseUnsaved && <div role="status" className="error-text-mt6 mb-8">
          This device has changes that haven't reached the cloud yet. They're kept safely on this device and will sync automatically when the connection is back — they won't be overwritten in the meantime.
        </div>}
        <div
          role="status"
          className="sync-status-row"
          style={{
      background: houseStatus === "error" ? "var(--redLt)" : "rgba(39,174,115,0.08)",
      border: `1px solid ${houseStatus === "error" ? "var(--red)" : "rgba(39,174,115,0.25)"}`
    }}
        >
          <div className="sync-icon">
            {houseStatus === "error" ? "\u2717" : houseStatus === "syncing" ? "\u27f3" : "\u2601"}
          </div>
          <div className="flex-1">
            <div className="tx-sb">Auto-sync active</div>
            <div className="hint mt-2">Changes save automatically and reach every device in your household</div>
          </div>
          {houseMsg && <div
            className="sync-msg"
            style={{ color: houseStatus === "error" ? "var(--red)" : "var(--greenDk)" }}
          >
            {houseMsg}
          </div>}
        </div>
        <div className="cf-row cf-gap-8 mt-12">
          <button
            onClick={() => houseSave(false)}
            disabled={houseStatus === "syncing"}
            className="cf-btn cf-btn--secondary cf-btn--md cf-btn--iconrow-sm"
          >
            <Icon name="upload" size={12} />
            Save Now
          </button>
          <button
            onClick={() => houseLoad()}
            disabled={houseStatus === "syncing"}
            className="cf-btn cf-btn--secondary cf-btn--md cf-btn--iconrow-sm"
          >
            <Icon name="download" size={12} />
            Reload from Cloud
          </button>
        </div>
      </Card>;
  }
  export function renderTemplatesPage(m: SettingsModel) {
    const { templates, setTemplates } = m;
    return <div
      >
        <Card className="mb-20">
          <SectionTitle>Entry Templates</SectionTitle>
          {(templates || []).length === 0 && <div className="italic-hint">
            No templates saved yet. Use the entry form to create one.
          </div>}
          {(templates || []).map((t, i) => <div key={t.desc || i} className="template-row">
            <div className="flex-1">
              <div className="tx-sb">{t.desc}</div>
              <div className="hint mt-2">
                {isInflowEvent(t) ? "+" : MINUS}
                {fmt(t.amount)}
                {" \u00b7 "}
                {t.category}
                {t.repeats && <span>{" \u00b7 Recurring"}</span>}
              </div>
            </div>
            <button
              onClick={() => setTemplates((prev) => prev.filter((_, j) => j !== i))}
              className="cf-btn cf-btn--danger cf-btn--yearremove"
            >
              Remove
            </button>
          </div>)}
        </Card>
      </div>;
  }
  export function renderActivityPage(m: SettingsModel) {
    const { activeYear, overridesByYr, setOverridesByYr, entries, activity, sessionUser, members, onOpenEntry, restoreEntryVersion, historyOpen, setHistoryOpen } = m;
    return <div>
        <Card className="mb-20">
          <SectionTitle
            help="Everything anyone in the household has changed, newest first — entries, single dates, budget targets, goals and debts. Kept for the last 200 changes."
          >
            Activity
          </SectionTitle>
          {(activity || []).length === 0 ? <div className="italic-hint">
            Nothing yet. Every change anyone makes to the budget shows up here, with who made it.
          </div> : (activity || []).map((a) => {
      const who = memberName(a.by, members, { selfId: sessionUser && sessionUser.id });
      // An entry line links to its entry, and one that saved the version
      // before the change offers it back (review §4.12).
      const ref = a.kind === "entry" && a.ref && typeof a.ref === "object" ? a.ref : null;
      const live = ref ? (entries || []).find((e) => String(e.id) === String(ref.entryId)) : null;
      const plan = ref && ref.snap ? planEntryRestore(entries, ref) : null;
      return <div key={a.id} className="activity-row">
        <span className={"activity-kind activity-kind--" + a.kind}>{ACTIVITY_LABELS[a.kind] || a.kind}</span>
        <div className="flex-1 min-w-0">
          <div className="tx">{a.what}</div>
          <div className="hint mt-2">{new Date(a.at).toLocaleString()}{who ? ` \u00b7 ${who}` : ""}</div>
        </div>
        {(live && onOpenEntry || plan && plan.action !== "none" && restoreEntryVersion) && <div className="activity-actions">
          {live && onOpenEntry && <button
            className="cf-btn cf-btn--secondary cf-btn--compact"
            onClick={() => onOpenEntry(live.desc, live.id)}
            aria-label={`Open ${live.desc}`}
          >
            Open
          </button>}
          {plan && plan.action !== "none" && restoreEntryVersion && <button
            className="cf-btn cf-btn--secondary cf-btn--compact"
            onClick={() => restoreEntryVersion(a)}
            title={plan.action === "edit" ? "Put this version back from this month on; earlier months keep what they were."
              : plan.action === "readd" ? "Put the deleted entry back as it was." : "Let the entry run on as it did before it was ended."}
            aria-label={`Restore the version of ${ref.snap.desc || "this entry"} from before this change`}
          >
            Restore
          </button>}
        </div>}
      </div>;
    })}
        </Card>
        <Card className="mb-20">
          <SectionTitle
            help="Single dates you have edited in the Budget grid, with the value each one had before. Revert puts an occurrence back to what its entry says."
          >
            {"Edited dates \u2014 "}
            {activeYear}
          </SectionTitle>
          {(() => {
      const ovrs = overridesByYr[activeYear] || {};
      const rows = Object.entries(ovrs).filter(([, o]) => o && o._savedAt).sort((a, b) => (b[1]._savedAt || "").localeCompare(a[1]._savedAt || "")).slice(0, 20);
      if (rows.length === 0) {
        return <div className="italic-hint">
          No edits yet. Click any row in the Budget view to edit a single date — it'll appear here.
        </div>;
      }
      return rows.map(([eventId, ov]) => {
        const parts = eventId.split("-");
        const entry = entries.find((e) => String(e.id) === parts[0]);
        const month = parseInt(parts[parts.length - 2]);
        const day = parseInt(parts[parts.length - 1]);
        const dateLabel = entry && !isNaN(month) && !isNaN(day) ? `${MONTHS[month]} ${day}` : eventId;
        const hist = ov._history || [];
        const isOpen = !!historyOpen[eventId];
        return <div key={eventId} className="audit-entry">
          <div className="cf-row-between cf-gap-10 cf-wrap">
            <div className="flex-1-minw160">
              <div className="tx-sb">{entry ? entry.desc : "Unknown entry"}{" \xB7 "}{dateLabel}</div>
              <div className="hint mt-2">
                {ov.amount !== void 0 && <>{"Amount \u2192 "}{fmt(ov.amount)}{" "}</>}
                {ov.notes && <>· Note: "{ov.notes}{'" '}</>}
                {"\xB7 Saved "}
                {new Date(ov._savedAt).toLocaleString()}
                {(() => {
          const who = memberName(ov._by, members, { selfId: sessionUser && sessionUser.id });
          return who ? ` \xB7 by ${who}` : "";
        })()}
              </div>
            </div>
            <div className="cf-row cf-gap-6">
              {hist.length > 0 && <button
                onClick={() => setHistoryOpen((p) => ({ ...p, [eventId]: !p[eventId] }))}
                className="cf-btn cf-btn--secondary cf-btn--micro"
              >
                {isOpen ? "Hide" : "History"}
                {" ("}
                {hist.length}
                )
              </button>}
              <button
                onClick={() => setOverridesByYr((prev) => {
              const yOvs = { ...prev[activeYear] || {} };
              delete yOvs[eventId];
              return { ...prev, [activeYear]: yOvs };
            })}
                className="revert-btn"
                title="Restore the originally scheduled values for this date"
              >
                ↺ Revert
              </button>
            </div>
          </div>
          {isOpen && <div className="history-list">
            {[...hist].reverse().map((h, i) => <div key={i} className="history-item-text">
              {new Date(h.ts).toLocaleString()}
              {(() => {
          const who = memberName(h.by, members, { selfId: sessionUser && sessionUser.id });
          return who ? ` (${who})` : "";
        })()}
              {" \u2014 previous value:"}
              {" "}
              {h.prev && h.prev.amount !== void 0 ? fmt(h.prev.amount) : "(scheduled default)"}
              {h.prev && h.prev.notes ? ` \xB7 "${h.prev.notes}"` : ""}
            </div>)}
          </div>}
        </div>;
      });
    })()}
        </Card>
      </div>;
  }
