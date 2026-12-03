import { PortalIcon } from "@/components/portal/icons"
import { planningSteps, stepCounts, STEP_STATUS_LABEL } from "@/lib/portal/view-model"
import type { StepStatus } from "@/lib/portal/types"

export function PlanHead({ steps, eyebrow, title }: { steps: StepStatus[]; eyebrow: string; title: string }) {
  const { done, doing, total } = stepCounts(steps)
  return (
    <div className="plan-h">
      <div>
        <div className="lbl gold">{eyebrow}</div>
        <h2 style={{ marginTop: 8 }}>{title}</h2>
      </div>
      <div className="pmeter">
        <div className="pm-t">
          <b>{done}<small>/{total}</small></b>
          <span className="pm-l">{done} done · {doing} in progress</span>
        </div>
        <div className="pbar" aria-hidden="true">
          <i className="d" style={{ width: `${(done / total) * 100}%` }} />
          <i className="p" style={{ width: `${(doing / total) * 100}%` }} />
        </div>
      </div>
    </div>
  )
}

/** Read-only 8-step planning tracker (clients never edit steps). */
export function Tracker({ steps }: { steps: StepStatus[] }) {
  return (
    <ol className="track" aria-label="Planning steps" style={{ listStyle: "none", margin: 0, padding: 0 }} data-portal-tracker>
      {planningSteps(steps).map((s) => (
        <li key={s.name} className={`st ${s.status}`} aria-label={`${s.name}: ${STEP_STATUS_LABEL[s.status]}`}>
          <span className="ic">{s.status === "done" ? <PortalIcon name="check" strokeWidth={3} /> : null}</span>
          <span className="tx">
            <span className="nm">{s.name}</span>
            <span className="ss">{STEP_STATUS_LABEL[s.status]}</span>
          </span>
          <span className="no">{String(s.index + 1).padStart(2, "0")}</span>
        </li>
      ))}
    </ol>
  )
}
