// Everything the settings pages share: state, handlers and derived values.
// The pages themselves are in settings-money, settings-display,
// settings-sharing and settings-advanced, grouped as the You index groups them.
import { useContext, useEffect, useMemo, useRef, useState } from "../lib/runtime.js";
import { DEFAULT_HOLIDAY_REGION } from "../lib/holidays.js";
import { applyYearRollforward, planYearRollforward, yearRollforwardParts } from "../lib/year-copy.js";
import { DEFAULT_CURRENCY, DEFAULT_LOCALE } from "../lib/format.js";
import { clearBiometric, getBiometricCredId, isBiometricAvailable, registerBiometric } from "../lib/biometric.js";
import { HouseholdContext, accountOpenings, useLS, useIsCoarsePointer } from "../lib/app-data.js";
import { ConfirmDialog } from "./primitives.js";
import { toast } from "../lib/toast.js";
import type { Account, Entry, Goal, Member, OverridesByYear, YearConfig } from "../types.js";
  // Delivery hour choices for background push. Labelled in 12-hour form
  // because that's how the alert time reads on the phone that receives it.
  export const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
    value: h,
    label: `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`
  }));

  // One line of plain English about whether alerts can reach a closed app.
  // The distinction matters: "notifications are on" means something quite
  // different when they can only fire in a foreground tab.
  export function pushStatusLine(pushState) {
    const detail = (pushState && pushState.detail) || "";
    switch (pushState && pushState.status) {
      case "subscribed":
        return "This device is registered for background delivery — alerts arrive even when the app and browser are closed.";
      case "working":
        return "Registering this device…";
      case "unavailable":
        if (detail === "no-vapid-key") return "Background alerts aren't turned on for this copy of CashFlow, so alerts only appear while the app is open. Whoever set it up can turn them on (Help explains how).";
        if (detail === "bad-vapid-key") return "The configured VAPID public key isn't valid — it must be the 87-character key printed by scripts/gen-vapid-keys.js. Alerts will only appear while the app is open until it's fixed.";
        if (detail === "unsupported" || detail === "no-service-worker") return "This browser can't do background delivery, so alerts only appear while the app is open.";
        if (detail === "no-supabase") return "Background delivery needs the cloud sync connection, so alerts only appear while the app is open.";
        return "Couldn't register this device for background delivery — alerts will only appear while the app is open.";
      default:
        return "Alerts appear while the app is open.";
    }
  }

  export interface SettingsViewProps {
    /** Every year's flow, projected `days` ahead past the last budget year (useFlows forecastAhead), for the calendar file. */
    calendarFlows?: ((days: number) => Record<string, any[]>) | null;
    /** The live calendar link (src/app/use-calendar-feed.ts). */
    calendarFeed?: { feed: { token: string; includeIncome: boolean } | null; loaded: boolean; available: boolean;
      turnOn: (includeIncome: boolean, rotate?: boolean) => Promise<any>; turnOff: () => Promise<void> } | null;
    /** Open an entry in the Entries editor. */
    onOpenEntry?: ((desc: string, id: string | number) => void) | null;
    /** Put back the version an activity line saved; null for a viewer. */
    restoreEntryVersion?: ((line: any) => any) | null;
    youSub?: any;
    setYouSub?: (...args: any[]) => any;
    categories: string[];
    setCategories: (...args: any[]) => any;
    categoryColors?: Record<string, any>;
    setCategoryColors?: (...args: any[]) => any;
    setCategoryTaxTags?: (...args: any[]) => any;
    setTaxRooms?: (...args: any[]) => any;
    alertThreshold: any;
    setAlertThreshold: (...args: any[]) => any;
    darkMode: any;
    setDarkMode: (...args: any[]) => any;
    notifyEnabled?: boolean;
    setNotifyEnabled?: (...args: any[]) => any;
    enableNotifications?: (...args: any[]) => any;
    disableNotifications?: (...args: any[]) => any;
    notifPerm?: string;
    notifyHour?: number;
    setNotifyHour?: (...args: any[]) => any;
    pushState?: any;
    yearConfigs: YearConfig[];
    setYearConfigs: (...args: any[]) => any;
    activeYear: number;
    setActiveYear: (...args: any[]) => any;
    overridesByYr: OverridesByYear;
    setOverridesByYr: (...args: any[]) => any;
    entries: Entry[];
    setEntries: (...args: any[]) => any;
    completed?: Record<string, any>;
    setCompleted?: (...args: any[]) => any;
    goals?: Goal[];
    setGoals?: (...args: any[]) => any;
    debtData?: Record<string, any>;
    setDebtData?: (...args: any[]) => any;
    deletedCopyIds?: Record<string, any>;
    setDeletedCopyIds?: (...args: any[]) => any;
    installPrompt?: any;
    triggerInstall?: (...args: any[]) => any;
    lockTimeout?: number;
    setLockTimeout?: (...args: any[]) => any;
    templates?: any[];
    setTemplates: (...args: any[]) => any;
    activeFlow?: any[];
    activity?: any[];
    accounts?: Account[];
    setAccounts?: (...args: any[]) => any;
    pushUndo?: (...args: any[]) => any;
    budgetTargets?: Record<string, any>;
    setBudgetTargets?: (...args: any[]) => any;
    sessionUser?: any;
    logout?: (...args: any[]) => any;
    aiApiKey?: string;
    setAiApiKey: (...args: any[]) => any;
    sbConfigured?: boolean;
    houseStatus?: string;
    houseMsg?: string;
    houseUnsaved?: boolean;
    houseSave?: (...args: any[]) => any;
    houseLoad?: (...args: any[]) => any;
    household?: any;
    members?: Member[];
    createInvite?: (...args: any[]) => any;
    setMemberRole?: (...args: any[]) => any;
    setMemberDisabled?: (...args: any[]) => any;
    updateMemberName?: (...args: any[]) => any;
    leaveHousehold?: (...args: any[]) => any;
    removeMember?: (...args: any[]) => any;
    deleteMyAccount?: (...args: any[]) => any;
    holidays?: Record<string, any>;
    setHolidays?: (...args: any[]) => any;
    isOffline?: boolean;
    houseValues?: Record<string, any>;
    houseSetters?: Record<string, any>;
    currency?: string;
    setCurrency?: (...args: any[]) => any;
    locale?: string;
    setLocale?: (...args: any[]) => any;
    holidayRegionCode?: string;
    setHolidayRegionCode?: (...args: any[]) => any;
  }
  export function useSettingsModel({ youSub = null, setYouSub = () => {
  }, categories, setCategories, categoryColors = {}, setCategoryTaxTags = (_f: any) => {}, setTaxRooms = (_f: any) => {}, setCategoryColors = () => {
  }, alertThreshold, setAlertThreshold, darkMode, setDarkMode, notifyEnabled = false, setNotifyEnabled = () => {
  }, enableNotifications = async () => {
  }, disableNotifications = async () => {
  }, notifPerm = "unsupported", notifyHour = 8, setNotifyHour = () => {
  }, pushState = { status: "idle", detail: "" }, yearConfigs, setYearConfigs, activeYear, setActiveYear, overridesByYr, setOverridesByYr, entries, setEntries, completed = {}, setCompleted = () => {
  }, goals = [], setGoals = () => {
  }, debtData = {}, setDebtData = () => {
  }, deletedCopyIds = {}, setDeletedCopyIds = () => {
  }, installPrompt = null, triggerInstall = () => {
  }, lockTimeout = 15, setLockTimeout = () => {
  }, templates = [], setTemplates, activeFlow = [], activity = [], accounts = [], setAccounts = () => {
  }, pushUndo = () => {
  }, budgetTargets = {}, setBudgetTargets = () => {
  }, sessionUser = null, logout = () => {
  }, aiApiKey = "", setAiApiKey, sbConfigured = true, houseStatus = "idle", houseMsg = "", houseUnsaved = false, houseSave = () => {
  }, houseLoad = () => {
  }, household = null, members = [], createInvite = () => {
  }, setMemberRole = () => {
  }, setMemberDisabled = () => {
  }, updateMemberName = async () => {
  }, leaveHousehold = async () => {
  }, removeMember = async () => {
  }, deleteMyAccount = async () => {
  }, holidays = {}, setHolidays = () => {
  }, isOffline = false, houseValues = {}, houseSetters = {}, currency = DEFAULT_CURRENCY, setCurrency = () => {
  }, locale = DEFAULT_LOCALE, setLocale = () => {
  }, holidayRegionCode = DEFAULT_HOLIDAY_REGION, setHolidayRegionCode = () => {
  }, calendarFlows = null, calendarFeed = null, onOpenEntry = null, restoreEntryVersion = null }: SettingsViewProps) {
    // Per device, like the rest of this page's switches: it is a preference
    // about the file this device downloads.
    const [calIncludeIncome, setCalIncludeIncome] = useLS("cf_ics_income", false);
    const [feedBusy, setFeedBusy] = useState(false);
    const [feedErr, setFeedErr] = useState("");
    const [confirmFeedRotate, setConfirmFeedRotate] = useState(false);
    const feedAction = async (fn, done = "") => {
      setFeedBusy(true);
      setFeedErr("");
      try {
        await fn();
        if (done) toast(done, "success");
      } catch (e: any) {
        setFeedErr((e && e.message) || "That didn't work. Try again.");
      } finally {
        setFeedBusy(false);
      }
    };
    setAiApiKey = setAiApiKey || (() => {
    });
    const [newCat, setNewCat] = useState("");
    const [newCatColor, setNewCatColor] = useState(null);
    const [editIdx, setEditIdx] = useState(null);
    const [editVal, setEditVal] = useState("");
    const [editColor, setEditColor] = useState(null);
    const [dragIdx, setDragIdx] = useState(null);
    const [dragOverIdx, setDragOverIdx] = useState(null);
    const [yearMsg, setYearMsg] = useState("");
    const [pendingRestore, setPendingRestore] = useState<{ parsed: any; fileName: string; fromServer?: boolean } | null>(null);
    const [confirmWipe, setConfirmWipe] = useState(false);
    const [removingAccount, setRemovingAccount] = useState(null);
    // What each account's name was when its field took focus, so a rename is
    // logged once on blur rather than once per keystroke.
    const renamedFrom = useRef({});
    const { logActivity, canWrite, myRole } = useContext(HouseholdContext);
    // What each account opens the first budget year with. Derived, never
    // stored for the first account: it takes the remainder, so the shares can
    // never drift from the one opening balance the user actually sets.
    const openingShares = useMemo(() => {
      const first = [...yearConfigs].sort((a, b) => a.year - b.year)[0];
      return accountOpenings(accounts, first ? first.openingBalance : 0);
    }, [accounts, yearConfigs]);
    const [confirmTgtReset, setConfirmTgtReset] = useState(false);
    const [showAiKey, setShowAiKey] = useState(false);
    const [inviteCode, setInviteCode] = useState("");
    // Which way out is being confirmed: { kind: "owner" | "remove" | "leave" | "delete", member }.
    const [lifecycle, setLifecycle] = useState<{ kind: string; member?: any } | null>(null);
    const [lifecycleMsg, setLifecycleMsg] = useState("");
    const runLifecycle = async () => {
      const { kind, member } = lifecycle || {};
      setLifecycle(null);
      setLifecycleMsg("");
      try {
        if (kind === "owner") await setMemberRole(member.user_id, "owner");
        else if (kind === "remove") await removeMember(member.user_id);
        else if (kind === "leave") await leaveHousehold();
        else if (kind === "delete") await deleteMyAccount();
      } catch (e: any) {
        setLifecycleMsg(e.message || "That didn't work.");
      }
    };
    const lifecycleDialog = () => {
      if (!lifecycle) return null;
      const name = lifecycle.member ? lifecycle.member.full_name || "this member" : "";
      const others = members.filter((m) => m.user_id !== (sessionUser && sessionUser.id)).length;
      const copy = {
        owner: [`Make ${name} an owner?`, `${name} will be able to do everything you can, including removing members and making other owners. You can't undo this from here.`, "Make owner", "primary"],
        remove: [`Remove ${name}?`, `${name} loses access to this household straight away. What they added stays; their own settings for it are deleted. They can rejoin only with a new invite code.`, "Remove", "danger"],
        leave: others
          ? ["Leave this household?", "You lose access to its budget on every device. What you added stays for the others. To come back you need a new invite code.", "Leave", "danger"]
          : ["Leave and delete this household?", "You're its only member, so leaving deletes the household and everything in it — entries, receipts, goals, history. Export a backup first if you might want it.", "Leave and delete", "danger"],
        delete: ["Delete your account?", others
          ? "You leave this household (what you added stays for the others) and your sign-in is deleted. This can't be undone."
          : "You're this household's only member, so the household and everything in it is deleted along with your sign-in. Export a backup first if you might want it. This can't be undone.", "Delete my account", "danger"]
      }[lifecycle.kind];
      return <ConfirmDialog
        title={copy[0]}
        message={copy[1]}
        confirmLabel={copy[2]}
        confirmVariant={copy[3]}
        onConfirm={runLifecycle}
        onCancel={() => setLifecycle(null)}
      />;
    };
    const [inviteBusy, setInviteBusy] = useState(false);
    const [memberMsg, setMemberMsg] = useState("");
    const [editMemberId, setEditMemberId] = useState(null);
    const [editMemberVal, setEditMemberVal] = useState("");
    const [memberBusy, setMemberBusy] = useState(false);
    const saveMemberName = async (userId) => {
      const name = editMemberVal.trim();
      if (!name) {
        setMemberMsg("Name can't be empty.");
        return;
      }
      setMemberBusy(true);
      setMemberMsg("");
      try {
        await updateMemberName(userId, name);
        setEditMemberId(null);
      } catch (e: any) {
        setMemberMsg(e.message || "Couldn't rename this member.");
      }
      setMemberBusy(false);
    };
    const [tgtResetMsg, setTgtResetMsg] = useState("");
    const [confirmDelYear, setConfirmDelYear] = useState(null);
    const [confirmCopyYear, setConfirmCopyYear] = useState(null);
    const [historyOpen, setHistoryOpen] = useState({});
    const notifSupported = typeof Notification !== "undefined";
    const [bioSupported, setBioSupported] = useState(false);
    // Biometric unlock is a phone/tablet feature: offer setup only on coarse-pointer
    // devices. If it's already enabled (e.g. legacy desktop setup), keep the block
    // visible so it can still be turned off.
    const isCoarse = useIsCoarsePointer();
    const [bioEnabled, setBioEnabled] = useState(() => !!(sessionUser && getBiometricCredId(sessionUser.id)));
    const [bioBusy, setBioBusy] = useState(false);
    const [bioMsg, setBioMsg] = useState("");
    useEffect(() => {
      let live = true;
      isBiometricAvailable().then((v) => {
        if (live) setBioSupported(v);
      });
      return () => {
        live = false;
      };
    }, []);
    const [lockOnLaunch, setLockOnLaunch] = useState(() => {
      try {
        return localStorage.getItem("cf_lock_on_launch") === "1";
      } catch (e) {
        return false;
      }
    });
    const toggleLockOnLaunch = (v) => {
      setLockOnLaunch(v);
      try {
        if (v) localStorage.setItem("cf_lock_on_launch", "1");
        else localStorage.removeItem("cf_lock_on_launch");
      } catch (e) {
        // Storage can throw outright in private/partitioned modes. Nothing
        // here is essential to the current interaction, so a failure is
        // genuinely ignorable — real save failures surface via
        // notifyStorageWriteFailure.
      }
    };
    const toggleBiometric = async () => {
      if (!sessionUser || bioBusy) return;
      setBioMsg("");
      if (bioEnabled) {
        clearBiometric(sessionUser.id);
        setBioEnabled(false);
        toggleLockOnLaunch(false);
        return;
      }
      setBioBusy(true);
      try {
        await registerBiometric(sessionUser.id, sessionUser.email, sessionUser.fullName);
        setBioEnabled(true);
      } catch (e: any) {
        setBioMsg(e.name === "NotAllowedError" ? "Cancelled — nothing was changed." : e.message || "Couldn't set up fingerprint / face unlock on this device.");
      } finally {
        setBioBusy(false);
      }
    };
    const sortedYears = [...yearConfigs].sort((a, b) => a.year - b.year);
    const nextYear = (yearConfigs.length ? Math.max(...yearConfigs.map((yc) => yc.year)) : (new Date()).getFullYear()) + 1;
    const addYear = () => {
      const y = nextYear;
      if (yearConfigs.find((yc) => yc.year === y)) {
        setYearMsg(`Year ${y} already exists.`);
        return;
      }
      // Adding a year never touches existing years' data. Ongoing recurring
      // entries flow into the new year automatically via expandEntries; the
      // new year is seeded with a copy of the previous year's budget targets
      // and clones of its one-time entries (shifted to the same month/day).
      // (Entries used to have their end dates cleared here, which retroactively
      // resurrected ended entries in earlier years — that was a data bug.)
      const prevYear = y - 1;
      // Same routine the Copy button and the Budget grid's "+ Add" pill run —
      // see src/lib/year-copy.js. deletedCopyIds included: the tombstones are
      // keyed by source entry, not by year, so a copy the user deleted before
      // removing and re-adding this year must not come back with it.
      const plan = planYearRollforward({ entries, overridesByYr, budgetTargets, fromYear: prevYear, toYear: y, deletedCopyIds });
      applyYearRollforward(plan, y, { setEntries, setOverridesByYr, setBudgetTargets });
      setYearConfigs((prev) => [...prev, { year: y, openingBalance: 0 }].sort((a, b) => a.year - b.year));
      setActiveYear(y);
      const parts = yearRollforwardParts(plan.counts, prevYear);
      logActivity("year", `Added budget year ${y}` + (parts.length ? ` \u2014 ${parts.join(", ")}` : ""));
      setYearMsg(`Year ${y} added — ${prevYear} is untouched.${parts.length ? ` ${parts.join(", ")}.` : ""} Recurring entries without an end date carry forward automatically.`);
    };
    const delYear = (yr) => {
      if (yearConfigs.length <= 1) {
        setYearMsg("Cannot delete the only year.");
        return;
      }
      const prevConfigs = yearConfigs, prevOverrides = overridesByYr, prevActive = activeYear;
      setYearConfigs((prev) => prev.filter((yc) => yc.year !== yr));
      setOverridesByYr((prev) => {
        const n = { ...prev };
        delete n[yr];
        return n;
      });
      if (activeYear === yr) setActiveYear((sortedYears.find((yc) => yc.year !== yr)?.year) || sortedYears[0].year);
      logActivity("year", `Removed budget year ${yr}, and the per-date edits made in it`);
      setYearMsg(`Year ${yr} removed.`);
      // The year's per-occurrence edits go with it, and they are not
      // recoverable from anywhere else — which is exactly why this one needs
      // an undo more than the entry delete that already had one.
      pushUndo(`Budget year ${yr} removed`, () => {
        setYearConfigs(prevConfigs);
        setOverridesByYr(prevOverrides);
        setActiveYear(prevActive);
        setYearMsg("");
      });
    };
    const updateOpenBal = (yr, val) => setYearConfigs((prev) => prev.map((yc) => yc.year === yr ? { ...yc, openingBalance: val } : yc));
    const [catMsg, setCatMsg] = useState("");
    const addCat = () => {
      const v = newCat.trim();
      if (!v) {
        setCatMsg("Enter a category name.");
        return;
      }
      if (categories.some((c) => c.toLowerCase() === v.toLowerCase())) {
        setCatMsg(`"${v}" already exists.`);
        return;
      }
      setCategories((p) => [...p, v]);
      if (newCatColor) setCategoryColors((p) => ({ ...p, [v]: newCatColor }));
      setNewCat("");
      setNewCatColor(null);
      setCatMsg("");
    };
    const delCat = (i) => {
      const name = categories[i];
      // Remove is reached from inside the row's editor, so close it: leaving
      // editIdx on i leaves the editor open over whichever category slid up
      // into that position, which reads as having renamed the wrong one.
      setEditIdx(null);
      setEditColor(null);
      // Snapshot both lists before touching either: a category's colour is
      // stored separately from its name, so restoring only the name brings it
      // back grey.
      const prevCats = categories, prevColors = categoryColors;
      setCategories((p) => p.filter((_, j) => j !== i));
      setCategoryColors((p) => {
        if (!p[name]) return p;
        const n = { ...p };
        delete n[name];
        return n;
      });
      let prevTags = null;
      setCategoryTaxTags((p) => {
        prevTags = p;
        if (!p || !p[name]) return p;
        const n = { ...p };
        delete n[name];
        return n;
      });
      pushUndo(`Category "${name}" removed`, () => {
        setCategories(prevCats);
        setCategoryColors(prevColors);
        if (prevTags) setCategoryTaxTags(prevTags);
      });
    };
    // A category's name is not a label sitting beside the data, it is the key
    // the data is filed under: an entry, a template and a budget target all
    // name their category as a string, and so does the per-category rollover
    // flag. Renaming only the list left every one of them pointing at a name
    // that no longer existed — the entries kept the old category, Budget vs
    // Actual grew a row for a category the list did not have, the target you
    // had set was stranded under the old name while the new one started from
    // nothing, and opening one of those entries offered a dropdown its own
    // category was missing from. The rename has to reach all of it, and
    // because it now touches the entries it is worth being able to take back,
    // like removing one is.
    const saveEdit = () => {
      const v = editVal.trim();
      if (!v || editIdx === null) return;
      const oldName = categories[editIdx];
      const renamed = oldName !== v;
      // Adding a category refuses a name already in the list; renaming to one
      // did not, which left two rows with the same name — and, now that a
      // rename carries the entries and targets with it, would have written
      // this category's target over the other one's on the way past. Same
      // guard, same wording.
      if (renamed && categories.some((c, i) => i !== editIdx && c.toLowerCase() === v.toLowerCase())) {
        setCatMsg(`"${v}" already exists.`);
        return;
      }
      const prevCats = categories, prevColors = categoryColors;
      const prevEntries = entries, prevTemplates = templates, prevTargets = budgetTargets;
      setCategories((p) => p.map((c, i) => i === editIdx ? v : c));
      setCategoryColors((p) => {
        const n = { ...p };
        const color = editColor !== null ? editColor : n[oldName];
        if (renamed) delete n[oldName];
        if (color) n[v] = color;
        else delete n[v];
        return n;
      });
      if (renamed) {
        setEntries((p) => p.map((e) => e.category === oldName ? { ...e, category: v } : e));
        setTemplates((p) => (Array.isArray(p) ? p : []).map((t) => t.category === oldName ? { ...t, category: v } : t));
        // Targets are keyed "YYYY:M" -> { category: cents }, plus the reserved
        // _rollover map of category -> true. Both are keyed by the name.
        setBudgetTargets((p) => {
          const next = {};
          let touched = false;
          for (const k of Object.keys(p || {})) {
            const m = p[k];
            if (!m || typeof m !== "object" || !(oldName in m)) { next[k] = m; continue; }
            const copy = { ...m };
            copy[v] = copy[oldName];
            delete copy[oldName];
            next[k] = copy;
            touched = true;
          }
          return touched ? next : p;
        });
        // The tax tag and any contribution room linked to the category follow
        // it, as the colour does.
        let prevTags = null, prevRooms = null;
        setCategoryTaxTags((p) => {
          prevTags = p;
          if (!p || !(oldName in p)) return p;
          const n = { ...p, [v]: p[oldName] };
          delete n[oldName];
          return n;
        });
        setTaxRooms((p) => {
          prevRooms = p;
          return Array.isArray(p) && p.some((r) => r.category === oldName)
            ? p.map((r) => r.category === oldName ? { ...r, category: v } : r) : p;
        });
        logActivity("category", `Renamed the category ${oldName} to ${v}`);
        pushUndo(`Category "${oldName}" renamed`, () => {
          setCategories(prevCats);
          setCategoryColors(prevColors);
          setEntries(prevEntries);
          setTemplates(prevTemplates);
          setBudgetTargets(prevTargets);
          if (prevTags) setCategoryTaxTags(prevTags);
          if (prevRooms) setTaxRooms(prevRooms);
        });
      }
      setEditIdx(null);
      setEditVal("");
      setEditColor(null);
    };
    const onDragStart = (i) => {
      setDragIdx(i);
    };
    const onDragOver = (e, i) => {
      e.preventDefault();
      setDragOverIdx(i);
    };
    const onDrop = (i) => {
      if (dragIdx === null || dragIdx === i) return;
      const arr = [...categories];
      const [item] = arr.splice(dragIdx, 1);
      arr.splice(i, 0, item);
      setCategories(arr);
      setDragIdx(null);
      setDragOverIdx(null);
    };
    // Keyboard/touch alternative to drag-reordering.
    const moveCat = (i, dir) => {
      const j = i + dir;
      if (j < 0 || j >= categories.length) return;
      const arr = [...categories];
      [arr[i], arr[j]] = [arr[j], arr[i]];
      setCategories(arr);
    };
    // ── Settings is a directory, not a scroll ────────────────────────────
    //
    // It was 7.5 phone screens: fourteen cards down one page, with three more
    // pages behind pills at the top, a sticky section bar and a fourteen-pill
    // index strip both trying to make that scrollable. Two of those cards were
    // 56% of the page on their own — Manage Categories at 94 controls and
    // Statutory Holidays at 31 — because they are management screens that had
    // been filed as sections.
    //
    // Each setting is its own page now, and the root is a directory of rows
    // that each show what the setting is currently *set to*. That is the part
    // the scroll never gave you: you had to reach a card to find out what it
    // said. Every page is routed (#/you/categories), so Back works, a link to
    // one is a link, and the section bar and index strip are both gone — a
    // directory needs no index.
    return {
      youSub,
      setYouSub,
      categories,
      setCategories,
      categoryColors,
      setCategoryTaxTags,
      setTaxRooms,
      setCategoryColors,
      alertThreshold,
      setAlertThreshold,
      darkMode,
      setDarkMode,
      notifyEnabled,
      setNotifyEnabled,
      enableNotifications,
      disableNotifications,
      notifPerm,
      notifyHour,
      setNotifyHour,
      pushState,
      yearConfigs,
      setYearConfigs,
      activeYear,
      setActiveYear,
      overridesByYr,
      setOverridesByYr,
      entries,
      setEntries,
      completed,
      setCompleted,
      goals,
      setGoals,
      debtData,
      setDebtData,
      deletedCopyIds,
      setDeletedCopyIds,
      installPrompt,
      triggerInstall,
      lockTimeout,
      setLockTimeout,
      templates,
      setTemplates,
      activeFlow,
      activity,
      accounts,
      setAccounts,
      pushUndo,
      budgetTargets,
      setBudgetTargets,
      sessionUser,
      logout,
      aiApiKey,
      setAiApiKey,
      sbConfigured,
      houseStatus,
      houseMsg,
      houseUnsaved,
      houseSave,
      houseLoad,
      household,
      members,
      createInvite,
      setMemberRole,
      setMemberDisabled,
      updateMemberName,
      leaveHousehold,
      removeMember,
      deleteMyAccount,
      holidays,
      setHolidays,
      isOffline,
      houseValues,
      houseSetters,
      currency,
      setCurrency,
      locale,
      setLocale,
      holidayRegionCode,
      setHolidayRegionCode,
      calendarFlows,
      calendarFeed,
      onOpenEntry,
      restoreEntryVersion,
      calIncludeIncome,
      setCalIncludeIncome,
      feedBusy,
      setFeedBusy,
      feedErr,
      setFeedErr,
      confirmFeedRotate,
      setConfirmFeedRotate,
      feedAction,
      newCat,
      setNewCat,
      newCatColor,
      setNewCatColor,
      editIdx,
      setEditIdx,
      editVal,
      setEditVal,
      editColor,
      setEditColor,
      dragIdx,
      setDragIdx,
      dragOverIdx,
      setDragOverIdx,
      yearMsg,
      setYearMsg,
      pendingRestore,
      setPendingRestore,
      confirmWipe,
      setConfirmWipe,
      removingAccount,
      setRemovingAccount,
      renamedFrom,
      logActivity,
      canWrite,
      myRole,
      openingShares,
      confirmTgtReset,
      setConfirmTgtReset,
      showAiKey,
      setShowAiKey,
      inviteCode,
      setInviteCode,
      lifecycle,
      setLifecycle,
      lifecycleMsg,
      setLifecycleMsg,
      runLifecycle,
      lifecycleDialog,
      inviteBusy,
      setInviteBusy,
      memberMsg,
      setMemberMsg,
      editMemberId,
      setEditMemberId,
      editMemberVal,
      setEditMemberVal,
      memberBusy,
      setMemberBusy,
      saveMemberName,
      tgtResetMsg,
      setTgtResetMsg,
      confirmDelYear,
      setConfirmDelYear,
      confirmCopyYear,
      setConfirmCopyYear,
      historyOpen,
      setHistoryOpen,
      notifSupported,
      bioSupported,
      setBioSupported,
      isCoarse,
      bioEnabled,
      setBioEnabled,
      bioBusy,
      setBioBusy,
      bioMsg,
      setBioMsg,
      lockOnLaunch,
      setLockOnLaunch,
      toggleLockOnLaunch,
      toggleBiometric,
      sortedYears,
      nextYear,
      addYear,
      delYear,
      updateOpenBal,
      catMsg,
      setCatMsg,
      addCat,
      delCat,
      saveEdit,
      onDragStart,
      onDragOver,
      onDrop,
      moveCat
    };
  }
  export type SettingsModel = ReturnType<typeof useSettingsModel>;
