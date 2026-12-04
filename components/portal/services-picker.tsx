"use client"

import { useState } from "react"
import { removeServiceRequestAction, requestServiceAction } from "@/app/client/(authed)/actions"
import { SubmitButton } from "@/components/portal/submit-button"
import { SERVICE_CATEGORIES, TIER_LABEL } from "@/lib/portal/view-model"
import { SERVICE_TIERS, type ClientServiceRequestRow, type ClientServiceRow, type ServiceTier } from "@/lib/portal/types"

type Props = {
  eventId: string
  services: ClientServiceRow[]
  requests: Record<string, ClientServiceRequestRow>
}

/**
 * "Add services": category tabs, a tier picker per service, Request / Switch / Remove.
 * Prices come from the client_services view, which already dropped them when hidden.
 */
export function ServicesPicker({ eventId, services, requests }: Props) {
  const [category, setCategory] = useState<string>(SERVICE_CATEGORIES[0][0])
  const [picked, setPicked] = useState<Record<string, ServiceTier>>({})
  const list = services.filter((s) => s.category === category)

  return (
    <>
      <div className="tabs scat" role="tablist" aria-label="Service categories">
        {SERVICE_CATEGORIES.map(([key, name]) => (
          <button key={key} type="button" role="tab" aria-selected={category === key} className={category === key ? "on" : undefined} onClick={() => setCategory(key)}>
            {name}
          </button>
        ))}
      </div>
      <div className="svcs">
        {list.map((s) => {
          const req = requests[s.id]
          const tier = picked[s.id] ?? req?.tier ?? "starter"
          const info = s.tiers.find((t) => t.tier === tier) ?? s.tiers[0]
          const isCurrent = !!req && req.tier === tier
          const canRemove = !!req && (req.status === "requested" || req.status === "quoted")
          return (
            <article key={s.id} className={`svc${req ? " on" : ""}`} data-portal-service={s.id}>
              <div className="svh">
                <div>
                  <h3>{s.name}</h3>
                  {s.subtitle ? <span>{s.subtitle}</span> : null}
                </div>
                {info?.price_label ? <b className="svp">{info.price_label}</b> : null}
              </div>
              <div className="seg" role="group" aria-label={`${s.name} tier`}>
                {SERVICE_TIERS.map((t) => (
                  <button key={t} type="button" className={t === tier ? "on" : undefined} aria-pressed={t === tier} onClick={() => setPicked((p) => ({ ...p, [s.id]: t }))}>
                    {TIER_LABEL[t]}
                  </button>
                ))}
              </div>
              <p>{info?.description}</p>
              {isCurrent ? (
                canRemove ? (
                  <form action={removeServiceRequestAction}>
                    <input type="hidden" name="request_id" value={req.id} />
                    <SubmitButton className="btn au" pendingLabel="Removing…" data-portal-service-remove={s.id}>✓ Requested — remove</SubmitButton>
                  </form>
                ) : (
                  <span className="btn au" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center" }}>✓ Confirmed</span>
                )
              ) : (
                <form action={requestServiceAction}>
                  <input type="hidden" name="event_id" value={eventId} />
                  <input type="hidden" name="service_id" value={s.id} />
                  <input type="hidden" name="tier" value={tier} />
                  <SubmitButton className="btn" pendingLabel="Sending…" data-portal-service-request={s.id}>
                    {req ? `Switch to ${TIER_LABEL[tier]}` : "Add to event →"}
                  </SubmitButton>
                </form>
              )}
            </article>
          )
        })}
      </div>
    </>
  )
}
