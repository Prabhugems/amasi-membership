"use client"

import { useState } from "react"
import { FileCheck } from "lucide-react"

/**
 * The small preview of a picked document. Phones hand over files this browser
 * cannot always draw (HEIC, a damaged photo, a preview already released), and
 * then a file icon takes its place.
 *
 * The swap is React's to make. It used to be done by writing innerHTML on the
 * parent, which took the <img> out of the page behind React's back: as soon as
 * the document had been read, React tried to remove that same <img>, threw
 * "removeChild ... not a child of this node", and the whole Apply page crashed
 * (AMASI-MEMBERSHIP-G). Give it key={src} so a new file starts afresh.
 */
export function UploadThumb({ src, alt, iconClassName = "h-6 w-6 text-primary" }: { src: string; alt: string; iconClassName?: string }) {
  const [failed, setFailed] = useState(false)
  if (failed || !src) return <FileCheck className={iconClassName} />
  // eslint-disable-next-line @next/next/no-img-element -- a blob: preview of a file on this device
  return <img src={src} alt={alt} className="h-full w-full object-cover" onError={() => setFailed(true)} />
}
