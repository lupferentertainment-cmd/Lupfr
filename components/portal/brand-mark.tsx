import type { CSSProperties } from "react"
import { BRAND_COLORS } from "@/lib/portal/view-model"
import type { PortalBrand } from "@/lib/portal/types"

/** CSS vars for a brand accent (prototype `bvar`). */
export function brandVars(brand: PortalBrand | null | undefined): CSSProperties {
  if (brand === "SKI//SIDE") {
    return { "--bc": "#5B8EE6", "--bline": "linear-gradient(90deg,#5B8EE6 50%,#E8424E 50%)", "--bg-sl": "linear-gradient(90deg,#5B8EE6,#E8424E)" } as CSSProperties
  }
  const c = (brand && BRAND_COLORS[brand]) || "#C9A869"
  return { "--bc": c, "--bg-sl": `linear-gradient(to right top, ${c}, ${c})` } as CSSProperties
}

/** Brand wordmark with the gradient "//" (prototype `bm`). */
export function BrandMark({ brand, size }: { brand: PortalBrand | null | undefined; size?: string }) {
  if (!brand) return <span className="bm" style={{ color: "var(--dim)", fontSize: size }}>Brand TBD</span>
  const [left, right] = brand.split("//")
  return (
    <span className="bm" style={{ ...brandVars(brand), fontSize: size }} aria-label={brand}>
      {left}
      {brand === "SKI//SIDE" ? (<><i className="sk">/</i><i className="sr">/</i></>) : <i>{"//"}</i>}
      {right}
    </span>
  )
}
