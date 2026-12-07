"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, useTransition, type CSSProperties, type DragEvent } from "react"
import { setDealArchivedAction, setEventStageAction } from "@/app/admin/(authed)/(portal)/actions"
import { BrandMark, brandVars } from "@/components/portal/brand-mark"
import type { PortalBrand, SalesStage } from "@/lib/portal/types"
import { money } from "@/lib/portal/view-model"

/** One tile, computed on the server (plain data only). */
export type BoardTile = {
  id: string; stage: SalesStage; href: string; brand: PortalBrand | null; when: string; hot: boolean; stale: boolean
  client: string; name: string; value: number | null; status: { label: string; tone: string }
}
export type BoardCol = { stage: SalesStage; label: string; tiles: BoardTile[] }

const DRAG_TYPE = "application/x-lupfr-deal"
const UNDO_MS = 8000

type Toast = { text: string; undo?: () => void } | { error: string }

/**
 * Dashboard pipeline (owner, 2026-12-07). Drag a tile to another column to change its stage; the ⋯ menu on each
 * tile does the same from the keyboard (and on phones, where Safari has no HTML5 drag) and holds "Archive (lost)".
 * Moves are optimistic, saved by setEventStageAction (audited), and can be undone from the toast for 8 seconds.
 */
export function PipelineBoard({ columns }: { columns: BoardCol[] }) {
  const router = useRouter()
  const [, start] = useTransition()
  const [moved, setMoved] = useState<Record<string, SalesStage>>({})
  const [hidden, setHidden] = useState<Record<string, true>>({})
  const [over, setOver] = useState<SalesStage | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const labelOf = (s: SalesStage) => columns.find((c) => c.stage === s)?.label ?? s

  // Server props are the truth after each refresh: drop optimistic overrides they now reflect.
  const all = columns.flatMap((c) => c.tiles)
  useEffect(() => {
    setMoved((m) => {
      const next = Object.fromEntries(Object.entries(m).filter(([id, s]) => all.find((t) => t.id === id)?.stage !== s))
      return Object.keys(next).length === Object.keys(m).length ? m : next
    })
  }, [columns]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => clearTimeout(timer.current), [])
  const show = (t: Toast) => {
    clearTimeout(timer.current)
    setToast(t)
    timer.current = setTimeout(() => setToast(null), UNDO_MS)
  }

  const save = (id: string, stage: SalesStage, rollback: () => void, onOk: () => void) =>
    start(async () => {
      const fd = new FormData()
      fd.set("event_id", id)
      fd.set("stage", stage)
      const r = await setEventStageAction(fd)
      if (!r.ok) { rollback(); show({ error: r.error }); return }
      onOk()
      router.refresh()
    })

  const move = (tile: BoardTile, to: SalesStage) => {
    const from = moved[tile.id] ?? tile.stage
    if (from === to) return
    setMoved((m) => ({ ...m, [tile.id]: to }))
    save(tile.id, to, () => setMoved((m) => ({ ...m, [tile.id]: from })), () =>
      show({
        text: `${tile.client} moved to ${labelOf(to)}`,
        undo: () => {
          setToast(null)
          setMoved((m) => ({ ...m, [tile.id]: from }))
          save(tile.id, from, () => setMoved((m) => ({ ...m, [tile.id]: to })), () => show({ text: `Back in ${labelOf(from)}` }))
        },
      }))
  }

  const archive = (tile: BoardTile, archived: boolean) =>
    start(async () => {
      setHidden((h) => (archived ? { ...h, [tile.id]: true } : Object.fromEntries(Object.entries(h).filter(([k]) => k !== tile.id))))
      const fd = new FormData()
      fd.set("event_id", tile.id)
      fd.set("archived", archived ? "1" : "0")
      const r = await setDealArchivedAction(fd)
      if (!r.ok) { setHidden((h) => Object.fromEntries(Object.entries(h).filter(([k]) => k !== tile.id))); show({ error: r.error }); return }
      show(archived ? { text: `${tile.client} archived as lost`, undo: () => { setToast(null); archive(tile, false) } } : { text: `${tile.client} restored` })
      router.refresh()
    })

  const stageOf = (t: BoardTile) => moved[t.id] ?? t.stage
  const visible = all.filter((t) => !hidden[t.id])

  const onDrop = (e: DragEvent, to: SalesStage) => {
    e.preventDefault()
    setOver(null)
    const tile = all.find((t) => t.id === e.dataTransfer.getData(DRAG_TYPE))
    if (tile) move(tile, to)
  }

  return (
    <>
      <div className="board" data-admin-board>
        {columns.map((col, i) => {
          const tiles = visible.filter((t) => stageOf(t) === col.stage)
          const total = tiles.reduce((s, t) => s + (t.value ?? 0), 0)
          return (
            <div
              className={`bcol${over === col.stage ? " over" : ""}`} key={col.stage} data-admin-col={col.stage}
              onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(col.stage) } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === col.stage ? null : o)) }}
              onDrop={(e) => onDrop(e, col.stage)}
            >
              <div className="bch">
                <div className="r1">
                  <span className="nm"><span className="ix">0{i + 1}</span>{col.label}</span>
                  <span className="cnt">{tiles.length} deal{tiles.length === 1 ? "" : "s"}</span>
                </div>
                <div className={`tot${total ? "" : " zero"}`}>{money(total)}</div>
              </div>
              <div className="blist">
                {tiles.length ? tiles.map((t) => (
                  <Tile key={t.id} tile={t} stage={stageOf(t)} columns={columns} onMove={(to) => move(t, to)} onArchive={() => archive(t, true)} />
                )) : <span className="bempty">No deals</span>}
              </div>
            </div>
          )
        })}
      </div>
      {toast ? (
        <p className="note flash" role="status" data-admin-board-toast>
          <span>{"error" in toast ? toast.error : toast.text}</span>
          <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>
            {"undo" in toast && toast.undo ? <button type="button" className="btn sm" onClick={toast.undo} data-admin-undo>Undo</button> : null}
            <button type="button" className="lnk" onClick={() => setToast(null)} aria-label="Dismiss">✕</button>
          </span>
        </p>
      ) : null}
    </>
  )
}

function Tile({ tile: t, stage, columns, onMove, onArchive }: {
  tile: BoardTile; stage: SalesStage; columns: BoardCol[]; onMove: (to: SalesStage) => void; onArchive: () => void
}) {
  const menu = useRef<HTMLDialogElement>(null)
  const close = () => menu.current?.close()
  return (
    <div className="tile" data-admin-deal={t.id} data-stage={stage}
      style={{ ...brandVars(t.brand), "--bl": t.brand ? "var(--bc)" : "var(--gold)" } as CSSProperties}>
      <Link href={t.href} className="tlink" draggable
        onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, t.id); e.dataTransfer.effectAllowed = "move" }}>
        <span className="tt">
          <BrandMark brand={t.brand} size="12px" />
          <span className={`wd${t.stale ? " late" : t.hot ? " hot" : ""}`} data-admin-stale={t.stale || undefined}>{t.when}</span>
        </span>
        <b>{t.client}</b>
        <small>{t.name}</small>
        <span className="tr">
          <span className={`tv${t.value ? "" : " none"}`}>{t.value ? money(t.value) : "TBD"}</span>
          <span className={`tag ${t.status.tone}`}>{t.status.label}</span>
        </span>
      </Link>
      <button type="button" className="tmenu" aria-label={`Move or archive: ${t.client} · ${t.name}`} title="Move or archive"
        onClick={() => menu.current?.showModal()} data-admin-tile-menu={t.id}>⋯</button>
      <dialog ref={menu} aria-label={`${t.client} · ${t.name}`} className="menu-dialog">
        <div className="menu-body tmenu-list">
          <h2 tabIndex={-1} autoFocus style={{ outline: "none" }}>{t.client}<small style={{ display: "block", fontSize: 13, color: "var(--mute)", fontWeight: 400 }}>{t.name}</small></h2>
          {columns.filter((c) => c.stage !== stage).map((c) => (
            <button key={c.stage} type="button" className="btn" onClick={() => { close(); onMove(c.stage) }} data-admin-move={c.stage}>
              Move to {c.label}
            </button>
          ))}
          <button type="button" className="btn arch" onClick={() => { close(); onArchive() }} data-admin-archive>Archive (lost)</button>
          <p className="note" style={{ margin: 0 }}>Archived deals leave the board and stay under Deals → Archived.</p>
          <div className="dfoot"><button type="button" className="btn" onClick={close}>Cancel</button></div>
        </div>
      </dialog>
    </div>
  )
}
