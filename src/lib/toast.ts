// Shows a transient confirmation or error. A plain event, so any module —
// lib code with no React in it included — can raise one; FeedbackToast in
// components/auth-misc.tsx listens and renders the queue.
export type ToastKind = "success" | "error" | "info";

export function toast(message: string, kind: ToastKind | string = "success"): void {
  try {
    window.dispatchEvent(new CustomEvent("cf:toast", { detail: { message, kind } }));
  } catch (err) {
    // Toasts are advisory. If the event can't be dispatched the user
    // simply doesn't see a confirmation.
  }
}
