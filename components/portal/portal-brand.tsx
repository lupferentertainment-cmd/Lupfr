/** LUPFR wordmark + "Client portal" eyebrow (prototype `.logo`). */
export function PortalBrand() {
  return (
    <p className="font-condensed text-[34px] font-extrabold uppercase leading-[0.85] tracking-[0.5px]">
      LUPFR
      <small className="mt-1.5 block font-mono text-[9px] font-normal tracking-[4px] text-[#C9A869]">
        Client portal
      </small>
    </p>
  )
}

/** Primary action (sign-in): flat bone, no gradient or glow (owner, 2026-12-05). */
export const portalPrimaryButtonClass =
  "inline-flex min-h-11 items-center justify-center rounded-lg border-0 bg-[#F3EFE6] px-5 font-mono text-xs font-bold uppercase tracking-[1.9px] text-[#0B0A08] shadow-none transition-colors hover:bg-[#FDF6E8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A869] disabled:opacity-50"

export const portalButtonClass =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-[#E8CAA0]/55 bg-black/45 px-5 font-mono text-xs uppercase tracking-[1.9px] text-[#E8CAA0] transition-colors hover:bg-[#C9A869]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A869] disabled:opacity-50"
