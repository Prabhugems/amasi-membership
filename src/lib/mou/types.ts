export type ApplicationTypeId =
  | "fmas" | "mmas" | "dmas" | "workshop" | "rural_program"
  | "slcp" | "nextgen" | "meet_the_master" | "zonal_event"
  | "amasicon" | "blood_donation" | "slhp" | "robotic"

export type ApplicationStatus =
  | "submitted" | "under_review" | "changes_requested" | "approved" | "rejected" | "completed" | "cancelled"

export interface AcademicEventApplication {
  id: string
  application_type_id: ApplicationTypeId
  status: ApplicationStatus
  applicant_amasi_number: string | null
  applicant_member_id: string | null
  organizer_name: string
  email: string
  phone_number: string
  otp_verified_at: string | null
  primary_institution: string
  event_name: string | null
  expected_participants: string | null
  live_surgery_demo: boolean | null
  preferred_date_1: string
  preferred_date_2: string | null
  finalized_date: string | null
  venue_type: string | null
  venue_name: string | null
  venue_address: string | null
  venue_city: string | null
  venue_state: string | null
  venue_zip: string | null
  venue_country: string | null
  zone: "North" | "South" | "East" | "West" | "Central" | null
  auditorium_hall_a: boolean
  auditorium_hall_b: boolean
  av_equipment: boolean
  endotrainers: boolean
  high_speed_internet: boolean
  agree_terms: boolean
  certify_accurate: boolean
  authority_confirm: boolean
  committee_member_photo_url: string | null
  institution_photo_url: string | null
  amasi_year_of_joining: number | null
  designation: string | null
  proposed_registration_fee: number | null
  programme_outline: string | null
  institution_type: "own" | "guest" | "private" | null
  joint_programme: boolean
  partner_associations: { name: string; consent_letter_url: string | null }[]
  consent_guest_institution_url: string | null
  brief_institution_url: string | null
  faculty: { name: string; amasi_membership_number: string | null; speciality: string | null; is_amasi_member: boolean }[]
  agreements: Record<string, string> | null
  type_specific_data: Record<string, unknown>
  mou_generated_url: string | null
  mou_version: number
  created_event_id: string | null
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string | null
  // Set when an admin cancels an approved MOU (sql/059). Optional so older
  // row fixtures and partial selects stay valid.
  cancelled_at?: string | null
  cancelled_by?: string | null
  cancellation_reason?: string | null
  admin_notes: string | null
  published_at: string | null
  report_documents: { name: string; fileUrl: string }[]
  report_notes: string | null
  report_submitted_at: string | null
  report_reminder_7_sent_at: string | null
  report_reminder_15_sent_at: string | null
  report_escalation_sent_at: string | null
  setup_status_last_sent_at: string | null
  event_reminder_3day_sent_at: string | null
  report_status: "submitted" | "accepted" | "returned" | null
  report_reviewed_by: string | null
  report_reviewed_at: string | null
  report_return_note: string | null
  registration_required: boolean | null
  event_routing: "amasi" | "college" | "none" | null
  created_at: string
  updated_at: string
}

export interface NewApplicationInput {
  application_type_id: ApplicationTypeId
  organizer_name: string
  email: string
  phone_number: string
  applicant_amasi_number?: string
  applicant_member_id?: string
  primary_institution: string
  event_name?: string
  expected_participants?: string
  live_surgery_demo?: boolean
  preferred_date_1: string
  preferred_date_2?: string
  venue_type?: string
  venue_name?: string
  venue_address?: string
  venue_city?: string
  venue_state?: string
  venue_zip?: string
  venue_country?: string
  zone?: "North" | "South" | "East" | "West" | "Central"
  auditorium_hall_a?: boolean
  auditorium_hall_b?: boolean
  av_equipment?: boolean
  endotrainers?: boolean
  high_speed_internet?: boolean
  agree_terms: boolean
  certify_accurate: boolean
  authority_confirm: boolean
  committee_member_photo_url?: string
  institution_photo_url?: string
  amasi_year_of_joining?: number
  designation?: string
  proposed_registration_fee?: number
  programme_outline?: string
  institution_type?: "own" | "guest" | "private"
  joint_programme?: boolean
  partner_associations?: { name: string; consent_letter_url: string | null }[]
  consent_guest_institution_url?: string
  brief_institution_url?: string
  faculty?: { name: string; amasi_membership_number: string | null; speciality: string | null; is_amasi_member: boolean }[]
  agreements?: Record<string, string>
  type_specific_data?: Record<string, unknown>
  // Server-derived (getDefaultEventRouting), never taken from the client —
  // see the comment on pickApplicationInput in api/mou/applications/route.ts.
  event_routing?: "amasi" | "college" | "none"
}

export interface MouSignature {
  id: string
  application_id: string
  mou_version: number
  mou_sha256: string
  signatory_name: string
  signatory_email: string
  signatory_amasi_number: string | null
  otp_verified_at: string
  accepted_at: string
  ip_address: string
  user_agent: string | null
  approved_by: string | null
  approved_at: string | null
  created_at: string
}
