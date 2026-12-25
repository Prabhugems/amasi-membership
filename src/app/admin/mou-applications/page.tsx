"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import {
  ScrollText,
  Loader2,
  AlertTriangle,
  X,
  Filter,
  Download,
  Inbox,
  Send,
  CalendarDays,
  Ban,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { StatusBadge } from "@/components/mou/status-badge"
import { MouCalendar } from "@/components/mou/mou-calendar"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Textarea } from "@/components/ui/textarea"
import type { CalendarItem } from "@/lib/mou/calendar"
import {
  EVENT_TYPE_CONFIG,
  getEventTypeConfig,
  isMouEventTypeConfig,
  mmasTrackLabel,
  SHARED_TYPE_SPECIFIC_COLUMN_KEYS,
  type TypeSpecificFieldDef,
} from "@/lib/mou/event-type-config"
import type { AcademicEventApplication, ApplicationStatus, ApplicationTypeId } from "@/lib/mou/types"
import { isSafeHttpUrl } from "@/lib/mou/safe-url"
import {
  getReportStatusView,
  REPORT_FILTERS,
  type ReportFilter,
  type ReportSummary,
} from "@/lib/mou/report-status"
import { cn } from "@/lib/utils"

// This page is a record/audit view only (per the design spec's Phase 1 scope
// — "admin /admin/mou-applications as a record/audit view", no
// approve/reject actions here; those live in the Secretary's magic-link
// review flow at /mou/review/[token], Task 9). Real access control is
// src/middleware.ts, which requires the admin JWT cookie for every
// /admin/* page (redirects unauthenticated requests to /login) and 401s the
// underlying /api/admin/mou-applications* routes — same pattern already used
// by src/app/admin/fmas/page.tsx and src/app/admin/mmas/page.tsx, neither of
// which duplicates that check client-side with useAdminRole(). The global
// Sidebar's `adminRole === null` gate keeps the nav entry itself from
// leaking to non-admins (AGENTS.md "Admin UI gating" — info-leak hygiene,
// not the security boundary).

interface ListResponse {
  status: boolean
  rows: AcademicEventApplication[]
  total: number
}

interface Remark {
  id?: string
  author_name: string
  author_role: string
  body: string
  created_at: string
}

interface DetailResponse {
  status: boolean
  application: AcademicEventApplication
  remarks: Remark[]
  hasSignature: boolean | null
  eventRoutingLocked: boolean
  eventCreationFailed: boolean
  // Same-zone events overlapping this one's dates (cancelled ones never count).
  clashes?: CalendarItem[]
}

const ROUTING_LABELS: Record<"amasi" | "college" | "none", string> = {
  amasi: "AMASI",
  college: "College of MAS",
  none: "No event (MOU only)",
}

const STATUSES: ApplicationStatus[] = [
  "submitted",
  "under_review",
  "changes_requested",
  "approved",
  "completed",
  "rejected",
  "cancelled",
]

const STATUS_LABELS: Record<ApplicationStatus, string> = {
  submitted: "Submitted",
  under_review: "Under review",
  changes_requested: "Changes requested",
  approved: "Approved",
  completed: "Completed",
  rejected: "Rejected",
  cancelled: "Cancelled",
}

const REPORT_FILTER_LABELS: Record<ReportFilter, string> = {
  not_submitted: "Not submitted",
  overdue: "Overdue (more than 7 days)",
  submitted: "Submitted, needs review",
  returned: "Returned to organiser",
  accepted: "Accepted",
}

const TYPE_OPTIONS = Object.values(EVENT_TYPE_CONFIG)

const PAGE_SIZE = 50
// The "approved + completed, sorted by event date" view substitutes for a full
// calendar widget per the design spec — fetch a generous page so the
// client-side date sort covers the whole approved set rather than just one
// page of it. 200 is the API's own MAX_LIMIT (see
// src/app/api/admin/mou-applications/route.ts).
const APPROVED_VIEW_LIMIT = 200
// Applications flip approved -> completed automatically once the event date
// passes (cron/mou-auto-complete), so this view must include both or past
// events would vanish from it.
const APPROVED_VIEW_STATUSES = "approved,completed"
// The calendar also shows cancelled MOUs (greyed out) so a called-off event is
// still visible with its date rather than silently vanishing.
const CALENDAR_VIEW_STATUSES = "approved,completed,cancelled"

function ReportCell({ app }: { app: AcademicEventApplication }) {
  const view = getReportStatusView(app)
  if (!view) return <span className="text-muted-foreground">—</span>
  const tone =
    view.state === "accepted"
      ? "bg-success"
      : view.overdue || view.state === "returned"
        ? "bg-warning"
        : view.state === "submitted"
          ? "bg-primary"
          : "bg-muted-foreground"
  return (
    <div className="flex items-start gap-1.5 max-w-[240px]">
      <span aria-hidden="true" className={cn("mt-1.5 inline-block h-2 w-2 rounded-full shrink-0", tone)} />
      <span
        className={cn(
          "text-sm text-foreground",
          view.overdue && "font-medium rounded-md border border-warning/40 bg-warning/15 px-1.5 py-0.5"
        )}
      >
        {view.label}
      </span>
    </div>
  )
}

function formatDate(s: string | null): string {
  if (!s) return "—"
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return s
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
}

function formatDateTime(s: string | null): string {
  if (!s) return "—"
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return s
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
}

function eventLabel(app: AcademicEventApplication): string {
  return app.event_name || getEventTypeConfig(app.application_type_id)?.label || app.application_type_id
}

function Stat({
  label,
  value,
  active,
  onClick,
}: {
  label: string
  value: number | string
  active?: boolean
  onClick?: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={cn(
        "text-left border rounded-md p-4 bg-card transition-colors",
        onClick && "hover:border-primary/50 cursor-pointer",
        active && "border-primary ring-1 ring-primary/30"
      )}
    >
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
        {label}
      </div>
      <div className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums leading-none">
        {value}
      </div>
    </button>
  )
}

function Field({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
        {label}
      </div>
      <div className="mt-0.5 text-sm">{value || <span className="text-muted-foreground">—</span>}</div>
    </div>
  )
}

function DetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient()
  const { data, isLoading, isError } = useQuery<DetailResponse>({
    queryKey: ["mou-admin-detail", id],
    queryFn: async () => {
      const res = await fetch(`/api/admin/mou-applications/${id}`)
      if (!res.ok) throw new Error("Failed to load application")
      return res.json()
    },
  })

  const resendMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/admin/mou-applications/${id}/resend`, { method: "POST" })
      const json = await res.json()
      if (!res.ok || !json.status) throw new Error(json.message ?? "Failed to resend")
      return json as { sent_to: string }
    },
    onSuccess: (json) => {
      toast.success(`Resent to ${json.sent_to}`)
      qc.invalidateQueries({ queryKey: ["mou-admin-detail", id] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const registrationMutation = useMutation({
    mutationFn: async (registrationRequired: boolean) => {
      const res = await fetch(`/api/admin/mou-applications/${id}/registration`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registrationRequired }),
      })
      const json = await res.json()
      if (!res.ok || !json.status) throw new Error(json.message ?? "Failed to save")
      return json as { registrationRequired: boolean; eventSynced: boolean }
    },
    onSuccess: (json) => {
      toast.success(
        json.registrationRequired
          ? json.eventSynced ? "Registration opened" : "Saved — no linked event to sync yet"
          : "Marked as not needing registration"
      )
      qc.invalidateQueries({ queryKey: ["mou-admin-detail", id] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const routingMutation = useMutation({
    mutationFn: async (eventRouting: "amasi" | "college" | "none") => {
      const res = await fetch(`/api/admin/mou-applications/${id}/routing`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventRouting }),
      })
      const json = await res.json()
      if (!res.ok || !json.status) throw new Error(json.message ?? "Failed to save")
      return json as { eventRouting: "amasi" | "college" | "none"; changed: boolean }
    },
    onSuccess: (json) => {
      if (json.changed) toast.success(`Routing set to ${ROUTING_LABELS[json.eventRouting]}`)
      qc.invalidateQueries({ queryKey: ["mou-admin-detail", id] })
      qc.invalidateQueries({ queryKey: ["mou-admin-list"] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const retryEventMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/admin/mou-applications/${id}/retry-event`, { method: "POST" })
      const json = await res.json()
      if (!res.ok || !json.status) throw new Error(json.message ?? "Failed to create event")
      return json as { eventId: string }
    },
    onSuccess: () => {
      toast.success("Event created")
      qc.invalidateQueries({ queryKey: ["mou-admin-detail", id] })
      qc.invalidateQueries({ queryKey: ["mou-admin-list"] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const [showCancel, setShowCancel] = useState(false)
  const [cancelReason, setCancelReason] = useState("")
  const cancelMutation = useMutation({
    mutationFn: async (reason: string) => {
      const res = await fetch(`/api/admin/mou-applications/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      })
      const json = await res.json()
      if (!res.ok || !json.status) throw new Error(json.message ?? "Failed to cancel")
      return json as { eventCancelled: boolean | null }
    },
    onSuccess: (json) => {
      toast.success(
        json.eventCancelled === false
          ? "MOU cancelled — but the linked event could not be closed, please check it"
          : "MOU cancelled"
      )
      setShowCancel(false)
      setCancelReason("")
      qc.invalidateQueries({ queryKey: ["mou-admin-detail", id] })
      qc.invalidateQueries({ queryKey: ["mou-admin-list"] })
      qc.invalidateQueries({ queryKey: ["mou-admin-stats"] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const [returnNote, setReturnNote] = useState("")
  const [showReturnInput, setShowReturnInput] = useState(false)
  const reviewMutation = useMutation({
    mutationFn: async (vars: { action: "accept" | "return"; note?: string }) => {
      const res = await fetch(`/api/admin/mou-applications/${id}/report-review`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(vars),
      })
      const json = await res.json()
      if (!res.ok || !json.status) throw new Error(json.message ?? "Failed to save")
      return json as { reportStatus: "accepted" | "returned" }
    },
    onSuccess: (json) => {
      toast.success(json.reportStatus === "accepted" ? "Report accepted — application closed" : "Report returned to organiser")
      setShowReturnInput(false)
      setReturnNote("")
      qc.invalidateQueries({ queryKey: ["mou-admin-detail", id] })
      qc.invalidateQueries({ queryKey: ["mou-admin-list"] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const app = data?.application
  const remarks = data?.remarks ?? []

  const hasSignature = data?.hasSignature ?? null
  const typeConfig = app ? getEventTypeConfig(app.application_type_id) : null
  const isMouFramework = !!typeConfig && isMouEventTypeConfig(typeConfig)

  // The migration adding type_specific_data (sql/040) has not been applied
  // to any database yet, so existing rows (and any pre-migration DB state)
  // won't have this column — app.type_specific_data can be undefined, not
  // just an empty object. Fall back to {} everywhere it's read rather than
  // dereferencing it directly at each site.
  const typeSpecificData = (app?.type_specific_data ?? {}) as Record<string, unknown>

  function typeSpecificValue(field: TypeSpecificFieldDef): string | null {
    if (!app) return null
    if (field.kind === "facilities-group") {
      const group = (typeSpecificData.facilities ?? {}) as Record<string, unknown>
      return field.items
        .filter((i) => group[i.key])
        .map((i) => (i.kind === "checkbox" ? i.label : `${i.label}: ${group[i.key]}`))
        .join(" · ") || null
    }
    const value = SHARED_TYPE_SPECIFIC_COLUMN_KEYS.has(field.key)
      ? (app as unknown as Record<string, unknown>)[field.key]
      : typeSpecificData[field.key]
    if (value === undefined || value === null || value === "") return null
    return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)
  }

  const facilities = app
    ? [
        app.auditorium_hall_a && "Auditorium — Hall A",
        app.auditorium_hall_b && "Auditorium — Hall B",
        app.av_equipment && "AV equipment",
        app.endotrainers && "Endotrainers",
        app.high_speed_internet && "High-speed internet",
      ].filter(Boolean)
    : []

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        {isLoading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-10 justify-center">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </div>
        )}
        {isError && (
          <div className="flex items-center gap-2 text-sm text-destructive py-10 justify-center">
            <AlertTriangle className="h-4 w-4" />
            Failed to load application.
          </div>
        )}
        {app && (
          <>
            <DialogHeader>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <DialogTitle>{eventLabel(app)}</DialogTitle>
                  <StatusBadge status={app.status} />
                </div>
                {(app.status === "submitted" || app.status === "under_review" || app.status === "changes_requested") && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    disabled={resendMutation.isPending}
                    onClick={() => resendMutation.mutate()}
                    title="Re-sends the approval-request email to the Hon. Secretary with a fresh link — use if the original was missed"
                  >
                    {resendMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Resend to Secretary
                  </Button>
                )}
                {app.status === "approved" && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5 text-destructive"
                    onClick={() => setShowCancel(true)}
                    title="Call off this event. The record is kept with your reason."
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Cancel event
                  </Button>
                )}
              </div>
              <DialogDescription>
                {getEventTypeConfig(app.application_type_id)?.label} — submitted by {app.organizer_name}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              {app.status === "cancelled" && (
                <div className="rounded-md border border-border bg-muted/30 p-4 text-sm">
                  <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-1">
                    Cancelled{app.cancelled_at ? ` on ${formatDate(app.cancelled_at)}` : ""}
                    {app.cancelled_by ? ` by ${app.cancelled_by}` : ""}
                  </h3>
                  <p className="text-foreground">{app.cancellation_reason || "No reason recorded."}</p>
                </div>
              )}
              {app.status !== "cancelled" && app.status !== "rejected" && (data?.clashes?.length ?? 0) > 0 && (
                <div className="rounded-md border border-border p-4 text-sm">
                  <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                    Possible date clash · {app.zone} zone
                  </h3>
                  <ul className="space-y-1">
                    {data?.clashes?.map((c) => (
                      <li key={c.key} className="flex justify-between gap-3">
                        <span className="truncate">{c.title}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {c.startDate === c.endDate ? formatDate(c.startDate) : `${formatDate(c.startDate)} – ${formatDate(c.endDate)}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="rounded-md border border-border p-4">
                <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                  Organizer
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Organizer" value={app.organizer_name} />
                  <Field label="AMASI #" value={app.applicant_amasi_number} />
                  <Field label="Email" value={app.email} />
                  <Field label="Phone" value={app.phone_number} />
                  <Field label="Institution" value={app.primary_institution} />
                  <Field label="Zone" value={app.zone} />
                  {app.application_type_id === "mmas" && (
                    <Field label="Course track" value={mmasTrackLabel(typeSpecificData.course_track)} />
                  )}
                </div>
              </div>

              <div className="rounded-md border border-border p-4">
                <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                  Venue &amp; schedule
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Preferred date 1" value={formatDate(app.preferred_date_1)} />
                  <Field label="Preferred date 2" value={formatDate(app.preferred_date_2)} />
                  <Field label="Finalized date" value={formatDate(app.finalized_date)} />
                  <Field label="Expected participants" value={app.expected_participants} />
                  <Field label="Venue" value={app.venue_name} />
                  <Field
                    label="Location"
                    value={[app.venue_city, app.venue_state, app.venue_country].filter(Boolean).join(", ")}
                  />
                  <Field label="Address" value={app.venue_address} />
                  <Field label="Live surgery demo" value={app.live_surgery_demo === null ? null : app.live_surgery_demo ? "Yes" : "No"} />
                </div>
                {facilities.length > 0 && (
                  <div className="mt-3">
                    <Field label="Facilities requested" value={facilities.join(" · ")} />
                  </div>
                )}
              </div>

              <div className="rounded-md border border-border p-4">
                <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                  Review &amp; decision
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Reviewed by" value={app.reviewed_by} />
                  <Field label="Reviewed at" value={formatDateTime(app.reviewed_at)} />
                  {app.status === "rejected" && (
                    <div className="col-span-2">
                      <Field label="Rejection reason" value={app.rejection_reason} />
                    </div>
                  )}
                  {app.admin_notes && (
                    <div className="col-span-2">
                      <Field label="Admin notes" value={app.admin_notes} />
                    </div>
                  )}
                </div>
              </div>

              {isMouFramework && typeConfig && "typeSpecificFields" in typeConfig && (
                <div className="rounded-md border border-border p-4">
                  <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                    {typeConfig.label} details
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    {typeConfig.typeSpecificFields
                      .filter((f) => f.kind !== "faculty-rows" && f.kind !== "association-rows" && f.kind !== "conditional-upload")
                      .map((f) => {
                        const value = typeSpecificValue(f)
                        return value ? <Field key={f.key} label={f.kind === "facilities-group" ? "Facilities" : f.label} value={value} /> : null
                      })}
                  </div>

                  {/* faculty-rows/association-rows/conditional-upload are
                      deliberately excluded from the generic grid above (they
                      aren't simple scalar values) but must still be shown
                      somewhere — an admin reviewing an application couldn't
                      otherwise see who the faculty are, which associations
                      are involved, or open the uploaded documents. */}
                  {app.faculty && app.faculty.length > 0 && (
                    <div className="mt-3">
                      <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
                        Faculty
                      </div>
                      <div className="space-y-1.5">
                        {app.faculty.map((f, i) => (
                          <div key={i} className="text-sm border rounded-md p-2">
                            <span className="font-medium">{f.name}</span>
                            {f.amasi_membership_number && (
                              <span className="text-muted-foreground"> · AMASI #{f.amasi_membership_number}</span>
                            )}
                            {f.speciality && <span className="text-muted-foreground"> · {f.speciality}</span>}
                            <span className="text-muted-foreground"> · {f.is_amasi_member ? "AMASI member" : "Non-member"}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {app.partner_associations && app.partner_associations.length > 0 && (
                    <div className="mt-3">
                      <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
                        Partner associations
                      </div>
                      <div className="space-y-1.5">
                        {app.partner_associations.map((a, i) => (
                          <div key={i} className="text-sm border rounded-md p-2 flex items-center justify-between gap-2">
                            <span className="font-medium">{a.name}</span>
                            {isSafeHttpUrl(a.consent_letter_url) && (
                              <a
                                href={a.consent_letter_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-primary hover:underline shrink-0"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Consent letter
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {typeConfig.typeSpecificFields
                    .filter((f): f is Extract<TypeSpecificFieldDef, { kind: "conditional-upload" }> => f.kind === "conditional-upload")
                    .map((f) => {
                      const url = (app as unknown as Record<string, unknown>)[`${f.docType}_url`]
                      if (!isSafeHttpUrl(url)) return null
                      return (
                        <div key={f.key} className="mt-3">
                          <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold mb-1.5">
                            {f.label}
                          </div>
                          <Button asChild variant="outline" size="sm" className="gap-1.5">
                            <a href={url} target="_blank" rel="noopener noreferrer">
                              <Download className="h-3.5 w-3.5" />
                              Open document
                            </a>
                          </Button>
                        </div>
                      )
                    })}

                  {/* Prominent flags per the design spec's admin-view section */}
                  {app.application_type_id === "rural_program" && typeSpecificData.financial_assistance_requested === true && (
                    <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900">
                      Financial assistance requested (up to ₹1,00,000)
                    </div>
                  )}
                  {app.application_type_id === "workshop" && typeSpecificData.small_state_exception_requested === true && (
                    <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900">
                      Small-state faculty transport requested (clause 17) — this costs AMASI money. State: {String(typeSpecificData.venue_state ?? app.venue_state)}, faculty count: {String(typeSpecificData.small_state_faculty_count ?? "—")}
                    </div>
                  )}
                  {hasSignature === false && (
                    <div className="mt-3 rounded-md border border-destructive/40 bg-destructive/5 p-2.5 text-sm text-destructive">
                      Anomaly: no matching electronic-signature record found for this application.
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-md border border-border p-4">
                <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                  Event routing
                </h3>
                <p className="text-xs text-muted-foreground mb-2">
                  Which entity does this event open under — or should it have no event at all (endorsement-only, e.g. a rural camp or blood-donation drive)? Settable before or after approval.
                </p>
                {data?.eventRoutingLocked && (
                  <p className="text-xs text-destructive mb-2">
                    Locked — this event already has registrations or ticket sales.
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {(["college", "amasi", "none"] as const).map((option) => (
                    <Button
                      key={option}
                      size="sm"
                      variant={app.event_routing === option ? "default" : "outline"}
                      disabled={routingMutation.isPending || data?.eventRoutingLocked}
                      onClick={() => routingMutation.mutate(option)}
                    >
                      {ROUTING_LABELS[option]}
                    </Button>
                  ))}
                  {!app.event_routing && (
                    <span className="text-xs text-muted-foreground">Not set yet</span>
                  )}
                </div>
                {data?.eventCreationFailed && (
                  <div className="mt-3 rounded-md border border-destructive/40 bg-destructive/5 p-2.5">
                    <p className="text-sm text-destructive mb-2">
                      Approved with routing set, but event creation failed — no event exists for this application.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={retryEventMutation.isPending}
                      onClick={() => retryEventMutation.mutate()}
                    >
                      {retryEventMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Retry create event"}
                    </Button>
                  </div>
                )}
              </div>

              {(app.status === "approved" || app.status === "completed") && (
                <div className="rounded-md border border-border p-4">
                  <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                    Registration
                  </h3>
                  <p className="text-xs text-muted-foreground mb-2">
                    Does AMASI need to open registration for this event, or is it endorsement-only (e.g. a rural/blood-donation camp) or self-registered by the organizer?
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant={app.registration_required === true ? "default" : "outline"}
                      disabled={registrationMutation.isPending}
                      onClick={() => registrationMutation.mutate(true)}
                    >
                      Open registration
                    </Button>
                    <Button
                      size="sm"
                      variant={app.registration_required === false ? "default" : "outline"}
                      disabled={registrationMutation.isPending}
                      onClick={() => registrationMutation.mutate(false)}
                    >
                      Not needed
                    </Button>
                    {app.registration_required === null && (
                      <span className="text-xs text-muted-foreground">Not decided yet</span>
                    )}
                  </div>
                </div>
              )}

              {(app.status === "approved" || app.status === "completed") && (
                <div className="rounded-md border border-border p-4">
                  <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                    MOU
                  </h3>
                  {app.mou_generated_url ? (
                    <Button asChild variant="outline" size="sm" className="gap-1.5">
                      <a href={app.mou_generated_url} target="_blank" rel="noopener noreferrer">
                        <Download className="h-3.5 w-3.5" />
                        Download MOU (v{app.mou_version})
                      </a>
                    </Button>
                  ) : (
                    <p className="text-sm text-muted-foreground">MOU not generated yet.</p>
                  )}
                </div>
              )}

              {(app.status === "approved" || app.status === "completed") && (
                <div className="rounded-md border border-border p-4">
                  <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                    Post-event report
                  </h3>
                  {app.report_submitted_at ? (
                    <div className="space-y-2">
                      <p className="text-sm text-foreground">
                        <span
                          className={cn(
                            "inline-flex h-1.5 w-1.5 rounded-full mr-1.5 align-middle",
                            app.report_status === "accepted" ? "bg-success" : app.report_status === "returned" ? "bg-warning" : "bg-muted-foreground"
                          )}
                        />
                        submitted {formatDate(app.report_submitted_at)}
                        {app.report_status === "accepted" && " — accepted"}
                        {app.report_status === "returned" && " — returned for changes"}
                        {app.report_status === "submitted" && " — awaiting review"}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {app.report_documents.map((d, i) => (
                          <Button key={i} asChild variant="outline" size="sm" className="gap-1.5">
                            <a href={d.fileUrl} target="_blank" rel="noopener noreferrer">
                              <Download className="h-3.5 w-3.5" />
                              {d.name}
                            </a>
                          </Button>
                        ))}
                      </div>
                      {app.report_notes && <p className="text-sm text-muted-foreground">{app.report_notes}</p>}
                      {app.report_status === "returned" && app.report_return_note && (
                        <div className="rounded-md border border-warning/40 bg-warning/5 p-2.5 text-sm">
                          <span className="font-semibold">Return note: </span>{app.report_return_note}
                        </div>
                      )}
                      {app.report_status === "submitted" && (
                        <div className="pt-1 space-y-2">
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              disabled={reviewMutation.isPending}
                              onClick={() => reviewMutation.mutate({ action: "accept" })}
                            >
                              {reviewMutation.isPending && reviewMutation.variables?.action === "accept" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Accept"}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={reviewMutation.isPending}
                              onClick={() => setShowReturnInput((v) => !v)}
                            >
                              Return with note
                            </Button>
                          </div>
                          {showReturnInput && (
                            <div className="space-y-2">
                              <textarea
                                value={returnNote}
                                onChange={(e) => setReturnNote(e.target.value)}
                                placeholder="What needs to change before this can be accepted?"
                                className="w-full rounded-md border border-border bg-background p-2 text-sm min-h-20"
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={reviewMutation.isPending || !returnNote.trim()}
                                onClick={() => reviewMutation.mutate({ action: "return", note: returnNote.trim() })}
                              >
                                {reviewMutation.isPending && reviewMutation.variables?.action === "return" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Send return note"}
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div>
                      <p className="text-sm text-muted-foreground">
                        <span
                          className={`inline-flex h-1.5 w-1.5 rounded-full mr-1.5 align-middle ${app.report_escalation_sent_at ? "bg-destructive" : "bg-muted-foreground"}`}
                        />
                        not yet submitted{app.report_escalation_sent_at ? " — escalated to Secretary/Director" : ""}
                      </p>
                      {(app.report_reminder_7_sent_at || app.report_reminder_15_sent_at || app.report_escalation_sent_at) && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {app.report_reminder_7_sent_at && <>day-7 reminder {formatDate(app.report_reminder_7_sent_at)}</>}
                          {app.report_reminder_15_sent_at && <>{app.report_reminder_7_sent_at ? " · " : ""}day-15 reminder {formatDate(app.report_reminder_15_sent_at)}</>}
                          {app.report_escalation_sent_at && <>{(app.report_reminder_7_sent_at || app.report_reminder_15_sent_at) ? " · " : ""}escalated {formatDate(app.report_escalation_sent_at)}</>}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-md border border-border p-4">
                <h3 className="text-xs uppercase tracking-wider font-semibold text-muted-foreground mb-2">
                  Remarks
                </h3>
                {remarks.length === 0 ? (
                  <p className="text-sm text-muted-foreground italic">No remarks on file.</p>
                ) : (
                  <div className="space-y-2">
                    {remarks.map((r, i) => (
                      <div key={r.id ?? i} className="border rounded-md p-3 text-sm">
                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground mb-1">
                          <span className="font-semibold text-foreground">
                            {r.author_name} <span className="font-normal text-muted-foreground">· {r.author_role}</span>
                          </span>
                          <span>{formatDateTime(r.created_at)}</span>
                        </div>
                        <p>{r.body}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
      <ConfirmDialog
        open={showCancel}
        onOpenChange={(open) => {
          setShowCancel(open)
          if (!open) setCancelReason("")
        }}
        title="Cancel this event?"
        description="The MOU stays on record as cancelled, any linked event is closed to registration, and the organiser sees your reason on their status page."
        confirmLabel="Cancel event"
        cancelLabel="Keep event"
        variant="destructive"
        isPending={cancelMutation.isPending}
        onConfirm={() => {
          if (cancelReason.trim().length >= 5) cancelMutation.mutate(cancelReason.trim())
          else toast.error("Please give a reason for cancelling.")
        }}
      >
        <Textarea
          rows={3}
          maxLength={1000}
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder="e.g. Clashes with the Jharkhand chapter's conference; postponed to the last week of January 2027."
          aria-label="Reason for cancelling"
        />
      </ConfirmDialog>
    </Dialog>
  )
}

export default function AdminMouApplicationsPage() {
  const [typeFilter, setTypeFilter] = useState<ApplicationTypeId | "">("")
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus | "">("")
  const [view, setView] = useState<"list" | "approved" | "calendar">("list")
  const [reportFilter, setReportFilter] = useState<ReportFilter | "">("")
  const [dateSort, setDateSort] = useState<"" | "date_asc" | "date_desc">("")
  const [offset, setOffset] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // The "approved" table view and the calendar both want the whole
  // approved+completed set at once, not a filtered page of it.
  const isApprovedSet = view !== "list"
  const effectiveStatus =
    view === "calendar" ? CALENDAR_VIEW_STATUSES : isApprovedSet ? APPROVED_VIEW_STATUSES : statusFilter || undefined
  const effectiveReport = isApprovedSet ? undefined : reportFilter || undefined
  const effectiveLimit = isApprovedSet ? APPROVED_VIEW_LIMIT : PAGE_SIZE
  const effectiveOffset = isApprovedSet ? 0 : offset
  // The approved/calendar sets default to soonest-first; the plain list keeps
  // newest-submitted-first until the Date header is clicked.
  const effectiveSort = dateSort || (isApprovedSet ? "date_asc" : "")

  const listQuery = useQuery<ListResponse>({
    queryKey: ["mou-admin-list", typeFilter, effectiveStatus, effectiveReport, effectiveSort, effectiveOffset, effectiveLimit],
    queryFn: async () => {
      const params = new URLSearchParams()
      if (typeFilter) params.set("type", typeFilter)
      if (effectiveStatus) params.set("status", effectiveStatus)
      if (effectiveReport) params.set("report", effectiveReport)
      if (effectiveSort) params.set("sort", effectiveSort)
      params.set("limit", String(effectiveLimit))
      params.set("offset", String(effectiveOffset))
      const res = await fetch(`/api/admin/mou-applications?${params.toString()}`)
      if (!res.ok) throw new Error("Failed to load applications")
      return res.json()
    },
  })

  // Per-status totals for the stat row. Each call asks for limit=1 — we only
  // need the API's `count: "exact"` total, not the rows — same
  // count-only-fetch shape as /api/admin/orphan-payments?count=1.
  const statsQuery = useQuery<Record<ApplicationStatus, number>>({
    queryKey: ["mou-admin-stats"],
    queryFn: async () => {
      const entries = await Promise.all(
        STATUSES.map(async (s) => {
          const res = await fetch(`/api/admin/mou-applications?status=${s}&limit=1`)
          if (!res.ok) return [s, 0] as const
          const json: ListResponse = await res.json()
          return [s, json.total ?? 0] as const
        })
      )
      return Object.fromEntries(entries) as Record<ApplicationStatus, number>
    },
  })

  const reportSummaryQuery = useQuery<ReportSummary>({
    queryKey: ["mou-admin-report-summary"],
    queryFn: async () => {
      const res = await fetch("/api/admin/mou-applications/report-summary")
      if (!res.ok) throw new Error("Failed to load report summary")
      return res.json()
    },
  })

  const rows = useMemo(() => listQuery.data?.rows ?? [], [listQuery.data])

  const total = listQuery.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1
  const totalAll = STATUSES.reduce((sum, s) => sum + (statsQuery.data?.[s] ?? 0), 0)

  const hasActiveFilters = typeFilter !== "" || statusFilter !== "" || reportFilter !== ""

  const resetFilters = () => {
    setTypeFilter("")
    setStatusFilter("")
    setReportFilter("")
    setDateSort("")
    setOffset(0)
  }

  return (
    <div className="space-y-6">
      {/* Eyebrow + title */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-md border bg-card flex items-center justify-center shrink-0">
            <ScrollText className="h-5 w-5 text-primary" />
          </div>
          <div>
            <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
              Academic Event MOU Workflow
            </p>
            <h1 className="text-2xl font-bold tracking-tight">MOU Applications</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Record and audit view of academic event hosting applications — {totalAll.toLocaleString("en-IN")} total.
            </p>
          </div>
        </div>
        <Button asChild variant="outline" size="sm" className="gap-1.5 shrink-0">
          <Link href="/api/admin/mou-applications/export">
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Link>
        </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {STATUSES.map((s) => (
          <Stat
            key={s}
            label={STATUS_LABELS[s]}
            value={statsQuery.isLoading ? "—" : (statsQuery.data?.[s] ?? 0).toLocaleString("en-IN")}
            active={view === "list" && statusFilter === s}
            onClick={() => {
              setView("list")
              setStatusFilter((prev) => (prev === s ? "" : s))
              setOffset(0)
            }}
          />
        ))}
      </div>

      {/* Post-event report counters */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat
          label="Reports awaiting review"
          value={reportSummaryQuery.isLoading ? "—" : (reportSummaryQuery.data?.awaitingReview ?? 0).toLocaleString("en-IN")}
          active={view === "list" && reportFilter === "submitted"}
          onClick={() => {
            setView("list")
            setReportFilter((prev) => (prev === "submitted" ? "" : "submitted"))
            setOffset(0)
          }}
        />
        <Stat
          label="Reports overdue"
          value={reportSummaryQuery.isLoading ? "—" : (reportSummaryQuery.data?.overdue ?? 0).toLocaleString("en-IN")}
          active={view === "list" && reportFilter === "overdue"}
          onClick={() => {
            setView("list")
            setReportFilter((prev) => (prev === "overdue" ? "" : "overdue"))
            setOffset(0)
          }}
        />
      </div>

      {/* View toggle */}
      <div className="flex items-center gap-2 border-b pb-2">
        <Button
          variant={view === "list" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => {
            setView("list")
            setOffset(0)
          }}
        >
          All applications
        </Button>
        <Button
          variant={view === "approved" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => setView("approved")}
        >
          Approved &amp; completed · by event date
        </Button>
        <Button
          variant={view === "calendar" ? "secondary" : "ghost"}
          size="sm"
          className="gap-1.5"
          onClick={() => setView("calendar")}
        >
          <CalendarDays className="h-3.5 w-3.5" />
          Calendar
        </Button>
      </div>

      {/* Filters */}
      <div className="border rounded-md bg-card p-3 flex items-center gap-2 flex-wrap">
        <div className="flex items-center gap-1 text-xs text-muted-foreground mr-1">
          <Filter className="h-3.5 w-3.5" />
          Filter
        </div>
        <select
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value as ApplicationTypeId | "")
            setOffset(0)
          }}
          className="text-xs h-8 border rounded-md px-2 bg-background hover:bg-muted/50 focus:outline-none focus:ring-2 focus:ring-primary/20"
        >
          <option value="">All types</option>
          {TYPE_OPTIONS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          disabled={isApprovedSet}
          onChange={(e) => {
            setStatusFilter(e.target.value as ApplicationStatus | "")
            setOffset(0)
          }}
          className="text-xs h-8 border rounded-md px-2 bg-background hover:bg-muted/50 focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <select
          value={reportFilter}
          disabled={isApprovedSet}
          aria-label="Post-event report"
          onChange={(e) => {
            setReportFilter(e.target.value as ReportFilter | "")
            setOffset(0)
          }}
          className="text-xs h-8 border rounded-md px-2 bg-background hover:bg-muted/50 focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50"
        >
          <option value="">Post-event report: any</option>
          {REPORT_FILTERS.map((r) => (
            <option key={r} value={r}>
              {REPORT_FILTER_LABELS[r]}
            </option>
          ))}
        </select>
        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={resetFilters} className="h-8 text-xs gap-1">
            <X className="h-3 w-3" />
            Reset
          </Button>
        )}
        <div className="ml-auto text-xs text-muted-foreground tabular-nums">
          {listQuery.isLoading
            ? "Loading…"
            : isApprovedSet
              ? `${rows.length.toLocaleString("en-IN")} approved or completed`
              : `Showing ${rows.length.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}`}
        </div>
      </div>

      {/* Table / calendar */}
      {view === "calendar" ? (
        <MouCalendar
          applications={rows}
          isLoading={listQuery.isLoading}
          isError={listQuery.isError}
          onOpenApplication={setSelectedId}
        />
      ) : listQuery.isLoading ? (
        <div className="border rounded-md p-16 text-center bg-card">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-muted-foreground" />
          <p className="text-sm text-muted-foreground mt-3">Loading applications…</p>
        </div>
      ) : listQuery.isError ? (
        <div className="border rounded-md p-12 text-center bg-card">
          <AlertTriangle className="h-8 w-8 mx-auto text-destructive" />
          <p className="font-semibold mt-2">Failed to load</p>
          <p className="text-sm text-muted-foreground mt-1">Try refreshing the page.</p>
        </div>
      ) : rows.length === 0 ? (
        <div className="border rounded-md p-16 text-center bg-card">
          <div className="h-10 w-10 rounded-md bg-muted border flex items-center justify-center mx-auto mb-3">
            <Inbox className="h-5 w-5 text-muted-foreground" />
          </div>
          <p className="font-semibold">No applications</p>
          <p className="text-sm text-muted-foreground mt-1">
            {hasActiveFilters || isApprovedSet ? "Try adjusting filters or the view." : "No academic event applications yet."}
          </p>
        </div>
      ) : (
        <div className="border rounded-md overflow-hidden bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider text-muted-foreground">
                    Type
                  </th>
                  <th className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider text-muted-foreground">
                    Organizer
                  </th>
                  <th className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider text-muted-foreground hidden md:table-cell">
                    Institution
                  </th>
                  <th
                    className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider text-muted-foreground"
                    aria-sort={effectiveSort === "date_asc" ? "ascending" : effectiveSort === "date_desc" ? "descending" : "none"}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDateSort(effectiveSort === "date_asc" ? "date_desc" : "date_asc")
                        setOffset(0)
                      }}
                      className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 rounded-md"
                    >
                      Date
                      {effectiveSort === "date_asc" ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : effectiveSort === "date_desc" ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUpDown className="h-3 w-3 opacity-50" />
                      )}
                    </button>
                  </th>
                  <th className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider text-muted-foreground">
                    Status
                  </th>
                  <th className="text-left px-4 py-2.5 font-semibold text-xs uppercase tracking-wider text-muted-foreground">
                    Post-event report
                  </th>
                  <th className="text-right px-4 py-2.5 font-semibold text-xs uppercase tracking-wider text-muted-foreground">
                    MOU
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((app) => (
                  <tr
                    key={app.id}
                    className="hover:bg-muted/30 transition-colors cursor-pointer"
                    onClick={() => setSelectedId(app.id)}
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium">{getEventTypeConfig(app.application_type_id)?.label ?? app.application_type_id}</div>
                      {app.event_name && (
                        <div className="text-xs text-muted-foreground truncate max-w-[200px]">{app.event_name}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium truncate max-w-[180px]">{app.organizer_name}</div>
                      <div className="text-xs text-muted-foreground truncate max-w-[180px]">{app.email}</div>
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell truncate max-w-[200px]">
                      {app.primary_institution}
                    </td>
                    <td className="px-4 py-3">
                      {app.finalized_date ? (
                        <div>
                          <div className="font-medium">{formatDate(app.finalized_date)}</div>
                          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">confirmed</div>
                        </div>
                      ) : (
                        <div>
                          <div>{formatDate(app.preferred_date_1)}</div>
                          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">requested</div>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={app.status} />
                        {(app.status === "approved" || app.status === "completed") &&
                          app.event_routing !== "none" &&
                          !app.created_event_id && (
                            <span
                              title="Event creation failed — no event exists for this application"
                              className="inline-flex h-1.5 w-1.5 rounded-full bg-destructive"
                            />
                          )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <ReportCell app={app} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      {(app.status === "approved" || app.status === "completed") && app.mou_generated_url ? (
                        <a
                          href={app.mou_generated_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                        >
                          <Download className="h-3.5 w-3.5" />
                          MOU
                        </a>
                      ) : (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination — list view only; the approved view shows the whole
              set at once (up to APPROVED_VIEW_LIMIT) since it stands in for
              a calendar, not a paged table. */}
          {view === "list" && totalPages > 1 && (
            <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm">
              <div className="text-xs text-muted-foreground tabular-nums">
                Page {currentPage} of {totalPages.toLocaleString("en-IN")}
              </div>
              <div className="flex gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
                  disabled={offset === 0}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setOffset((o) => (o + PAGE_SIZE < total ? o + PAGE_SIZE : o))}
                  disabled={offset + PAGE_SIZE >= total}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {selectedId && <DetailDialog id={selectedId} onClose={() => setSelectedId(null)} />}
    </div>
  )
}
