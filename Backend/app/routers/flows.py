"""Project approval templates, execution and decision history."""
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, get_membership
from ..models import ChatMember, User, utcnow
from ..models_work import Event, FlowRun, FlowTemplate, Task
from ..security import decrypt_text, encrypt_text
from ..services import add_system_message

router = APIRouter(prefix="/api/projects/{chat_id}/flows", tags=["flows"])


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    approvers: list[str] = Field(min_length=1, max_length=12)
    action: Literal["notify", "task", "calendar"]


class RunIn(BaseModel):
    template_id: int
    description: str = Field(min_length=1, max_length=500)
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None


class Vote(BaseModel):
    step: int = Field(ge=0)
    approve: bool
    reason: str = Field(default="", max_length=500)


def project(chat_id: str, user=Depends(get_current_user), db=Depends(get_db)):
    chat, member = get_membership(db, chat_id, user)
    if chat.type != "group":
        raise HTTPException(404, "Проект не найден")
    return chat, member


@router.get("")
def overview(scope=Depends(project), db: Session = Depends(get_db)):
    chat, _ = scope
    templates = list(db.scalars(select(FlowTemplate).where(FlowTemplate.chat_id == chat.id).order_by(FlowTemplate.id)))
    runs = db.scalars(select(FlowRun).join(FlowTemplate).where(FlowTemplate.chat_id == chat.id)
                      .order_by(FlowRun.id.desc()).limit(100))
    return {
        "templates": [{"id": t.id, "name": decrypt_text(t.name_enc), "action": t.action,
                       "approvers": json.loads(t.approvers)} for t in templates],
        "runs": [{"id": r.id, "template_id": r.template_id, "description": decrypt_text(r.text_enc),
                  "owner_id": r.owner_id, "step": r.step, "state": r.state, "message_id": r.message_id,
                  "history": json.loads(decrypt_text(r.history_enc)), "task_id": r.task_id,
                  "event_id": r.event_id} for r in runs],
    }


@router.post("/templates", status_code=201)
def create_template(data: TemplateIn, scope=Depends(project), db: Session = Depends(get_db)):
    chat, member = scope
    if member.role not in ("owner", "admin"):
        raise HTTPException(403, "Шаблоны настраивает администратор проекта")
    members = set(db.scalars(select(ChatMember.user_id).where(ChatMember.chat_id == chat.id)))
    if not data.name.strip() or not set(data.approvers) <= members or len(set(data.approvers)) != len(data.approvers):
        raise HTTPException(422, "Укажите название и разных согласующих из проекта")
    template = FlowTemplate(chat_id=chat.id, name_enc=encrypt_text(data.name.strip()),
                            approvers=json.dumps(data.approvers), action=data.action)
    db.add(template)
    db.commit()
    return {"id": template.id}


@router.post("/runs", status_code=201)
def start_run(data: RunIn, scope=Depends(project), db: Session = Depends(get_db)):
    chat, member = scope
    template = db.get(FlowTemplate, data.template_id)
    if not template or template.chat_id != chat.id:
        raise HTTPException(404, "Шаблон не найден")
    if not data.description.strip():
        raise HTTPException(422, "Укажите причину заявки")
    if template.action == "calendar" and (not data.starts_at or not data.ends_at or data.starts_at >= data.ends_at):
        raise HTTPException(422, "Проверьте начало и окончание события")
    approvers = json.loads(template.approvers)
    members = set(db.scalars(select(ChatMember.user_id).where(ChatMember.chat_id == chat.id)))
    if not set(approvers) <= members or member.user_id in approvers:
        raise HTTPException(409, "Согласующие должны быть действующими участниками и отличаться от заявителя")
    message = add_system_message(db, chat, f"Заявка на согласование · {data.description.strip()}")
    db.flush()
    run = FlowRun(template_id=template.id, owner_id=member.user_id, text_enc=encrypt_text(data.description.strip()),
                  starts_at=data.starts_at, ends_at=data.ends_at, history_enc=encrypt_text("[]"), message_id=message.id)
    db.add(run)
    db.commit()
    return {"id": run.id}


@router.post("/runs/{run_id}/decision")
def decide(run_id: int, data: Vote, scope=Depends(project), db: Session = Depends(get_db)):
    chat, member = scope
    run = db.scalar(select(FlowRun).join(FlowTemplate).where(FlowRun.id == run_id, FlowTemplate.chat_id == chat.id))
    if not run:
        raise HTTPException(404, "Заявка не найдена")
    template = db.get(FlowTemplate, run.template_id)
    approvers = json.loads(template.approvers)
    if run.state != "pending" or data.step != run.step:
        raise HTTPException(409, "Заявка уже изменилась")
    if approvers[run.step] != member.user_id:
        raise HTTPException(403, "Сейчас очередь другого согласующего")
    if not data.approve and not data.reason.strip():
        raise HTTPException(422, "Объясните причину отказа")
    history = json.loads(decrypt_text(run.history_enc))
    history.append({"user_id": member.user_id, "approved": data.approve, "reason": data.reason.strip(),
                    "at": utcnow().isoformat()})
    state = "rejected" if not data.approve else "approved" if run.step + 1 == len(approvers) else "pending"
    changed = db.execute(update(FlowRun).where(FlowRun.id == run.id, FlowRun.step == data.step,
                         FlowRun.state == "pending").values(step=data.step + 1, state=state,
                         history_enc=encrypt_text(json.dumps(history, ensure_ascii=False))))
    if not changed.rowcount:
        raise HTTPException(409, "Решение уже записано")
    if state == "approved" and template.action == "task":
        task = Task(title_enc=run.text_enc, project_chat_id=chat.id, responsible_id=run.owner_id,
                    creator_id=member.user_id, source_chat_id=chat.id, source_message_id=run.message_id)
        db.add(task)
        db.flush()
        run.task_id = task.id
    if state == "approved" and template.action == "calendar":
        event = Event(title_enc=run.text_enc, chat_id=chat.id, organizer_id=run.owner_id,
                      starts_at=run.starts_at, ends_at=run.ends_at)
        db.add(event)
        db.flush()
        run.event_id = event.id
    label = {"approved": "Согласовано", "rejected": "Отклонено", "pending": "Передано дальше"}[state]
    add_system_message(db, chat, f"{label} · {decrypt_text(run.text_enc)}")
    db.commit()
    return {"state": state}
