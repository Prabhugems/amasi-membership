export interface MembershipType {
  id: string
  name: string
  shortName: string
  appPrefix: string
  fee: number
  feeCurrency: "INR" | "USD"
  processingFeePercent: number
  processingFeeFixed: number
  eligibility: string
  description: string
  requiredDocs: DocType[]
  requiresASI: boolean
  requiresPG: boolean
  requiresMBBS: boolean
  requiresHOD: boolean
  requiresActiveLicense: boolean
  votingRights: boolean
}

export type DocType =
  | "mci_certificate"
  | "pg_degree_certificate"
  | "mbbs_degree_certificate"
  | "asi_member_certificate"
  | "active_license"
  | "letter_hod"
  | "profile"

export const DOC_LABELS: Record<DocType, string> = {
  mci_certificate: "MCI / State Medical Council Certificate",
  pg_degree_certificate: "PG Degree Certificate",
  mbbs_degree_certificate: "MBBS Degree Certificate",
  asi_member_certificate: "ASI Membership Certificate",
  active_license: "Active Practice License",
  letter_hod: "Letter from HOD",
  profile: "Profile Photo",
}

export const MEMBERSHIP_TYPES: MembershipType[] = [
  {
    id: "LM",
    name: "Life Member",
    shortName: "LM",
    appPrefix: "L",
    fee: 4130,
    feeCurrency: "INR",
    processingFeePercent: 0,
  processingFeeFixed: 100,
    eligibility: "General surgeon practicing in India or SAARC countries, must be ASI member",
    description:
      "Full membership with voting rights. Can contest elections and participate in policy making.",
    requiredDocs: ["mci_certificate", "pg_degree_certificate", "asi_member_certificate", "profile"],
    requiresASI: true,
    requiresPG: true,
    requiresMBBS: false,
    requiresHOD: false,
    requiresActiveLicense: false,
    votingRights: true,
  },
  {
    id: "ALM",
    name: "Associate Life Member",
    shortName: "ALM",
    appPrefix: "AL",
    fee: 4130,
    feeCurrency: "INR",
    processingFeePercent: 0,
  processingFeeFixed: 100,
    eligibility: "Qualified surgeon, ASI membership not required",
    description:
      "Associate membership. Can convert to Life Member upon obtaining ASI membership.",
    requiredDocs: ["mci_certificate", "pg_degree_certificate", "profile"],
    requiresASI: false,
    requiresPG: true,
    requiresMBBS: false,
    requiresHOD: false,
    requiresActiveLicense: false,
    votingRights: false,
  },
  {
    id: "ACM",
    name: "Associate Candidate Member",
    shortName: "ACM",
    appPrefix: "AC",
    fee: 4130,
    feeCurrency: "INR",
    processingFeePercent: 0,
  processingFeeFixed: 100,
    eligibility: "Doctors currently pursuing postgraduate training",
    description:
      "For PG trainees. Becomes eligible for full Life Member upon completing qualifications.",
    requiredDocs: ["mci_certificate", "mbbs_degree_certificate", "letter_hod", "profile"],
    requiresASI: false,
    requiresPG: false,
    requiresMBBS: true,
    requiresHOD: true,
    requiresActiveLicense: false,
    votingRights: false,
  },
  {
    id: "ILM",
    name: "International Life Member",
    shortName: "ILM",
    appPrefix: "IL",
    fee: 300,
    feeCurrency: "USD",
    processingFeePercent: 0,
    processingFeeFixed: 0, // No processing fee for ILM — ₹100 fee is INR-only
    eligibility: "Surgeons practicing outside India",
    description: "For international surgeons interested in minimal access surgery.",
    requiredDocs: ["active_license", "pg_degree_certificate", "profile"],
    requiresASI: false,
    requiresPG: true,
    requiresMBBS: false,
    requiresHOD: false,
    requiresActiveLicense: true,
    votingRights: false,
  },
]

export function getMembershipType(id: string): MembershipType | undefined {
  return MEMBERSHIP_TYPES.find((t) => t.id === id)
}

export function calculateFee(type: MembershipType): {
  baseFee: number
  processingFee: number
  totalFee: number
  currency: string
} {
  const baseFee = type.fee
  const processingFee = type.processingFeeFixed || Math.round(baseFee * (type.processingFeePercent / 100))
  return {
    baseFee,
    processingFee,
    totalFee: baseFee + processingFee,
    currency: type.feeCurrency === "INR" ? "\u20B9" : "$",
  }
}

export const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand",
  "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
  "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab",
  "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
  "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
] as const

// Source of truth: AMASI By-Laws 2023, Schedule § Guidelines for Zonal Chapters
// (Central Zone clause amended 5 Nov 2023, Raipur GBM). Ladakh is not named in the
// bylaw — carved from J&K post-2019, kept with North Zone alongside J&K.
// Council State choices for the MCI/Council registration field: Indian State
// Medical Councils plus overseas options, so doctors registered outside India
// (e.g. Nepal Medical Council) are not blocked by a required field they can't fill.
export const COUNCIL_STATE_OPTIONS = [...INDIAN_STATES, "Nepal", "Other (outside India)"]

export const STATE_TO_ZONE: Record<string, string> = {
  "Tamil Nadu": "South Zone", "Karnataka": "South Zone", "Kerala": "South Zone",
  "Andhra Pradesh": "South Zone", "Telangana": "South Zone",
  "Andaman and Nicobar Islands": "South Zone", "Lakshadweep": "South Zone",
  "Puducherry": "South Zone",
  "Maharashtra": "West Zone", "Goa": "West Zone", "Gujarat": "West Zone",
  "Dadra and Nagar Haveli and Daman and Diu": "West Zone",
  "Madhya Pradesh": "Central Zone", "Chhattisgarh": "Central Zone",
  "Delhi": "Central Zone", "Uttar Pradesh": "Central Zone",
  "Jammu and Kashmir": "North Zone", "Ladakh": "North Zone",
  "Himachal Pradesh": "North Zone", "Punjab": "North Zone",
  "Chandigarh": "North Zone", "Haryana": "North Zone",
  "Uttarakhand": "North Zone", "Rajasthan": "North Zone",
  "Bihar": "East Zone", "Jharkhand": "East Zone", "West Bengal": "East Zone",
  "Odisha": "East Zone", "Assam": "East Zone", "Arunachal Pradesh": "East Zone",
  "Manipur": "East Zone", "Sikkim": "East Zone", "Meghalaya": "East Zone",
  "Mizoram": "East Zone", "Nagaland": "East Zone", "Tripura": "East Zone",
}

export interface ApplicationFormData {
  membershipType: string
  salutation: string
  firstName: string
  middleName: string
  lastName: string
  dob: string
  gender: string
  email: string
  mobileCode: string
  mobile: string
  fatherName: string
  nationality: string
  streetLine1: string
  streetLine2: string
  city: string
  state: string
  pin: string
  zone: string
  country: string
  eduUndergradDegree: string
  eduUndergradCollege: string
  eduUndergradUniversity: string
  eduUndergradYear: string
  eduPostgradDegree: string
  eduPostgradCollege: string
  eduPostgradUniversity: string
  eduPostgradYear: string
  eduSuperspecialtyDegree: string
  eduSuperspecialtyCollege: string
  eduSuperspecialtyUniversity: string
  eduSuperspecialtyYear: string
  mciCouncilNumber: string
  mciCouncilState: string
  imrRegNo: string
  asiMembershipNo: string
  asiState: string
  // International license number (from active_license OCR for non-Indian members).
  // NOT the same as MCI — kept in form state only, never overwrites mciCouncilNumber.
  intlLicenseNumber: string
  // Clinic / Mailing Address
  clinicName: string
  clinicStreetLine1: string
  clinicStreetLine2: string
  clinicCity: string
  clinicState: string
  clinicPin: string
  clinicCountry: string
  landline: string
  stdCode: string
  useAsMailingAddress: boolean
  // International Organisations
  intlOrgSAGES: boolean
  intlOrgELSA: boolean
  intlOrgOther: string
  // Work Experience
  experience: ExperienceEntry[]
  documents: Record<string, DocumentUpload>
}

export interface ExperienceEntry {
  position: string
  from: string
  to: string
  years: string
}

export interface DocumentUpload {
  file: File | null
  preview: string
  ocrResult: OCRVerification | null
  uploading: boolean
}

export interface OCRVerification {
  verified: boolean
  extractedText: string
  matchedField: string
  confidence: "high" | "medium" | "low"
  message: string
}

export const INITIAL_FORM_DATA: ApplicationFormData = {
  membershipType: "",
  salutation: "Dr.",
  firstName: "",
  middleName: "",
  lastName: "",
  dob: "",
  gender: "",
  email: "",
  mobileCode: "+91",
  mobile: "",
  fatherName: "",
  nationality: "Indian",
  streetLine1: "",
  streetLine2: "",
  city: "",
  state: "",
  pin: "",
  zone: "",
  country: "India",
  eduUndergradDegree: "",
  eduUndergradCollege: "",
  eduUndergradUniversity: "",
  eduUndergradYear: "",
  eduPostgradDegree: "",
  eduPostgradCollege: "",
  eduPostgradUniversity: "",
  eduPostgradYear: "",
  eduSuperspecialtyDegree: "",
  eduSuperspecialtyCollege: "",
  eduSuperspecialtyUniversity: "",
  eduSuperspecialtyYear: "",
  mciCouncilNumber: "",
  mciCouncilState: "",
  imrRegNo: "",
  asiMembershipNo: "",
  asiState: "",
  intlLicenseNumber: "",
  clinicName: "",
  clinicStreetLine1: "",
  clinicStreetLine2: "",
  clinicCity: "",
  clinicState: "",
  clinicPin: "",
  clinicCountry: "India",
  landline: "",
  stdCode: "",
  useAsMailingAddress: false,
  intlOrgSAGES: false,
  intlOrgELSA: false,
  intlOrgOther: "",
  experience: [],
  documents: {},
}
