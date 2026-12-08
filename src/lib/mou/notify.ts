import { Resend } from "resend"
import { sendTemplate } from "@/lib/whatsapp"
import type { AcademicEventApplication } from "./types"
import type { MouDigestSections } from "../mou-weekly-digest"

function getResend() {
  const key = process.env.RESEND_API_KEY?.trim()
  if (!key) throw new Error("RESEND_API_KEY not configured")
  return new Resend(key)
}

// The Resend SDK does not throw on an API-level rejection (bad address,
// suppressed recipient, invalid domain, etc.) — `.send()` resolves with
// `{data, error}` either way. Every caller in this file wraps its send in
// a try/catch that expects a thrown exception (see e.g.
// src/app/api/mou/applications/route.ts's per-recipient isolation), so an
// unchecked `.error` here would silently look like a successful send.
type ResendEmailPayload = Parameters<Resend["emails"]["send"]>[0]
async function sendEmail(payload: ResendEmailPayload): Promise<void> {
  const { error } = await getResend().emails.send(payload)
  if (error) throw new Error(`Resend send failed: ${error.message}`)
}

const FROM = "AMASI <noreply@amasi.org>"

// rejection_reason (passed in explicitly by the decide route, see
// sendOutcomeEmail below), organizer_name, and primary_institution are all
// free text supplied by an anonymous, unauthenticated applicant (POST
// /api/mou/applications) or a decide-capable magic-link holder (the Hon.
// Secretary), and are interpolated straight into outbound HTML emails.
// Escape them so none of them can break out of the surrounding markup
// (e.g. inject a <script> or rewrite a visible link).
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

// Same fallback pattern used throughout this codebase (e.g.
// src/app/api/mou/applications/route.ts, src/app/api/tickets/route.ts) for
// building absolute links inside outbound emails.
function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || "https://membership.amasi.org"
}

function statusLinkUrl(application: AcademicEventApplication): string {
  return `${appUrl()}/mou/status/${application.id}`
}

function reportLinkUrl(application: AcademicEventApplication): string {
  return `${appUrl()}/mou/report/${application.id}`
}

// `editToken` is optional here: decide/route.ts (which sends the
// changes_requested outcome email) never has the raw token — only its
// hash was ever persisted, back at creation time. Landing on this URL
// without a token still works: src/app/mou/edit/[id]/page.tsx falls back
// to an OTP-verify prompt (see src/lib/mou/applicant-auth.ts's second
// credential path), so a bare link is a real fallback, not a dead end.
function editLinkUrl(application: AcademicEventApplication, editToken?: string): string {
  const base = `${appUrl()}/mou/edit/${application.id}`
  return editToken ? `${base}?token=${editToken}` : base
}

// FYI recipients (President, zone chairs) are notified purely by role slug
// (see academic_event_role_assignments.role / the zone_chair_<zone> lookup
// in src/app/api/mou/applications/route.ts) — without this, the email body
// never told the recipient *why* they were CC'd, e.g. a South Zone chair had
// no way to tell from the email itself that they were the South Zone chair,
// only that they'd received a random FYI. Falls back to a readable version
// of the raw slug for any role not in this map, rather than silently
// omitting the sentence for a role this map hasn't been updated for.
const ROLE_LABELS: Record<string, string> = {
  president: "AMASI President",
  zone_chair_north: "North Zone Chair",
  zone_chair_south: "South Zone Chair",
  zone_chair_east: "East Zone Chair",
  zone_chair_west: "West Zone Chair",
  zone_chair_central: "Central Zone Chair",
  director_fmas: "National Director, FMAS Academics",
  director_nextgen: "National Director, NextGen",
  director_slcp: "National Director, SLCP",
  director_slhp: "National Director, SLHP (Hernia Consortium)",
  director_robotic: "National Director, Robotic Programme (Robotic Consortium)",
  director_nextgen_associate_1: "Associate Director, NextGen",
  director_nextgen_associate_2: "Associate Director, NextGen",
  director_slcp_assistant: "Assistant Director, SLCP",
}

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role.replace(/_/g, " ")
}

// Shared branded wrapper for every MOU email — was previously bare <p> tags
// with no header, footer, or visual hierarchy at all. Inline styles only
// (no <style> block, no flexbox/grid) for compatibility with clients that
// strip <head> or ignore modern CSS, e.g. Outlook desktop. Teal (#0f766e)
// matches --primary in src/app/globals.css; the amber used for FMAS/MMAS
// credential emails (src/lib/fmas-cert-email.ts) is that feature's own
// sub-brand and intentionally not reused here.
function emailShell(opts: {
  heading: string
  bodyHtml: string
  cta?: { label: string; url: string }
  footerNote?: string
}): string {
  const ctaHtml = opts.cta
    ? `<p style="margin:28px 0 8px;">
        <a href="${opts.cta.url}" style="background:#0f766e;color:#ffffff;padding:12px 28px;border-radius:8px;text-decoration:none;font-size:14px;font-weight:600;display:inline-block;">
          ${opts.cta.label}
        </a>
      </p>
      <p style="margin:0 0 24px;color:#94a3b8;font-size:12px;word-break:break-all;">
        Or paste this link: <a href="${opts.cta.url}" style="color:#0f766e;">${opts.cta.url}</a>
      </p>`
    : ""
  const footerNoteHtml = opts.footerNote
    ? `<p style="margin:0 0 16px;color:#64748b;font-size:13px;">${opts.footerNote}</p>`
    : ""
  return `
<div style="background:#f8fafc;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;">
    <div style="margin:0 0 24px;">
      <span style="font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#94a3b8;">
        Association of Minimal Access Surgeons of India
      </span>
    </div>
    <h2 style="margin:0 0 16px;color:#0f172a;font-size:20px;font-weight:700;">${opts.heading}</h2>
    <div style="color:#334155;font-size:14px;line-height:1.6;">${opts.bodyHtml}</div>
    ${ctaHtml}
    ${footerNoteHtml}
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 16px;" />
    <p style="margin:0;color:#94a3b8;font-size:11px;text-align:center;">
      AMASI &middot; <a href="mailto:amasi.india@gmail.com" style="color:#94a3b8;">amasi.india@gmail.com</a> &middot; www.amasi.org
    </p>
  </div>
</div>`
}

export async function sendApplicantConfirmation(
  application: AcademicEventApplication,
  editToken: string,
  confirmationNote?: string
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  const noteHtml = confirmationNote
    ? `<div style="margin:16px 0;padding:12px 16px;background:#f0fdfa;border-left:3px solid #0f766e;border-radius:4px;color:#0f172a;font-size:13px;">${escapeHtml(confirmationNote)}</div>`
    : ""
  await sendEmail({
    from: FROM,
    to: application.email,
    subject: "AMASI application received",
    html: emailShell({
      heading: "Application received",
      bodyHtml: `<p style="margin:0 0 12px;">Dear ${organizerName},</p>
        <p style="margin:0 0 12px;">Your application (ID ${application.id}) has been received and is under review by the AMASI Hon. Secretary. You'll be notified by email once a decision is made.</p>
        ${noteHtml}
        <p style="margin:0;color:#64748b;font-size:13px;">This link is unique to your application — you can use it any time to view or edit your submission while it's under review. Please don't forward it.</p>`,
      cta: { label: "View / edit your application", url: editLinkUrl(application, editToken) },
    }),
  })
}

export async function sendSecretaryApprovalRequest(
  application: AcademicEventApplication,
  typeLabel: string,
  secretaryEmail: string,
  magicLinkUrl: string
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  const primaryInstitution = escapeHtml(application.primary_institution)
  await sendEmail({
    from: FROM,
    to: secretaryEmail,
    subject: `Application for review: ${typeLabel} — ${application.organizer_name}`,
    html: emailShell({
      heading: "Application awaiting your decision",
      bodyHtml: `<p style="margin:0;">A new <strong>${escapeHtml(typeLabel)}</strong> application from <strong>${organizerName}</strong> (${primaryInstitution}) needs your decision.</p>`,
      cta: { label: "Review and decide", url: magicLinkUrl },
      footerNote: "This link is unique to you — please don't forward it.",
    }),
  })
}

export async function sendFyiNotification(
  application: AcademicEventApplication,
  typeLabel: string,
  recipientEmail: string,
  recipientRole: string,
  viewLinkUrl: string
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  await sendEmail({
    from: FROM,
    to: recipientEmail,
    subject: `FYI: ${typeLabel} application from ${application.organizer_name}`,
    html: emailShell({
      heading: "For your information",
      bodyHtml: `<p style="margin:0 0 12px;">A new <strong>${escapeHtml(typeLabel)}</strong> application from <strong>${organizerName}</strong> has been submitted and is awaiting the Hon. Secretary's decision. This is for your information only — no action is needed from you.</p>
        <p style="margin:0;color:#64748b;font-size:13px;">You're receiving this as the ${escapeHtml(roleLabel(recipientRole))}.</p>`,
      cta: { label: "View application and leave a remark", url: viewLinkUrl },
    }),
  })
}

// FYI-only, sent to the National Director when their type's event is
// actually created (approval, retry-event, or routing turned on) — separate
// from sendFyiNotification above, which fires once at submission. The
// director is deliberately NOT made a coordinator/team member here (that
// used to happen via inviteEventCoordinator and was reverted 2026-09-29 on
// explicit instruction: directors get information, only the applicant gets
// added as a team member). No CTA — the director has no event-management
// access to link them to.
export async function sendDirectorEventCreatedNotice(
  email: string,
  name: string | null,
  eventName: string,
  typeLabel: string,
  organizerName: string
): Promise<void> {
  const safeName = name ? escapeHtml(name) : "there"
  const safeEventName = escapeHtml(eventName)
  const safeOrganizerName = escapeHtml(organizerName)
  await sendEmail({
    from: FROM,
    to: email,
    subject: `FYI: ${eventName} has been created`,
    html: emailShell({
      heading: "For your information",
      bodyHtml: `<p style="margin:0 0 12px;">Dear ${safeName},</p><p style="margin:0;">A <strong>${escapeHtml(typeLabel)}</strong> application from <strong>${safeOrganizerName}</strong> has been approved and <strong>${safeEventName}</strong> is now live. This is for your information only — the applicant has been added as the event's coordinator and no action is needed from you.</p>`,
    }),
  })
}

// Sent by inviteEventCoordinator (src/lib/mou/event-routing.ts) right after
// a team_invitations row is created for a newly-approved event's organiser
// or National Director — see that function's own comment for why this
// email previously never went out at all.
export async function sendCoordinatorInviteEmail(
  email: string,
  name: string | null,
  eventName: string,
  inviteLink: string
): Promise<void> {
  const safeName = name ? escapeHtml(name) : "there"
  const safeEventName = escapeHtml(eventName)
  await sendEmail({
    from: FROM,
    to: email,
    subject: `You've been invited to manage ${eventName}`,
    html: emailShell({
      heading: "You've been added as event organiser",
      bodyHtml: `<p style="margin:0 0 12px;">Dear ${safeName},</p><p style="margin:0;">You've been invited to manage <strong>${safeEventName}</strong> on the AMASI events platform — set up tickets, view registrations, and print badges from there.</p>`,
      cta: { label: "Accept invite", url: inviteLink },
      footerNote: "This link is unique to you and expires in 7 days — please don't forward it.",
    }),
  })
}

export async function sendOutcomeEmail(
  application: AcademicEventApplication,
  typeLabel: string,
  outcome: "approved" | "rejected" | "changes_requested",
  rejectionReason?: string | null,
  mouPdfBuffer?: Buffer,
  // Set only when event_routing !== 'none' and the event was actually
  // created (src/app/api/mou/review/[token]/decide/route.ts) — folded into
  // the same approved-outcome email rather than a second one, per the
  // event-routing feature's design.
  eventDetails?: { name: string; startDate: string | null; eventsUrl: string }
): Promise<void> {
  const subjectByOutcome = {
    approved: `Your ${typeLabel} application has been approved`,
    rejected: `Your ${typeLabel} application was not approved`,
    changes_requested: `Changes requested on your ${typeLabel} application`,
  }
  const headingByOutcome = {
    approved: "Application approved",
    rejected: "Application not approved",
    changes_requested: "Changes requested",
  }
  const organizerName = escapeHtml(application.organizer_name)
  const safeRejectionReason = rejectionReason ? escapeHtml(rejectionReason) : null
  const reasonBlock = safeRejectionReason
    ? `<div style="margin:16px 0;padding:12px 16px;background:#fef2f2;border-left:3px solid #dc2626;border-radius:4px;color:#0f172a;font-size:13px;">${safeRejectionReason}</div>`
    : ""
  const rejectedNextStepsLine =
    `<p style="margin:16px 0 0;">There is no resubmission flow for a rejected application. If you have questions, please contact the AMASI Secretary` +
    ` at <a href="mailto:amasi.india@gmail.com" style="color:#0f766e;">amasi.india@gmail.com</a>.</p>`
  const changesRequestedNextStepsLine =
    `<p style="margin:16px 0 0;">Use the edit link from your original confirmation email to make the requested changes and resubmit — or use the button below and verify your email if you no longer have that link.</p>`
  const eventBlock = eventDetails
    ? `<div style="margin:16px 0;padding:12px 16px;background:#f0fdfa;border-left:3px solid #0f766e;border-radius:4px;color:#0f172a;font-size:13px;">
        <strong>${escapeHtml(eventDetails.name)}</strong>${eventDetails.startDate ? ` — ${new Date(eventDetails.startDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}` : ""}<br/>
        Your event is live at <a href="${eventDetails.eventsUrl}" style="color:#0f766e;">${eventDetails.eventsUrl}</a> — you've been invited as its organiser (check your inbox for that invite) so you can configure tickets and manage registrations directly.
      </div>`
    : ""
  const bodyByOutcome = {
    approved: `<p style="margin:0 0 12px;">Dear ${organizerName},</p><p style="margin:0 0 12px;">Congratulations — your application has been approved. The signed MOU is attached to this email.</p>${eventBlock}<p style="margin:0;color:#64748b;font-size:13px;">Per the MOU, a comprehensive report with photographs is due within 15 days of the event — you can submit it anytime after from your <a href="${reportLinkUrl(application)}" style="color:#0f766e;">status page</a>.</p>`,
    rejected: `<p style="margin:0 0 12px;">Dear ${organizerName},</p><p style="margin:0;">Your application was not approved.</p>${reasonBlock}${rejectedNextStepsLine}`,
    changes_requested: `<p style="margin:0 0 12px;">Dear ${organizerName},</p><p style="margin:0;">The Hon. Secretary has requested changes.</p>${reasonBlock}${changesRequestedNextStepsLine}`,
  }
  const ctaByOutcome = {
    approved: { label: "Check application status", url: statusLinkUrl(application) },
    rejected: { label: "Check application status", url: statusLinkUrl(application) },
    changes_requested: { label: "Edit and resubmit your application", url: editLinkUrl(application) },
  }
  await sendEmail({
    from: FROM,
    to: application.email,
    subject: subjectByOutcome[outcome],
    html: emailShell({
      heading: headingByOutcome[outcome],
      bodyHtml: bodyByOutcome[outcome],
      cta: ctaByOutcome[outcome],
    }),
    ...(mouPdfBuffer
      ? { attachments: [{ filename: `MOU-${application.id}.pdf`, content: mouPdfBuffer.toString("base64") }] }
      : {}),
  })
}

// Weekly to the organiser of an FMAS/MMAS event, from the week it's created
// until the event happens — src/lib/mou-organiser-reminders.ts's
// runWeeklySetupStatusEmails. Sent every week regardless of whether
// anything's still missing (2026-09-29 product decision: not gated on
// completion, so the organiser always has a current picture rather than
// the email silently going quiet once one item is fixed). The checklist
// itself is what reports what's missing.
export async function sendOrganiserSetupStatusEmail(
  application: AcademicEventApplication,
  typeLabel: string,
  eventName: string,
  checklist: { label: string; done: boolean }[]
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  const safeEventName = escapeHtml(eventName)
  const itemsHtml = checklist
    .map(
      (item) =>
        `<li style="margin:0 0 6px;color:${item.done ? "#0f766e" : "#b91c1c"};">${item.done ? "✓" : "✗"} <span style="color:#334155;">${escapeHtml(item.label)}</span></li>`
    )
    .join("")
  const allDone = checklist.every((i) => i.done)
  await sendEmail({
    from: FROM,
    to: application.email,
    subject: `Setup status: ${eventName}`,
    html: emailShell({
      heading: "Weekly setup status",
      bodyHtml: `<p style="margin:0 0 12px;">Dear ${organizerName},</p><p style="margin:0 0 12px;">Here's the current setup status for <strong>${safeEventName}</strong> (${escapeHtml(typeLabel)}):</p>
        <ul style="margin:0 0 12px;padding-left:20px;list-style:none;">${itemsHtml}</ul>
        ${allDone ? `<p style="margin:0;color:#64748b;font-size:13px;">Everything's set up — this weekly email will keep coming until the event date, purely as a status check.</p>` : `<p style="margin:0;color:#64748b;font-size:13px;">Delegates can't complete registration until the items above are done.</p>`}`,
    }),
  })
}

// Once, 3 days before an FMAS/MMAS event's date — src/lib/mou-organiser-
// reminders.ts's run3DayEventReminders. Deliberately just the delegate
// count (2026-09-29 product decision) — not venue/logistics/payment, which
// the organiser already set themselves and doesn't need read back to them.
export async function sendOrganiserEventReminderEmail(
  application: AcademicEventApplication,
  typeLabel: string,
  eventName: string,
  startDate: string | null,
  registeredCount: number
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  const safeEventName = escapeHtml(eventName)
  const dateStr = startDate
    ? new Date(startDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : "your event date"
  await sendEmail({
    from: FROM,
    to: application.email,
    subject: `3 days to go: ${eventName}`,
    html: emailShell({
      heading: "3 days to go",
      bodyHtml: `<p style="margin:0 0 12px;">Dear ${organizerName},</p><p style="margin:0 0 12px;"><strong>${safeEventName}</strong> (${escapeHtml(typeLabel)}) is on ${dateStr} — 3 days from now.</p>
        <div style="margin:16px 0;padding:12px 16px;background:#f0fdfa;border-left:3px solid #0f766e;border-radius:4px;color:#0f172a;font-size:14px;"><strong>${registeredCount}</strong> delegate${registeredCount === 1 ? "" : "s"} registered so far.</div>`,
    }),
  })
}

// stage "day7": a heads-up before the deadline. stage "day15": the
// deadline itself, framed as due today/overdue depending on exact timing
// — day 15 is also when this fires, so "due" reads correctly either way.
export async function sendReportReminderEmail(
  application: AcademicEventApplication,
  typeLabel: string,
  stage: "day7" | "day15"
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  const subject = stage === "day7"
    ? `Reminder: post-event report due soon for your ${typeLabel}`
    : `Post-event report due today for your ${typeLabel}`
  const bodyLine = stage === "day7"
    ? `Per the MOU, a comprehensive report with photographs from your <strong>${escapeHtml(typeLabel)}</strong> is due within 15 days of the event — that deadline is coming up. Please submit it when you're able.`
    : `Per the MOU, a comprehensive report with photographs from your <strong>${escapeHtml(typeLabel)}</strong> was due within 15 days of the event — today is that deadline. Please submit it as soon as possible.`
  await sendEmail({
    from: FROM,
    to: application.email,
    subject,
    html: emailShell({
      heading: "Post-event report due",
      bodyHtml: `<p style="margin:0 0 12px;">Dear ${organizerName},</p><p style="margin:0;">${bodyLine}</p>`,
      cta: { label: "Submit event report", url: reportLinkUrl(application) },
    }),
  })
}

// Escalation once the report is overdue (past the 15-day deadline with
// nothing filed) — sent to the Hon. Secretary and the relevant National
// Director, not the applicant (who already got 2 reminders by this point).
export async function sendReportEscalationEmail(
  application: AcademicEventApplication,
  typeLabel: string,
  recipientEmail: string,
  recipientRole: string,
  viewLinkUrl: string
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  await sendEmail({
    from: FROM,
    to: recipientEmail,
    subject: `Overdue: post-event report not received — ${typeLabel} — ${application.organizer_name}`,
    html: emailShell({
      heading: "Post-event report overdue",
      bodyHtml: `<p style="margin:0 0 12px;">The post-event report for the <strong>${escapeHtml(typeLabel)}</strong> hosted by <strong>${organizerName}</strong> was due 15 days after the event and has not been received. The applicant has already been reminded twice.</p>
        <p style="margin:0;color:#64748b;font-size:13px;">You're receiving this as the ${escapeHtml(roleLabel(recipientRole))}.</p>`,
      cta: { label: "View application", url: viewLinkUrl },
    }),
  })
}

// Report review (Part B item 8) — the admin Returned a submitted report
// with a note; the organiser needs to know why and how to resubmit.
export async function sendReportReturnedEmail(
  application: AcademicEventApplication,
  typeLabel: string,
  note: string
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  const safeNote = escapeHtml(note)
  await sendEmail({
    from: FROM,
    to: application.email,
    subject: `Changes needed on your post-event report — ${typeLabel}`,
    html: emailShell({
      heading: "Report returned — changes needed",
      bodyHtml: `<p style="margin:0 0 12px;">Dear ${organizerName},</p>
        <p style="margin:0 0 12px;">Your post-event report for the <strong>${escapeHtml(typeLabel)}</strong> has been reviewed and needs changes before it can be accepted:</p>
        <div style="margin:0 0 12px;padding:12px 16px;background:#fef2f2;border-left:3px solid #dc2626;border-radius:4px;color:#0f172a;font-size:13px;">${safeNote}</div>
        <p style="margin:0;color:#64748b;font-size:13px;">Please resubmit using the same link below.</p>`,
      cta: { label: "Resubmit report", url: reportLinkUrl(application) },
    }),
  })
}

// Renders a computeFieldDiff()-shaped {field: {from, to}} map for an email.
// Field names are server-derived (from EDITABLE_MOU_APPLICATION_FIELDS,
// never client input) and safe unescaped; from/to values are applicant-
// supplied and always escaped. jsonb fields (faculty, partner_associations,
// agreements) stringify via JSON.stringify rather than getting their own
// per-field renderer — good enough for an internal notification email.
function stringifyDiffValue(value: unknown): string {
  if (value === null || value === undefined) return "(empty)"
  if (typeof value === "string") return value
  if (typeof value === "boolean" || typeof value === "number") return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function renderFieldDiff(changedFields: Record<string, { from: unknown; to: unknown }>): string {
  const rows = Object.entries(changedFields)
    .map(([field, change]) => {
      const from = escapeHtml(stringifyDiffValue(change.from))
      const to = escapeHtml(stringifyDiffValue(change.to))
      return `<li><strong>${field}</strong>: ${from} &rarr; ${to}</li>`
    })
    .join("")
  return `<ul style="margin:0 0 12px;padding-left:18px;color:#334155;font-size:13.5px;line-height:1.6;">${rows}</ul>`
}

// Plain edit while still submitted/under_review — informational only, no
// status change and no fresh decision token needed (the Secretary's
// original can_decide token from creation is still live; it's only burned
// by an actual decision, see markTokenUsed in approval-token.ts).
export async function sendApplicationUpdatedNotice(
  application: AcademicEventApplication,
  typeLabel: string,
  secretaryEmail: string,
  changedFields: Record<string, { from: unknown; to: unknown }>
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  await sendEmail({
    from: FROM,
    to: secretaryEmail,
    subject: `Application updated: ${typeLabel} — ${application.organizer_name}`,
    html: emailShell({
      heading: "Application updated",
      bodyHtml: `<p style="margin:0 0 12px;">The <strong>${escapeHtml(typeLabel)}</strong> application from <strong>${organizerName}</strong> was updated by the applicant. Your existing review link already shows the latest data.</p>${renderFieldDiff(changedFields)}`,
      cta: { label: "View application", url: statusLinkUrl(application) },
    }),
  })
}

// Resubmission after changes_requested — the Secretary's original
// can_decide token was burned the moment they set changes_requested
// (markTokenUsed fires unconditionally for every decide action), so this
// always carries a freshly minted one.
export async function sendResubmissionNotice(
  application: AcademicEventApplication,
  typeLabel: string,
  secretaryEmail: string,
  magicLinkUrl: string,
  changedFields: Record<string, { from: unknown; to: unknown }>
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  await sendEmail({
    from: FROM,
    to: secretaryEmail,
    subject: `Resubmitted: ${typeLabel} — ${application.organizer_name}`,
    html: emailShell({
      heading: "Application resubmitted",
      bodyHtml: `<p style="margin:0 0 12px;">The <strong>${escapeHtml(typeLabel)}</strong> application from <strong>${organizerName}</strong> was updated in response to your requested changes and is ready for another decision. What changed:</p>${renderFieldDiff(changedFields)}`,
      cta: { label: "Review and decide", url: magicLinkUrl },
      footerNote: "This link is unique to you — please don't forward it.",
    }),
  })
}

// "Request a change" flow (approved/completed applications) — submitted.
export async function sendChangeRequestNotice(
  application: AcademicEventApplication,
  typeLabel: string,
  secretaryEmail: string,
  viewLinkUrl: string,
  changeRequest: { requestedDate?: string | null; note: string | null }
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  const dateLine = changeRequest.requestedDate
    ? `<p style="margin:0 0 12px;">Requested new date: <strong>${escapeHtml(changeRequest.requestedDate)}</strong></p>`
    : ""
  const noteHtml = changeRequest.note
    ? `<div style="margin:0 0 12px;padding:12px 16px;background:#f0fdfa;border-left:3px solid #0f766e;border-radius:4px;color:#0f172a;font-size:13px;">${escapeHtml(changeRequest.note)}</div>`
    : ""
  await sendEmail({
    from: FROM,
    to: secretaryEmail,
    subject: `Change requested: ${typeLabel} — ${application.organizer_name}`,
    html: emailShell({
      heading: "Change requested",
      bodyHtml: `<p style="margin:0 0 12px;">${organizerName} has requested a change to their approved <strong>${escapeHtml(typeLabel)}</strong> application.</p>${dateLine}${noteHtml}`,
      cta: { label: "Review request", url: viewLinkUrl },
    }),
  })
}

// "Request a change" flow — admin decision, back to the applicant.
export async function sendChangeRequestOutcomeEmail(
  application: AcademicEventApplication,
  typeLabel: string,
  action: "approved" | "declined",
  decisionNote?: string | null
): Promise<void> {
  const organizerName = escapeHtml(application.organizer_name)
  const noteHtml = decisionNote
    ? `<div style="margin:0 0 12px;padding:12px 16px;background:#f8fafc;border-left:3px solid #64748b;border-radius:4px;color:#0f172a;font-size:13px;">${escapeHtml(decisionNote)}</div>`
    : ""
  const bodyLine =
    action === "approved"
      ? `Your requested change to your <strong>${escapeHtml(typeLabel)}</strong> application has been approved and applied.`
      : `Your requested change to your <strong>${escapeHtml(typeLabel)}</strong> application was not approved.`
  await sendEmail({
    from: FROM,
    to: application.email,
    subject: action === "approved" ? `Change approved — ${typeLabel}` : `Change request declined — ${typeLabel}`,
    html: emailShell({
      heading: action === "approved" ? "Change approved" : "Change request declined",
      bodyHtml: `<p style="margin:0 0 12px;">Dear ${organizerName},</p><p style="margin:0 0 12px;">${bodyLine}</p>${noteHtml}`,
      cta: { label: "Check application status", url: statusLinkUrl(application) },
    }),
  })
}

// Generic admin failure alert (Part B item 9) — event-creation-on-approval,
// organiser-invite-send, approval-email-send failures, and a stale cron
// heartbeat all funnel through this one function so there's a single place
// that owns "who gets told when something breaks." Sentry already captures
// the exception/message at each call site; this is the redundant,
// human-visible channel for the same failure. Never throws — an alert that
// fails to send must not mask or replace the original error.
export async function sendMouAlertEmail(subject: string, bodyText: string): Promise<void> {
  const to = (process.env.ADMIN_DEFAULT_EMAIL || "admin@amasi.org").trim().toLowerCase()
  try {
    await sendEmail({
      from: FROM,
      to,
      subject: `MOU: ${subject}`,
      html: emailShell({
        heading: subject,
        bodyHtml: `<p style="margin:0;white-space:pre-wrap;">${escapeHtml(bodyText)}</p>`,
      }),
    })
  } catch (err) {
    console.error("[mou-alert] failed to send admin alert email:", err)
  }
}

export async function sendWhatsAppNudge(
  application: AcademicEventApplication,
  outcome: "approved" | "rejected" | "changes_requested"
): Promise<void> {
  // sendTemplate requires a pre-approved GallaBox template. Template name
  // "mou_application_outcome" must exist in the GallaBox dashboard before
  // this fires in production — if it doesn't, sendTemplate returns
  // {success:false} rather than throwing, so this never blocks the rest
  // of the approval chain.
  await sendTemplate(String(application.phone_number), application.organizer_name, "mou_application_outcome", {
    outcome,
  })
}

function formatDigestDate(value: string | null): string {
  if (!value) return "date TBC"
  return new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
}

function digestSectionHtml(title: string, rows: string[]): string {
  if (rows.length === 0) return ""
  return `<div style="margin:0 0 20px;">
    <h3 style="margin:0 0 8px;color:#0f766e;font-size:14px;text-transform:uppercase;letter-spacing:0.06em;">${title}</h3>
    <ul style="margin:0;padding-left:18px;color:#334155;font-size:13.5px;line-height:1.6;">
      ${rows.map((r) => `<li>${r}</li>`).join("")}
    </ul>
  </div>`
}

function buildMouDigestHtml(sections: MouDigestSections, weekOfDate: string): string {
  if (sections.allEmpty) {
    return emailShell({
      heading: `MOU digest — week of ${escapeHtml(weekOfDate)}`,
      bodyHtml: `<p style="margin:0;">Nothing pending.</p>`,
      cta: { label: "Open MOU applications", url: `${appUrl()}/admin/mou-applications` },
    })
  }

  const body = [
    digestSectionHtml(
      "Awaiting Secretary decision",
      sections.awaitingDecision.map(
        (r) => `<strong>${escapeHtml(r.organizerName)}</strong> — ${escapeHtml(r.typeLabel)} — waiting ${r.daysWaiting} day${r.daysWaiting === 1 ? "" : "s"}`
      )
    ),
    digestSectionHtml(
      "Approved but event not created",
      sections.approvedNoEvent.map((r) => `<strong>${escapeHtml(r.organizerName)}</strong> — ${escapeHtml(r.typeLabel)}`)
    ),
    digestSectionHtml(
      "Events this week and next",
      sections.upcomingEvents.map(
        (r) => `<strong>${escapeHtml(r.name)}</strong> — ${formatDigestDate(r.startDate)} — ${escapeHtml(r.organizerName)}`
      )
    ),
    digestSectionHtml(
      "Reports overdue (past day 15)",
      sections.overdueReports.map(
        (r) => `<strong>${escapeHtml(r.organizerName)}</strong> — ${escapeHtml(r.typeLabel)} — event ${formatDigestDate(r.eventDate)}`
      )
    ),
    digestSectionHtml(
      "Reports submitted, awaiting review",
      sections.awaitingReview.map((r) => `<strong>${escapeHtml(r.organizerName)}</strong> — ${escapeHtml(r.typeLabel)}`)
    ),
  ].join("")

  return emailShell({
    heading: `MOU digest — week of ${escapeHtml(weekOfDate)}`,
    bodyHtml: body,
    cta: { label: "Open MOU applications", url: `${appUrl()}/admin/mou-applications` },
  })
}

/**
 * Sends the MOU-only weekly digest (Part B, item 7) — separate from
 * src/app/api/cron/weekly-digest/route.ts's membership-KPI digest by
 * design (decided with Prabhu 2026-09-23). `to` are the standing admin
 * recipients; `cc` is optional (the Hon. Secretary). One send, not looped
 * per-recipient, since Resend accepts an array for both fields.
 */
export async function sendMouWeeklyDigestEmail(
  sections: MouDigestSections,
  recipients: { to: string[]; cc?: string[] }
): Promise<void> {
  const weekOfDate = new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" })
  await sendEmail({
    from: FROM,
    to: recipients.to,
    ...(recipients.cc && recipients.cc.length > 0 ? { cc: recipients.cc } : {}),
    subject: `MOU digest — week of ${weekOfDate}`,
    html: buildMouDigestHtml(sections, weekOfDate),
  })
}
