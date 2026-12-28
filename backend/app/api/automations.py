from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter
from pydantic import BaseModel, Field, NaiveDatetime, ValidationError
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, object_session

from ..core import settings_store
from ..core.auth import audit
from ..core.errors import AppError, not_found
from ..db import Workspace, core_session, now
from ..engine import nodes as N
from ..engine.templates import TEMPLATES, Wizard, build_graph, template_wizard
from ..models import (
    Automation, AutomationExecution, AutomationVersion, InstagramAccount, InstagramMedia, Resource, ResourceFile, WorkflowEdge, WorkflowNode,
)
from ..models import Owner as OwnerRow
from ..services.simulation import SIM_ACCOUNT_IG_ID, ensure_sim_account
from .deps import WS, Owner

router = APIRouter(prefix="/api", tags=["automations"])


def _get(db: Session, automation_id: uuid.UUID, lock: bool = False) -> Automation:
    q = select(Automation).where(Automation.id == automation_id, Automation.status != "archived")
    row = db.scalar(q.with_for_update() if lock else q)
    if not row:
        raise not_found("Automation")
    return row


def _resources(db: Session) -> dict[str, Resource]:
    return {str(r.id): r for r in db.scalars(select(Resource))}


def _trigger_summary(graph: dict) -> dict:
    for n in graph.get("nodes", []):
        if n["type"].startswith("trigger."):
            c = n["config"]
            return {"type": n["type"], "keywords": c.get("keywords", []), "match": c.get("match"), "media_scope": c.get("media_scope"), "media_ids": c.get("media_ids", [])}
    return {"type": None, "keywords": [], "match": None, "media_scope": None, "media_ids": []}


def _view(a: Automation, full: bool = False, **extra: Any) -> dict:
    at = now(object_session(a)) if a.starts_at or a.ends_at else None
    out = {
        "starts_at": a.starts_at, "ends_at": a.ends_at, "schedule": "ended" if a.ends_at and a.ends_at <= at else "waiting" if a.starts_at and a.starts_at > at else None,
        "id": a.id, "account_id": a.account_id, "name": a.name, "description": a.description, "template": a.template, "status": a.status, "pause_reason": a.pause_reason,
        "priority": a.priority, "settings": a.settings, "published_version_id": a.published_version_id, "published_at": a.published_at, "revision": a.revision,
        "created_at": a.created_at, "updated_at": a.updated_at, "has_wizard": a.wizard is not None, "trigger": _trigger_summary(a.draft_graph), **extra,
    }
    if full:
        out |= {"graph": a.draft_graph, "wizard": a.wizard}
    return out


def _clean(graph: dict) -> dict:
    try:
        return N.normalize_graph(graph)
    except (ValueError, TypeError, AttributeError) as exc:
        raise AppError(str(exc)[:300], 422, "invalid_workflow") from exc


class Create(BaseModel):
    account_id: uuid.UUID
    name: str = Field(min_length=1, max_length=160)
    description: str | None = Field(None, max_length=1000)
    template: str | None = Field(None, max_length=60)
    wizard: Wizard | None = None
    graph: dict | None = None


class AutomationSettings(BaseModel):
    cooldown_minutes: int = Field(5, ge=0, le=10080)


class Patch(BaseModel):
    revision: int
    name: str | None = Field(None, min_length=1, max_length=160)
    description: str | None = Field(None, max_length=1000)
    priority: int | None = Field(None, ge=1, le=1000)
    settings: AutomationSettings | None = None
    graph: dict | None = None
    wizard: Wizard | None = None


class Publish(BaseModel):
    note: str | None = Field(None, max_length=300)
    acknowledge_follow_gate: bool = False


class GraphBody(BaseModel):
    graph: dict


class Import(BaseModel):
    account_id: uuid.UUID
    data: dict


@router.get("/automation-catalog")
def catalog(_: Owner) -> dict:
    return {
        "nodes": [{"type": t, "label": label, "handles": list(h), "defaults": model().model_dump()} for t, (model, label, h) in N.SPEC.items()],
        "templates": [{**t, "wizard": Wizard(**t["wizard"]).model_dump()} for t in TEMPLATES],
        "wizard_defaults": Wizard().model_dump(),
    }


@router.get("/automations")
def list_automations(ws: WS, q: str = "", status: str = "", account_id: uuid.UUID | None = None) -> dict:
    with ws.session() as db:
        stmt = select(Automation).where(Automation.status != "archived").order_by(Automation.priority, Automation.created_at.desc())
        if q:
            stmt = stmt.where(Automation.name.icontains(q[:100], autoescape=True))
        if status:
            stmt = stmt.where(Automation.status == status)
        if account_id:
            stmt = stmt.where(Automation.account_id == account_id)
        rows = db.scalars(stmt).all()
        counts = {r[0]: r for r in db.execute(select(
            AutomationExecution.automation_id, func.count(), func.count().filter(AutomationExecution.resource_sent_at.is_not(None)),
            func.max(AutomationExecution.created_at)).group_by(AutomationExecution.automation_id))}
        return {"items": [_view(a, runs=counts[a.id][1] if a.id in counts else 0, delivered=counts[a.id][2] if a.id in counts else 0,
                                last_run_at=counts[a.id][3] if a.id in counts else None) for a in rows]}


@router.post("/automations")
def create(body: Create, ws: WS, owner: Owner) -> dict:
    wizard = body.wizard or (template_wizard(body.template) if body.template and body.template != "blank" else None)
    graph = _clean(body.graph) if body.graph else _clean(build_graph(wizard)) if wizard else {"nodes": [], "edges": []}
    with ws.session() as db:
        if not db.get(InstagramAccount, body.account_id):
            raise not_found("Instagram account")
        a = Automation(account_id=body.account_id, name=body.name.strip(), description=body.description, template=body.template, draft_graph=graph,
                       wizard=wizard.model_dump() if wizard and not body.graph else None, settings=AutomationSettings().model_dump(), updated_at=now(db))
        db.add(a)
        db.flush()
        db.refresh(a)
        out = _view(a, True)
    with core_session() as db:
        audit(db, "automation.created", str(out["id"]), owner.ip, ws.env, name=out["name"])
    return out


@router.get("/automations/{automation_id}")
def detail(automation_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        a = _get(db, automation_id)
        version = db.get(AutomationVersion, a.published_version_id) if a.published_version_id else None
        active = db.scalar(select(func.count()).select_from(AutomationExecution).where(AutomationExecution.automation_id == a.id, AutomationExecution.status == "waiting"))
        published = _version_graph(version) if version else None
        return _view(a, True, version_number=version.number if version else None, open_conversations=active,
                     has_unpublished_changes=published is None or published != a.draft_graph, issues=N.validate_graph(a.draft_graph, _resources(db)))


@router.patch("/automations/{automation_id}")
def patch(automation_id: uuid.UUID, body: Patch, ws: WS) -> dict:
    with ws.session() as db:
        a = _get(db, automation_id, lock=True)
        if body.revision != a.revision:
            raise AppError("This automation was changed in another tab. Reload to see the latest version.", 409, "conflict")
        if body.name is not None:
            a.name = body.name.strip()
        if body.description is not None:
            a.description = body.description
        if body.priority is not None:
            a.priority = body.priority
        if body.settings is not None:
            a.settings = body.settings.model_dump()
        if body.wizard is not None:
            a.wizard, a.draft_graph = body.wizard.model_dump(), _clean(build_graph(body.wizard))
        elif body.graph is not None:
            graph = _clean(body.graph)
            # Once the flow itself is edited by hand, the wizard no longer describes it.
            if _logic(graph) != _logic(a.draft_graph):
                a.wizard = None
            a.draft_graph = graph
        a.revision += 1
        a.updated_at = now(db)
        return _view(a, True, issues=N.validate_graph(a.draft_graph, _resources(db)))


def _logic(graph: dict) -> tuple:
    return ([(n["id"], n["type"], n["config"]) for n in graph["nodes"]], graph["edges"])


@router.post("/automations/validate")
def validate(body: GraphBody, ws: WS) -> dict:
    graph = _clean(body.graph)
    with ws.session() as db:
        return {"issues": N.validate_graph(graph, _resources(db))}


def _version_graph(v: AutomationVersion) -> dict:
    nodes = sorted(v.nodes, key=lambda n: n.position.get("i", 0))
    edges = sorted(v.edges, key=lambda e: (e.source, e.source_handle))
    graph = {"nodes": [{"id": n.node_key, "type": n.type, "config": n.config, "position": {"x": n.position["x"], "y": n.position["y"]}} for n in nodes],
             "edges": [{"source": e.source, "sourceHandle": e.source_handle, "target": e.target} for e in edges]}
    return graph


def publish_automation(db: Session, a: Automation, note: str | None = None) -> AutomationVersion:
    a.draft_graph = {**a.draft_graph, "edges": sorted(a.draft_graph["edges"], key=lambda e: (e["source"], e["sourceHandle"]))}
    number = (db.scalar(select(func.max(AutomationVersion.number)).where(AutomationVersion.automation_id == a.id)) or 0) + 1
    v = AutomationVersion(id=uuid.uuid4(), automation_id=a.id, number=number, settings=a.settings, note=note)
    v.nodes = [WorkflowNode(node_key=n["id"], type=n["type"], config=n["config"], position={**n["position"], "i": i}) for i, n in enumerate(a.draft_graph["nodes"])]
    v.edges = [WorkflowEdge(source=e["source"], source_handle=e["sourceHandle"], target=e["target"]) for e in a.draft_graph["edges"]]
    db.add(v)
    db.flush()
    a.published_version_id, a.published_at, a.status, a.pause_reason = v.id, now(db), "active", None
    a.revision += 1
    return v


@router.post("/automations/{automation_id}/publish")
def publish(automation_id: uuid.UUID, body: Publish, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        a = _get(db, automation_id, lock=True)
        issues = N.validate_graph(a.draft_graph, _resources(db))
        if any(i["level"] == "error" for i in issues):
            raise AppError("Fix the highlighted problems before publishing.", 422, "invalid_workflow", issues)
        account = db.get_one(InstagramAccount, a.account_id)
        if account.status != "connected":
            raise AppError(f"@{account.username} is not connected: {account.status_reason or account.status}", 409, "account_unavailable")
        gated = any(n["type"] == "action.request_follow" for n in a.draft_graph["nodes"])
        if gated and not ws.is_sim and not settings_store.load(db).follow_gate_acknowledged_at:
            if not body.acknowledge_follow_gate:
                raise AppError(
                    "Meta's Developer Policies prohibit programs that exchange followers, and they do not say whether 'follow to unlock' messages are allowed. "
                    "Publishing this flow is your decision and could lead to restrictions.", 409, "follow_gate_acknowledgement")
            settings_store.save(db, {"follow_gate_acknowledged_at": now(db).isoformat()})
        v = publish_automation(db, a, body.note)
        out = _view(a, True, version_number=v.number, issues=issues, has_unpublished_changes=False)
    with core_session() as db:
        audit(db, "automation.published", str(automation_id), owner.ip, ws.env, version=out["version_number"])
    return out


@router.post("/automations/{automation_id}/pause")
def pause(automation_id: uuid.UUID, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        a = _get(db, automation_id, lock=True)
        if a.status != "active":
            raise AppError("Only an active automation can be paused.", 409)
        a.status, a.pause_reason = "paused", "Paused by you"
        out = _view(a)
    with core_session() as db:
        audit(db, "automation.paused", str(automation_id), owner.ip, ws.env)
    return out


@router.post("/automations/{automation_id}/resume")
def resume(automation_id: uuid.UUID, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        a = _get(db, automation_id, lock=True)
        if a.status != "paused" or not a.published_version_id:
            raise AppError("Only a paused automation can be resumed.", 409)
        a.status, a.pause_reason = "active", None
        out = _view(a)
    with core_session() as db:
        audit(db, "automation.resumed", str(automation_id), owner.ip, ws.env)
    return out


class Schedule(BaseModel):
    """Wall-clock times in the owner's time zone. Empty means no limit."""
    starts_at: NaiveDatetime | None = None
    ends_at: NaiveDatetime | None = None


@router.put("/automations/{automation_id}/schedule")
def schedule(automation_id: uuid.UUID, body: Schedule, ws: WS, owner: Owner) -> dict:
    with core_session() as db:
        zone = ZoneInfo(db.scalar(select(OwnerRow.timezone)) or "Asia/Kolkata")

    def absolute(value: datetime | None) -> datetime | None:
        return value.replace(tzinfo=zone).astimezone(timezone.utc) if value else None

    starts, ends = absolute(body.starts_at), absolute(body.ends_at)
    with ws.session() as db:
        a = _get(db, automation_id, lock=True)
        if ends and starts and ends <= starts:
            raise AppError("The end must be after the start.", 422, "schedule_order")
        if ends and ends <= now(db):
            raise AppError("The end is in the past.", 422, "schedule_past")
        a.starts_at, a.ends_at = starts, ends
        db.flush()
        out = _view(a)
    with core_session() as db:
        audit(db, "automation.scheduled", str(automation_id), owner.ip, ws.env, starts_at=str(starts) if starts else None, ends_at=str(ends) if ends else None)
    return out


@router.post("/automations/{automation_id}/duplicate")
def duplicate(automation_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        a = _get(db, automation_id)
        copy = Automation(account_id=a.account_id, name=f"{a.name[:150]} (copy)", description=a.description, template=a.template, priority=a.priority,
                          draft_graph=a.draft_graph, wizard=a.wizard, settings=a.settings, updated_at=now(db))
        db.add(copy)
        db.flush()
        db.refresh(copy)
        return _view(copy, True)


@router.delete("/automations/{automation_id}")
def remove(automation_id: uuid.UUID, ws: WS, owner: Owner) -> dict:
    """Hidden rather than erased, so analytics and delivery history stay correct. Open conversations stop."""
    from ..engine.runtime import Engine

    with ws.session() as db:
        ids = db.scalars(select(AutomationExecution.id).where(AutomationExecution.automation_id == automation_id, AutomationExecution.status.in_(("waiting", "running", "review")))).all()
        for ex_id in ids:
            engine = Engine.lock(db, ex_id)
            if engine and engine.ex.status in ("waiting", "running", "review"):
                engine.finish("stopped", "The automation was deleted")
        a = _get(db, automation_id, lock=True)
        a.status, a.published_version_id = "archived", None
    with core_session() as db:
        audit(db, "automation.deleted", str(automation_id), owner.ip, ws.env)
    return {"ok": True, "stopped_conversations": len(ids)}


@router.get("/automations/{automation_id}/versions")
def versions(automation_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        a = _get(db, automation_id)
        rows = db.scalars(select(AutomationVersion).where(AutomationVersion.automation_id == automation_id).order_by(AutomationVersion.number.desc())).all()
        return {"items": [{"id": v.id, "number": v.number, "note": v.note, "created_at": v.created_at, "live": v.id == a.published_version_id, "nodes": len(v.nodes)} for v in rows]}


@router.post("/automations/{automation_id}/versions/{version_id}/restore")
def restore(automation_id: uuid.UUID, version_id: uuid.UUID, ws: WS) -> dict:
    """Loads an old version into the draft. Nothing changes for people until it is published."""
    with ws.session() as db:
        a = _get(db, automation_id, lock=True)
        v = db.get(AutomationVersion, version_id)
        if not v or v.automation_id != a.id:
            raise not_found("Version")
        a.draft_graph, a.wizard, a.updated_at = _version_graph(v), None, now(db)
        a.revision += 1
        return _view(a, True, issues=N.validate_graph(a.draft_graph, _resources(db)))


@router.get("/automations/{automation_id}/export")
def export(automation_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        a = _get(db, automation_id)
        return {"format": "victorflow.automation", "version": 1, "name": a.name, "description": a.description, "priority": a.priority, "settings": a.settings, "graph": a.draft_graph, "wizard": a.wizard}


@router.post("/automations/import")
def import_(body: Import, ws: WS, owner: Owner) -> dict:
    d = body.data
    if d.get("format") != "victorflow.automation" or not isinstance(d.get("graph"), dict):
        raise AppError("This file is not a VictorFlow automation.", 422, "invalid_import")
    try:
        wizard = Wizard.model_validate(d["wizard"]).model_dump() if d.get("wizard") else None
        settings = AutomationSettings.model_validate(d.get("settings") or {}).model_dump()
    except ValidationError as exc:
        raise AppError("This file contains settings that are not valid.", 422, "invalid_import") from exc
    graph = _clean(d["graph"])
    with ws.session() as db:
        if not db.get(InstagramAccount, body.account_id):
            raise not_found("Instagram account")
        a = Automation(account_id=body.account_id, name=str(d.get("name") or "Imported automation")[:160], description=str(d["description"])[:1000] if d.get("description") else None,
                       draft_graph=graph, wizard=wizard, settings=settings, updated_at=now(db))
        db.add(a)
        db.flush()
        db.refresh(a)
        out = _view(a, True, issues=N.validate_graph(graph, _resources(db)))
    with core_session() as db:
        audit(db, "automation.imported", str(out["id"]), owner.ip, ws.env)
    return out


@router.post("/automations/{automation_id}/simulate")
def simulate(automation_id: uuid.UUID, ws: WS) -> dict:
    """Copies the current draft, its resources and its posts into the simulation workspace and publishes it there."""
    if ws.is_sim:
        with ws.session() as db:
            a = _get(db, automation_id, lock=True)
            _publish_for_test(db, a)
            return {"automation_id": a.id, "media_id": _first_media(db, a)}
    with ws.session() as db:
        a = _get(db, automation_id)
        wanted = {n["config"].get("resource_id") for n in a.draft_graph["nodes"]} - {None, ""}
        resources = [r for r in db.scalars(select(Resource)) if str(r.id) in wanted]
        files = [f for f in db.scalars(select(ResourceFile).where(ResourceFile.resource_id.in_([r.id for r in resources])))]
        media_ids = _trigger_summary(a.draft_graph)["media_ids"]
        media = db.scalars(select(InstagramMedia).where(InstagramMedia.ig_media_id.in_(media_ids))).all()
        source = {"id": a.id, "name": a.name, "graph": a.draft_graph, "settings": a.settings, "priority": a.priority, "template": a.template, "wizard": a.wizard}
    sim = Workspace("sim")
    with sim.session() as db:
        account = ensure_sim_account(db)
        _copy_rows(db, Resource, resources, {})
        _copy_rows(db, ResourceFile, files, {}, key="resource_id")
        _copy_rows(db, InstagramMedia, media, {"account_id": account.id})
        db.flush()
        copy = db.get(Automation, source["id"])
        if not copy:
            copy = Automation(id=source["id"], account_id=account.id, name=source["name"], draft_graph=source["graph"], settings=source["settings"], updated_at=now(db))
            db.add(copy)
        copy.name, copy.draft_graph, copy.settings, copy.priority = source["name"], source["graph"], source["settings"], 1
        copy.template, copy.wizard = source["template"], source["wizard"]
        db.flush()
        db.refresh(copy)
        _publish_for_test(db, copy)
        return {"automation_id": copy.id, "media_id": _first_media(db, copy)}


def _publish_for_test(db: Session, a: Automation) -> None:
    issues = N.validate_graph(a.draft_graph, _resources(db))
    if any(i["level"] == "error" for i in issues):
        raise AppError("Fix the highlighted problems before testing.", 422, "invalid_workflow", issues)
    publish_automation(db, a, "Test run")


def _first_media(db: Session, a: Automation) -> str | None:
    ids = _trigger_summary(a.draft_graph)["media_ids"]
    return ids[0] if ids else db.scalar(select(InstagramMedia.ig_media_id).join(InstagramAccount).where(InstagramAccount.ig_user_id == SIM_ACCOUNT_IG_ID).order_by(InstagramMedia.published_at.desc()).limit(1))


def _copy_rows(db: Session, model: Any, rows: list[Any], override: dict[str, Any], key: str = "id") -> None:
    for row in rows:
        values = {c.key: getattr(row, c.key) for c in model.__mapper__.column_attrs} | override
        db.execute(insert(model).values(**values).on_conflict_do_update(index_elements=[key], set_={k: v for k, v in values.items() if k != key}))
